/**
 * Sample renders of every current email template, for the PDF catalog.
 */
const fs = require("fs");
const path = require("path");
const { EMAIL_FOOTER_HTML } = require("../api/utils/emailFooter");
const { LIFECYCLE_CHROME, wrapEmailDocument } = require("../api/utils/emailLayout");
const {
  CUSTOMER_EMAIL_TEMPLATE_DEFS,
} = require("../api/services/appSettingsStore");
const {
  applyTemplate,
  wrapLifecycleHtml,
  ensureInstallationBlock,
} = require("../api/services/customerWelcomeEmail");
const { SAMPLE_TEMPLATE_VARS } = require("../api/services/emailTemplateTest");
const { buildEmail, TEMPLATE_DEFS } = require("../api/utils/billingCommunicationTemplates");
const { buildPermissionGrantEmail } = require("../api/utils/permissionGrantEmail");
const {
  buildPasswordResetEmail,
  buildTemporaryPasswordEmail,
  buildAccountRecoveryEmail,
} = require("../api/utils/accountRecovery");
const {
  buildNoteAssignedEmail,
  buildNoteReminderEmail,
} = require("../api/services/noteFollowUpReminderEmails");
const { buildNoticeTable } = require("../api/services/internalNoticeEmail");

function kb(html) {
  const bytes = Buffer.byteLength(String(html || ""));
  return `${(bytes / 1024).toFixed(1)} KB HTML`;
}

function fillLifecycle(key, def) {
  let body = applyTemplate(def.defaultBodyHtml, SAMPLE_TEMPLATE_VARS, { escape: false });
  if (key === "welcome" || key === "apartment_move") {
    body = ensureInstallationBlock(body, SAMPLE_TEMPLATE_VARS);
  }
  const chrome = LIFECYCLE_CHROME[key] || {};
  const html = wrapLifecycleHtml(body, { templateKey: key });
  return {
    section: "Customer",
    name: def.label,
    subject: applyTemplate(def.defaultSubject, SAMPLE_TEMPLATE_VARS),
    when: def.description,
    tone: chrome.tone || "brand",
    eyebrow: "Starlynx",
    title: chrome.title || "",
    bodyHtml: body,
    weight: kb(html),
    foot: "One small logo. Copy lines up on the left.",
  };
}

function billingRecord(status) {
  return {
    customerId: 1,
    customerNumber: "SL-10001",
    customerName: "Amina Otieno",
    productName: "Home 20 Mbps",
    buildingName: "Lavington Green",
    primaryStatus: status,
    statuses: [status],
    issueBasis: "a billing discrepancy",
    metrics: {
      outstandingBalance: 2500,
      expectedAmount: 2500,
      billingFrequency: "monthly",
      subscriptionStatus: "Active",
    },
  };
}

const BILLING_TONE = {
  payment_overdue: "danger",
  partial_payment: "warning",
  missing_invoice: "brand",
  skipped_payment: "danger",
  recurring_invoice: "warning",
  disconnected_billing: "danger",
  reconnection: "success",
  payment_required: "warning",
  payment_allocation: "success",
  billing_frequency: "brand",
  billing_setup: "brand",
  general_billing: "brand",
};

const BILLING_TITLE = {
  payment_overdue: "Payment overdue",
  partial_payment: "Balance remaining",
  missing_invoice: "Billing update",
  skipped_payment: "Missed payment",
  recurring_invoice: "Recurring billing",
  disconnected_billing: "Service suspended",
  reconnection: "Reconnecting your service",
  payment_required: "Payment required",
  payment_allocation: "Payment received",
  billing_frequency: "Billing frequency",
  billing_setup: "Account setup",
  general_billing: "Billing review",
};

function innerFromDocument(html) {
  const match = String(html || "").match(
    /<td[^>]*data-slx-body="1"[^>]*>([\s\S]*?)<!--slx:end-->/
  );
  return match ? match[1] : html;
}

function apologyBody() {
  const src = fs.readFileSync(
    path.join(__dirname, "../api/services/emailTemplateStore.js"),
    "utf8"
  );
  const match = src.match(/bodyHtml:\s*`([\s\S]*?)`,/);
  if (!match) throw new Error("Apology template not found");
  return match[1]
    .replace(/\$\{EMAIL_FOOTER_HTML\}/g, EMAIL_FOOTER_HTML)
    .replace(/\{\{\s*firstName\s*\}\}/g, "Amina")
    .replace(/\{\{\s*customerNumber\s*\}\}/g, "SL-10001");
}

function zohoPreviewBody() {
  return `<p>Dear Amina Otieno,</p>
<p>Your invoice is ready to view, print, or pay online.</p>
<table role="presentation"><tr><td>Package</td><td>Home 20 Mbps</td></tr>
<tr><td>Billing period</td><td>1 Mar 2026 to 31 Mar 2026</td></tr>
<tr><td>Invoice date</td><td>1 Mar 2026</td></tr>
<tr><td>Due date</td><td>8 Mar 2026</td></tr>
<tr><td>Amount due</td><td>KES 2,500</td></tr></table>
<table role="presentation"><tr><td><a href="https://books.zoho.com/pay">Pay now</a></td></tr></table>
<p>Regards,<br/>Accounts<br/>SUL Solutions</p>`;
}

function zohoFileBytes() {
  const html = fs.readFileSync(
    path.join(__dirname, "../docs/zoho-invoice-email-template.html"),
    "utf8"
  );
  return html;
}

function wrapLifecycleHtmlReady() {
  const pages = [];

  for (const [key, def] of Object.entries(CUSTOMER_EMAIL_TEMPLATE_DEFS)) {
    pages.push(fillLifecycle(key, def));
  }

  const apology = apologyBody();
  pages.push({
    section: "Customer",
    name: "Apology for disconnection email",
    subject: "Please disregard our disconnection email — SL-10001",
    when: "Reusable template. Nothing sends it automatically.",
    tone: "brand",
    eyebrow: "Starlynx",
    title: "Please disregard",
    bodyHtml: apology,
    weight: kb(
      wrapEmailDocument({
        bodyHtml: apology,
        title: "Please disregard",
        preheader: "The disconnection email was sent by mistake.",
      })
    ),
    foot: "Reusable template. Same frame as the automatic emails.",
  });

  for (const [key, def] of Object.entries(TEMPLATE_DEFS)) {
    const mail = buildEmail(billingRecord(def.statuses[0]), { email: "amina.otieno@example.com" }, key);
    pages.push({
      section: "Billing",
      name: def.label,
      subject: mail.subject,
      when: `Sent for billing status: ${def.statuses.join(", ")}.`,
      tone: BILLING_TONE[key] || "brand",
      eyebrow: "Starlynx",
      title: BILLING_TITLE[key] || def.label,
      bodyHtml: innerFromDocument(mail.html),
      weight: kb(mail.html),
      foot: "One small logo. Copy lines up on the left.",
    });
  }

  const zohoFile = zohoFileBytes();
  pages.push({
    section: "Invoice",
    name: "Zoho invoice",
    subject: "Invoice INV-00421",
    when: "Pasted into Zoho Books. Placeholders stay as %InvoiceNumber%, %Total%, and the rest.",
    tone: "brand",
    eyebrow: "Invoice",
    title: "INV-00421",
    bodyHtml: zohoPreviewBody(),
    weight: `${(Buffer.byteLength(zohoFile) / 1024).toFixed(1)} KB HTML`,
    foot: "Zoho supplies its own logo. The copy lines up on the left.",
  });

  const temp = buildTemporaryPasswordEmail({
    name: "Ada",
    email: "ada@sulsolutions.biz",
    temporaryPassword: "K7m-Q2pL",
    loginUrl: "https://app.sulsolutions.biz/admin/login",
  });
  pages.push({
    section: "Staff",
    name: "Temporary password",
    subject: temp.subject,
    when: "Sent when an administrator resets a staff password.",
    tone: "warning",
    eyebrow: "SUL Bix",
    title: "Temporary password",
    bodyHtml: innerFromDocument(temp.content),
    weight: kb(temp.content),
    foot: "One small logo. The password is text, not a picture.",
  });

  const reset = buildPasswordResetEmail({
    name: "Ada",
    email: "ada@sulsolutions.biz",
    resetUrl: "https://app.sulsolutions.biz/admin/reset-password?token=sample",
  });
  pages.push({
    section: "Staff",
    name: "Password reset",
    subject: reset.subject,
    when: "Sent to the staff member who asked to reset a password.",
    tone: "brand",
    eyebrow: "SUL Bix",
    title: "Reset your password",
    bodyHtml: innerFromDocument(reset.content),
    weight: kb(reset.content),
    foot: "The button is HTML, not an image.",
  });

  const grant = buildPermissionGrantEmail({
    name: "Ada",
    email: "ada@sulsolutions.biz",
    grantedKeys: ["customers.export", "billing.allocate"],
  });
  pages.push({
    section: "Staff",
    name: "Access granted",
    subject: grant.subject,
    when: "Sent when an administrator grants new permissions. Revoked access is never listed.",
    tone: "brand",
    eyebrow: "SUL Bix",
    title: "New access",
    bodyHtml: innerFromDocument(grant.content),
    weight: kb(grant.content),
    foot: "One small logo. Copy lines up on the left.",
  });

  const recovery = buildAccountRecoveryEmail({
    requesterEmail: "ada@sulsolutions.biz",
    user: {
      name: "Ada",
      role: "user",
      jobTitle: "Support",
      is_active: true,
      mustChangePassword: false,
    },
    note: "Locked out after travel.",
    ip: "102.0.0.10",
    userAgent: "Chrome",
    requestedAt: "2026-03-18T09:00:00.000Z",
    usersUrl: "https://app.sulsolutions.biz/admin/settings",
    staffLinkSent: true,
  });
  pages.push({
    section: "Staff",
    name: "Reset request to IT",
    subject: recovery.subject,
    when: "Sent to IT when someone uses the login-page reset. The customer is not copied.",
    tone: "warning",
    eyebrow: "SUL Bix",
    title: "Password reset requested",
    bodyHtml: innerFromDocument(recovery.content),
    weight: kb(recovery.content),
    foot: "Internal only.",
  });

  const reminder = buildNoteReminderEmail({
    assignee: { name: "Jane", email: "jane@sulsolutions.biz" },
    item: {
      id: 7,
      customerId: 42,
      customerNumber: "SL-10001",
      customerName: "Amina Otieno",
      buildingName: "Lavington Green",
      apartmentNumber: "B-12",
      title: "Move-out follow-up",
      description: "Collect the router before noon.",
      dueDisplay: "16 Oct 2026",
      priority: "high",
      typeName: "Move out",
    },
  });
  pages.push({
    section: "Staff",
    name: "Reminder due tomorrow",
    subject: reminder.subject,
    when: "Sent to tagged staff the day before a reminder is due.",
    tone: "warning",
    eyebrow: "SUL Bix",
    title: "Due tomorrow",
    bodyHtml: innerFromDocument(reminder.content),
    weight: kb(reminder.content),
    foot: "Internal only. The customer is not copied.",
  });

  const assigned = buildNoteAssignedEmail({
    assignee: { name: "Jane", email: "jane@sulsolutions.biz" },
    item: {
      id: 9,
      customerId: 42,
      customerNumber: "SL-10001",
      customerName: "Amina Otieno",
      buildingName: "Lavington Green",
      apartmentNumber: "B-12",
      typeName: "Fix or confirm due date",
      title: "Fix or confirm due date",
      description: "Confirm the next invoice date with the customer.",
      dueDisplay: "20 Mar 2026",
      steps: [{ label: "Check the last payment", description: "Find the latest payment date and amount." }],
    },
  });
  pages.push({
    section: "Staff",
    name: "Note assigned",
    subject: assigned.subject,
    when: "Sent to tagged staff when a customer note is created.",
    tone: "brand",
    eyebrow: "SUL Bix",
    title: "Action needed",
    bodyHtml: innerFromDocument(assigned.content),
    weight: kb(assigned.content),
    foot: "Internal only. The customer is not copied.",
  });

  const noticeHtml = [
    "<p>Invoice check for 18 Mar 2026. Customers were not emailed. This note goes to IT and digital marketing.</p>",
    `<p style="margin:16px 0 6px;font-weight:700;">Disconnected</p>`,
    buildNoticeTable([
      {
        customerNumber: "SL-10001",
        invoiceNumber: "INV-00421",
        dueDate: "8 Mar 2026",
        detail: "Was still connected",
      },
    ]),
  ].join("");
  const noticeDoc = wrapEmailDocument({
    eyebrow: "SUL Bix",
    title: "Paid and overdue invoices on TISP",
    bodyHtml: noticeHtml,
    preheader: "Internal notice. Customers are not copied.",
  });
  pages.push({
    section: "Internal",
    name: "Invoice check",
    subject: "Paid and overdue invoices on TISP — 18 Mar 2026",
    when: "Daily notice to IT, copied to digital marketing. Customers are not emailed.",
    tone: "brand",
    eyebrow: "SUL Bix",
    title: "Paid and overdue invoices on TISP",
    bodyHtml: noticeHtml,
    weight: kb(noticeDoc),
    foot: "The same table is repeated for extended, failed, and B2B rows.",
  });

  const reportInner = "<p><strong>Collections</strong> is attached.</p><p>Period: 1 Mar 2026 to 18 Mar 2026</p>";
  const reportDoc = wrapEmailDocument({
    eyebrow: "SUL Bix",
    title: "Scheduled report",
    bodyHtml: reportInner,
    preheader: "Collections is attached.",
  });
  pages.push({
    section: "Internal",
    name: "Scheduled report",
    subject: "Collections — 1 Mar 2026 to 18 Mar 2026",
    when: "Sent when a saved report schedule runs. The file is attached.",
    tone: "brand",
    eyebrow: "SUL Bix",
    title: "Scheduled report",
    bodyHtml: reportInner,
    weight: kb(reportDoc),
    foot: "The report file is the attachment. The message itself stays short.",
  });

  return pages;
}

module.exports = {
  wrapLifecycleHtmlReady,
  innerFromDocument,
};
