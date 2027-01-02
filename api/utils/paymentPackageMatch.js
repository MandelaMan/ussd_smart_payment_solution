const { isB2BCustomer } = require("./b2bBilling");
const { toCalendarDate, isPausedSubscription } = require("./overdueTispDueDate");
const {
  computeRecurringStartBeforeDue,
  resolveFutureRecurringStartFromDue,
} = require("./billingPeriod");
const {
  matchPaidPeriod,
  coverageEnd,
  normalizeFrequency,
  roundMoney,
  amountsClose,
  formatPaymentList,
  pickCurrentInvoice,
  paymentAppliesToInvoice,
  isSettledBalance,
} = require("./paidInvoiceCoverage");
const {
  mapPaymentFrequencyToRecurrence,
  cadenceFromRecurringProfile,
  isActiveRecurring,
} = require("./zohoRecurrence");

/**
 * Last payment vs the package on file. A monthly 3,900 customer who paid
 * 10,500 belongs on the quarterly package of the same plan. Detection uses
 * local payment, invoice, and recurring snapshots. Zoho is only called later
 * for customers this planner marks as needing a recurring fix.
 */

const PERIOD_RANK = { yearly: 3, quarterly: 2, monthly: 1, custom: 0 };
const DATE_SLACK_DAYS = 1;

function parseJson(value) {
  if (value == null) return {};
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function paymentDateOf(row) {
  return toCalendarDate(row?.paymentDate || row?.payment_date);
}

function paymentAmountOf(row) {
  return roundMoney(row?.amount ?? row?.paymentAmount);
}

function addDays(ymd, days) {
  const date = toCalendarDate(ymd);
  if (!date) return null;
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + Number(days || 0)));
  return next.toISOString().slice(0, 10);
}

function datesClose(a, b, slackDays = DATE_SLACK_DAYS) {
  const left = toCalendarDate(a);
  const right = toCalendarDate(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const later = left > right ? left : right;
  const earlier = left > right ? right : left;
  const bound = addDays(earlier, slackDays);
  return Boolean(bound && later <= bound);
}

function invoiceNumberOf(row) {
  const number = row?.invoiceNumber || row?.invoice_number;
  return number == null || number === "" ? "" : String(number).trim();
}

function invoiceTotalOf(row) {
  return roundMoney(row?.total ?? row?.amount);
}

function invoiceIsSettled(row) {
  return isSettledBalance(row?.balanceDue ?? row?.balance_due);
}

/**
 * Latest payment date, with same-day amounts summed so a split quarterly
 * payment still counts as one settlement. A paid invoice with no payment
 * row is not treated as a settlement.
 */
function pickLastSettlement({ payments } = {}) {
  const rows = [];
  for (const payment of payments || []) {
    const amount = paymentAmountOf(payment);
    const paymentDate = paymentDateOf(payment);
    if (!(amount > 0) || !paymentDate) continue;
    rows.push({
      paymentId: payment.paymentId || payment.payment_id || null,
      reference: payment.reference || payment.referenceNumber || payment.reference_number || null,
      amount,
      paymentDate,
      invoiceNumber: payment.invoiceNumber || payment.invoice_number || null,
    });
  }
  if (!rows.length) return null;

  const latestDate = rows.reduce(
    (best, row) => (!best || row.paymentDate > best ? row.paymentDate : best),
    null
  );
  const sameDay = rows.filter((row) => row.paymentDate === latestDate);
  const amount = sameDay.reduce((total, row) => roundMoney(total + row.amount), 0);
  const linkedNumbers = [
    ...new Set(sameDay.map((row) => invoiceNumberOf(row)).filter(Boolean)),
  ];
  return {
    amount,
    paymentDate: latestDate,
    invoiceNumber: linkedNumbers.length === 1 ? linkedNumbers[0] : sameDay[0]?.invoiceNumber || null,
    invoiceNumbers: linkedNumbers,
    payments: sameDay,
    source: sameDay.length > 1 ? "same_day_payments" : "last_payment",
  };
}

/**
 * The move is backed only when a settled invoice exists for the same amount
 * as the last payment. A payment with no invoice, or an invoice with no
 * payment, is not enough.
 */
function findBackingInvoice({ invoices, settlement } = {}) {
  if (!settlement || !(settlement.amount > 0)) return null;
  const rows = invoices || [];
  const linkedNumbers = settlement.invoiceNumbers || [];

  const matchesAmount = (invoice) => amountsClose(invoiceTotalOf(invoice), settlement.amount);

  if (linkedNumbers.length) {
    const linked = rows.filter((invoice) =>
      linkedNumbers.some((number) => paymentAppliesToInvoice({ invoiceNumber: number }, invoiceNumberOf(invoice)))
    );
    const settled = linked.filter((invoice) => invoiceIsSettled(invoice) && matchesAmount(invoice));
    if (settled.length === 1) return settled[0];
    if (settled.length > 1) {
      const current = pickCurrentInvoice(settled);
      return (
        settled.find((invoice) => invoiceNumberOf(invoice) === current?.invoiceNumber) || settled[0]
      );
    }
    return null;
  }

  const unlinked = rows.filter((invoice) => invoiceIsSettled(invoice) && matchesAmount(invoice));
  if (!unlinked.length) return null;
  const current = pickCurrentInvoice(unlinked);
  return unlinked.find((invoice) => invoiceNumberOf(invoice) === current?.invoiceNumber) || unlinked[0];
}

function frequencyFromCadence(cadence) {
  if (!cadence) return null;
  const unit = String(cadence.recurrence_frequency || "").toLowerCase();
  const every = Number(cadence.repeat_every);
  if (unit === "years" && every === 1) return "yearly";
  if (unit === "months" && every === 3) return "quarterly";
  if (unit === "months" && every === 1) return "monthly";
  return null;
}

function recurringProfileFromSnapshot(row) {
  const raw = parseJson(row?.raw_json || row?.rawJson);
  return {
    ...raw,
    status: row?.status || raw.recurrence_status || raw.status || null,
    recurrence_status: row?.status || raw.recurrence_status || raw.status || null,
    next_invoice_date: row?.next_invoice_date || row?.nextInvoiceDate || raw.next_invoice_date || null,
    recurrence_name: raw.recurrence_name || row?.recurrence_name || null,
    recurring_invoice_id: row?.recurring_invoice_id || row?.id || raw.recurring_invoice_id || null,
  };
}

function inspectRecurringSnapshot(recurringRows, targetFrequency) {
  const profiles = (recurringRows || []).map(recurringProfileFromSnapshot);
  const active = profiles.filter(isActiveRecurring);
  if (!profiles.length) {
    return {
      known: false,
      cadenceMatches: false,
      nextInvoiceDate: null,
      activeCount: 0,
    };
  }
  const expected = mapPaymentFrequencyToRecurrence(targetFrequency);
  let cadenceMatches = active.length === 1;
  let nextInvoiceDate = null;
  for (const profile of active) {
    const cadence = cadenceFromRecurringProfile(profile);
    const frequency = frequencyFromCadence(cadence);
    if (frequency && frequency !== normalizeFrequency(targetFrequency)) {
      cadenceMatches = false;
    }
    if (!frequency && cadence) {
      if (
        cadence.recurrence_frequency !== expected.recurrence_frequency ||
        Number(cadence.repeat_every) !== Number(expected.repeat_every)
      ) {
        cadenceMatches = false;
      }
    }
    const next = toCalendarDate(profile.next_invoice_date);
    if (next && (!nextInvoiceDate || next < nextInvoiceDate)) nextInvoiceDate = next;
  }
  if (!active.length) cadenceMatches = false;
  return {
    known: true,
    cadenceMatches,
    nextInvoiceDate,
    activeCount: active.length,
  };
}

function nextInvoiceMatchesDue(nextInvoiceDate, dueDate, paymentFrequency, today) {
  const next = toCalendarDate(nextInvoiceDate);
  const due = toCalendarDate(dueDate);
  if (!next || !due) return false;
  const expectedStart = computeRecurringStartBeforeDue(due);
  if (datesClose(next, expectedStart) || datesClose(next, due)) return true;
  const rolled = resolveFutureRecurringStartFromDue({
    dueDate: due,
    paymentFrequency,
    now: today,
  });
  return Boolean(rolled?.startDate && datesClose(next, rolled.startDate));
}

function invoiceIdOf(row) {
  const id = row?.invoiceId || row?.invoice_id;
  return id == null || id === "" ? "" : String(id);
}

function findRepairInvoice({ invoices, settlement } = {}) {
  const rows = invoices || [];
  const linkedNumbers = settlement?.invoiceNumbers || [];
  if (linkedNumbers.length) {
    const linked = rows.filter((invoice) =>
      linkedNumbers.some((number) =>
        paymentAppliesToInvoice({ invoiceNumber: number }, invoiceNumberOf(invoice))
      )
    );
    if (linked.length) {
      const current = pickCurrentInvoice(linked);
      return linked.find((invoice) => invoiceNumberOf(invoice) === current?.invoiceNumber) || linked[0];
    }
  }
  const current = pickCurrentInvoice(rows);
  if (!current) return null;
  return rows.find((invoice) => invoiceNumberOf(invoice) === current.invoiceNumber) || null;
}

function planInvoiceAction({ invoices, settlement } = {}) {
  const backing = findBackingInvoice({ invoices, settlement });
  if (backing) {
    return {
      invoiceAction: null,
      invoice: backing,
      invoiceNumber: invoiceNumberOf(backing) || settlement?.invoiceNumber || null,
      invoiceId: invoiceIdOf(backing) || null,
    };
  }
  const current = findRepairInvoice({ invoices, settlement });
  if (!current) {
    return {
      invoiceAction: "create",
      invoice: null,
      invoiceNumber: null,
      invoiceId: null,
    };
  }
  const sameAmount = amountsClose(invoiceTotalOf(current), settlement.amount);
  return {
    invoiceAction: sameAmount ? "apply" : "rewrite",
    invoice: current,
    invoiceNumber: invoiceNumberOf(current) || null,
    invoiceId: invoiceIdOf(current) || null,
  };
}

function skipPlan(reason, extra = {}) {
  return {
    action: "skip",
    reason,
    movePackage: false,
    fixDueDate: false,
    fixRecurring: false,
    invoiceAction: null,
    targetFrequency: extra.targetFrequency || null,
    currentFrequency: extra.currentFrequency || null,
    paidAmount: extra.paidAmount || null,
    paymentDate: extra.paymentDate || null,
    dueDate: extra.dueDate || null,
    nextInvoiceDate: extra.nextInvoiceDate || null,
    payments: extra.payments || [],
    invoiceNumber: extra.invoiceNumber || null,
    matchReason: extra.matchReason || null,
  };
}

/**
 * Decide whether the last payment belongs on a longer package of the same
 * plan, and whether the due date / recurring invoice still need to catch up.
 * A smaller last payment never moves the customer down a frequency.
 */
function planPaymentPackageMatch({
  customerType,
  accountStatus,
  subscriptionStatus,
  paymentFrequency,
  customPeriodDays,
  packagePrice,
  catalogPrices,
  extraTv = 0,
  decoder = 0,
  tispDueDate,
  payments,
  invoices,
  recurringRows,
  hasOverdueUnpaid = false,
  hasPendingUpgrade = false,
  today,
} = {}) {
  const day = toCalendarDate(today);
  const currentFrequency = normalizeFrequency(paymentFrequency);

  if (isB2BCustomer({ customerType })) return skipPlan("b2b");
  const cancelled =
    String(accountStatus || "").trim().toLowerCase() === "cancelled" ||
    String(subscriptionStatus || "").trim().toLowerCase().includes("cancel");
  if (cancelled) return skipPlan("cancelled");
  if (isPausedSubscription(subscriptionStatus)) return skipPlan("paused");
  if (currentFrequency === "custom") return skipPlan("custom");
  if (hasPendingUpgrade) return skipPlan("pending_upgrade");
  if (hasOverdueUnpaid) return skipPlan("overdue_unpaid");
  if (!day) return skipPlan("no_today");

  const settlement = pickLastSettlement({ payments });
  if (!settlement) return skipPlan("no_payment");

  const match = matchPaidPeriod({
    paidAmount: settlement.amount,
    packagePrice,
    paymentFrequency: currentFrequency,
    customPeriodDays,
    catalogPrices,
    extraTv,
    decoder,
  });
  if (!match) {
    return skipPlan("unmatched_amount", {
      currentFrequency,
      paidAmount: settlement.amount,
      paymentDate: settlement.paymentDate,
      payments: settlement.payments,
      invoiceNumber: settlement.invoiceNumber,
    });
  }

  const invoicePlan = planInvoiceAction({ invoices, settlement });
  const invoiceNumber = invoicePlan.invoiceNumber;

  const targetFrequency = normalizeFrequency(match.frequency);
  const paidPeriodEnd = coverageEnd(settlement.paymentDate, match);
  if (!paidPeriodEnd || paidPeriodEnd <= day) {
    return skipPlan("period_ended", {
      currentFrequency,
      targetFrequency,
      paidAmount: settlement.amount,
      paymentDate: settlement.paymentDate,
      dueDate: paidPeriodEnd,
      payments: settlement.payments,
      invoiceNumber,
      matchReason: match.reason,
    });
  }

  const currentRank = PERIOD_RANK[currentFrequency] || 0;
  const targetRank = PERIOD_RANK[targetFrequency] || 0;
  if (targetRank < currentRank) {
    return skipPlan("shorter_payment", {
      currentFrequency,
      targetFrequency,
      paidAmount: settlement.amount,
      paymentDate: settlement.paymentDate,
      payments: settlement.payments,
      invoiceNumber,
      matchReason: match.reason,
    });
  }

  const movePackage = targetFrequency !== currentFrequency;
  const tispDue = toCalendarDate(tispDueDate);
  const dueDate = tispDue && tispDue > paidPeriodEnd ? tispDue : paidPeriodEnd;
  const fixDueDate = !tispDue || tispDue < paidPeriodEnd;
  const expectedNext = resolveFutureRecurringStartFromDue({
    dueDate,
    paymentFrequency: targetFrequency,
    now: day,
  });
  const nextInvoiceDate = expectedNext?.startDate || computeRecurringStartBeforeDue(dueDate);
  const recurring = inspectRecurringSnapshot(recurringRows, targetFrequency);
  const datesAligned = recurring.known
    ? nextInvoiceMatchesDue(recurring.nextInvoiceDate, dueDate, targetFrequency, day)
    : false;
  const fixRecurring =
    movePackage ||
    (recurring.known && (!recurring.cadenceMatches || !datesAligned));
  const invoiceAction = invoicePlan.invoiceAction;

  if (!movePackage && !fixDueDate && !fixRecurring && !invoiceAction) {
    return skipPlan("already_aligned", {
      currentFrequency,
      targetFrequency,
      paidAmount: settlement.amount,
      paymentDate: settlement.paymentDate,
      dueDate,
      nextInvoiceDate,
      payments: settlement.payments,
      invoiceNumber,
      matchReason: match.reason,
    });
  }

  return {
    action: "realign",
    reason: movePackage
      ? "payment_package_mismatch"
      : invoiceAction
        ? "invoice_repair"
        : "package_follow_up",
    movePackage,
    fixDueDate,
    fixRecurring,
    invoiceAction,
    invoiceId: invoicePlan.invoiceId,
    invoiceAmount: settlement.amount,
    targetFrequency,
    currentFrequency,
    paidAmount: settlement.amount,
    paymentDate: settlement.paymentDate,
    dueDate,
    paidPeriodEnd,
    nextInvoiceDate,
    payments: settlement.payments,
    invoiceNumber,
    matchReason: match.reason,
    recurringKnown: recurring.known,
    recurringCadenceMatches: recurring.cadenceMatches,
  };
}

function describePaymentPackageMatch(row = {}) {
  const who = row.customerNumber || "Customer";
  const paid = formatPaymentList(row.payments) || (row.paidAmount ? `KES ${row.paidAmount}` : "last payment");
  if (!row.ok) {
    return `${who}: package was not matched to the last payment${row.error ? ` (${row.error})` : ""}`;
  }
  if (row.skipped) {
    return `${who}: left unchanged (${row.reason || "skipped"})`;
  }
  const bits = [];
  if (row.invoiceAction === "create") bits.push("invoice created and marked paid");
  if (row.invoiceAction === "rewrite") bits.push("invoice updated to the payment and marked paid");
  if (row.invoiceAction === "apply") bits.push("existing payment applied to the invoice");
  if (row.movePackage) {
    bits.push(`moved from ${row.currentFrequency} to ${row.targetFrequency}`);
  }
  if (row.dueDate) bits.push(`due date ${row.dueDate}`);
  if (row.nextInvoiceDate) bits.push(`next invoice ${row.nextInvoiceDate}`);
  if (row.recurringDeferred) bits.push("Zoho recurring deferred");
  if (row.invoiceDeferred) bits.push("Zoho invoice repair deferred");
  return `${who}: ${paid} · ${bits.join(" · ") || "checked"}`;
}

module.exports = {
  PERIOD_RANK,
  pickLastSettlement,
  findBackingInvoice,
  findRepairInvoice,
  planInvoiceAction,
  inspectRecurringSnapshot,
  nextInvoiceMatchesDue,
  planPaymentPackageMatch,
  describePaymentPackageMatch,
  amountsClose,
};
