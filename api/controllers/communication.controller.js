const customerStore = require("../services/customerModuleStore");
const customerEmailStore = require("../services/customerEmailStore");
const emailTemplateStore = require("../services/emailTemplateStore");
const emailTemplateTest = require("../services/emailTemplateTest");
const {
  resolvePartnerAccessFromReq,
  partnerCanViewCustomer,
} = require("../rbac/partnerAccess");
const appSettingsStore = require("../services/appSettingsStore");
const {
  sendZohoMail,
  isZohoMailConfigured,
  getZohoMailConfig,
  searchZohoMailConversation,
  loadMailIdentity,
  clearMailAccountCache,
} = require("../utils/zohoMail");
const { logActivity } = require("../services/activityLogStore");
const { emitAdminUpdate } = require("../lib/adminEvents");
const { ensureEmailFooter, stripEmailFooter } = require("../utils/emailFooter");
const { wrapEmailDocument } = require("../utils/emailLayout");

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

function parseAttachments(raw) {
  if (!raw) return [];
  let list = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      throw new Error("Invalid attachments payload");
    }
  }
  if (!Array.isArray(list)) throw new Error("Attachments must be an array");
  if (list.length > MAX_ATTACHMENTS) {
    throw new Error(`Maximum ${MAX_ATTACHMENTS} attachments allowed`);
  }

  return list.map((item, index) => {
    const fileName = String(item?.fileName || item?.name || `file-${index + 1}`).slice(
      0,
      200
    );
    const contentType = String(item?.contentType || item?.mimeType || "application/octet-stream");
    const base64 = String(item?.contentBase64 || item?.base64 || "").replace(
      /^data:[^;]+;base64,/,
      ""
    );
    if (!base64) {
      throw new Error(`Attachment "${fileName}" is empty`);
    }
    const buffer = Buffer.from(base64, "base64");
    if (!buffer.length) {
      throw new Error(`Attachment "${fileName}" could not be decoded`);
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment "${fileName}" exceeds 8MB limit`);
    }
    return { fileName, contentType, buffer };
  });
}

function preferRichText(a, b) {
  const left = a == null ? "" : String(a);
  const right = b == null ? "" : String(b);
  if (!left.trim()) return right || null;
  if (!right.trim()) return left || null;
  return right.length > left.length ? right : left;
}

function mergeConversations(localMessages, zohoMessages) {
  const byKey = new Map();

  for (const msg of localMessages) {
    const key = msg.zohoMessageId
      ? `z:${msg.zohoMessageId}`
      : `l:${msg.localId || msg.id}`;
    byKey.set(key, msg);
  }

  for (const msg of zohoMessages) {
    const key = msg.zohoMessageId ? `z:${msg.zohoMessageId}` : msg.id;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...msg,
        ...existing,
        summary: preferRichText(existing.summary, msg.summary) || existing.summary,
        bodyHtml: preferRichText(existing.bodyHtml, msg.bodyHtml),
        bodyText: preferRichText(existing.bodyText, msg.bodyText),
        attachmentNames:
          (msg.attachmentNames?.length || 0) > (existing.attachmentNames?.length || 0)
            ? msg.attachmentNames
            : existing.attachmentNames?.length
              ? existing.attachmentNames
              : msg.attachmentNames,
      });
    } else {
      byKey.set(key, msg);
    }
  }

  return [...byKey.values()].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return ta - tb;
  });
}

async function getSuggestedCcEmails() {
  try {
    const settings = await appSettingsStore.getCustomerEmailSettings();
    const fromTemplates = Object.values(settings?.templates || {}).flatMap(
      (t) => t?.ccEmails || []
    );
    return appSettingsStore.normalizeEmailList([
      ...(settings?.invoiceCcEmails || []),
      ...(settings?.welcomeCcEmails || []),
      ...fromTemplates,
    ]);
  } catch {
    return [];
  }
}

async function getChannelStatus(_req, res) {
  const whatsappLeadBot = require("../services/whatsappLeadBot");
  res.json({
    email: {
      ...(await getZohoMailConfig()),
      suggestedCcEmails: await getSuggestedCcEmails(),
    },
    whatsapp: await whatsappLeadBot.getStatus(),
  });
}

async function listCustomerEmailConversation(req, res, next) {
  try {
    const customerId = Number(req.params.customerId);
    if (!Number.isFinite(customerId) || customerId <= 0) {
      return res.status(400).json({ error: "customerId is required" });
    }

    const customer = await customerStore.getCustomerById(customerId);
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const { resolveEffectiveCustomerEmail } = require("../utils/b2bBilling");
    const email = String(
      req.query.email ||
        customer.email ||
        resolveEffectiveCustomerEmail(customer) ||
        ""
    )
      .trim()
      .toLowerCase();

    const identity = await loadMailIdentity();
    const local = await customerEmailStore.listByCustomerId(customerId);
    let zoho = [];
    if (email.includes("@") && isZohoMailConfigured()) {
      zoho = await searchZohoMailConversation(email, { limit: 50 });
    }

    res.json({
      customerId,
      mailbox: {
        fromAddress: identity.fromAddress,
        fromName: identity.fromName,
      },
      email: email || null,
      messages: mergeConversations(local, zoho),
    });
  } catch (err) {
    next(err);
  }
}

const ZOHO_NOT_CONFIGURED_ERROR =
  "Zoho Mail is not configured — set ZOHO_MAIL_REFRESH_TOKEN in .env with ZohoMail.messages scope";

function bodyToHtml(body) {
  return body.includes("<")
    ? body
    : `<div style="font-family:sans-serif;white-space:pre-wrap">${body
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")}</div>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Values for {{placeholder}} tokens in reusable template subjects and bodies.
 *  Keys must match REUSABLE_EMAIL_PLACEHOLDERS in utils/emailPlaceholders.js.
 */
function templateVariables(customer) {
  return {
    firstName: customer.firstName || "",
    lastName: customer.lastName || "",
    fullName: customer.fullName || "",
    customerNumber: customer.customerNumber || "",
    email: customer.email || "",
    phone: customer.phone || "",
    packageName: customer.planName || customer.productName || "",
    popName: customer.popName || "",
    buildingName: customer.buildingName || "",
    apartmentNumber: customer.apartmentNumber || "",
    paymentFrequency: customer.paymentFrequency || "",
  };
}

function applyTemplateVariables(text, vars, { html = false } = {}) {
  return String(text || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match;
    return html ? escapeHtml(vars[key]) : String(vars[key]);
  });
}

/**
 * Send one email to a customer via Zoho Mail and record it in the customer's
 * email history + activity log. Throws with `statusCode` for caller-facing errors.
 */
async function deliverCustomerEmail({
  customer,
  subject,
  html,
  to,
  cc,
  attachments = [],
  identity,
  user,
  activityTitle = "Customer email sent",
  extraMetadata = {},
}) {
  const { resolveOperationalEmailRecipients } = require("../utils/b2bBilling");
  const operational = resolveOperationalEmailRecipients(customer);
  const toAddress = String(to || customer.email || operational.toAddress || "").trim();
  if (!toAddress || !toAddress.includes("@")) {
    const err = new Error("Customer has no email on file — provide a recipient address");
    err.statusCode = 400;
    throw err;
  }
  const manualCc = appSettingsStore.normalizeEmailList(cc, []);
  const ccList = [
    ...new Set([
      ...manualCc,
      ...operational.ccAddresses.map((value) => value.toLowerCase()),
    ]),
  ].filter((value) => value !== toAddress.toLowerCase());
  const ccAddress = ccList.join(",");

  const result = await sendZohoMail({
    toAddress,
    subject,
    content: wrapEmailDocument({
      bodyHtml: html,
      eyebrow: "Starlynx",
      preheader: "",
    }),
    ccAddress: ccAddress || undefined,
    attachments,
  });

  let saved = null;
  try {
    saved = await customerEmailStore.createMessage({
      customerId: customer.id,
      direction: "outbound",
      fromAddress: identity.fromAddress,
      toAddress,
      subject,
      bodyHtml: html,
      attachmentNames: result.attachmentNames || attachments.map((a) => a.fileName),
      zohoMessageId: result?.messageId || null,
      status: "sent",
      createdBy: user?.id || null,
    });
  } catch {
    /* local history optional if migration pending */
  }

  try {
    await logActivity({
      eventType: "communication_email",
      title: activityTitle,
      message: `Email to ${toAddress}: ${subject}`,
      source: "admin",
      status: "success",
      customerRef: customer.customerNumber || String(customer.id),
      metadata: {
        toAddress,
        ccAddresses: ccList,
        subject,
        customerId: customer.id,
        messageId: result?.messageId || null,
        fromAddress: identity.fromAddress,
        attachmentNames: result.attachmentNames || [],
        ...extraMetadata,
      },
    });
  } catch {
    /* activity optional */
  }

  return { toAddress, ccList, saved, attachmentNames: result.attachmentNames || [] };
}

async function sendCustomerEmail(req, res, next) {
  try {
    if (!isZohoMailConfigured()) {
      return res.status(503).json({ error: ZOHO_NOT_CONFIGURED_ERROR });
    }

    const customerId = Number(req.body?.customerId);
    if (!Number.isFinite(customerId) || customerId <= 0) {
      return res.status(400).json({ error: "customerId is required" });
    }

    const subject = String(req.body?.subject || "").trim();
    const body = String(req.body?.body || req.body?.content || "").trim();
    if (!subject) return res.status(400).json({ error: "Subject is required" });
    if (!body) return res.status(400).json({ error: "Message body is required" });

    const templateId = Number(req.body?.templateId) || null;
    if (templateId) {
      const template = await emailTemplateStore.getTemplate(templateId);
      if (!template) return res.status(404).json({ error: "Template not found" });
    }

    let attachments = [];
    try {
      attachments = parseAttachments(req.body?.attachments);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const customer = await customerStore.getCustomerById(customerId);
    if (!customer) return res.status(404).json({ error: "Customer not found" });

    const identity = await loadMailIdentity();
    const vars = templateVariables(customer);
    let sent;
    try {
      sent = await deliverCustomerEmail({
        customer,
        subject: applyTemplateVariables(subject, vars),
        html: applyTemplateVariables(
          bodyToHtml(templateId ? ensureEmailFooter(body) : body),
          vars,
          { html: true }
        ),
        to: req.body?.to,
        cc: req.body?.cc,
        attachments,
        identity,
        user: req.user,
      });
    } catch (e) {
      if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
      throw e;
    }

    emitAdminUpdate("communication", {
      action: "email_sent",
      customerId,
    });

    res.json({
      ok: true,
      to: sent.toAddress,
      cc: sent.ccList,
      subject,
      customerId,
      from: identity.fromAddress,
      message: sent.saved,
      attachmentNames: sent.attachmentNames,
    });
  } catch (err) {
    next(err);
  }
}

async function listEmailTemplates(_req, res, next) {
  try {
    res.json({ templates: await emailTemplateStore.listTemplates() });
  } catch (err) {
    next(err);
  }
}

async function createEmailTemplate(req, res, next) {
  try {
    const template = await emailTemplateStore.createTemplate(
      req.body || {},
      req.user?.id || null
    );
    emitAdminUpdate("communication", { action: "template_saved", templateId: template.id });
    res.status(201).json({ ok: true, template });
  } catch (err) {
    if (err.statusCode === 400 || err.message?.includes("required")) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
    next(err);
  }
}

async function updateEmailTemplate(req, res, next) {
  try {
    const template = await emailTemplateStore.updateTemplate(
      req.params.id,
      req.body || {},
      req.user?.id || null
    );
    if (!template) return res.status(404).json({ error: "Template not found" });
    emitAdminUpdate("communication", { action: "template_saved", templateId: template.id });
    res.json({ ok: true, template });
  } catch (err) {
    if (err.statusCode === 400 || err.message?.includes("required")) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
    next(err);
  }
}

async function previewEmailTemplate(req, res, next) {
  try {
    const preview = emailTemplateTest.previewEmailTemplateTest({
      kind: req.body?.kind,
      templateKey: req.body?.templateKey,
      subject: req.body?.subject,
      bodyHtml: req.body?.bodyHtml ?? req.body?.body,
    });
    res.json({
      ok: true,
      subject: preview.subject,
      html: preview.html,
      to: preview.to,
      cc: preview.cc,
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    next(err);
  }
}

async function sendEmailTemplateTest(req, res, next) {
  try {
    const sent = await emailTemplateTest.sendEmailTemplateTest({
      kind: req.body?.kind,
      templateKey: req.body?.templateKey,
      subject: req.body?.subject,
      bodyHtml: req.body?.bodyHtml ?? req.body?.body,
    });
    try {
      await logActivity({
        eventType: "communication_email_test",
        title: "Email template test sent",
        message: `Layout test to ${sent.to} and ${sent.cc.join(", ")}: ${sent.subject}`,
        source: "admin",
        status: "success",
        metadata: {
          toAddress: sent.to,
          ccAddresses: sent.cc,
          subject: sent.subject,
          messageId: sent.messageId,
          kind: req.body?.kind || null,
          templateKey: req.body?.templateKey || null,
        },
      });
    } catch {
      /* activity optional */
    }
    res.json({
      ok: true,
      to: sent.to,
      cc: sent.cc,
      subject: sent.subject,
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    next(err);
  }
}

async function deleteEmailTemplate(req, res, next) {
  try {
    const deleted = await emailTemplateStore.deleteTemplate(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Template not found" });
    emitAdminUpdate("communication", {
      action: "template_deleted",
      templateId: Number(req.params.id),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

const PAYMENT_FREQUENCIES = new Set(["monthly", "quarterly", "yearly", "custom"]);
const MAX_RECIPIENT_RESULTS = 5000;
const MAX_BULK_RECIPIENTS = 500;

async function listEmailRecipients(req, res, next) {
  try {
    const { resolveOperationalEmailRecipients } = require("../utils/b2bBilling");
    const accountStatus = String(req.query.accountStatus || "active");
    const paymentFrequency = String(req.query.paymentFrequency || "");
    const access = resolvePartnerAccessFromReq(req);
    const result = await customerStore.listCustomers({
      hasDstv: access.customerScope === "dstv" ? true : undefined,
      forExport: true,
      page: 1,
      limit: MAX_RECIPIENT_RESULTS,
      sortBy: "customerName",
      sortDir: "asc",
      accountStatus: accountStatus === "all" ? undefined : accountStatus,
      popId: Number(req.query.popId) || undefined,
      planId: Number(req.query.planId) || undefined,
      categoryId: Number(req.query.categoryId) || undefined,
      paymentFrequency: PAYMENT_FREQUENCIES.has(paymentFrequency)
        ? paymentFrequency
        : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    });

    const recipients = result.data.map((customer) => {
      const email = String(
        customer.email || resolveOperationalEmailRecipients(customer).toAddress || ""
      ).trim();
      return {
        id: customer.id,
        fullName: customer.fullName,
        customerNumber: customer.customerNumber,
        email: email.includes("@") ? email : null,
        popId: customer.popId,
        popName: customer.popName,
        buildingName: customer.buildingName,
        apartmentNumber: customer.apartmentNumber,
        planId: customer.planId,
        packageName: customer.planName || customer.productName,
        categoryName: customer.categoryName,
        paymentFrequency: customer.paymentFrequency,
        status: customer.status,
        subscriptionStatus: customer.subscriptionStatus,
      };
    });

    res.json({
      recipients,
      total: result.pagination.total,
      truncated: result.pagination.total > recipients.length,
      maxBulkRecipients: MAX_BULK_RECIPIENTS,
    });
  } catch (err) {
    next(err);
  }
}

async function sendBulkTemplateEmail(req, res, next) {
  try {
    if (!isZohoMailConfigured()) {
      return res.status(503).json({ error: ZOHO_NOT_CONFIGURED_ERROR });
    }

    const ids = [
      ...new Set(
        (Array.isArray(req.body?.customerIds) ? req.body.customerIds : [])
          .map(Number)
          .filter((id) => Number.isFinite(id) && id > 0)
      ),
    ];
    if (!ids.length) return res.status(400).json({ error: "Select at least one customer" });
    if (ids.length > MAX_BULK_RECIPIENTS) {
      return res.status(400).json({
        error: `A single send is limited to ${MAX_BULK_RECIPIENTS} customers`,
      });
    }

    const templateId = Number(req.body?.templateId) || null;
    const template = templateId ? await emailTemplateStore.getTemplate(templateId) : null;
    if (templateId && !template) {
      return res.status(404).json({ error: "Template not found" });
    }

    const subjectTemplate = String(req.body?.subject ?? template?.subject ?? "").trim();
    const rawBody = String(req.body?.body ?? template?.bodyHtml ?? "").trim();
    if (!subjectTemplate) return res.status(400).json({ error: "Subject is required" });
    if (!stripEmailFooter(rawBody).trim()) {
      return res.status(400).json({ error: "Message body is required" });
    }
    const bodyTemplate = template ? ensureEmailFooter(rawBody) : rawBody;

    let attachments = [];
    try {
      attachments = parseAttachments(req.body?.attachments);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const identity = await loadMailIdentity();
    const access = resolvePartnerAccessFromReq(req);
    const results = [];
    for (const customerId of ids) {
      const customer = await customerStore.getCustomerById(customerId);
      if (!customer || !partnerCanViewCustomer(access, customer)) {
        results.push({ customerId, ok: false, error: "Customer not found" });
        continue;
      }
      const vars = templateVariables(customer);
      try {
        const sent = await deliverCustomerEmail({
          customer,
          subject: applyTemplateVariables(subjectTemplate, vars),
          html: applyTemplateVariables(bodyToHtml(bodyTemplate), vars, { html: true }),
          cc: req.body?.cc,
          attachments,
          identity,
          user: req.user,
          activityTitle: "Template email sent",
          extraMetadata: {
            templateId: template?.id || null,
            templateName: template?.name || null,
          },
        });
        results.push({ customerId, ok: true, to: sent.toAddress });
      } catch (e) {
        results.push({ customerId, ok: false, error: e.message });
      }
    }

    const sentCount = results.filter((r) => r.ok).length;
    emitAdminUpdate("communication", {
      action: "bulk_email_sent",
      templateId: template?.id || null,
      sent: sentCount,
    });

    res.json({
      ok: sentCount > 0,
      sent: sentCount,
      failed: results.length - sentCount,
      results,
    });
  } catch (err) {
    next(err);
  }
}

async function updateCommunicationEmailSettings(req, res, next) {
  try {
    const saved = await appSettingsStore.saveCommunicationEmailSettings(
      {
        fromAddress: req.body?.fromAddress,
        fromName: req.body?.fromName,
        accountId: req.body?.accountId,
        invoiceCcEmails: req.body?.invoiceCcEmails,
      },
      req.user?.id || null
    );
    clearMailAccountCache();
    emitAdminUpdate("settings", { action: "communication_email_updated" });
    res.json({
      ok: true,
      email: {
        ...(await getZohoMailConfig()),
        ...saved,
      },
    });
  } catch (err) {
    if (err.message?.includes("required") || err.message?.includes("valid")) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
}

async function getCustomerEmailSettings(req, res, next) {
  try {
    const customerEmail = await appSettingsStore.getCustomerEmailSettings();
    res.json({ ok: true, customerEmail });
  } catch (err) {
    next(err);
  }
}

async function updateCustomerEmailSettings(req, res, next) {
  try {
    const saved = await appSettingsStore.saveCustomerEmailSettings(
      {
        welcomeEnabled: req.body?.welcomeEnabled,
        welcomeSubject: req.body?.welcomeSubject,
        welcomeBodyHtml: req.body?.welcomeBodyHtml,
        welcomeCcEmails: req.body?.welcomeCcEmails,
        invoiceCcEmails: req.body?.invoiceCcEmails,
        templates: req.body?.templates,
      },
      req.user?.id || null
    );
    emitAdminUpdate("settings", { action: "customer_email_updated" });
    res.json({
      ok: true,
      customerEmail: saved,
    });
  } catch (err) {
    if (
      err.statusCode === 400 ||
      err.message?.includes("required") ||
      err.message?.includes("valid")
    ) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
}

async function uploadEmailImage(req, res, next) {
  try {
    const mediaStore = require("../services/mediaStore");
    const item = await mediaStore.saveMedia({
      contentBase64: req.body?.contentBase64,
      fileName: req.body?.fileName || "image",
      uploadedBy: req.user?.id || null,
    });
    if (item.kind !== "image") {
      return res.status(400).json({ error: "Use a PNG, JPEG, GIF, or WebP image" });
    }
    return res.json({
      ok: true,
      url: item.url,
      path: item.path,
      previewUrl: item.previewUrl,
      item,
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
}

async function listMedia(req, res, next) {
  try {
    const mediaStore = require("../services/mediaStore");
    const items = await mediaStore.listMedia({ kind: req.query.kind });
    return res.json({ ok: true, items });
  } catch (err) {
    return next(err);
  }
}

async function uploadMedia(req, res, next) {
  try {
    const mediaStore = require("../services/mediaStore");
    const item = await mediaStore.saveMedia({
      contentBase64: req.body?.contentBase64,
      fileName: req.body?.fileName,
      uploadedBy: req.user?.id || null,
    });
    emitAdminUpdate("communication", { action: "media_uploaded", mediaId: item.id });
    return res.status(201).json({ ok: true, item });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
}

async function deleteMedia(req, res, next) {
  try {
    const mediaStore = require("../services/mediaStore");
    await mediaStore.deleteMedia(req.params.id);
    emitAdminUpdate("communication", { action: "media_deleted", mediaId: req.params.id });
    return res.json({ ok: true });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
}

async function updateCommunicationWhatsAppSettings(req, res, next) {
  try {
    const whatsappLeadBot = require("../services/whatsappLeadBot");
    const saved = await appSettingsStore.saveCommunicationWhatsAppSettings(
      {
        phoneNumberId: req.body?.phoneNumberId,
        accessToken: req.body?.accessToken,
        appSecret: req.body?.appSecret,
        webhookVerifyToken: req.body?.webhookVerifyToken,
        clickToChatUrl: req.body?.clickToChatUrl,
        welcomeMessage: req.body?.welcomeMessage,
        completeMessage: req.body?.completeMessage,
        outboundTemplate: req.body?.outboundTemplate,
        outboundTemplateLang: req.body?.outboundTemplateLang,
      },
      req.user?.id || null
    );
    whatsappLeadBot.clearWhatsAppClient();
    emitAdminUpdate("settings", { action: "communication_whatsapp_updated" });
    res.json({
      ok: true,
      whatsapp: appSettingsStore.toPublicWhatsAppSettings(saved),
    });
  } catch (err) {
    if (
      err.message?.includes("required") ||
      err.message?.includes("valid") ||
      err.message?.includes("App secret")
    ) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
}

module.exports = {
  getChannelStatus,
  listCustomerEmailConversation,
  sendCustomerEmail,
  listEmailTemplates,
  createEmailTemplate,
  updateEmailTemplate,
  previewEmailTemplate,
  sendEmailTemplateTest,
  deleteEmailTemplate,
  listEmailRecipients,
  sendBulkTemplateEmail,
  updateCommunicationEmailSettings,
  getCustomerEmailSettings,
  updateCustomerEmailSettings,
  updateCommunicationWhatsAppSettings,
  uploadEmailImage,
  listMedia,
  uploadMedia,
  deleteMedia,
};
