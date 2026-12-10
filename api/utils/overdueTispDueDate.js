const moment = require("moment-timezone");
const { DEFAULT_TZ } = require("./billingPeriod");
const { isB2BCustomer } = require("./b2bBilling");

/**
 * A customer with an overdue Zoho invoice must carry that invoice's due date
 * on TISP. TISP keeps service on while DueDate is after today, so a past
 * invoice due date is what cuts the connection.
 */

function toCalendarDate(value, timeZone = DEFAULT_TZ) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);

  const parsed = moment.tz(
    text,
    [
      "DD MMM YYYY hh:mm A",
      "DD MMM YYYY h:mm A",
      "D MMM YYYY hh:mm A",
      "D MMM YYYY h:mm A",
      "DD MMM YYYY",
      "D MMM YYYY",
      "DD-MMM-YYYY",
      "D-MMM-YYYY",
    ],
    true,
    timeZone
  );
  if (parsed.isValid()) return parsed.format("YYYY-MM-DD");
  return null;
}

function todayInTimeZone(timeZone = DEFAULT_TZ) {
  return moment.tz(timeZone).format("YYYY-MM-DD");
}

function isPausedSubscription(status) {
  return String(status || "").trim().toLowerCase().includes("pause");
}

/**
 * Connected on TISP means the stored due date is still after today.
 * A missing due date is treated as connected so an overdue invoice cannot
 * be ignored. Due date equal to today is already the stop date used by
 * disconnect and pause.
 */
function isConnectedOnTisp(tispDueDate, today) {
  const due = toCalendarDate(tispDueDate);
  const day = toCalendarDate(today);
  if (!day) return false;
  if (!due) return true;
  return due > day;
}

/**
 * Decide whether this customer's TISP due date must be moved to the
 * overdue invoice due date.
 */
function planOverdueTispAction({
  customerType,
  accountStatus,
  subscriptionStatus,
  tispDueDate,
  invoiceDueDate,
  today,
} = {}) {
  const day = toCalendarDate(today);
  const invoiceDue = toCalendarDate(invoiceDueDate);
  if (isB2BCustomer({ customerType })) {
    return { action: "skip", reason: "b2b", dueDate: invoiceDue, wasConnected: false };
  }
  const cancelled =
    String(accountStatus || "").trim().toLowerCase() === "cancelled" ||
    String(subscriptionStatus || "").trim().toLowerCase().includes("cancel");

  if (cancelled) {
    return { action: "skip", reason: "cancelled", dueDate: invoiceDue, wasConnected: false };
  }
  if (!invoiceDue || !day) {
    return {
      action: "skip",
      reason: "no_invoice_due_date",
      dueDate: null,
      wasConnected: false,
    };
  }
  if (invoiceDue >= day) {
    return { action: "skip", reason: "not_overdue", dueDate: invoiceDue, wasConnected: false };
  }

  const wasConnected = isConnectedOnTisp(tispDueDate, day);
  const tispDue = toCalendarDate(tispDueDate);

  if (tispDue === invoiceDue) {
    return {
      action: "skip",
      reason: "already_aligned",
      dueDate: invoiceDue,
      wasConnected: false,
    };
  }

  if (isPausedSubscription(subscriptionStatus) && !wasConnected) {
    return {
      action: "skip",
      reason: "paused_already_off",
      dueDate: invoiceDue,
      wasConnected: false,
    };
  }

  return {
    action: "align",
    reason: "overdue_invoice",
    dueDate: invoiceDue,
    wasConnected,
  };
}

/**
 * Which DueDate to push next while cutting an overdue customer on TISP.
 *
 * Zoho invoice due date is the source of truth — that is the only date
 * pushed to TISP. A past Zoho due date is what cuts service (TISP stays
 * on only while DueDate is after today). Local Suspended is not a
 * substitute for aligning TISP to the Zoho due date.
 */
const MAX_INVOICE_DUE_PUSHES = 5;

function planOverdueAlignPush({
  invoiceDueDate,
  today,
  invoiceAttempts = 0,
  liveDue = null,
} = {}) {
  const invoiceDue = toCalendarDate(invoiceDueDate);
  const day = toCalendarDate(today);
  if (!invoiceDue || !day) {
    return { action: "abort", reason: "missing_dates", dueDate: null };
  }

  const invoiceTries = Number(invoiceAttempts) || 0;
  const confirmed = toCalendarDate(liveDue);

  // Done only when live TISP DueDate matches the Zoho invoice due date.
  if (confirmed && confirmed === invoiceDue) {
    return {
      action: "done",
      reason: "aligned",
      dueDate: invoiceDue,
      liveDue: confirmed,
    };
  }

  if (invoiceTries < MAX_INVOICE_DUE_PUSHES) {
    return {
      action: "push",
      reason: invoiceTries === 0 ? "invoice_due" : "retry_invoice_due",
      dueDate: invoiceDue,
    };
  }

  return {
    action: "abort",
    reason: confirmed && isConnectedOnTisp(confirmed, day)
      ? "still_connected"
      : "not_aligned",
    dueDate: invoiceDue,
    liveDue: confirmed,
  };
}

/**
 * Final gate: TISP must carry the Zoho invoice due date (source of truth).
 * That past due date is what cuts service on TISP.
 */
function evaluateOverdueAlignResult({ liveDue, today, invoiceDueDate } = {}) {
  const day = toCalendarDate(today);
  const confirmed = toCalendarDate(liveDue);
  const invoiceDue = toCalendarDate(invoiceDueDate);
  if (!invoiceDue) {
    return {
      ok: false,
      error: "Missing Zoho invoice due date — nothing to push to TISP",
    };
  }
  if (!confirmed) {
    return {
      ok: false,
      error: "Could not confirm the TISP due date after the Zoho invoice due date was sent",
    };
  }
  if (confirmed !== invoiceDue) {
    if (isConnectedOnTisp(confirmed, day)) {
      return {
        ok: false,
        error: `TISP due date is still ${confirmed} after Zoho invoice due ${invoiceDue} was sent`,
      };
    }
    return {
      ok: false,
      error: `TISP due date is ${confirmed}, expected Zoho invoice due ${invoiceDue}`,
    };
  }
  return {
    ok: true,
    liveDue: confirmed,
    snapshotDue: invoiceDue,
  };
}

function overdueOutcomeKind(row = {}) {
  if (!row.ok) return "failed";
  if (row.skipped) {
    if (row.reason === "already_aligned") return "already_aligned";
    if (row.reason === "b2b") return "b2b";
    if (row.reason === "not_on_tisp") return "not_on_tisp";
    if (row.reason === "paused_already_off") return "paused";
    if (row.reason === "cancelled") return "cancelled";
    return "skipped";
  }
  if (row.wasConnected) return "disconnected";
  return "updated";
}

function overdueOutcomeDetail(row = {}, kind) {
  if (kind === "failed") return row.error || "TISP was not updated";
  if (kind === "already_aligned") return "Invoice due date is already the TISP due date";
  if (kind === "b2b") return "B2B is noted only. TISP was not changed.";
  if (kind === "disconnected") {
    return "Was still connected. TISP due date was set to the invoice due date.";
  }
  if (kind === "updated") return "TISP due date was set to the invoice due date.";
  if (kind === "not_on_tisp") return "Not on TISP";
  if (kind === "paused") return "Paused and already disconnected";
  if (kind === "cancelled") return "Cancelled, left unchanged";
  return row.reason ? `No change (${row.reason})` : "No change";
}

function overdueOutcomeFromResult(row = {}) {
  const kind = overdueOutcomeKind(row);
  return {
    customerId: row.customerId ? Number(row.customerId) : null,
    customerNumber: row.customerNumber || null,
    invoiceNumber: row.invoiceNumber || null,
    invoiceDueDate: row.invoiceDueDate || null,
    kind,
    needsAction: kind === "failed",
    detail: overdueOutcomeDetail(row, kind),
  };
}

/**
 * Older runs stored a sentence per customer. Split that sentence so the
 * settings page can filter and export it.
 */
function parseOverdueTispLine(line) {
  const text = String(line || "").trim();
  const splitAt = text.indexOf(": ");
  if (splitAt <= 0) {
    return {
      customerId: null,
      customerNumber: null,
      invoiceNumber: null,
      invoiceDueDate: null,
      kind: "note",
      needsAction: false,
      detail: text,
    };
  }

  const customerNumber = text.slice(0, splitAt).trim();
  const rest = text.slice(splitAt + 2).trim();
  const invoice = rest.match(/invoice\s+(\S+?)\s+due\s+(\d{4}-\d{2}-\d{2})/i);
  const dueOnly = rest.match(/due date set to\s+(\d{4}-\d{2}-\d{2})/i);
  const extendedDue = rest.match(/due date extended to\s+(\d{4}-\d{2}-\d{2})/i);
  const fromInvoice = rest.match(/from invoice\s+(\S+)/i);
  let kind = "skipped";
  if (/TISP was not updated/i.test(rest)) kind = "failed";
  else if (/due date extended to/i.test(rest)) kind = "extended";
  else if (/already the TISP due date/i.test(rest)) kind = "already_aligned";
  else if (/B2B, noted only/i.test(rest)) kind = "b2b";
  else if (/^disconnected\./i.test(rest)) kind = "disconnected";
  else if (/TISP due date set to/i.test(rest)) kind = "updated";
  else if (/not on TISP/i.test(rest)) kind = "not_on_tisp";
  else if (/paused and already disconnected/i.test(rest)) kind = "paused";
  else if (/cancelled, left unchanged/i.test(rest)) kind = "cancelled";

  const error = rest.match(/\(([^)]+)\)\s*$/);
  const detail = kind === "failed" ? (error ? error[1] : rest) : rest;
  return {
    customerId: null,
    customerNumber: customerNumber || null,
    invoiceNumber: invoice ? invoice[1] : fromInvoice ? fromInvoice[1].replace(/[.,]$/, "") : null,
    invoiceDueDate: invoice ? invoice[2] : extendedDue ? extendedDue[1] : dueOnly ? dueOnly[1] : null,
    kind,
    needsAction: kind === "failed",
    detail,
  };
}

function describeOverdueTispAction(row = {}) {
  const who = row.customerNumber || "Customer";
  const invoice = row.invoiceNumber ? `invoice ${row.invoiceNumber}` : "the overdue invoice";
  const due = row.invoiceDueDate || row.dueDate || "the invoice due date";
  if (!row.ok) {
    return `${who}: TISP was not updated${row.error ? ` (${row.error})` : ""}`;
  }
  if (row.skipped) {
    if (row.reason === "already_aligned") {
      return `${who}: ${invoice} due ${due} is already the TISP due date`;
    }
    if (row.reason === "b2b") {
      return `${who}: B2B, noted only. ${invoice} due ${due} was not applied to TISP`;
    }
    if (row.reason === "not_on_tisp") return `${who}: not on TISP, so nothing was changed`;
    if (row.reason === "paused_already_off") {
      return `${who}: paused and already disconnected`;
    }
    if (row.reason === "cancelled") return `${who}: cancelled, left unchanged`;
    return `${who}: no change${row.reason ? ` (${row.reason})` : ""}`;
  }
  if (row.wasConnected) {
    return `${who}: disconnected. TISP due date set to ${due} from ${invoice}`;
  }
  return `${who}: TISP due date set to ${due} from ${invoice}`;
}

module.exports = {
  toCalendarDate,
  todayInTimeZone,
  isPausedSubscription,
  isConnectedOnTisp,
  planOverdueTispAction,
  planOverdueAlignPush,
  evaluateOverdueAlignResult,
  describeOverdueTispAction,
  overdueOutcomeFromResult,
  parseOverdueTispLine,
  MAX_INVOICE_DUE_PUSHES,
};
