const moment = require("moment-timezone");
const { isB2BCustomer } = require("./b2bBilling");

const DEFAULT_TZ = process.env.TZ || "Africa/Nairobi";

const INVOICE_DUE_DAYS = { c2b: 7, b2b: 30 };
const TRIAL_PERIOD_DAYS = 30;

const FREQUENCY_LABELS = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
  custom: "Custom",
};

function billingFrequencyLabel(paymentFrequency, customPeriodDays) {
  if (paymentFrequency === "custom") {
    const days = Number(customPeriodDays);
    return days > 0 ? `Custom (${days} days)` : "Custom";
  }
  return FREQUENCY_LABELS[paymentFrequency] || "Monthly";
}

/**
 * Billing window anchored at start-of-day in local TZ.
 * Monthly billing is calendar month-to-month (e.g. 07 Jul → 07 Aug).
 */
function computeBillingPeriod({
  anchorDate = new Date(),
  paymentFrequency = "monthly",
  customPeriodDays = null,
  timeZone = DEFAULT_TZ,
} = {}) {
  const start = moment.tz(anchorDate, timeZone).startOf("day");
  let end;

  switch (paymentFrequency) {
    case "quarterly":
      end = start.clone().add(3, "months");
      break;
    case "yearly":
      end = start.clone().add(1, "year");
      break;
    case "custom": {
      const days = Number(customPeriodDays);
      end = start.clone().add(days > 0 ? days : 30, "days");
      break;
    }
    case "monthly":
    default:
      end = start.clone().add(1, "month");
      break;
  }

  const periodDays = Math.max(1, end.diff(start, "days"));

  return {
    startDate: start.format("YYYY-MM-DD"),
    endDate: end.format("YYYY-MM-DD"),
    startLabel: start.format("DD MMM YYYY"),
    endLabel: end.format("DD MMM YYYY"),
    periodDays,
    frequencyLabel: billingFrequencyLabel(paymentFrequency, customPeriodDays),
  };
}

/** Payment terms: 7 days for C2B, 30 days for B2B. */
function computeInvoiceDueDate(customer, anchorDate = new Date(), timeZone = DEFAULT_TZ) {
  const days = isB2BCustomer(customer) ? INVOICE_DUE_DAYS.b2b : INVOICE_DUE_DAYS.c2b;
  return moment.tz(anchorDate, timeZone).startOf("day").add(days, "days").format("YYYY-MM-DD");
}

/**
 * Zoho Books payment terms (Net 7 / Net 30) for invoice + recurring payloads.
 * Always pair with due_date from computeInvoiceDueDate when creating invoices.
 */
function resolveZohoPaymentTerms(customer) {
  const days = isB2BCustomer(customer) ? INVOICE_DUE_DAYS.b2b : INVOICE_DUE_DAYS.c2b;
  return {
    payment_terms: days,
    payment_terms_label: `Net ${days}`,
  };
}

function buildPackageLabel(customer) {
  const product = String(customer.productName || "").trim();
  const plan = String(customer.planName || "").trim();
  const categoryCode = customer.categoryCode || customer.category_code || "";
  const categoryName = customer.categoryName || customer.category_name || "";
  const { isDstvOnlyCategory, DSTV_ONLY_PRODUCT_NAME } = require("../services/packageCatalogStore");
  if (
    isDstvOnlyCategory(categoryCode) ||
    isDstvOnlyCategory(categoryName) ||
    isDstvOnlyCategory(product) ||
    String(product).toLowerCase() === "dstv only"
  ) {
    return DSTV_ONLY_PRODUCT_NAME;
  }
  const mbps = Number(customer.productMbps ?? customer.mbps ?? 0);
  const extraBandwidth = Number(customer.productExtraBandwidth ?? customer.extraBandwidth ?? 0);
  const totalBandwidth = mbps + (extraBandwidth > 0 ? extraBandwidth : 0);
  const speedSuffix =
    totalBandwidth > 0
      ? extraBandwidth > 0
        ? `${totalBandwidth} Mbps (${mbps} + ${extraBandwidth} extra bandwidth)`
        : `${totalBandwidth} Mbps`
      : "";
  if (product) {
    return speedSuffix ? `${product} — ${speedSuffix}` : product;
  }
  if (plan && speedSuffix) return `${plan} — ${speedSuffix}`;
  return customer.customerNumber || "Internet subscription";
}

function buildSubscriptionInvoiceDescription(_customer, period) {
  return `Billing cycle: ${period.startLabel} to ${period.endLabel}`;
}

/**
 * Zoho Books expands these placeholders when each recurring invoice is generated
 * (relative to that invoice's date). Use only on recurring profiles — not one-off invoices.
 * @see https://www.zoho.com/books/kb/invoices/add-date-recurring-invoice.html
 */
const ZOHO_RECURRING_DATE_START = "%(d)% %(m)% %(y)%";

function buildZohoRecurringEndDatePlaceholder(
  paymentFrequency = "monthly",
  customPeriodDays = null
) {
  switch (String(paymentFrequency || "monthly").toLowerCase()) {
    case "quarterly":
      return "%(d)% %(m+3)% %(y)%";
    case "yearly":
      return "%(d)% %(m)% %(y+1)%";
    case "custom": {
      const days = Number(customPeriodDays);
      const n = days > 0 ? days : 30;
      // Combined placeholder so day overflow rolls month/year with the period length.
      return `%(d+${n})(m)(y)%`;
    }
    case "monthly":
    default:
      return "%(d)% %(m+1)% %(y)%";
  }
}

/**
 * Dynamic line-item description for Zoho recurring invoices.
 * Renders as e.g. "Billing cycle: 5 Aug 2026 to 5 Sep 2026" on each generated invoice.
 */
function buildRecurringSubscriptionInvoiceDescription(
  paymentFrequency = "monthly",
  customPeriodDays = null
) {
  const end = buildZohoRecurringEndDatePlaceholder(
    paymentFrequency,
    customPeriodDays
  );
  return `Billing cycle: ${ZOHO_RECURRING_DATE_START} to ${end}`;
}

/** Trial ends at start-of-day, TRIAL_PERIOD_DAYS after anchor (default: today). */
function computeTrialEndDate(anchorDate = new Date(), timeZone = DEFAULT_TZ) {
  return moment
    .tz(anchorDate, timeZone)
    .startOf("day")
    .add(TRIAL_PERIOD_DAYS, "days")
    .format("YYYY-MM-DD");
}

/**
 * Service / TISP due date = payment (or signup) date + billing frequency period.
 * Quarterly → +3 months, yearly → +1 year, monthly → +1 month, custom → +N days.
 * TISP BillingCycle is mapped separately from the selected payment frequency.
 */
function computeServiceDueDate({
  anchorDate = new Date(),
  paymentFrequency = "monthly",
  customPeriodDays = null,
  timeZone = DEFAULT_TZ,
} = {}) {
  return computeBillingPeriod({
    anchorDate,
    paymentFrequency,
    customPeriodDays,
    timeZone,
  }).endDate;
}

/** Zoho recurring profile starts this many days before the next cycle due date. */
const RECURRING_LEAD_DAYS_BEFORE_DUE = 7;

/** start_date = nextCycleDue − 7 days (pair with computeServiceDueDate for nextCycleDue). */
function computeRecurringStartBeforeDue(
  dueDate,
  leadDays = RECURRING_LEAD_DAYS_BEFORE_DUE,
  timeZone = DEFAULT_TZ
) {
  if (!dueDate) return null;
  return moment
    .tz(dueDate, timeZone)
    .startOf("day")
    .subtract(Number(leadDays) > 0 ? Number(leadDays) : RECURRING_LEAD_DAYS_BEFORE_DUE, "days")
    .format("YYYY-MM-DD");
}

function dateOnlyYmd(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
}

/**
 * Calendar date the customer says they already paid.
 * Must be YYYY-MM-DD and not after today in the billing timezone.
 */
function parsePaymentMadeOn(value, timeZone = DEFAULT_TZ) {
  const ymd = dateOnlyYmd(value);
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return { ok: false, error: "Enter the date the payment was made" };
  }
  const parsed = moment.tz(ymd, "YYYY-MM-DD", true, timeZone);
  if (!parsed.isValid()) {
    return { ok: false, error: "Enter a valid payment date" };
  }
  const today = moment.tz(timeZone).startOf("day");
  if (parsed.clone().startOf("day").isAfter(today)) {
    return { ok: false, error: "Payment date cannot be in the future" };
  }
  return { ok: true, date: ymd };
}

/**
 * Next time an existing customer needs to pay. Used as the TISP due date and
 * as the anchor for the Zoho Books recurring invoice. Must be today or later.
 */
function parseNextPaymentDueDate(value, timeZone = DEFAULT_TZ) {
  const ymd = dateOnlyYmd(value);
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return { ok: false, error: "Enter the next payment due date" };
  }
  const parsed = moment.tz(ymd, "YYYY-MM-DD", true, timeZone);
  if (!parsed.isValid()) {
    return { ok: false, error: "Enter a valid next payment due date" };
  }
  const today = moment.tz(timeZone).startOf("day");
  if (parsed.clone().startOf("day").isBefore(today)) {
    return { ok: false, error: "Next payment due date cannot be in the past" };
  }
  return { ok: true, date: ymd };
}

/**
 * Already-paid signup that covers the package: next service due is the
 * payment date plus the selected billing frequency.
 * Decoder-only payments do not move the internet due date.
 */
function resolveAdvancePaymentDueDate({
  paymentDate,
  paymentFrequency = "monthly",
  customPeriodDays = null,
  coversPackage = true,
  timeZone = DEFAULT_TZ,
} = {}) {
  if (coversPackage !== true) return null;
  const anchor = dateOnlyYmd(paymentDate);
  if (!anchor) return null;
  return computeServiceDueDate({
    anchorDate: anchor,
    paymentFrequency,
    customPeriodDays,
    timeZone,
  });
}

/**
 * When the service / TISP due date is edited, Zoho should send the next
 * recurring invoice 7 days before that due. Returns null when the due date
 * did not change so pause-shifted profiles are left alone.
 */
function resolveRecurringStartForDueDateChange(
  previousDueDate,
  nextDueDate,
  timeZone = DEFAULT_TZ
) {
  const prev = dateOnlyYmd(previousDueDate) || "";
  const next = dateOnlyYmd(nextDueDate);
  if (!next || next === prev) return null;
  return computeRecurringStartBeforeDue(
    next,
    RECURRING_LEAD_DAYS_BEFORE_DUE,
    timeZone
  );
}

/** Zoho rejects a start_date in the past — send today so the invoice goes out now. */
function clampRecurringStartDate(
  startDate,
  now = new Date(),
  timeZone = DEFAULT_TZ
) {
  const start = dateOnlyYmd(startDate);
  if (!start) return null;
  const today = moment.tz(now, timeZone).startOf("day").format("YYYY-MM-DD");
  return start < today ? today : start;
}

/**
 * Next Zoho recurring send date from a service due date: 7 days before that due.
 * If that day is today or earlier, step the due date forward by the billing
 * period until the send date is strictly after today. Zoho creates and emails
 * the child invoice immediately when start_date is today.
 */
function resolveFutureRecurringStartFromDue({
  dueDate,
  paymentFrequency = "monthly",
  customPeriodDays = null,
  now = new Date(),
  timeZone = DEFAULT_TZ,
} = {}) {
  const due = dateOnlyYmd(dueDate);
  if (!due) return null;
  const today = moment.tz(now, timeZone).startOf("day").format("YYYY-MM-DD");
  let cursor = due;
  for (let i = 0; i < 4000; i++) {
    const start = computeRecurringStartBeforeDue(
      cursor,
      RECURRING_LEAD_DAYS_BEFORE_DUE,
      timeZone
    );
    if (start && start > today) {
      return { startDate: start, dueDate: cursor };
    }
    const next = computeServiceDueDate({
      anchorDate: cursor,
      paymentFrequency,
      customPeriodDays,
      timeZone,
    });
    if (!next || next <= cursor) return null;
    cursor = next;
  }
  return null;
}

/**
 * A recurring replacement must not start today. Keep a future start date.
 * A today-or-past date is treated as (due − 7) and rolled to the next cycle.
 */
function coerceRecurringStartAfterToday(
  startDate,
  {
    paymentFrequency = "monthly",
    customPeriodDays = null,
    now = new Date(),
    timeZone = DEFAULT_TZ,
  } = {}
) {
  const today = moment.tz(now, timeZone).startOf("day").format("YYYY-MM-DD");
  const requested = dateOnlyYmd(startDate);
  if (requested && requested > today) return requested;
  const due = requested
    ? moment
        .tz(requested, "YYYY-MM-DD", timeZone)
        .add(RECURRING_LEAD_DAYS_BEFORE_DUE, "days")
        .format("YYYY-MM-DD")
    : computeServiceDueDate({
        anchorDate: now,
        paymentFrequency,
        customPeriodDays,
        timeZone,
      });
  return (
    resolveFutureRecurringStartFromDue({
      dueDate: due,
      paymentFrequency,
      customPeriodDays,
      now,
      timeZone,
    })?.startDate || null
  );
}

/**
 * Recurring invoice after signup: next service due is signup + payment frequency
 * (not the Net 7/30 first-invoice due). The profile starts 7 days before that due.
 * Created 14 Aug monthly → due 14 Sep → invoice 7 Sep.
 */
function computeSignupRecurringWindow({
  signupDate = new Date(),
  paymentFrequency = "monthly",
  customPeriodDays = null,
  timeZone = DEFAULT_TZ,
} = {}) {
  const nextCycleDue = computeServiceDueDate({
    anchorDate: signupDate,
    paymentFrequency,
    customPeriodDays,
    timeZone,
  });
  return {
    nextCycleDue,
    startDate: computeRecurringStartBeforeDue(
      nextCycleDue,
      RECURRING_LEAD_DAYS_BEFORE_DUE,
      timeZone
    ),
  };
}

/**
 * When edit-customer creates a signup invoice and/or (re)sets recurring,
 * recalculate TISP DueDate from today — do not keep a stale snapshot date.
 * Signup invoice → Net 7/30 from the invoice date.
 * Recurring only → next service due (signup + payment frequency).
 */
function resolveTispDueDateForEditBilling({
  customer,
  createInitialInvoice = false,
  createRecurringInvoice = false,
  updateZohoRecurring = false,
  invoice = null,
  anchorDate = new Date(),
  timeZone = DEFAULT_TZ,
} = {}) {
  const billingReset =
    createInitialInvoice === true ||
    createRecurringInvoice === true ||
    updateZohoRecurring === true;
  if (!billingReset) return null;

  if (createInitialInvoice) {
    return (
      (invoice?.dueDate && String(invoice.dueDate).slice(0, 10)) ||
      computeInvoiceDueDate(
        customer,
        invoice?.invoiceDate || anchorDate,
        timeZone
      )
    );
  }

  return computeSignupRecurringWindow({
    signupDate: invoice?.period?.startDate || anchorDate,
    paymentFrequency:
      customer?.paymentFrequency || customer?.payment_frequency || "monthly",
    customPeriodDays:
      customer?.customPeriodDays ?? customer?.custom_period_days ?? null,
    timeZone,
  }).nextCycleDue;
}

module.exports = {
  DEFAULT_TZ,
  INVOICE_DUE_DAYS,
  TRIAL_PERIOD_DAYS,
  RECURRING_LEAD_DAYS_BEFORE_DUE,
  billingFrequencyLabel,
  computeBillingPeriod,
  computeInvoiceDueDate,
  resolveZohoPaymentTerms,
  computeTrialEndDate,
  computeServiceDueDate,
  parsePaymentMadeOn,
  parseNextPaymentDueDate,
  resolveAdvancePaymentDueDate,
  computeRecurringStartBeforeDue,
  resolveRecurringStartForDueDateChange,
  clampRecurringStartDate,
  resolveFutureRecurringStartFromDue,
  coerceRecurringStartAfterToday,
  computeSignupRecurringWindow,
  resolveTispDueDateForEditBilling,
  buildPackageLabel,
  buildSubscriptionInvoiceDescription,
  ZOHO_RECURRING_DATE_START,
  buildZohoRecurringEndDatePlaceholder,
  buildRecurringSubscriptionInvoiceDescription,
};
