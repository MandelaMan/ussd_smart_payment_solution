const { CANONICAL_ADMIN_EMAIL } = require("../utils/canonicalAdminAccount");
const { sendZohoMail, isZohoMailConfigured } = require("../utils/zohoMail");
const { wrapEmailDocument } = require("../utils/emailLayout");

/** Reconciliation and overdue-job notices go here, never to the customer. */
const RECONCILIATION_NOTICE_EMAIL = CANONICAL_ADMIN_EMAIL;
/** Copied on the daily paid and overdue TISP findings. Never the customer. */
const DIGITAL_MARKETING_NOTICE_EMAIL = "digitalmarketing@sulsolutions.biz";

function noticeCcAddress(ccAddresses) {
  const list = (Array.isArray(ccAddresses) ? ccAddresses : [ccAddresses])
    .map((value) => String(value || "").trim().toLowerCase())
    .filter((value) => value.includes("@") && value !== RECONCILIATION_NOTICE_EMAIL);
  return [...new Set(list)].join(",");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildNoticeTable(rows) {
  if (!rows.length) return "<p>None.</p>";
  const showPayment = rows.some((row) => String(row.payment || "").trim());
  const headers = ["Customer", "Invoice"];
  if (showPayment) headers.push("Payment");
  headers.push("Due date", "Detail");
  const body = rows
    .map((row) => {
      const cells = [row.customerNumber || "", row.invoiceNumber || ""];
      if (showPayment) cells.push(row.payment || "");
      cells.push(row.dueDate || "", row.detail || "");
      return `<tr>${cells
        .map(
          (cell) =>
            `<td style="padding:8px 10px;border-bottom:1px solid #e6ecee;vertical-align:top;color:#1c3338;">${escapeHtml(cell)}</td>`
        )
        .join("")}</tr>`;
    })
    .join("");
  const head = headers
    .map(
      (header) =>
        `<th style="text-align:left;padding:8px 10px;background:#0e4858;color:#ffffff;font-weight:600;">${escapeHtml(header)}</th>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:8px 0 16px;font-size:13px;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

async function sendInternalNotice({ subject, html, ccAddresses = [] }) {
  const ccAddress = noticeCcAddress(ccAddresses);
  if (!isZohoMailConfigured()) {
    return {
      ok: false,
      skipped: true,
      reason: "mail_not_configured",
      toAddress: RECONCILIATION_NOTICE_EMAIL,
      ccAddress: ccAddress || null,
    };
  }
  const result = await sendZohoMail({
    toAddress: RECONCILIATION_NOTICE_EMAIL,
    ccAddress: ccAddress || undefined,
    subject,
    content: wrapEmailDocument({
      bodyHtml: html,
      eyebrow: "SUL Bix",
      title: String(subject || "Internal notice"),
      tone: "brand",
      preheader: "Internal notice. Customers are not copied.",
    }),
    mailFormat: "html",
  });
  return {
    ok: true,
    toAddress: RECONCILIATION_NOTICE_EMAIL,
    ccAddress: ccAddress || null,
    messageId: result?.messageId || null,
  };
}

module.exports = {
  RECONCILIATION_NOTICE_EMAIL,
  DIGITAL_MARKETING_NOTICE_EMAIL,
  noticeCcAddress,
  escapeHtml,
  buildNoticeTable,
  sendInternalNotice,
};
