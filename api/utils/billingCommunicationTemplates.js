/**
 * Email templates for billing-gap communications (Zoho Mail).
 * Each template is keyed by billing status or explicit template id.
 */

const { plainIssueText } = require("./productNameDisplay");
const { EMAIL_FOOTER_HTML } = require("./emailFooter");
const { wrapEmailDocument, emailFacts, escapeHtml } = require("./emailLayout");

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatKes(amount) {
  return `KES ${roundMoney(amount).toLocaleString("en-KE")}`;
}

function greeting(customerName, customerNumber) {
  const name = String(customerName || customerNumber || "Customer").trim();
  return escapeHtml(name.split(" ")[0] || name);
}

function wrapHtml(bodyHtml, { title, tone, preheader } = {}) {
  return wrapEmailDocument({
    bodyHtml,
    eyebrow: "Starlynx",
    title,
    tone,
    preheader,
  });
}

const TEMPLATE_DEFS = {
  payment_overdue: {
    label: "Payment overdue",
    statuses: ["overdue"],
    subject: (ctx) => `Payment overdue — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      const outstanding = formatKes(ctx.outstandingBalance);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>Our records show an outstanding balance on your Starlynx account. Pay with M-Pesa Paybill and use your account number as the reference.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Outstanding", outstanding],
])}
<p>If you have already paid, you can ignore this note. We will reconcile it shortly.</p>
${EMAIL_FOOTER_HTML}`,
        {
          title: "Payment overdue",
          tone: "danger",
          preheader: `Outstanding balance on ${ctx.customerNumber}`,
        }
      );
    },
  },
  partial_payment: {
    label: "Partial payment",
    statuses: ["partial_payment"],
    subject: (ctx) => `Remaining balance — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We received a partial payment. Please pay the rest with M-Pesa Paybill so the service stays active.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Remaining balance", formatKes(ctx.outstandingBalance)],
])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Balance remaining",
          tone: "warning",
          preheader: `Remaining balance on ${ctx.customerNumber}`,
        }
      );
    },
  },
  missing_invoice: {
    label: "Missing invoice / billing period",
    statuses: ["missing_invoice", "stale_billing"],
    subject: (ctx) => `Billing update — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We are preparing your invoice for the current billing period. You will receive it shortly.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Package", escapeHtml(ctx.productName || "Internet service")],
  ["Billing", escapeHtml(ctx.billingFrequency || "monthly")],
  ["Expected amount", formatKes(ctx.expectedAmount)],
])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Billing update",
          tone: "brand",
          preheader: `Invoice coming for ${ctx.customerNumber}`,
        }
      );
    },
  },
  skipped_payment: {
    label: "Skipped monthly payment",
    statuses: ["skipped_payment"],
    subject: (ctx) => `Missed monthly payment — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>A monthly invoice was not paid after earlier payments were received. Pay with M-Pesa Paybill and use your account number as the reference.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Outstanding", formatKes(ctx.outstandingBalance)],
])}
<p>If you have already paid, you can ignore this note. We will reconcile it shortly.</p>
${EMAIL_FOOTER_HTML}`,
        {
          title: "Missed payment",
          tone: "danger",
          preheader: `Missed monthly payment on ${ctx.customerNumber}`,
        }
      );
    },
  },
  recurring_invoice: {
    label: "Recurring billing profile",
    statuses: ["recurring_invoice_stopped"],
    subject: (ctx) => `Recurring billing — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>Automatic invoicing on your account may have stopped. Our team is reviewing it so regular billing can resume.</p>
${emailFacts([["Account", escapeHtml(ctx.customerNumber)]])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Recurring billing",
          tone: "warning",
          preheader: `Recurring billing needs a look on ${ctx.customerNumber}`,
        }
      );
    },
  },
  disconnected_billing: {
    label: "Service suspended — billing gap",
    statuses: ["disconnected_not_invoiced"],
    subject: (ctx) => `Service suspended — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>Your internet service is currently suspended while we resolve a billing gap. Service returns once the invoice is issued and payment is confirmed.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Expected amount", formatKes(ctx.expectedAmount)],
])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Service suspended",
          tone: "danger",
          preheader: `Service is suspended on ${ctx.customerNumber}`,
        }
      );
    },
  },
  reconnection: {
    label: "Reconnection notice",
    statuses: ["paid_but_disconnected"],
    subject: (ctx) => `Payment received — reconnecting ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We confirm your payment. Reconnection is being processed and service should be active shortly.</p>
${emailFacts([["Account", escapeHtml(ctx.customerNumber)]])}
<p>If you are still offline after 30 minutes, email wecare@sulsolutions.biz.</p>
${EMAIL_FOOTER_HTML}`,
        {
          title: "Reconnecting your service",
          tone: "success",
          preheader: `Payment received for ${ctx.customerNumber}`,
        }
      );
    },
  },
  payment_required: {
    label: "Payment required",
    statuses: ["connected_without_payment"],
    subject: (ctx) => `Payment required — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>Your service is active, and we do not have a matching payment on record. Pay with M-Pesa Paybill to avoid disconnection.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Outstanding", formatKes(ctx.outstandingBalance)],
])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Payment required",
          tone: "warning",
          preheader: `Payment required on ${ctx.customerNumber}`,
        }
      );
    },
  },
  payment_allocation: {
    label: "Payment under review",
    statuses: ["payment_under_review"],
    subject: (ctx) => `Payment received — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We received your M-Pesa payment and it is being applied to your invoice. Service stays active while that finishes.</p>
${emailFacts([["Account", escapeHtml(ctx.customerNumber)]])}
<p>No action is needed unless we contact you.</p>
${EMAIL_FOOTER_HTML}`,
        {
          title: "Payment received",
          tone: "success",
          preheader: `Payment received on ${ctx.customerNumber}`,
        }
      );
    },
  },
  billing_frequency: {
    label: "Billing frequency mismatch",
    statuses: ["billing_frequency_mismatch"],
    subject: (ctx) => `Billing frequency — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>Your payment and billing frequency do not match. Contact us to confirm the cycle you want.</p>
${emailFacts([
  ["Account", escapeHtml(ctx.customerNumber)],
  ["Billing cycle", escapeHtml(ctx.billingFrequency || "monthly")],
])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Billing frequency",
          tone: "brand",
          preheader: `Confirm the billing cycle for ${ctx.customerNumber}`,
        }
      );
    },
  },
  billing_setup: {
    label: "Billing account setup",
    statuses: ["no_zoho_link"],
    subject: (ctx) => `Account setup — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We are finishing billing setup. Invoicing starts shortly. No payment is due until you receive the first invoice.</p>
${emailFacts([["Account", escapeHtml(ctx.customerNumber)]])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Account setup",
          tone: "brand",
          preheader: `Billing setup for ${ctx.customerNumber}`,
        }
      );
    },
  },
  general_billing: {
    label: "Billing review",
    statuses: ["manual_review_required", "credit_balance", "cancelled_still_active"],
    subject: (ctx) => `Billing review — ${ctx.customerNumber}`,
    build: (ctx) => {
      const g = greeting(ctx.customerName, ctx.customerNumber);
      const issue = escapeHtml(ctx.issueBasis || "a billing discrepancy");
      return wrapHtml(
        `
<p>Dear ${g},</p>
<p>We are reviewing your account regarding ${issue}. Our billing team will follow up if we need anything from you.</p>
${emailFacts([["Account", escapeHtml(ctx.customerNumber)]])}
${EMAIL_FOOTER_HTML}`,
        {
          title: "Billing review",
          tone: "brand",
          preheader: `Billing review for ${ctx.customerNumber}`,
        }
      );
    },
  },
};

const STATUS_TO_TEMPLATE = {};
for (const [key, def] of Object.entries(TEMPLATE_DEFS)) {
  for (const status of def.statuses) {
    if (!STATUS_TO_TEMPLATE[status]) STATUS_TO_TEMPLATE[status] = key;
  }
}

function resolveTemplateKey(record, preferredKey) {
  if (preferredKey && TEMPLATE_DEFS[preferredKey]) return preferredKey;
  const statuses = record.statuses || [];
  const primary = record.primaryStatus;
  if (STATUS_TO_TEMPLATE[primary]) return STATUS_TO_TEMPLATE[primary];
  for (const s of statuses) {
    if (STATUS_TO_TEMPLATE[s]) return STATUS_TO_TEMPLATE[s];
  }
  return null;
}

function buildTemplateContext(record, customer) {
  const metrics = record.metrics || {};
  return {
    customerId: record.customerId,
    customerNumber: record.customerNumber,
    customerName: record.customerName,
    productName: record.productName,
    buildingName: record.buildingName,
    outstandingBalance: metrics.outstandingBalance ?? 0,
    expectedAmount: metrics.expectedAmount ?? 0,
    billingFrequency: metrics.billingFrequency || "monthly",
    subscriptionStatus: metrics.subscriptionStatus || "Unknown",
    primaryStatus: record.primaryStatus,
    issueBasis: plainIssueText(
      record.issueBasis || record.validations?.[0]?.message || null
    ),
    email: customer?.email || null,
  };
}

function buildEmail(record, customer, templateKey) {
  const key = resolveTemplateKey(record, templateKey);
  if (!key) return null;
  const def = TEMPLATE_DEFS[key];
  const ctx = buildTemplateContext(record, customer);
  return {
    templateKey: key,
    templateLabel: def.label,
    subject: def.subject(ctx),
    html: def.build(ctx),
    text: def.build(ctx).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
  };
}

function listTemplateOptions() {
  return Object.entries(TEMPLATE_DEFS).map(([id, def]) => ({
    id,
    label: def.label,
    statuses: def.statuses,
  }));
}

module.exports = {
  TEMPLATE_DEFS,
  STATUS_TO_TEMPLATE,
  resolveTemplateKey,
  buildEmail,
  buildTemplateContext,
  listTemplateOptions,
};
