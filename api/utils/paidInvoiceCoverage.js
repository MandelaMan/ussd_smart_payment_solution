const { computeServiceDueDate } = require("./billingPeriod");
const { isB2BCustomer } = require("./b2bBilling");
const {
  toCalendarDate,
  isConnectedOnTisp,
  isPausedSubscription,
} = require("./overdueTispDueDate");

/**
 * A payment applied to the current invoice can cover more service than the
 * date currently on TISP. A payment equal to the yearly package keeps the
 * customer connected until a year after that payment; a quarterly payment
 * covers three months. This is what corrects TISP when SetISPPayment only
 * advanced one monthly cycle. A suspended customer whose current invoice is
 * paid, and who has no overdue balance, is turned back on for their own
 * billing period even when that payment differs from the package price on
 * file. A payment on an older invoice does not extend service. When the
 * current invoice is paid and the payment snapshot is missing, the invoice
 * payment date still covers the billing period. Customers are not emailed.
 * The payment is listed on the internal notice.
 */

const PERIOD_RANK = { yearly: 3, quarterly: 2, monthly: 1, custom: 0 };
const AMOUNT_TOLERANCE = 1;
const SETTLED_BALANCE = 0.5;

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function amountsClose(a, b) {
  return Math.abs(roundMoney(a) - roundMoney(b)) <= AMOUNT_TOLERANCE;
}

function normalizeFrequency(value) {
  const freq = String(value || "monthly").trim().toLowerCase();
  if (freq === "quarterly" || freq === "yearly" || freq === "custom") return freq;
  return "monthly";
}

function monthlyEquivalent(packagePrice, paymentFrequency, customPeriodDays) {
  const price = roundMoney(packagePrice);
  if (!(price > 0)) return 0;
  const freq = normalizeFrequency(paymentFrequency);
  if (freq === "quarterly") return roundMoney(price / 3);
  if (freq === "yearly") return roundMoney(price / 12);
  if (freq === "custom") {
    const days = Number(customPeriodDays);
    const span = Number.isFinite(days) && days > 0 ? days : 30;
    return roundMoney((price / span) * 30);
  }
  return price;
}

function amountOptions(price, extras) {
  const base = roundMoney(price);
  if (!(base > 0)) return [];
  const extra = roundMoney(extras?.extraTv || 0);
  const decoder = roundMoney(extras?.decoder || 0);
  const options = [base];
  if (extra > 0) options.push(roundMoney(base + extra));
  if (decoder > 0) {
    options.push(roundMoney(base + decoder));
    if (extra > 0) options.push(roundMoney(base + extra + decoder));
  }
  return options;
}

function matchesAny(paid, options) {
  return options.some((amount) => amountsClose(paid, amount));
}

/**
 * Which billing period a paid amount buys.
 * The customer's own package price wins. Otherwise a catalog price for the
 * same plan (yearly before quarterly before monthly), then 12 / 3 / 1 times
 * their monthly equivalent.
 */
function matchPaidPeriod({
  paidAmount,
  packagePrice,
  paymentFrequency,
  customPeriodDays,
  catalogPrices,
  extraTv = 0,
  decoder = 0,
} = {}) {
  const paid = roundMoney(paidAmount);
  if (!(paid > 0)) return null;
  const extras = { extraTv, decoder };
  const ownFrequency = normalizeFrequency(paymentFrequency);

  if (matchesAny(paid, amountOptions(packagePrice, extras))) {
    return {
      frequency: ownFrequency,
      customPeriodDays: ownFrequency === "custom" ? customPeriodDays : null,
      reason: "package_price",
    };
  }

  let best = null;
  for (const row of catalogPrices || []) {
    const frequency = normalizeFrequency(row.frequency || row.paymentFrequency);
    if (frequency === "custom") continue;
    if (!matchesAny(paid, amountOptions(row.price, extras))) continue;
    if (!best || PERIOD_RANK[frequency] > PERIOD_RANK[best.frequency]) {
      best = { frequency, customPeriodDays: null, reason: "catalog_price" };
    }
  }
  if (best) return best;

  const monthly = monthlyEquivalent(packagePrice, ownFrequency, customPeriodDays);
  if (!(monthly > 0)) return null;
  const derived = [
    { frequency: "yearly", multiple: 12 },
    { frequency: "quarterly", multiple: 3 },
    { frequency: "monthly", multiple: 1 },
  ];
  for (const row of derived) {
    if (matchesAny(paid, amountOptions(roundMoney(monthly * row.multiple), extras))) {
      return { frequency: row.frequency, customPeriodDays: null, reason: "monthly_multiple" };
    }
  }
  return null;
}

function coverageEnd(anchorDate, match) {
  const anchor = toCalendarDate(anchorDate);
  if (!anchor || !match) return null;
  return computeServiceDueDate({
    anchorDate: anchor,
    paymentFrequency: match.frequency,
    customPeriodDays: match.frequency === "custom" ? match.customPeriodDays : null,
  });
}

function statusLooksOff(subscriptionStatus) {
  const raw = String(subscriptionStatus || "").trim().toLowerCase();
  if (!raw || raw.includes("pause") || raw.includes("cancel")) return false;
  return (
    raw.includes("suspend") ||
    raw.includes("disconnect") ||
    raw.includes("inactive")
  );
}

function invoiceNumberOf(row) {
  return row?.invoiceNumber || row?.invoice_number || null;
}

function paymentDateOf(row) {
  return toCalendarDate(row?.paymentDate || row?.payment_date || row?.anchorDate);
}

function invoiceIdOf(row) {
  const id = row?.invoiceId || row?.invoice_id;
  return id == null || id === "" ? "" : String(id);
}

function invoiceIsNewer(next, prev) {
  if (next.invoiceDate !== prev.invoiceDate) return next.invoiceDate > prev.invoiceDate;
  const nextId = Number(next.invoiceId);
  const prevId = Number(prev.invoiceId);
  if (Number.isFinite(nextId) && Number.isFinite(prevId) && String(nextId) === next.invoiceId) {
    return nextId > prevId;
  }
  return String(next.invoiceId || "") > String(prev.invoiceId || "");
}

function isSettledBalance(value) {
  const balance = Number(value);
  return Number.isFinite(balance) && balance <= SETTLED_BALANCE;
}

/**
 * The current invoice is paid when its balance is settled. A missing balance
 * is not treated as paid.
 */
function currentInvoiceIsSettled(invoices) {
  const current = pickCurrentInvoice(invoices);
  if (!current) return false;
  const row = (invoices || []).find((inv) => invoiceNumberOf(inv) === current.invoiceNumber);
  if (!row) return false;
  return isSettledBalance(row.balanceDue ?? row.balance_due);
}

/** Latest non-empty invoice in the set. That is the current invoice. */
function pickCurrentInvoice(invoices) {
  let best = null;
  for (const inv of invoices || []) {
    const invoiceDate = toCalendarDate(inv.invoiceDate || inv.invoice_date);
    const invoiceNumber = invoiceNumberOf(inv);
    if (!invoiceDate || !invoiceNumber) continue;
    const next = { invoiceNumber: String(invoiceNumber), invoiceDate, invoiceId: invoiceIdOf(inv) };
    if (!best || invoiceIsNewer(next, best)) best = next;
  }
  return best;
}

function paymentInvoiceNumbers(payment) {
  const raw = invoiceNumberOf(payment);
  if (!raw) return [];
  return String(raw)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function paymentAppliesToInvoice(payment, invoiceNumber) {
  const target = String(invoiceNumber || "").trim().toLowerCase();
  if (!target) return false;
  return paymentInvoiceNumbers(payment).some((number) => number.toLowerCase() === target);
}

function normalizePayment(payment, invoiceNumber) {
  const amount = roundMoney(payment?.amount ?? payment?.paymentAmount);
  const paymentDate = paymentDateOf(payment);
  if (!(amount > 0) || !paymentDate) return null;
  const paymentId = payment?.paymentId || payment?.payment_id || null;
  return {
    paymentId: paymentId == null || paymentId === "" ? null : String(paymentId),
    reference: payment?.reference || payment?.referenceNumber || payment?.reference_number || null,
    amount,
    paymentDate,
    invoiceNumber: invoiceNumber || invoiceNumberOf(payment) || null,
  };
}

function formatKes(amount) {
  const n = roundMoney(amount);
  const [whole, frac] = n.toFixed(2).split(".");
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === "00" ? `KES ${withCommas}` : `KES ${withCommas}.${frac}`;
}

function formatPaymentList(payments) {
  return (payments || [])
    .map((payment) =>
      [
        payment?.paymentId ? String(payment.paymentId) : null,
        payment?.reference ? String(payment.reference) : null,
        formatKes(payment?.amount),
        payment?.paymentDate || null,
      ]
        .filter(Boolean)
        .join(" · ")
    )
    .filter(Boolean)
    .join("; ");
}

/**
 * Payments applied to the current invoice, priced on their own and as a sum.
 * An invoice balance with no payment is ignored. A payment on an older
 * invoice is ignored. When Zoho left invoice_number blank but the current
 * invoice is settled, unlinked payments are treated as covering that invoice
 * so a quarterly/yearly amount can still correct the TISP due date.
 */
function settlementsFromBilling({ invoices, payments } = {}) {
  const current = pickCurrentInvoice(invoices);
  if (!current) return [];
  const linked = [];
  for (const payment of payments || []) {
    if (!paymentAppliesToInvoice(payment, current.invoiceNumber)) continue;
    const normalized = normalizePayment(payment, current.invoiceNumber);
    if (normalized) linked.push(normalized);
  }

  // Zoho sync sometimes stores payments without an invoice number. If the
  // current invoice is paid and nothing is linked, use those orphan payments.
  if (!linked.length && currentInvoiceIsSettled(invoices)) {
    for (const payment of payments || []) {
      if (paymentInvoiceNumbers(payment).length > 0) continue;
      const normalized = normalizePayment(payment, current.invoiceNumber);
      if (normalized) linked.push(normalized);
    }
  }
  if (!linked.length) return [];

  const list = linked.map((payment) => ({
    amount: payment.amount,
    anchorDate: payment.paymentDate,
    invoiceNumber: current.invoiceNumber,
    fromPayment: true,
    payments: [payment],
  }));
  if (linked.length > 1) {
    const latest = linked.reduce(
      (best, payment) => (!best || payment.paymentDate > best ? payment.paymentDate : best),
      null
    );
    const sum = linked.reduce((total, payment) => roundMoney(total + payment.amount), 0);
    if (latest && sum > 0) {
      list.push({
        amount: sum,
        anchorDate: latest,
        invoiceNumber: current.invoiceNumber,
        fromPayment: true,
        payments: linked,
      });
    }
  }
  return list;
}

function invoiceLastPaymentDate(invoice) {
  return toCalendarDate(
    invoice?.lastPaymentDate ||
      invoice?.last_payment_date ||
      invoice?.paymentDate ||
      invoice?.payment_date
  );
}

/**
 * When the current invoice is paid but Zoho payment rows are missing or
 * linked to another invoice number, still treat that paid invoice as
 * covering service. The dashboard can show the invoice as paid from the
 * invoice itself even when the payment snapshot is incomplete.
 */
function settlementsFromPaidCurrentInvoice({ invoices, lastPaymentDate } = {}) {
  if (!currentInvoiceIsSettled(invoices)) return [];
  const current = pickCurrentInvoice(invoices);
  if (!current) return [];
  const row = (invoices || []).find((inv) => invoiceNumberOf(inv) === current.invoiceNumber);
  if (!row) return [];
  const amount = roundMoney(row.total ?? row.amount);
  const paymentDate =
    invoiceLastPaymentDate(row) ||
    toCalendarDate(lastPaymentDate) ||
    current.invoiceDate;
  if (!(amount > 0) || !paymentDate) return [];
  const payment = {
    paymentId: null,
    reference: null,
    amount,
    paymentDate,
    invoiceNumber: current.invoiceNumber,
  };
  return [
    {
      amount,
      anchorDate: paymentDate,
      invoiceNumber: current.invoiceNumber,
      fromPayment: true,
      payments: [payment],
    },
  ];
}

function settlementsForPaidCoverage({ invoices, payments, lastPaymentDate } = {}) {
  const linked = settlementsFromBilling({ invoices, payments });
  if (linked.length) return linked;
  return settlementsFromPaidCurrentInvoice({ invoices, lastPaymentDate });
}

function settlementPayments(row) {
  if (!row?.fromPayment) return [];
  return (Array.isArray(row.payments) ? row.payments : [])
    .map((payment) => normalizePayment(payment, row.invoiceNumber))
    .filter(Boolean);
}

function planPaidInvoiceCoverage({
  customerType,
  accountStatus,
  subscriptionStatus,
  tispDueDate,
  packagePrice,
  paymentFrequency,
  customPeriodDays,
  catalogPrices,
  extraTv = 0,
  decoder = 0,
  settlements,
  currentInvoiceSettled = false,
  hasOverdueUnpaid = false,
  today,
} = {}) {
  const day = toCalendarDate(today);
  const skip = (reason, extra = {}) => ({
    action: "skip",
    reason,
    dueDate: extra.dueDate || null,
    wasDisconnected: false,
    invoiceNumber: extra.invoiceNumber || null,
    frequency: extra.frequency || null,
    anchorDate: extra.anchorDate || null,
    payments: extra.payments || [],
  });

  if (isB2BCustomer({ customerType })) return skip("b2b");
  const cancelled =
    String(accountStatus || "").trim().toLowerCase() === "cancelled" ||
    String(subscriptionStatus || "").trim().toLowerCase().includes("cancel");
  if (cancelled) return skip("cancelled");
  if (isPausedSubscription(subscriptionStatus)) return skip("paused");
  if (!day) return skip("no_today");
  // Invariant: never extend / reconnect on TISP while Zoho still has an
  // overdue unpaid invoice. A historical package payment must not undo the
  // overdue cut (Karim / Suraj-style future due + overdue Books).
  if (hasOverdueUnpaid === true) return skip("overdue_unpaid");

  let best = null;
  for (const row of settlements || []) {
    const payments = settlementPayments(row);
    if (!payments.length) continue;
    const match = matchPaidPeriod({
      paidAmount: row.amount,
      packagePrice,
      paymentFrequency,
      customPeriodDays,
      catalogPrices,
      extraTv,
      decoder,
    });
    const dueDate = coverageEnd(row.anchorDate, match);
    if (!dueDate || dueDate <= day) continue;
    const invoiceNumber = row.invoiceNumber || payments[0].invoiceNumber || null;
    const replaces =
      !best ||
      dueDate > best.dueDate ||
      (dueDate === best.dueDate && !best.invoiceNumber && invoiceNumber);
    if (!replaces) continue;
    best = {
      dueDate,
      frequency: match.frequency,
      reason: match.reason,
      invoiceNumber,
      anchorDate: toCalendarDate(row.anchorDate),
      payments,
    };
  }

  const tispDue = toCalendarDate(tispDueDate);
  const connected = isConnectedOnTisp(tispDueDate, day);
  const off = statusLooksOff(subscriptionStatus) || !connected;
  // Suspended, paid up, and still inside the billing period bought by the
  // payment on the current invoice. The package price on file can differ
  // from what Zoho actually billed.
  if (!best && currentInvoiceSettled && off) {
    const ownFrequency = normalizeFrequency(paymentFrequency);
    const ownMatch = {
      frequency: ownFrequency,
      customPeriodDays: ownFrequency === "custom" ? customPeriodDays : null,
    };
    for (const row of settlements || []) {
      const payments = settlementPayments(row);
      if (!payments.length) continue;
      const dueDate = coverageEnd(row.anchorDate, ownMatch);
      if (!dueDate || dueDate <= day) continue;
      const invoiceNumber = row.invoiceNumber || payments[0].invoiceNumber || null;
      const replaces =
        !best ||
        dueDate > best.dueDate ||
        (dueDate === best.dueDate && !best.invoiceNumber && invoiceNumber);
      if (!replaces) continue;
      best = {
        dueDate,
        frequency: ownMatch.frequency,
        reason: "settled_current_invoice",
        invoiceNumber,
        anchorDate: toCalendarDate(row.anchorDate),
        payments,
      };
    }
  }
  if (!best) return skip("no_covering_payment");

  if (tispDue && tispDue >= best.dueDate && connected && !statusLooksOff(subscriptionStatus)) {
    return skip("already_covered", best);
  }

  return {
    action: "extend",
    reason: best.reason,
    dueDate: tispDue && tispDue > best.dueDate ? tispDue : best.dueDate,
    wasDisconnected: off,
    invoiceNumber: best.invoiceNumber,
    frequency: best.frequency,
    anchorDate: best.anchorDate,
    payments: best.payments,
  };
}

function describePaidCoverageAction(row = {}) {
  const who = row.customerNumber || "Customer";
  const due = row.dueDate || row.invoiceDueDate || "the paid period";
  const invoice = row.invoiceNumber ? `invoice ${row.invoiceNumber}` : "a paid invoice";
  const freq = row.frequency ? ` (${row.frequency})` : "";
  const payment = formatPaymentList(row.payments);
  const paid = payment ? `. Payment ${payment}` : "";
  if (!row.ok) {
    return `${who}: TISP was not updated${row.error ? ` (${row.error})` : ""}`;
  }
  if (row.wasDisconnected) {
    return `${who}: kept connected. Due date extended to ${due} from ${invoice}${freq}${paid}`;
  }
  return `${who}: due date extended to ${due} from ${invoice}${freq}${paid}`;
}

function paidOutcomeFromResult(row = {}) {
  const kind = row.ok ? "extended" : "failed";
  const due = row.dueDate || row.invoiceDueDate || null;
  const period = row.frequency || "package";
  const payment = formatPaymentList(row.payments);
  let detail = row.error || "TISP was not updated";
  if (kind === "extended") {
    const paid = payment
      ? `Payment ${payment} on invoice ${row.invoiceNumber || "the current invoice"}.`
      : `Payment on invoice ${row.invoiceNumber || "the current invoice"}.`;
    detail = row.wasDisconnected
      ? `${paid} ${period} package. Was disconnected. Due date is now ${due}. Customer was not emailed.`
      : `${paid} ${period} package. Due date is now ${due}. Customer was not emailed.`;
  }
  return {
    customerId: row.customerId ? Number(row.customerId) : null,
    customerNumber: row.customerNumber || null,
    invoiceNumber: row.invoiceNumber || null,
    invoiceDueDate: due,
    payment: payment || null,
    kind,
    needsAction: kind === "failed",
    detail,
  };
}

module.exports = {
  AMOUNT_TOLERANCE,
  SETTLED_BALANCE,
  roundMoney,
  isSettledBalance,
  currentInvoiceIsSettled,
  amountsClose,
  normalizeFrequency,
  matchPaidPeriod,
  coverageEnd,
  pickCurrentInvoice,
  paymentAppliesToInvoice,
  formatPaymentList,
  settlementsFromBilling,
  settlementsFromPaidCurrentInvoice,
  settlementsForPaidCoverage,
  planPaidInvoiceCoverage,
  describePaidCoverageAction,
  paidOutcomeFromResult,
};
