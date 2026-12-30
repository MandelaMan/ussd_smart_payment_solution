const { query } = require("../config/db");
const { liveCustomerNumber } = require("../utils/customerNumber");

const DISCONNECT_EVENT_TYPES = new Set(["disconnect", "customer_disconnected"]);
const RECONNECT_EVENT_TYPES = new Set(["reconnect", "customer_reconnected"]);
const MERGE_WINDOW_MS = 2 * 60 * 1000;
const PAYMENT_SKEW_MS = 60 * 60 * 1000;
const PAYMENT_AFTER_RECONNECT_MS = 24 * 60 * 60 * 1000;

function parseTime(value) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function isoOrNull(value) {
  const time = parseTime(value);
  return time ? new Date(time).toISOString() : null;
}

function textOf(...parts) {
  return parts
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");
}

function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function invoiceFromText(text) {
  const match = String(text || "").match(
    /(?:overdue invoice|invoice)\s+([A-Z0-9][A-Z0-9/_-]*)/i
  );
  return match ? match[1] : null;
}

function isNonPaymentDisconnect(event) {
  const haystack = textOf(event.notes, event.title, event.message, event.reason);
  return /overdue|unpaid|non-?payment|billing gap|invoice .+ due/i.test(haystack);
}

function disconnectReason(event) {
  if (isNonPaymentDisconnect(event)) return "non_payment";
  const source = String(event.source || "").toLowerCase();
  if (source === "admin" || /suspend on tisp|disconnected on tisp/i.test(textOf(event.notes, event.title))) {
    return "staff";
  }
  return "other";
}

function eventKind(eventType) {
  const type = String(eventType || "").trim();
  if (DISCONNECT_EVENT_TYPES.has(type)) return "disconnect";
  if (RECONNECT_EVENT_TYPES.has(type)) return "reconnect";
  return null;
}

function normalizeConnectionEvent(raw = {}) {
  const kind = eventKind(raw.eventType || raw.event_type);
  if (!kind) return null;
  const metadata = parseMetadata(raw.metadata);
  const notes = raw.notes || raw.message || null;
  const invoiceNumber =
    raw.invoiceNumber ||
    metadata.invoiceNumber ||
    invoiceFromText(textOf(notes, raw.title, raw.message));
  const payments = Array.isArray(raw.payments)
    ? raw.payments
    : Array.isArray(metadata.payments)
      ? metadata.payments
      : [];
  return {
    kind,
    at: isoOrNull(raw.createdAt || raw.created_at || raw.at),
    notes: notes ? String(notes) : null,
    title: raw.title || null,
    message: raw.message || null,
    source: raw.source || (raw.eventType === "disconnect" || raw.eventType === "reconnect" ? "customer" : null),
    invoiceNumber: invoiceNumber || null,
    payments,
    actorName: raw.actorName || raw.actor_name || null,
    status: raw.status || null,
  };
}

function richerEvent(left, right) {
  const leftScore =
    (left.invoiceNumber ? 2 : 0) +
    (left.payments?.length ? 2 : 0) +
    String(left.notes || "").length;
  const rightScore =
    (right.invoiceNumber ? 2 : 0) +
    (right.payments?.length ? 2 : 0) +
    String(right.notes || "").length;
  return rightScore > leftScore ? { ...left, ...right, at: left.at || right.at } : { ...right, ...left, at: left.at || right.at };
}

function mergeNearbyEvents(events = []) {
  const sorted = events
    .map(normalizeConnectionEvent)
    .filter((event) => event && event.at)
    .sort((a, b) => parseTime(a.at) - parseTime(b.at));
  const merged = [];
  for (const event of sorted) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.kind === event.kind &&
      Math.abs(parseTime(event.at) - parseTime(previous.at)) <= MERGE_WINDOW_MS
    ) {
      merged[merged.length - 1] = richerEvent(previous, event);
      continue;
    }
    merged.push(event);
  }
  return merged;
}

function paymentTime(payment) {
  return parseTime(payment?.paidAt || payment?.paid_at || payment?.payment_date || payment?.date);
}

function paymentInWindow(payment, disconnectedAt, reconnectedAt) {
  const paidAt = paymentTime(payment);
  if (!paidAt) return false;
  const start = disconnectedAt ? parseTime(disconnectedAt) - PAYMENT_SKEW_MS : 0;
  const end = reconnectedAt
    ? parseTime(reconnectedAt) + PAYMENT_AFTER_RECONNECT_MS
    : Number.POSITIVE_INFINITY;
  return paidAt >= start && paidAt <= end;
}

function formatPayment(payment) {
  if (!payment) return null;
  return {
    paidAt: isoOrNull(payment.paidAt || payment.paid_at || payment.payment_date || payment.date),
    amount: payment.amount != null ? Number(payment.amount) : null,
    reference:
      payment.reference ||
      payment.referenceId ||
      payment.reference_number ||
      payment.mpesa_receipt ||
      null,
    invoiceNumber: payment.invoiceNumber || payment.invoice_number || null,
    source: payment.source || null,
  };
}

function paymentsFromReconnect(event) {
  return (event?.payments || [])
    .map((item) => {
      if (item == null) return null;
      if (typeof item === "string" || typeof item === "number") {
        return { reference: String(item), source: "reconnect" };
      }
      return formatPayment(item);
    })
    .filter(Boolean);
}

function pickCyclePayment(payments, disconnectEvent, reconnectEvent) {
  const fromMeta = paymentsFromReconnect(reconnectEvent);
  const matched = (payments || [])
    .filter((payment) =>
      paymentInWindow(payment, disconnectEvent?.at, reconnectEvent?.at)
    )
    .map(formatPayment)
    .filter(Boolean)
    .sort((a, b) => parseTime(a.paidAt) - parseTime(b.paidAt));
  return matched[0] || fromMeta[0] || null;
}

function isCurrentlyConnected(status) {
  const value = String(status || "").trim().toLowerCase();
  return value === "active" || value === "paused";
}

function cycleFinding(cycle) {
  const nonPayment = cycle.disconnectReason === "non_payment";
  const paid = Boolean(cycle.payment);
  if (!cycle.disconnectedAt && cycle.reconnectedAt) {
    return paid ? "Reconnect after payment" : "Reconnect only";
  }
  if (cycle.disconnectedAt && cycle.stillDisconnected) {
    if (nonPayment && paid) return "Still disconnected after payment";
    if (nonPayment) return "Still disconnected, unpaid";
    return "Still disconnected";
  }
  if (cycle.reconnectInferred && cycle.supersededByLaterDisconnect) {
    if (nonPayment && paid) return "Paid restore before later cut";
    if (nonPayment) return "Restored before later cut, unpaid";
    return "Restored before later cut";
  }
  if (cycle.reconnectInferred) {
    if (nonPayment && paid) return "Paid restore";
    if (nonPayment) return "Connected now, unpaid";
    return "Connected now";
  }
  if (nonPayment && paid && parseTime(cycle.payment.paidAt) <= parseTime(cycle.reconnectedAt) + PAYMENT_SKEW_MS) {
    return "Paid restore";
  }
  if (nonPayment && paid) return "Reconnected around payment";
  if (nonPayment) return "Reconnected, unpaid";
  if (paid) return "Reconnected after payment";
  return "Reconnected, unpaid";
}

function applyCurrentServiceStatus(cycles, currentStatus) {
  if (!cycles.length || !isCurrentlyConnected(currentStatus)) return cycles;
  const latest = cycles[0];
  if (!latest?.stillDisconnected) return cycles;
  latest.stillDisconnected = false;
  latest.reconnectInferred = true;
  latest.finding = cycleFinding(latest);
  latest.confirmedNonPaymentThenPayment =
    latest.disconnectReason === "non_payment" && Boolean(latest.payment);
  return cycles;
}

function pairConnectionCycles(events = [], payments = [], options = {}) {
  const merged = mergeNearbyEvents(events);
  const cycles = [];
  let open = null;

  const closeOpen = () => {
    if (!open) return;
    const payment = pickCyclePayment(payments, open.disconnect, open.reconnect);
    const cycle = {
      disconnectedAt: open.disconnect?.at || null,
      disconnectReason: open.disconnect ? disconnectReason(open.disconnect) : null,
      disconnectNotes: open.disconnect?.notes || open.disconnect?.title || null,
      invoiceNumber:
        open.disconnect?.invoiceNumber ||
        open.reconnect?.invoiceNumber ||
        payment?.invoiceNumber ||
        null,
      payment,
      reconnectedAt: open.reconnect?.at || null,
      reconnectNotes: open.reconnect?.notes || open.reconnect?.title || null,
      stillDisconnected: Boolean(open.disconnect && !open.reconnect && !open.inferred),
      reconnectInferred: Boolean(open.inferred),
      supersededByLaterDisconnect: Boolean(open.inferred),
    };
    cycle.finding = cycleFinding(cycle);
    cycle.confirmedNonPaymentThenPayment =
      cycle.disconnectReason === "non_payment" &&
      Boolean(cycle.payment) &&
      (Boolean(cycle.reconnectedAt) || cycle.reconnectInferred);
    cycles.push(cycle);
    open = null;
  };

  for (const event of merged) {
    if (event.kind === "disconnect") {
      if (open) {
        if (open.disconnect && !open.reconnect) open.inferred = true;
        closeOpen();
      }
      open = { disconnect: event, reconnect: null };
      continue;
    }
    if (!open) {
      open = { disconnect: null, reconnect: event };
      closeOpen();
      continue;
    }
    open.reconnect = event;
    closeOpen();
  }
  closeOpen();
  return applyCurrentServiceStatus(cycles.reverse(), options.currentStatus);
}

function customerDisplayName(row) {
  return [row.first_name, row.middle_name, row.last_name]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");
}

async function loadCustomerRefs(customer) {
  const refs = new Set();
  const current = liveCustomerNumber(customer.customerNumber || customer.customer_number);
  if (current) refs.add(current);
  if (customer.customerNumber) refs.add(String(customer.customerNumber));
  if (customer.customer_number) refs.add(String(customer.customer_number));
  try {
    const history = await query(
      `SELECT DISTINCT customer_number
       FROM apartment_history
       WHERE customer_id = ? AND customer_number IS NOT NULL AND TRIM(customer_number) <> ''`,
      [customer.id]
    );
    for (const row of history) {
      if (row.customer_number) refs.add(String(row.customer_number));
    }
  } catch {
    /* history table may be unavailable in some environments */
  }
  return [...refs];
}

async function loadCustomerConnectionSources(customer) {
  const refs = await loadCustomerRefs(customer);
  const eventRows = await query(
    `SELECT event_type AS eventType, notes, created_at AS createdAt
     FROM customer_events
     WHERE customer_id = ? AND event_type IN ('disconnect', 'reconnect')
     ORDER BY created_at ASC`,
    [customer.id]
  );

  let activityRows = [];
  if (refs.length) {
    activityRows = await query(
      `SELECT event_type AS eventType, title, message, source, status,
              actor_name AS actorName, metadata, created_at AS createdAt
       FROM activity_logs
       WHERE customer_ref IN (${refs.map(() => "?").join(", ")})
         AND event_type IN ('customer_disconnected', 'customer_reconnected')
       ORDER BY created_at ASC`,
      refs
    );
  }

  const mpesaRows = refs.length
    ? await query(
        `SELECT amount, mpesa_receipt, COALESCE(transaction_date, created_at) AS paidAt
         FROM payment_transactions
         WHERE account_reference IN (${refs.map(() => "?").join(", ")})
           AND status = 'SUCCESS'
         ORDER BY COALESCE(transaction_date, created_at) ASC`,
        refs
      )
    : [];

  let zohoRows = [];
  try {
    zohoRows = await query(
      `SELECT amount, reference_number, invoice_number, payment_date
       FROM zoho_customer_payments
       WHERE customer_id = ?
       ORDER BY payment_date ASC, id ASC`,
      [customer.id]
    );
  } catch {
    zohoRows = [];
  }

  const payments = [
    ...mpesaRows.map((row) => ({
      paidAt: row.paidAt,
      amount: row.amount,
      reference: row.mpesa_receipt,
      source: "mpesa",
    })),
    ...zohoRows.map((row) => ({
      paidAt: row.payment_date,
      amount: row.amount,
      reference: row.reference_number,
      invoiceNumber: row.invoice_number,
      source: "zoho",
    })),
  ];

  return {
    events: [...eventRows, ...activityRows],
    payments,
  };
}

async function getCustomerRow(customerId) {
  const rows = await query(
    `SELECT c.id, c.customer_number, c.apartment_number, c.first_name, c.middle_name,
            c.last_name, c.status, c.subscription_status, b.name AS building_name
     FROM customers c
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE c.id = ?
     LIMIT 1`,
    [customerId]
  );
  return rows[0] || null;
}

function serializeCustomer(row) {
  return {
    id: Number(row.id),
    customerNumber: liveCustomerNumber(row.customer_number) || row.customer_number,
    apartmentNumber: row.apartment_number || null,
    name: customerDisplayName(row),
    building: row.building_name || null,
    status: row.status || null,
    subscriptionStatus: row.subscription_status || null,
  };
}

async function listCustomerConnectionLogs(customerId) {
  const row = await getCustomerRow(customerId);
  if (!row) return null;
  const sources = await loadCustomerConnectionSources(row);
  const cycles = pairConnectionCycles(sources.events, sources.payments, {
    currentStatus: row.subscription_status,
  });
  return {
    customer: serializeCustomer(row),
    cycles,
    events: mergeNearbyEvents(sources.events).reverse(),
  };
}

function normalizeLookup(value) {
  return String(value || "")
    .trim()
    .toUpperCase();
}

async function findCustomersForConnectionLookup(search) {
  const q = normalizeLookup(search);
  if (!q) return [];
  const like = `%${q}%`;
  const rows = await query(
    `SELECT c.id, c.customer_number, c.apartment_number, c.first_name, c.middle_name,
            c.last_name, c.status, c.subscription_status, b.name AS building_name
     FROM customers c
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE UPPER(TRIM(c.customer_number)) = ?
        OR UPPER(TRIM(c.apartment_number)) = ?
        OR UPPER(TRIM(c.customer_number)) LIKE ?
        OR UPPER(TRIM(c.apartment_number)) LIKE ?
     ORDER BY
       CASE
         WHEN UPPER(TRIM(c.customer_number)) = ? THEN 0
         WHEN UPPER(TRIM(c.apartment_number)) = ? THEN 1
         ELSE 2
       END,
       c.status = 'active' DESC,
       c.id DESC
     LIMIT 25`,
    [q, q, like, like, q, q]
  );
  return rows;
}

function cycleInRange(cycle, from, to) {
  if (!from && !to) return true;
  const stamps = [cycle.disconnectedAt, cycle.reconnectedAt, cycle.payment?.paidAt]
    .map(parseTime)
    .filter(Boolean);
  if (!stamps.length) return true;
  const start = from ? parseTime(`${from}T00:00:00.000Z`) : 0;
  const end = to ? parseTime(`${to}T23:59:59.999Z`) : Number.POSITIVE_INFINITY;
  return stamps.some((stamp) => stamp >= start && stamp <= end);
}

async function listCustomersWithConnectionActivity(from, to) {
  let eventDate = "";
  let activityDate = "";
  if (from) {
    eventDate += " AND e.created_at >= ?";
    activityDate += " AND a.created_at >= ?";
  }
  if (to) {
    eventDate += " AND e.created_at <= ?";
    activityDate += " AND a.created_at <= ?";
  }
  const eventParams = [];
  const activityParams = [];
  if (from) {
    eventParams.push(`${from} 00:00:00`);
    activityParams.push(`${from} 00:00:00`);
  }
  if (to) {
    eventParams.push(`${to} 23:59:59`);
    activityParams.push(`${to} 23:59:59`);
  }

  const rows = await query(
    `SELECT DISTINCT c.id, c.customer_number, c.apartment_number, c.first_name, c.middle_name,
            c.last_name, c.status, c.subscription_status, b.name AS building_name
     FROM customers c
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE c.id IN (
       SELECT e.customer_id
       FROM customer_events e
       WHERE e.event_type IN ('disconnect', 'reconnect')${eventDate}
       UNION
       SELECT c2.id
       FROM activity_logs a
       JOIN customers c2 ON c2.customer_number = a.customer_ref
       WHERE a.event_type IN ('customer_disconnected', 'customer_reconnected')${activityDate}
     )
     ORDER BY c.customer_number
     LIMIT 2000`,
    [...eventParams, ...activityParams]
  );
  return rows;
}

function reportHeaders() {
  return [
    { key: "customer_number", label: "Customer No." },
    { key: "apartment_number", label: "Apartment" },
    { key: "building", label: "Building" },
    { key: "customer_name", label: "Name" },
    { key: "subscription_status", label: "Service status" },
    { key: "disconnected_at", label: "Disconnected" },
    { key: "disconnect_reason", label: "Disconnect reason" },
    { key: "invoice_number", label: "Invoice" },
    { key: "payment_at", label: "Payment" },
    { key: "payment_reference", label: "Payment ref" },
    { key: "reconnected_at", label: "Reconnected" },
    { key: "finding", label: "Finding" },
  ];
}

function reasonLabel(reason) {
  if (reason === "non_payment") return "Non-payment";
  if (reason === "staff") return "Staff disconnect";
  if (reason === "other") return "Other";
  return "";
}

function formatReportStamp(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().replace("T", " ").slice(0, 19);
}

async function buildConnectionLogReport({ from, to, search } = {}) {
  const lookup = String(search || "").trim();
  const customers = lookup
    ? await findCustomersForConnectionLookup(lookup)
    : await listCustomersWithConnectionActivity(from, to);

  const headers = reportHeaders();
  const rows = [];
  let confirmed = 0;
  let stillDisconnected = 0;

  for (const customer of customers) {
    const sources = await loadCustomerConnectionSources(customer);
    const cycles = pairConnectionCycles(sources.events, sources.payments, {
      currentStatus: customer.subscription_status,
    }).filter((cycle) => (lookup ? true : cycleInRange(cycle, from, to)));
    if (!cycles.length && lookup) {
      rows.push({
        customer_number: liveCustomerNumber(customer.customer_number) || customer.customer_number,
        apartment_number: customer.apartment_number || "",
        building: customer.building_name || "",
        customer_name: customerDisplayName(customer),
        subscription_status: customer.subscription_status || "",
        disconnected_at: "",
        disconnect_reason: "",
        invoice_number: "",
        payment_at: "",
        payment_reference: "",
        reconnected_at: "",
        finding: "No logs",
      });
      continue;
    }
    for (const cycle of cycles) {
      if (cycle.confirmedNonPaymentThenPayment) confirmed += 1;
      if (cycle.stillDisconnected) stillDisconnected += 1;
      rows.push({
        customer_number: liveCustomerNumber(customer.customer_number) || customer.customer_number,
        apartment_number: customer.apartment_number || "",
        building: customer.building_name || "",
        customer_name: customerDisplayName(customer),
        subscription_status: customer.subscription_status || "",
        disconnected_at: formatReportStamp(cycle.disconnectedAt),
        disconnect_reason: reasonLabel(cycle.disconnectReason),
        invoice_number: cycle.invoiceNumber || "",
        payment_at: formatReportStamp(cycle.payment?.paidAt),
        payment_reference: cycle.payment?.reference || "",
        reconnected_at: formatReportStamp(cycle.reconnectedAt),
        finding: cycle.finding,
      });
    }
  }

  const summaryBits = [];
  if (lookup && !customers.length) {
    summaryBits.push(`No match for "${lookup}".`);
  } else if (lookup) {
    summaryBits.push(
      `${customers.length} customer${customers.length === 1 ? "" : "s"} matched "${lookup}".`
    );
  }
  summaryBits.push(`${confirmed} paid restore${confirmed === 1 ? "" : "s"}.`);
  if (stillDisconnected) {
    summaryBits.push(`${stillDisconnected} still disconnected.`);
  }

  return {
    title: "Disconnect and Reconnect Logs",
    headers,
    rows,
    summary: {
      headline: summaryBits.join(" "),
      total: rows.length,
      totalLabel: "cycles",
    },
  };
}

module.exports = {
  pairConnectionCycles,
  mergeNearbyEvents,
  cycleFinding,
  listCustomerConnectionLogs,
  findCustomersForConnectionLookup,
  buildConnectionLogReport,
};
