const { query } = require("../config/db");
const { mapWithConcurrency } = require("../utils/mapWithConcurrency");
const {
  planOverdueTispAction,
  planOverdueAlignPush,
  evaluateOverdueAlignResult,
  todayInTimeZone,
  toCalendarDate,
  describeOverdueTispAction,
  overdueOutcomeFromResult,
  MAX_INVOICE_DUE_PUSHES,
} = require("../utils/overdueTispDueDate");
const { normalizeSubscriptionStatus } = require("../utils/subscriptionStatus");
const {
  planPaidInvoiceCoverage,
  settlementsForPaidCoverage,
  currentInvoiceIsSettled,
  describePaidCoverageAction,
  formatPaymentList,
  paidOutcomeFromResult,
} = require("../utils/paidInvoiceCoverage");

const PAID_LOOKBACK_DAYS = 400;
const SETTLED_BALANCE = 0.5;

/**
 * Active customers whose earliest unpaid invoice is already past due.
 * Draft and void invoices are not a reason to cut service.
 */
async function listOverdueInvoiceCustomers(today) {
  const rows = await query(
    `SELECT c.id,
            c.customer_number,
            c.customer_type,
            c.status AS account_status,
            c.subscription_status,
            ts.due_date AS tisp_due_date,
            zi.due_date AS invoice_due_date,
            zi.invoice_number,
            zi.invoice_id,
            zi.balance_due
     FROM customers c
     JOIN zoho_customer_invoices zi ON zi.customer_id = c.id
     JOIN (
       SELECT customer_id, MIN(due_date) AS due_date
       FROM zoho_customer_invoices
       WHERE balance_due > 0
         AND due_date IS NOT NULL
         AND due_date < ?
         AND LOWER(COALESCE(status, '')) NOT LIKE '%void%'
         AND LOWER(COALESCE(status, '')) NOT LIKE '%draft%'
       GROUP BY customer_id
     ) earliest
       ON earliest.customer_id = zi.customer_id
      AND earliest.due_date = zi.due_date
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     WHERE c.status = 'active'
       AND zi.balance_due > 0
       AND zi.due_date < ?
       AND LOWER(COALESCE(zi.status, '')) NOT LIKE '%void%'
       AND LOWER(COALESCE(zi.status, '')) NOT LIKE '%draft%'
     ORDER BY c.id, zi.invoice_id`,
    [today, today]
  );

  const byCustomer = new Map();
  for (const row of rows) {
    const id = Number(row.id);
    const existing = byCustomer.get(id);
    if (!existing) {
      byCustomer.set(id, row);
      continue;
    }
    const nextId = Number(row.invoice_id);
    const prevId = Number(existing.invoice_id);
    const nextWins =
      Number.isFinite(nextId) && Number.isFinite(prevId)
        ? nextId < prevId
        : String(row.invoice_id || "") < String(existing.invoice_id || "");
    if (nextWins) byCustomer.set(id, row);
  }
  return [...byCustomer.values()];
}

async function readLiveTispDueDate(customerNumber) {
  const { getTISPCustomer } = require("../controllers/tisp.controller");
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  const live = await getTISPCustomer(customerNumber);
  return integrationSnapshot.extractTispDueDate(live);
}

async function pushInvoiceDueDate(ctx, dueDate) {
  const { updateCustomerOnTisp } = require("../controllers/customers.controller");
  const { isTispAccountMissingError } = require("../controllers/tisp.controller");

  try {
    await updateCustomerOnTisp(ctx, {
      dueDate,
      skipCooldown: true,
      allowMissingAccountCreate: false,
      skipStatusRefresh: true,
    });
  } catch (err) {
    if (isTispAccountMissingError(err)) {
      return { ok: true, skipped: true, reason: "not_on_tisp" };
    }
    return { ok: false, error: err.message || "TISP due date update failed" };
  }

  let liveDue = null;
  try {
    liveDue = await readLiveTispDueDate(ctx.customer_number);
  } catch (err) {
    if (isTispAccountMissingError(err)) {
      return { ok: true, skipped: true, reason: "not_on_tisp" };
    }
    return {
      ok: false,
      error: err.message || "Could not confirm the TISP due date after update",
    };
  }

  return { ok: true, skipped: false, liveDue: toCalendarDate(liveDue) };
}

const OPEN_INVOICE_SQL = `
  LOWER(COALESCE(status, '')) NOT LIKE '%void%'
  AND LOWER(COALESCE(status, '')) NOT LIKE '%draft%'
  AND LOWER(COALESCE(status, '')) NOT LIKE '%cancel%'
`;

/**
 * Active C2B customers with recent paid invoices/payments who do not have an
 * overdue unpaid balance. A future open invoice (next period already issued)
 * must not block correcting TISP after a quarterly or yearly payment. Anyone
 * still overdue stays on the disconnect path. B2B houses are left out.
 */
async function listPaidInvoiceCustomers(today, customerId = null, options = {}) {
  const onlyId = Number(customerId);
  const idFilter = Number.isFinite(onlyId) && onlyId > 0 ? "AND c.id = ?" : "";
  const idParams = idFilter ? [onlyId] : [];
  const onlyDisconnected = options.onlyDisconnected === true;
  const disconnectedFilter = onlyDisconnected
    ? `AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%pause%'
       AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%cancel%'
       AND (
         LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%active%'
         OR ts.due_date IS NULL
         OR ts.due_date <= ?
       )`
    : "";
  const disconnectedParams = onlyDisconnected ? [today] : [];
  const customers = await query(
    `SELECT c.id,
            c.customer_number,
            c.customer_type,
            c.status AS account_status,
            c.subscription_status,
            c.payment_frequency,
            c.custom_period_days,
            c.package_price,
            c.last_payment_date,
            c.tv_count,
            c.decoder_fee_amount,
            c.decoder_fee_required,
            c.product_id,
            p.has_dstv,
            cat.code AS category_code,
            ts.due_date AS tisp_due_date
     FROM customers c
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     LEFT JOIN products p ON p.id = c.product_id
     LEFT JOIN package_plan_variants v ON v.id = p.plan_variant_id
     LEFT JOIN package_plans pl ON pl.id = v.plan_id
     LEFT JOIN package_categories cat ON cat.id = pl.category_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND NOT EXISTS (
         SELECT 1
         FROM zoho_customer_invoices overdue_inv
         WHERE overdue_inv.customer_id = c.id
           AND overdue_inv.balance_due > ?
           AND overdue_inv.due_date IS NOT NULL
           AND overdue_inv.due_date < ?
           AND ${OPEN_INVOICE_SQL.replace(/status/g, "overdue_inv.status")}
       )
       AND (
         EXISTS (
           SELECT 1
           FROM zoho_customer_invoices paid_inv
           WHERE paid_inv.customer_id = c.id
             AND paid_inv.balance_due <= ?
             AND paid_inv.invoice_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)
             AND ${OPEN_INVOICE_SQL.replace(/status/g, "paid_inv.status")}
         )
         OR EXISTS (
           SELECT 1
           FROM zoho_customer_payments paid
           WHERE paid.customer_id = c.id
             AND paid.amount > 0
             AND paid.payment_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)
         )
       )
       ${disconnectedFilter}
       ${idFilter}`,
    [SETTLED_BALANCE, today, SETTLED_BALANCE, today, today, ...disconnectedParams, ...idParams]
  );
  if (!customers.length) return [];

  const invoices = await query(
    `SELECT zi.customer_id,
            zi.invoice_id,
            zi.invoice_number,
            zi.invoice_date,
            zi.total,
            zi.balance_due,
            JSON_UNQUOTE(JSON_EXTRACT(zi.raw_json, '$.last_payment_date')) AS last_payment_date
     FROM zoho_customer_invoices zi
     JOIN customers c ON c.id = zi.customer_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND zi.invoice_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)
       AND ${OPEN_INVOICE_SQL.replace(/status/g, "zi.status")}`,
    [today]
  );
  const payments = await query(
    `SELECT zp.customer_id,
            zp.payment_id,
            zp.invoice_number,
            zp.payment_date,
            zp.amount,
            zp.reference_number
     FROM zoho_customer_payments zp
     JOIN customers c ON c.id = zp.customer_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND zp.amount > 0
       AND zp.payment_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)`,
    [today]
  );
  const prices = await query(
    `SELECT cur.id AS product_id,
            sib_v.payment_frequency AS frequency,
            sib.price AS price
     FROM products cur
     JOIN package_plan_variants cur_v ON cur_v.id = cur.plan_variant_id
     JOIN package_plan_variants sib_v ON sib_v.plan_id = cur_v.plan_id
     JOIN products sib ON sib.plan_variant_id = sib_v.id
       AND sib.building_id = cur.building_id
       AND sib.premise_type <=> cur.premise_type`
  );

  const invoicesByCustomer = new Map();
  for (const row of invoices) {
    const id = Number(row.customer_id);
    if (!invoicesByCustomer.has(id)) invoicesByCustomer.set(id, []);
    invoicesByCustomer.get(id).push({
      invoiceNumber: row.invoice_number || null,
      invoiceId: row.invoice_id || null,
      invoiceDate: row.invoice_date,
      total: row.total,
      balanceDue: row.balance_due,
      lastPaymentDate: row.last_payment_date || null,
    });
  }
  const paymentsByCustomer = new Map();
  for (const row of payments) {
    const id = Number(row.customer_id);
    if (!paymentsByCustomer.has(id)) paymentsByCustomer.set(id, []);
    paymentsByCustomer.get(id).push({
      paymentId: row.payment_id || null,
      invoiceNumber: row.invoice_number || null,
      paymentDate: row.payment_date,
      amount: row.amount,
      referenceNumber: row.reference_number || null,
    });
  }
  const pricesByProduct = new Map();
  for (const row of prices) {
    const id = Number(row.product_id);
    if (!pricesByProduct.has(id)) pricesByProduct.set(id, []);
    pricesByProduct.get(id).push({
      frequency: row.frequency,
      price: row.price,
    });
  }

  return customers.map((row) => ({
    ...row,
    invoices: invoicesByCustomer.get(Number(row.id)) || [],
    payments: paymentsByCustomer.get(Number(row.id)) || [],
    catalogPrices: pricesByProduct.get(Number(row.product_id)) || [],
  }));
}

const BILLING_STALE_MS = 30 * 60 * 1000;
const LIVE_ZOHO_REFRESH_CAP = 8;

/**
 * Active C2B customers whose service looks off: Suspended, or the TISP due
 * date is not after today. Paused and cancelled accounts are left out.
 */
async function listDisconnectedCustomers(today) {
  return query(
    `SELECT c.id,
            c.customer_number,
            c.subscription_status,
            ts.due_date AS tisp_due_date,
            MAX(zi.synced_at) AS billing_synced_at
     FROM customers c
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     LEFT JOIN zoho_customer_invoices zi ON zi.customer_id = c.id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%pause%'
       AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%cancel%'
       AND (
         LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%active%'
         OR ts.due_date IS NULL
         OR ts.due_date <= ?
       )
     GROUP BY c.id, c.customer_number, c.subscription_status, ts.due_date
     ORDER BY MAX(zi.synced_at) IS NULL DESC, MAX(zi.synced_at) ASC, c.id ASC`,
    [today]
  );
}

function billingSnapshotIsStale(syncedAt, now = Date.now()) {
  if (!syncedAt) return true;
  const at = new Date(syncedAt).getTime();
  if (!Number.isFinite(at)) return true;
  return now - at >= BILLING_STALE_MS;
}

async function refreshCustomerBillingFromZoho(customerId) {
  const id = Number(customerId);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, reason: "missing_customer" };
  }
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  const contactId = await integrationSnapshot.getStoredZohoContactId(id);
  if (!contactId) return { ok: false, reason: "no_zoho_contact" };

  const { canRunBackgroundBatch } = require("../lib/zohoApiBudget");
  if (!(await canRunBackgroundBatch(3))) {
    return { ok: false, reason: "zoho_budget" };
  }

  const {
    getInvoices_JS,
    getCustomerPayments_JS,
  } = require("../controllers/zoho.controller");
  const [invoices, payments] = await Promise.all([
    getInvoices_JS({
      customer_id: contactId,
      per_page: 50,
      throwOnError: true,
    }),
    getCustomerPayments_JS({
      customer_id: contactId,
      per_page: 50,
    }),
  ]);
  await integrationSnapshot.saveZohoBillingSnapshot(id, {
    contact: { contact_id: contactId },
    invoices: invoices || [],
    payments: payments || [],
  });
  try {
    const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");
    invalidateCustomerZoho(id);
  } catch {
    /* best-effort */
  }
  return { ok: true };
}

/**
 * Push the due date the payment covers. A future date is what keeps TISP
 * from cutting service. No customer email is sent.
 */
async function customerStillHasOverdueUnpaid(customerId, today) {
  const id = Number(customerId);
  const day = toCalendarDate(today) || todayInTimeZone();
  if (!Number.isFinite(id) || id <= 0 || !day) return false;
  const rows = await query(
    `SELECT 1 AS ok
     FROM zoho_customer_invoices
     WHERE customer_id = ?
       AND balance_due > 0
       AND due_date IS NOT NULL
       AND due_date < ?
       AND LOWER(COALESCE(status, '')) NOT LIKE '%void%'
       AND LOWER(COALESCE(status, '')) NOT LIKE '%draft%'
     LIMIT 1`,
    [id, day]
  );
  return rows.length > 0;
}

async function extendOneCustomer(row, plan) {
  const base = {
    customerId: Number(row.id),
    customerNumber: row.customer_number,
    invoiceNumber: plan.invoiceNumber,
    dueDate: plan.dueDate,
    frequency: plan.frequency,
    wasDisconnected: plan.wasDisconnected === true,
    payments: plan.payments || [],
    action: "extend",
  };

  // Hard stop: never push a future due date while Books still has overdue.
  if (await customerStillHasOverdueUnpaid(row.id, todayInTimeZone())) {
    return {
      ...base,
      ok: true,
      skipped: true,
      reason: "overdue_unpaid",
    };
  }

  const customerStore = require("./customerModuleStore");
  const ctx = await customerStore.getCustomerContext(row.id);
  if (!ctx) {
    return { ...base, ok: false, skipped: false, error: "Customer not found" };
  }

  const covers = (result) =>
    result.ok && !result.skipped && result.liveDue && result.liveDue >= plan.dueDate;

  let pushed = await pushInvoiceDueDate(ctx, plan.dueDate);
  if (pushed.ok && !pushed.skipped && !covers(pushed)) {
    const again = await pushInvoiceDueDate(ctx, plan.dueDate);
    if (again.ok || !pushed.ok) pushed = again;
  }
  if (!pushed.ok) {
    return { ...base, ok: false, skipped: false, error: pushed.error };
  }
  if (pushed.skipped) {
    return { ...base, ok: true, skipped: true, reason: pushed.reason || "not_on_tisp" };
  }
  if (!covers(pushed)) {
    return {
      ...base,
      ok: false,
      skipped: false,
      error: `TISP due date is still ${pushed.liveDue || "missing"} after the paid period was sent`,
    };
  }

  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  await customerStore.updateCustomerSubscriptionStatus(ctx.id, "Active");
  if (plan.wasDisconnected) {
    const reconnectNote = [
      "Reconnected after payment",
      plan.invoiceNumber ? `invoice ${plan.invoiceNumber}` : null,
      plan.payments?.length ? `payment ${formatPaymentList(plan.payments)}` : null,
      plan.dueDate ? `due ${plan.dueDate}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    await customerStore.recordCustomerReconnect(ctx.id, reconnectNote);
  }
  await integrationSnapshot.upsertTispSnapshot(ctx.id, {
    status: "Active",
    DueDate: plan.dueDate,
    dueDate: plan.dueDate,
    duedate: plan.dueDate,
  });
  await customerStore.updateCustomerTispSync(ctx.id, "synced", null);

  let oltNote = null;
  if (plan.wasDisconnected) {
    try {
      const oltEmsService = require("./oltEmsService");
      const olt = await oltEmsService.activateOnuForCustomer(ctx, {
        customerId: ctx.id,
        customerNumber: ctx.customer_number,
      });
      oltNote = olt.skipped
        ? null
        : olt.ok
          ? "OLT ONU activated"
          : olt.error || "OLT activate failed";
    } catch (err) {
      oltNote = err.message || "OLT activate failed";
    }
  }

  try {
    const { logActivity } = require("./activityLogStore");
    await logActivity({
      eventType: plan.wasDisconnected ? "customer_reconnected" : "tisp_due_date_extended",
      title: plan.wasDisconnected
        ? "Keep connected — paid invoice"
        : "TISP due date extended for paid invoice",
      message: [
        ctx.customer_number,
        plan.invoiceNumber ? `invoice ${plan.invoiceNumber}` : null,
        plan.payments?.length ? `payment ${formatPaymentList(plan.payments)}` : null,
        plan.frequency || null,
        `due ${plan.dueDate}`,
        pushed.liveDue && pushed.liveDue !== plan.dueDate ? `TISP confirmed ${pushed.liveDue}` : null,
        "customer was not emailed",
        oltNote,
      ]
        .filter(Boolean)
        .join(" · "),
      source: "worker",
      status: "success",
      customerRef: ctx.customer_number,
      metadata: {
        invoiceNumber: plan.invoiceNumber || null,
        payments: plan.payments || [],
        dueDate: plan.dueDate,
        liveDueDate: pushed.liveDue,
        frequency: plan.frequency || null,
        wasDisconnected: plan.wasDisconnected === true,
        customerEmailed: false,
      },
    });
  } catch (err) {
    console.warn(`paid invoice due date log failed for ${ctx.customer_number}:`, err.message);
  }

  return {
    ...base,
    ok: true,
    skipped: false,
    liveDueDate: pushed.liveDue,
  };
}

async function alignOneCustomer(row, today) {
  const invoiceDueDate = toCalendarDate(row.invoice_due_date);
  const plan = planOverdueTispAction({
    customerType: row.customer_type,
    accountStatus: row.account_status,
    subscriptionStatus: row.subscription_status,
    tispDueDate: row.tisp_due_date,
    invoiceDueDate,
    today,
  });

  const base = {
    customerId: Number(row.id),
    customerNumber: row.customer_number,
    invoiceNumber: row.invoice_number || null,
    invoiceDueDate: plan.dueDate,
    action: plan.action,
    reason: plan.reason,
  };

  if (plan.action !== "align") {
    return { ...base, ok: true, skipped: true };
  }

  const customerStore = require("./customerModuleStore");
  const ctx = await customerStore.getCustomerContext(row.id);
  if (!ctx) {
    return { ...base, ok: false, skipped: false, error: "Customer not found" };
  }

  let pushed = null;
  let invoiceAttempts = 0;
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");

  async function suspendLocallyForOverdue(snapshotDue, { tispError = null } = {}) {
    // Secondary: dashboard must not stay Active even if TISP DueDate push failed.
    // Primary cut is always pushing the Zoho invoice due date onto TISP.
    const note = [
      `Overdue invoice ${row.invoice_number || row.invoice_id} due ${plan.dueDate}`,
      tispError
        ? `TISP DueDate align to Zoho failed: ${tispError}`
        : "TISP DueDate set to Zoho invoice due date",
    ].join(". ");
    try {
      await customerStore.disconnectCustomer(ctx.id, note);
    } catch (err) {
      if (!/not active|cancelled/i.test(err.message || "")) {
        await customerStore.updateCustomerSubscriptionStatus(ctx.id, "Suspended");
      }
    }
    await integrationSnapshot.upsertTispSnapshot(ctx.id, {
      status: "Suspended",
      DueDate: snapshotDue,
      dueDate: snapshotDue,
      duedate: snapshotDue,
    });
    await customerStore.updateCustomerTispSync(
      ctx.id,
      tispError ? "failed" : "synced",
      tispError
    );
  }

  // Always push Zoho invoice due date to TISP until live DueDate matches it.
  for (let step = 0; step < MAX_INVOICE_DUE_PUSHES; step += 1) {
    const next = planOverdueAlignPush({
      invoiceDueDate: plan.dueDate,
      today,
      invoiceAttempts,
      liveDue: pushed?.ok && !pushed.skipped ? pushed.liveDue : null,
    });
    if (next.action === "done") break;
    if (next.action !== "push" || !next.dueDate) break;

    pushed = await pushInvoiceDueDate(ctx, next.dueDate);
    invoiceAttempts += 1;

    if (pushed.skipped) break;
    if (!pushed.ok) continue;
    if (toCalendarDate(pushed.liveDue) === toCalendarDate(plan.dueDate)) break;
  }

  if (!pushed) {
    await suspendLocallyForOverdue(plan.dueDate || today, {
      tispError: "TISP due date update was not attempted",
    });
    return {
      ...base,
      ok: false,
      skipped: false,
      wasConnected: plan.wasConnected,
      locallySuspended: true,
      error: "TISP due date update was not attempted",
    };
  }
  if (pushed.skipped) {
    await suspendLocallyForOverdue(plan.dueDate || today, {
      tispError: pushed.reason || "not_on_tisp",
    });
    return {
      ...base,
      ok: true,
      skipped: true,
      reason: pushed.reason || "not_on_tisp",
      locallySuspended: true,
    };
  }
  if (!pushed.ok) {
    await suspendLocallyForOverdue(plan.dueDate || today, {
      tispError: pushed.error || "TISP due date update failed",
    });
    return {
      ...base,
      ok: false,
      skipped: false,
      wasConnected: plan.wasConnected,
      locallySuspended: true,
      error: pushed.error,
    };
  }

  const evaluated = evaluateOverdueAlignResult({
    liveDue: pushed.liveDue,
    today,
    invoiceDueDate: plan.dueDate,
  });
  if (!evaluated.ok) {
    await suspendLocallyForOverdue(plan.dueDate || today, {
      tispError: evaluated.error,
    });
    return {
      ...base,
      ok: false,
      skipped: false,
      wasConnected: true,
      locallySuspended: true,
      error: evaluated.error,
    };
  }

  const liveDue = evaluated.liveDue;
  base.liveDueDate = liveDue;

  const localStatus = "Suspended";
  await suspendLocallyForOverdue(evaluated.snapshotDue || plan.dueDate);

  let oltNote = null;
  try {
    const oltEmsService = require("./oltEmsService");
    const olt = await oltEmsService.deactivateOnuForCustomer(ctx, {
      customerId: ctx.id,
      customerNumber: ctx.customer_number,
    });
    oltNote = olt.skipped
      ? null
      : olt.ok
        ? "OLT ONU deactivated"
        : olt.error || "OLT deactivate failed";
  } catch (err) {
    oltNote = err.message || "OLT deactivate failed";
  }

  // Suspended on TISP/Books must also cut Startlyx (same as HTTP disconnect).
  let iptvNote = null;
  if (localStatus === "Suspended") {
    try {
      const { stopIptvForCustomer } = require("../controllers/customers.controller");
      const iptv = await stopIptvForCustomer(ctx);
      iptvNote = iptv.skipped
        ? null
        : iptv.ok
          ? "IPTV disconnected on media server"
          : iptv.error || "IPTV disconnect failed";
    } catch (err) {
      iptvNote = err.message || "IPTV disconnect failed";
    }
  }

  try {
    const { logActivity } = require("./activityLogStore");
    await logActivity({
      eventType: plan.wasConnected ? "customer_disconnected" : "tisp_due_date_aligned",
      title: plan.wasConnected
        ? "Suspend on TISP — overdue invoice"
        : "TISP due date set to overdue invoice",
      message: [
        ctx.customer_number,
        row.invoice_number ? `invoice ${row.invoice_number}` : null,
        `Zoho invoice due ${plan.dueDate}`,
        liveDue ? `TISP DueDate confirmed ${liveDue}` : null,
        oltNote,
        iptvNote,
      ]
        .filter(Boolean)
        .join(" · "),
      source: "worker",
      status: "success",
      customerRef: ctx.customer_number,
      metadata: {
        invoiceId: row.invoice_id || null,
        invoiceNumber: row.invoice_number || null,
        invoiceDueDate: plan.dueDate,
        liveDueDate: liveDue,
        wasConnected: plan.wasConnected,
        iptv: iptvNote || null,
      },
    });
  } catch (err) {
    console.warn(`overdue TISP activity log failed for ${ctx.customer_number}:`, err.message);
  }

  return {
    ...base,
    ok: true,
    skipped: false,
    wasConnected: plan.wasConnected,
    liveDueDate: liveDue,
  };
}

async function emailOverdueSummary({ today, outcomes }) {
  const disconnected = outcomes.filter((row) => row.kind === "disconnected");
  const extended = outcomes.filter((row) => row.kind === "extended");
  const failed = outcomes.filter((row) => row.kind === "failed");
  const noted = outcomes.filter((row) => row.kind === "b2b");
  if (!disconnected.length && !extended.length && !failed.length && !noted.length) {
    return { sent: false, reason: "empty" };
  }

  const { overdueNoticeFingerprint } = require("../utils/dailyJobRun");
  const { claimDailyNotice, releaseDailyNotice } = require("./dailyJobGuard");
  const fingerprint = overdueNoticeFingerprint(outcomes);
  const claim = await claimDailyNotice(today, fingerprint);
  if (!claim || claim.claimed !== true) {
    if (claim?.reason !== "already_sent") {
      console.warn("overdue TISP notice not sent:", claim?.reason || "not_claimed");
    }
    return { sent: false, reason: claim?.reason || "not_claimed" };
  }

  const {
    sendInternalNotice,
    buildNoticeTable,
    DIGITAL_MARKETING_NOTICE_EMAIL,
  } = require("./internalNoticeEmail");
  const toRow = (row) => ({
    customerNumber: row.customerNumber,
    invoiceNumber: row.invoiceNumber,
    payment: row.payment || "",
    dueDate: row.invoiceDueDate,
    detail: row.detail,
  });
  const html = [
    `<p>Invoice check for ${today}. Customers were not emailed. This note goes to IT and digital marketing.</p>`,
    `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0e4858;">Disconnected</p>`,
    buildNoticeTable(disconnected.map(toRow)),
    `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0e4858;">Due date extended, kept connected</p>`,
    buildNoticeTable(extended.map(toRow)),
    `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0e4858;">Not updated</p>`,
    buildNoticeTable(failed.map(toRow)),
    `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0e4858;">B2B noted, not changed</p>`,
    buildNoticeTable(noted.map(toRow)),
  ].join("");

  try {
    await sendInternalNotice({
      subject: `Paid and overdue invoices on TISP — ${today}`,
      html,
      ccAddresses: [DIGITAL_MARKETING_NOTICE_EMAIL],
    });
  } catch (err) {
    try {
      await releaseDailyNotice(today, fingerprint);
    } catch (releaseErr) {
      console.warn("overdue TISP notice claim could not be released:", releaseErr.message);
    }
    throw err;
  }
  return { sent: true };
}

async function enforceOverdueInvoicesOnTisp({ today = todayInTimeZone() } = {}) {
  const jobSettings = await require("./jobSettingsStore").getOverdueTispJobSettings();
  const day = toCalendarDate(today) || todayInTimeZone(jobSettings.timezone);
  const rows = await listOverdueInvoiceCustomers(day);
  const results = await mapWithConcurrency(rows, jobSettings.concurrency, (row) =>
    alignOneCustomer(row, day).catch((err) => ({
      customerId: Number(row.id),
      customerNumber: row.customer_number,
      ok: false,
      skipped: false,
      error: err.message || "Overdue TISP enforcement failed",
    }))
  );

  const aligned = results.filter((row) => row.ok && !row.skipped);
  const skipped = results.filter((row) => row.ok && row.skipped);
  const overdueFailed = results.filter((row) => !row.ok);
  const disconnected = aligned.filter((row) => row.wasConnected);
  const lines = results.map((row) => describeOverdueTispAction(row));
  if (!results.length) {
    lines.push("No customer has an overdue invoice. Nobody was disconnected.");
  }

  const { extraTvAmount, resolveDstvOneTimeFee } = require("../utils/zohoInvoiceLineItems");
  const paidCustomers = await listPaidInvoiceCustomers(day);
  // Anyone with an overdue unpaid invoice must stay cut — never re-extend them
  // from an older package payment in the same daily run.
  const overdueIds = new Set(rows.map((row) => Number(row.id)));
  const paidPlans = paidCustomers.map((row) => ({
    row,
    plan: planPaidInvoiceCoverage({
      customerType: row.customer_type,
      accountStatus: row.account_status,
      subscriptionStatus: row.subscription_status,
      tispDueDate: row.tisp_due_date,
      packagePrice: row.package_price,
      paymentFrequency: row.payment_frequency,
      customPeriodDays: row.custom_period_days,
      catalogPrices: row.catalogPrices,
      extraTv: extraTvAmount({
        tv_count: row.tv_count,
        tvCount: row.tv_count,
        category_code: row.category_code,
        has_dstv: row.has_dstv,
        hasDstv: row.has_dstv,
      }),
      decoder: Number(row.decoder_fee_required) ? resolveDstvOneTimeFee(row) : 0,
      currentInvoiceSettled: currentInvoiceIsSettled(row.invoices),
      hasOverdueUnpaid: overdueIds.has(Number(row.id)),
      settlements: settlementsForPaidCoverage({
        invoices: row.invoices,
        payments: row.payments,
        lastPaymentDate: row.last_payment_date,
      }),
      today: day,
    }),
  }));
  const toExtend = paidPlans.filter(
    (item) =>
      item.plan.action === "extend" && !overdueIds.has(Number(item.row.id))
  );
  const paidResults = await mapWithConcurrency(toExtend, jobSettings.concurrency, (item) =>
    extendOneCustomer(item.row, item.plan).catch((err) => ({
      customerId: Number(item.row.id),
      customerNumber: item.row.customer_number,
      invoiceNumber: item.plan.invoiceNumber,
      dueDate: item.plan.dueDate,
      frequency: item.plan.frequency,
      wasDisconnected: item.plan.wasDisconnected === true,
      payments: item.plan.payments || [],
      ok: false,
      skipped: false,
      error: err.message || "Paid invoice due date update failed",
    }))
  );
  const extended = paidResults.filter((row) => row.ok && !row.skipped);
  const paidFailed = paidResults.filter((row) => !row.ok);
  const paidLines = paidResults
    .filter((row) => !row.skipped)
    .map((row) => describePaidCoverageAction(row));
  if (!paidLines.length) {
    lines.push("No current invoice had a payment that needed a longer due date.");
  } else {
    lines.push(...paidLines);
  }

  const failed = [...overdueFailed, ...paidFailed];
  const outcomes = [
    ...results.map((row) => overdueOutcomeFromResult(row)),
    ...paidResults.filter((row) => !row.skipped).map((row) => paidOutcomeFromResult(row)),
  ];
  try {
    await emailOverdueSummary({ today: day, outcomes });
  } catch (err) {
    console.warn("overdue TISP notice to IT failed:", err.message);
  }

  return {
    ok: failed.length === 0,
    today: day,
    scanned: rows.length + paidCustomers.length,
    aligned: aligned.length,
    disconnected: disconnected.length,
    extended: extended.length,
    reconnected: extended.filter((row) => row.wasDisconnected).length,
    paidChecked: paidCustomers.length,
    skipped: skipped.length,
    failed: failed.length,
    overdueFailed: overdueFailed.length,
    paidFailed: paidFailed.length,
    lines: lines.slice(0, 200),
    linesOmitted: Math.max(0, lines.length - 200),
    outcomes: outcomes.slice(0, 1000),
    outcomesOmitted: Math.max(0, outcomes.length - 1000),
    failures: failed.slice(0, 20).map((row) => ({
      customerNumber: row.customerNumber,
      error: row.error,
    })),
  };
}

/**
 * When TISP is already on the overdue due date, still force Suspended locally
 * if the dashboard still shows Active. Zoho overdue must never leave Active.
 */
function needsLocalSuspendForOverdueSkip({
  reason,
  subscriptionStatus,
  accountStatus,
} = {}) {
  if (String(reason || "") !== "already_aligned") return false;
  const sub = String(subscriptionStatus || "").toLowerCase();
  const account = String(accountStatus || "active").toLowerCase();
  if (account === "cancelled") return false;
  if (sub.includes("suspend") || sub.includes("cancel")) return false;
  return sub.includes("active") || !sub;
}

/**
 * Immediate fix for a single customer when Books already shows an overdue
 * unpaid invoice but TISP is still connected. Used by customer refresh so
 * operators (and Suraj-style cases) are fixed without waiting for 06:15.
 */
async function alignCustomerFromLiveBilling({
  customerId,
  customer,
  invoices = [],
  tispDueDate = null,
  today = todayInTimeZone(),
} = {}) {
  const id = Number(customerId);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, skipped: true, reason: "missing_customer" };
  }

  const { isOverdueZohoInvoice } = require("../utils/zohoInvoiceStatus");
  const { isB2BCustomer } = require("../utils/b2bBilling");
  if (isB2BCustomer(customer)) {
    return { ok: true, skipped: true, reason: "b2b" };
  }

  const overdue = (invoices || [])
    .filter(isOverdueZohoInvoice)
    .map((inv) => ({
      invoiceNumber: inv.invoiceNumber || inv.invoice_number || null,
      invoiceId: inv.id || inv.invoice_id || null,
      dueDate: toCalendarDate(inv.dueDate || inv.due_date),
      balanceDue: Number(inv.balanceDue ?? inv.balance_due ?? inv.balance) || 0,
    }))
    .filter((inv) => inv.dueDate)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

  if (!overdue.length) {
    return { ok: true, skipped: true, reason: "no_overdue" };
  }

  const earliest = overdue[0];
  const row = {
    id,
    customer_number:
      customer?.customerNumber || customer?.customer_number || null,
    customer_type: customer?.customerType || customer?.customer_type || null,
    account_status: customer?.status || "active",
    subscription_status:
      customer?.subscriptionStatus || customer?.subscription_status || null,
    tisp_due_date: tispDueDate,
    invoice_due_date: earliest.dueDate,
    invoice_number: earliest.invoiceNumber,
    invoice_id: earliest.invoiceId,
  };

  const plan = planOverdueTispAction({
    customerType: row.customer_type,
    accountStatus: row.account_status,
    subscriptionStatus: row.subscription_status,
    tispDueDate: row.tisp_due_date,
    invoiceDueDate: row.invoice_due_date,
    today,
  });
  if (plan.action !== "align") {
    // TISP may already carry the overdue due date while the dashboard still
    // shows Active — never leave that local Active with Zoho overdue.
    if (
      needsLocalSuspendForOverdueSkip({
        reason: plan.reason,
        subscriptionStatus:
          customer?.subscriptionStatus || customer?.subscription_status,
        accountStatus: customer?.status,
      })
    ) {
      try {
        const customerStore = require("./customerModuleStore");
        const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
        const note = `Overdue invoice ${earliest.invoiceNumber || earliest.invoiceId} due ${earliest.dueDate}. TISP already aligned; local status forced Suspended.`;
        try {
          await customerStore.disconnectCustomer(id, note);
        } catch (err) {
          if (!/not active|cancelled/i.test(err.message || "")) {
            await customerStore.updateCustomerSubscriptionStatus(id, "Suspended");
          }
        }
        await integrationSnapshot.upsertTispSnapshot(id, {
          status: "Suspended",
          DueDate: earliest.dueDate,
          dueDate: earliest.dueDate,
          duedate: earliest.dueDate,
        });
        return {
          ok: true,
          skipped: true,
          reason: "already_aligned",
          invoiceDueDate: earliest.dueDate,
          locallySuspended: true,
        };
      } catch (err) {
        return {
          ok: false,
          skipped: false,
          reason: "already_aligned",
          invoiceDueDate: earliest.dueDate,
          error: err.message || "local suspend failed",
        };
      }
    }
    return {
      ok: true,
      skipped: true,
      reason: plan.reason || "no_align",
      invoiceDueDate: earliest.dueDate,
    };
  }

  return alignOneCustomer(row, today);
}

function paidCoveragePlanForRow(row, { today, tispDueDate, hasOverdueUnpaid }) {
  const { extraTvAmount, resolveDstvOneTimeFee } = require("../utils/zohoInvoiceLineItems");
  return planPaidInvoiceCoverage({
    customerType: row.customer_type,
    accountStatus: row.account_status,
    subscriptionStatus: row.subscription_status,
    tispDueDate: tispDueDate || row.tisp_due_date,
    packagePrice: row.package_price,
    paymentFrequency: row.payment_frequency,
    customPeriodDays: row.custom_period_days,
    catalogPrices: row.catalogPrices,
    extraTv: extraTvAmount({
      tv_count: row.tv_count,
      tvCount: row.tv_count,
      category_code: row.category_code,
      has_dstv: row.has_dstv,
      hasDstv: row.has_dstv,
    }),
    decoder: Number(row.decoder_fee_required) ? resolveDstvOneTimeFee(row) : 0,
    currentInvoiceSettled: currentInvoiceIsSettled(row.invoices),
    hasOverdueUnpaid: hasOverdueUnpaid === true,
    settlements: settlementsForPaidCoverage({
      invoices: row.invoices,
      payments: row.payments,
      lastPaymentDate: row.last_payment_date,
    }),
    today,
  });
}

/**
 * After a payment, move TISP to the end of the period that payment bought.
 * SetISPPayment leaves the old expiry in place when the customer pays before
 * that date, so this has to run for every customer, not only expired accounts.
 */
async function extendPaidCoverageForCustomerNumber(customerNumber, { today } = {}) {
  const day = toCalendarDate(today) || todayInTimeZone();
  const customerStore = require("./customerModuleStore");
  const raw = String(customerNumber || "").trim();
  if (!raw) return { ok: true, skipped: true, reason: "missing_customer" };

  let customer = await customerStore.findCustomerByNumber(raw.toUpperCase());
  if (!customer?.id) {
    customer = await customerStore.resolveCustomerByPaybillRef(raw);
  }
  if (!customer?.id) {
    return { ok: true, skipped: true, reason: "customer_not_found" };
  }

  if (await customerStillHasOverdueUnpaid(customer.id, day)) {
    return {
      ok: true,
      skipped: true,
      reason: "overdue_unpaid",
      customerNumber: customer.customerNumber || raw,
    };
  }

  const rows = await listPaidInvoiceCustomers(day, customer.id);
  const row = rows[0];
  if (!row) {
    return {
      ok: true,
      skipped: true,
      reason: "not_eligible",
      customerNumber: customer.customerNumber || raw,
    };
  }

  let tispDueDate = row.tisp_due_date;
  try {
    const liveDue = await readLiveTispDueDate(row.customer_number);
    if (liveDue) tispDueDate = liveDue;
  } catch (err) {
    console.warn(
      `Live TISP due date unavailable for ${row.customer_number}:`,
      err.message
    );
  }

  const plan = paidCoveragePlanForRow(row, {
    today: day,
    tispDueDate,
    hasOverdueUnpaid: false,
  });
  if (plan.action !== "extend") {
    return {
      ok: true,
      skipped: true,
      reason: plan.reason || "no_extend",
      customerNumber: row.customer_number,
      dueDate: plan.dueDate || tispDueDate || null,
    };
  }

  return extendOneCustomer(row, plan);
}

async function extendPaidCoverageAfterPayment(customerNumber) {
  try {
    const result = await extendPaidCoverageForCustomerNumber(customerNumber);
    if (result?.ok && !result?.skipped) {
      console.log("TISP due date extended after payment:", {
        customerNumber,
        dueDate: result.dueDate,
        invoiceNumber: result.invoiceNumber || null,
      });
    }
    return result;
  } catch (err) {
    console.warn(
      "TISP due date extend after payment failed:",
      customerNumber,
      err.message
    );
    return { ok: false, skipped: false, error: err.message };
  }
}

/** Restore suspended customers whose current invoice is paid and still covers today. */
async function restorePaidSuspendedCustomers({ today } = {}) {
  const day = toCalendarDate(today) || todayInTimeZone();
  const jobSettings = await require("./jobSettingsStore").getOverdueTispJobSettings();
  const disconnected = await listDisconnectedCustomers(day);
  let liveRefreshes = 0;
  const results = await mapWithConcurrency(
    disconnected,
    jobSettings.concurrency,
    async (row) => {
      try {
        if (
          liveRefreshes < LIVE_ZOHO_REFRESH_CAP &&
          billingSnapshotIsStale(row.billing_synced_at)
        ) {
          liveRefreshes += 1;
          try {
            await refreshCustomerBillingFromZoho(row.id);
          } catch (err) {
            console.warn(
              `Zoho refresh before paid restore failed for ${row.customer_number}:`,
              err.message
            );
          }
        }
        return await extendPaidCoverageForCustomerNumber(row.customer_number, {
          today: day,
        });
      } catch (err) {
        return {
          ok: false,
          skipped: false,
          customerNumber: row.customer_number,
          error: err.message || "Paid customer restore failed",
        };
      }
    }
  );
  const restored = results.filter((row) => row.ok && !row.skipped);
  const failed = results.filter((row) => !row.ok);
  return {
    ok: failed.length === 0,
    today: day,
    checked: results.length,
    restored: restored.length,
    liveRefreshes,
    skipped: results.filter((row) => row.ok && row.skipped).length,
    failed: failed.length,
    lines: restored.map((row) =>
      describePaidCoverageAction({
        ...row,
        wasDisconnected: true,
      })
    ),
    failures: failed.slice(0, 20).map((row) => ({
      customerNumber: row.customerNumber,
      error: row.error,
    })),
  };
}

/** Extend every active customer whose paid invoice covers more than the live TISP date. */
async function extendPaidCoverageForAllCustomers({ today } = {}) {
  const day = toCalendarDate(today) || todayInTimeZone();
  const jobSettings = await require("./jobSettingsStore").getOverdueTispJobSettings();
  const paidCustomers = await listPaidInvoiceCustomers(day);
  const results = await mapWithConcurrency(
    paidCustomers,
    jobSettings.concurrency,
    (row) =>
      extendPaidCoverageForCustomerNumber(row.customer_number, { today: day }).catch(
        (err) => ({
          ok: false,
          skipped: false,
          customerNumber: row.customer_number,
          error: err.message || "Paid coverage extend failed",
        })
      )
  );
  return {
    checked: results.length,
    extended: results.filter((row) => row.ok && !row.skipped).length,
    skipped: results.filter((row) => row.ok && row.skipped).length,
    failed: results.filter((row) => !row.ok).length,
    results,
  };
}

module.exports = {
  listOverdueInvoiceCustomers,
  listPaidInvoiceCustomers,
  listDisconnectedCustomers,
  billingSnapshotIsStale,
  refreshCustomerBillingFromZoho,
  alignOneCustomer,
  alignCustomerFromLiveBilling,
  needsLocalSuspendForOverdueSkip,
  extendOneCustomer,
  extendPaidCoverageForCustomerNumber,
  extendPaidCoverageAfterPayment,
  extendPaidCoverageForAllCustomers,
  restorePaidSuspendedCustomers,
  enforceOverdueInvoicesOnTisp,
};
