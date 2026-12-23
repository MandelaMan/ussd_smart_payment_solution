/**
 * Layout preview of a customer email template.
 * Sent only to IT and digital marketing — never to a customer.
 */
const { CANONICAL_ADMIN_EMAIL } = require("../utils/canonicalAdminAccount");
const { DIGITAL_MARKETING_NOTICE_EMAIL } = require("./internalNoticeEmail");
const { ensureEmailFooter, stripEmailFooter } = require("../utils/emailFooter");
const { PAUSE_POLICY_TEXT } = require("../utils/pauseCredit");
const {
  REUSABLE_EMAIL_PLACEHOLDERS,
  LIFECYCLE_EMAIL_PLACEHOLDERS,
  findPlaceholderProblems,
  describePlaceholderProblems,
} = require("../utils/emailPlaceholders");
const { sendZohoMail, isZohoMailConfigured } = require("../utils/zohoMail");
const { emailPublicOrigin, wrapEmailDocument } = require("../utils/emailLayout");
const {
  applyTemplate,
  wrapLifecycleHtml,
  ensureInstallationBlock,
  CUSTOMER_EMAIL_TEMPLATE_KEYS,
} = require("./customerWelcomeEmail");

const EMAIL_TEMPLATE_TEST_TO = CANONICAL_ADMIN_EMAIL;
const EMAIL_TEMPLATE_TEST_CC = DIGITAL_MARKETING_NOTICE_EMAIL;

/** Stand-in customer so {{placeholders}} show a realistic Outlook layout. */
const SAMPLE_TEMPLATE_VARS = {
  firstName: "Amina",
  lastName: "Otieno",
  fullName: "Amina Otieno",
  customerNumber: "SL-10001",
  email: "amina.otieno@example.com",
  phone: "0712 000 000",
  packageName: "Home 20 Mbps",
  popName: "Westlands",
  buildingName: "Lavington Green",
  apartmentNumber: "B-12",
  paymentFrequency: "monthly",
  productName: "Home 20 Mbps",
  productMbps: "20",
  packagePrice: "KES 2,500",
  previousProductName: "Home 10 Mbps",
  previousMbps: "10",
  previousApartment: "A-4",
  previousCustomerNumber: "SL-10000",
  cancellationReason: "Moving out",
  pauseStartDate: "15 Mar 2026",
  pauseEndDate: "22 Mar 2026",
  pauseReason: "Travel",
  pauseCreditDays: "7",
  pauseCreditedDueDate: "22 Apr 2026",
  pauseCreditAmount: "KES 580",
  pauseCreditNote: "7 days credited to the next subscription.",
  pausePolicy: PAUSE_POLICY_TEXT,
  pauseAllowanceNote: "This monthly plan still has 0 days of pause left this period.",
  serviceOffDate: "15 Mar 2026",
  serviceOnDate: "22 Mar 2026",
  serviceSwitchNote: "Internet is switched off on 15 Mar 2026 and back on 22 Mar 2026.",
  trialEndsAt: "2026-03-31",
  installationDate: "18 Mar 2026",
  installationTime: "10:00",
  installationDateTime: "18 Mar 2026 at 10:00",
  technicianName: "James Kariuki",
  referralDiscountPercent: "10%",
  referralDiscountedPrice: "KES 2,250",
  referredCustomerNumber: "SL-10088",
  referredCustomerName: "Brian Mwangi",
  campaignName: "March referral",
  actionTitle: "Move-out follow-up",
  actionTypeName: "Move out",
  dueDate: "20 Mar 2026",
  assignedStaff: "Winnie Achieng",
  actionNotes: "Sample note for this layout check.",
  checklistSummary: "Keys collected, router returned",
};

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bodyToHtml(body) {
  return body.includes("<")
    ? body
    : `<div style="font-family:sans-serif;white-space:pre-wrap">${escapeHtml(body)}</div>`;
}

function applyReusableVariables(text, { html = false } = {}) {
  return String(text || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    if (!Object.prototype.hasOwnProperty.call(SAMPLE_TEMPLATE_VARS, key)) return match;
    const value = String(SAMPLE_TEMPLATE_VARS[key] ?? "");
    return html ? escapeHtml(value) : value;
  });
}

function visibleMessageEmpty(html) {
  const src = stripEmailFooter(html);
  if (/<(img|table|hr)\b/i.test(src)) return false;
  const text = src
    .replace(/<br\s*\/?>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/<[^>]+>/g, "")
    .trim();
  return text.length === 0;
}

function assertSendablePlaceholders(text, allowed, label) {
  const problems = findPlaceholderProblems(text, allowed);
  if (!problems.length) return;
  throw httpError(400, `${label} can't be sent. ${describePlaceholderProblems(problems)}.`);
}

/**
 * Build the same HTML a customer would receive, with sample values filled in.
 * `kind` is "reusable" (bulk templates) or "lifecycle" (automatic emails).
 */
function renderEmailTemplateTest({
  kind,
  templateKey,
  subject,
  bodyHtml,
  assetOrigin,
} = {}) {
  const origin = assetOrigin == null ? emailPublicOrigin() : assetOrigin;
  const mode = kind === "lifecycle" ? "lifecycle" : kind === "reusable" ? "reusable" : "";
  if (!mode) throw httpError(400, "Template kind is required");

  const subjectTemplate = String(subject || "").trim();
  const rawBody = String(bodyHtml || "");
  if (!subjectTemplate) throw httpError(400, "Subject is required");
  if (visibleMessageEmpty(rawBody)) throw httpError(400, "Message body is required");

  const allowed =
    mode === "lifecycle" ? LIFECYCLE_EMAIL_PLACEHOLDERS : REUSABLE_EMAIL_PLACEHOLDERS;
  assertSendablePlaceholders(subjectTemplate, allowed, "Subject");
  assertSendablePlaceholders(rawBody, allowed, "Message");

  if (mode === "lifecycle") {
    const key = String(templateKey || "").trim();
    if (key && !CUSTOMER_EMAIL_TEMPLATE_KEYS.includes(key)) {
      throw httpError(400, "Unknown automatic email");
    }
    const renderedSubject = applyTemplate(subjectTemplate, SAMPLE_TEMPLATE_VARS);
    let body = ensureEmailFooter(
      applyTemplate(rawBody, SAMPLE_TEMPLATE_VARS, { escape: false })
    );
    if (key === "welcome" || key === "apartment_move") {
      body = ensureInstallationBlock(body, SAMPLE_TEMPLATE_VARS);
    }
    return {
      subject: `[Test] ${renderedSubject}`,
      html: wrapLifecycleHtml(body, { templateKey: key, assetOrigin: origin }),
      to: EMAIL_TEMPLATE_TEST_TO,
      cc: EMAIL_TEMPLATE_TEST_CC,
    };
  }

  const renderedSubject = applyReusableVariables(subjectTemplate);
  const html = wrapEmailDocument({
    bodyHtml: applyReusableVariables(bodyToHtml(ensureEmailFooter(rawBody)), {
      html: true,
    }),
    eyebrow: "Starlynx",
    preheader: "",
    assetOrigin: origin,
  });
  return {
    subject: `[Test] ${renderedSubject}`,
    html,
    to: EMAIL_TEMPLATE_TEST_TO,
    cc: EMAIL_TEMPLATE_TEST_CC,
  };
}

function previewEmailTemplateTest(input) {
  const rendered = renderEmailTemplateTest({ ...input, assetOrigin: "" });
  return {
    subject: rendered.subject.replace(/^\[Test\]\s*/, ""),
    html: rendered.html,
    to: rendered.to,
    cc: rendered.cc,
  };
}

async function sendEmailTemplateTest(input) {
  if (!isZohoMailConfigured()) {
    throw httpError(
      503,
      "Zoho Mail is not configured — set ZOHO_MAIL_REFRESH_TOKEN in .env with ZohoMail.messages scope"
    );
  }
  const rendered = renderEmailTemplateTest(input);
  const result = await sendZohoMail({
    toAddress: rendered.to,
    ccAddress: rendered.cc,
    subject: rendered.subject,
    content: rendered.html,
    mailFormat: "html",
  });
  return {
    to: rendered.to,
    cc: [rendered.cc],
    subject: rendered.subject,
    messageId: result?.messageId || null,
  };
}

module.exports = {
  EMAIL_TEMPLATE_TEST_TO,
  EMAIL_TEMPLATE_TEST_CC,
  SAMPLE_TEMPLATE_VARS,
  renderEmailTemplateTest,
  previewEmailTemplateTest,
  sendEmailTemplateTest,
};
