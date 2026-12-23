const { query } = require("../config/db");
const { EMAIL_FOOTER_HTML, ensureEmailFooter, stripEmailFooter } = require("../utils/emailFooter");
const {
  REUSABLE_EMAIL_PLACEHOLDERS,
  assertEmailPlaceholders,
} = require("../utils/emailPlaceholders");

const DISCONNECT_APOLOGY_TEMPLATE = {
  name: "Apology for disconnection email",
  subject: "Please disregard our disconnection email — {{customerNumber}}",
  bodyHtml: `<p data-slx="1">Dear {{firstName}},</p>
<p>We are sorry. You received an email saying your Starlynx internet service on account <strong>{{customerNumber}}</strong> had been disconnected. That email was sent by mistake.</p>
<p>Please ignore it. Your service was not disconnected, and you do not need to do anything because of that message.</p>
<p>We apologise for the confusion and for any worry it caused.</p>
${EMAIL_FOOTER_HTML}`,
};

async function ensureBuiltinTemplates() {
  const rows = await query(
    `SELECT id FROM email_templates WHERE name = ? LIMIT 1`,
    [DISCONNECT_APOLOGY_TEMPLATE.name]
  );
  if (rows.length) return;
  await query(
    `INSERT INTO email_templates (name, subject, body_html) VALUES (?, ?, ?)`,
    [
      DISCONNECT_APOLOGY_TEMPLATE.name,
      DISCONNECT_APOLOGY_TEMPLATE.subject,
      DISCONNECT_APOLOGY_TEMPLATE.bodyHtml,
    ]
  );
}

function formatRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    subject: row.subject,
    bodyHtml: ensureEmailFooter(row.body_html),
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    updatedBy: row.updated_by != null ? Number(row.updated_by) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeInput(input = {}) {
  const name = String(input.name || "").trim().slice(0, 120);
  const subject = String(input.subject || "").trim().slice(0, 500);
  const editable = stripEmailFooter(String(input.bodyHtml ?? input.body ?? "")).trim();
  if (!name) throw new Error("Template name is required");
  if (!subject) throw new Error("Template subject is required");
  if (!editable) throw new Error("Template message is required");
  assertEmailPlaceholders(subject, REUSABLE_EMAIL_PLACEHOLDERS, "Subject");
  assertEmailPlaceholders(editable, REUSABLE_EMAIL_PLACEHOLDERS, "Message");
  return { name, subject, bodyHtml: ensureEmailFooter(editable) };
}

async function listTemplates() {
  await ensureBuiltinTemplates();
  const rows = await query(
    `SELECT * FROM email_templates ORDER BY name ASC, id ASC`
  );
  return rows.map(formatRow);
}

async function getTemplate(id) {
  const rows = await query(`SELECT * FROM email_templates WHERE id = ? LIMIT 1`, [
    Number(id),
  ]);
  return formatRow(rows[0]);
}

async function createTemplate(input, userId = null) {
  const { name, subject, bodyHtml } = normalizeInput(input);
  const result = await query(
    `INSERT INTO email_templates (name, subject, body_html, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?)`,
    [name, subject, bodyHtml, userId, userId]
  );
  return getTemplate(result.insertId);
}

async function updateTemplate(id, input, userId = null) {
  const { name, subject, bodyHtml } = normalizeInput(input);
  const result = await query(
    `UPDATE email_templates
     SET name = ?, subject = ?, body_html = ?, updated_by = ?
     WHERE id = ?`,
    [name, subject, bodyHtml, userId, Number(id)]
  );
  if (!result.affectedRows) return null;
  return getTemplate(id);
}

async function deleteTemplate(id) {
  const result = await query(`DELETE FROM email_templates WHERE id = ?`, [Number(id)]);
  return result.affectedRows > 0;
}

module.exports = {
  DISCONNECT_APOLOGY_TEMPLATE,
  ensureBuiltinTemplates,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
};
