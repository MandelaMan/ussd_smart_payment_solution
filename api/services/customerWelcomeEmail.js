/**
 * Configurable lifecycle emails to customers (welcome, upgrade, move, etc.).
 */
const {
  getCustomerEmailSettings,
  CUSTOMER_EMAIL_TEMPLATE_DEFS,
  CUSTOMER_EMAIL_TEMPLATE_KEYS,
  customerEmailMustSend,
} = require("./appSettingsStore");
const { PAUSE_POLICY_TEXT } = require("../utils/pauseCredit");
const {
  sendZohoMail,
  isZohoMailConfigured,
  loadMailIdentity,
} = require("../utils/zohoMail");
const { resolveOperationalEmailRecipients } = require("../utils/b2bBilling");
const customerEmailStore = require("./customerEmailStore");
const { logActivity } = require("./activityLogStore");
const { ensureEmailFooter } = require("../utils/emailFooter");
const { wrapEmailDocument, chromeForTemplate } = require("../utils/emailLayout");
const {
  LIFECYCLE_EMAIL_PLACEHOLDERS: PLACEHOLDER_KEYS,
} = require("../utils/emailPlaceholders");

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyTemplate(template, vars, { escape = false } = {}) {
  let out = String(template || "");
  for (const key of PLACEHOLDER_KEYS) {
    const raw = vars[key] != null ? String(vars[key]) : "";
    const value = escape ? escapeHtml(raw) : raw;
    out = out.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "gi"), value);
  }
  return out;
}

function formatKes(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  return `KES ${n.toLocaleString("en-KE")}`;
}

function buildCustomerTemplateVars(customer, extra = {}) {
  const firstName = String(customer?.firstName || "").trim();
  const lastName = String(customer?.lastName || "").trim();
  const fullName =
    String(customer?.fullName || "").trim() ||
    [firstName, lastName].filter(Boolean).join(" ");
  const { toAddress, ccAddresses } = resolveOperationalEmailRecipients(customer);
  const packagePriceRaw =
    extra.packagePrice != null
      ? extra.packagePrice
      : customer?.packagePrice != null
        ? customer.packagePrice
        : "";

  const base = {
    firstName: firstName || fullName.split(" ")[0] || "Customer",
    lastName,
    fullName: fullName || "Customer",
    customerNumber: String(customer?.customerNumber || "").trim(),
    email: toAddress || String(customer?.email || "").trim(),
    phone: String(customer?.phone || customer?.agencyPhone || "").trim(),
    buildingName: String(customer?.buildingName || "").trim(),
    apartmentNumber: String(customer?.apartmentNumber || "").trim(),
    productName: String(
      extra.productName != null ? extra.productName : customer?.productName || ""
    ).trim(),
    productMbps: String(
      extra.productMbps != null
        ? extra.productMbps
        : customer?.productMbps != null
          ? customer.productMbps
          : ""
    ).trim(),
    paymentFrequency: String(
      extra.paymentFrequency != null
        ? extra.paymentFrequency
        : customer?.paymentFrequency || ""
    ).trim(),
    packagePrice: "",
    previousProductName: "",
    previousMbps: "",
    previousApartment: "",
    previousCustomerNumber: "",
    cancellationReason: "",
    pauseStartDate: "",
    pauseEndDate: "",
    pauseReason: "",
    pauseCreditDays: "",
    pauseCreditedDueDate: "",
    pauseCreditAmount: "",
    pauseCreditNote: "",
    pausePolicy: PAUSE_POLICY_TEXT,
    pauseAllowanceNote: "",
    serviceOffDate: "",
    serviceOnDate: "",
    serviceSwitchNote: "",
    trialEndsAt: String(
      extra.trialEndsAt != null
        ? extra.trialEndsAt
        : customer?.trialEndsAt || ""
    )
      .trim()
      .slice(0, 10),
    installationDate: "",
    installationTime: "",
    installationDateTime: "",
    technicianName: "",
    referralDiscountPercent: "",
    referralDiscountedPrice: "",
    referredCustomerNumber: "",
    referredCustomerName: "",
    campaignName: "",
    actionTitle: "",
    actionTypeName: "",
    dueDate: "",
    assignedStaff: "",
    actionNotes: "",
    checklistSummary: "",
    toAddress,
    ccAddresses,
  };

  if (
    typeof packagePriceRaw === "number" ||
    (packagePriceRaw !== "" &&
      packagePriceRaw != null &&
      !String(packagePriceRaw).startsWith("KES"))
  ) {
    base.packagePrice = formatKes(packagePriceRaw);
  } else {
    base.packagePrice = String(packagePriceRaw || "").trim();
  }

  if (
    extra.referralDiscountedPrice != null &&
    extra.referralDiscountedPrice !== "" &&
    !String(extra.referralDiscountedPrice).startsWith("KES")
  ) {
    base.referralDiscountedPrice = formatKes(extra.referralDiscountedPrice);
  }

  for (const key of PLACEHOLDER_KEYS) {
    if (extra[key] != null && extra[key] !== "") {
      if (key === "packagePrice" && !String(extra[key]).startsWith("KES")) {
        base.packagePrice = formatKes(extra[key]);
      } else {
        base[key] = String(extra[key]).trim();
      }
    }
  }

  return base;
}

function ensureInstallationBlock(bodyHtml, vars) {
  const dt = String(vars.installationDateTime || "").trim();
  if (!dt) return bodyHtml;
  const tech = String(vars.technicianName || "").trim();
  const alreadyHasSlot =
    /\{\{\s*installationDateTime\s*\}\}/i.test(bodyHtml) ||
    bodyHtml.includes(dt);
  let html = bodyHtml;
  if (!alreadyHasSlot) {
    const block = `<p><strong>Installation:</strong> ${escapeHtml(dt)}${
      tech ? `<br/><strong>Technician:</strong> ${escapeHtml(tech)}` : ""
    }</p>`;
    if (/<p\b[^>]*>\s*Thank you/i.test(html)) {
      html = html.replace(/<p(\b[^>]*)>\s*Thank you/i, `${block}\n<p$1>Thank you`);
    } else {
      html = `${html}\n${block}`;
    }
  } else if (
    tech &&
    !html.includes(escapeHtml(tech)) &&
    !html.includes(tech) &&
    !/\{\{\s*technicianName\s*\}\}/i.test(html)
  ) {
    html = html.replace(
      dt,
      `${dt}<br/><strong>Technician:</strong> ${escapeHtml(tech)}`
    );
  }
  return html;
}

function wrapLifecycleHtml(bodyHtml, options = {}) {
  const chrome = chromeForTemplate(options.templateKey || options.key);
  return wrapEmailDocument({
    bodyHtml,
    eyebrow: options.eyebrow || chrome.eyebrow || "Starlynx",
    title: options.title != null ? options.title : chrome.title || "",
    tone: options.tone || chrome.tone || "brand",
    preheader: options.preheader != null ? options.preheader : chrome.preheader || "",
    assetOrigin: options.assetOrigin,
  });
}

/**
 * Best-effort lifecycle email. Never throws for missing config / recipient.
 */
async function sendCustomerLifecycleEmail(
  templateKey,
  customer,
  { createdBy = null, extraVars = {} } = {}
) {
  if (!CUSTOMER_EMAIL_TEMPLATE_DEFS[templateKey]) {
    return { ok: false, skipped: true, reason: "unknown_template" };
  }
  if (!customer) {
    return { ok: false, skipped: true, reason: "no_customer" };
  }

  let settings;
  try {
    settings = await getCustomerEmailSettings();
  } catch (e) {
    console.warn(`${templateKey} email settings lookup failed:`, e.message);
    return {
      ok: false,
      skipped: true,
      reason: "settings_error",
      error: e.message,
    };
  }

  const def = CUSTOMER_EMAIL_TEMPLATE_DEFS[templateKey];
  const mustSend = customerEmailMustSend(templateKey);
  const template =
    settings.templates?.[templateKey] ||
    (mustSend
      ? {
          enabled: true,
          subject: def.defaultSubject,
          bodyHtml: def.defaultBodyHtml,
          ccEmails: [],
        }
      : null);
  if (!template?.enabled && !mustSend) {
    return { ok: false, skipped: true, reason: "disabled" };
  }

  if (!isZohoMailConfigured()) {
    return { ok: false, skipped: true, reason: "mail_not_configured" };
  }

  const vars = buildCustomerTemplateVars(customer, extraVars);
  const toAddress = vars.toAddress;
  if (!toAddress || !toAddress.includes("@")) {
    return { ok: false, skipped: true, reason: "no_email" };
  }

  const label =
    CUSTOMER_EMAIL_TEMPLATE_DEFS[templateKey].label || templateKey;
  const subject = applyTemplate(template.subject, vars);
  const templatedBody = ensureEmailFooter(
    applyTemplate(template.bodyHtml, vars, { escape: false })
  );
  const bodyInner =
    templateKey === "welcome" || templateKey === "apartment_move"
      ? ensureInstallationBlock(templatedBody, vars)
      : templatedBody;
  const content = wrapLifecycleHtml(bodyInner, { templateKey });
  const ccAddress = [
    ...new Set(
      [...(vars.ccAddresses || []), ...(template.ccEmails || [])]
        .map((value) => String(value || "").trim())
        .filter((value) => value.includes("@"))
        .filter(
          (value) => value.toLowerCase() !== toAddress.toLowerCase()
        )
    ),
  ].join(",");

  try {
    const identity = await loadMailIdentity();
    const result = await sendZohoMail({
      toAddress,
      subject,
      content,
      ccAddress: ccAddress || undefined,
      mailFormat: "html",
    });

    try {
      await customerEmailStore.createMessage({
        customerId: customer.id,
        direction: "outbound",
        fromAddress: identity.fromAddress,
        toAddress,
        subject,
        bodyHtml: content,
        zohoMessageId: result?.messageId || null,
        status: "sent",
        createdBy,
      });
    } catch {
      /* local history optional */
    }

    try {
      await logActivity({
        eventType: `customer_${templateKey}_email`,
        title: `${label} email sent`,
        message: `${label} email to ${toAddress} for ${vars.customerNumber}`,
        source: "admin",
        status: "success",
        customerRef: vars.customerNumber || String(customer.id),
        metadata: {
          templateKey,
          toAddress,
          subject,
          messageId: result?.messageId || null,
          cc: [
            ...(vars.ccAddresses || []),
            ...(template.ccEmails || []),
          ],
        },
      });
    } catch {
      /* activity optional */
    }

    return {
      ok: true,
      templateKey,
      toAddress,
      subject,
      messageId: result?.messageId || null,
    };
  } catch (e) {
    console.warn(
      `${templateKey} email failed for customer ${customer.id}:`,
      e.message
    );
    try {
      await logActivity({
        eventType: `customer_${templateKey}_email`,
        title: `${label} email failed`,
        message: e.message || `Failed to send ${label} email`,
        source: "admin",
        status: "failed",
        customerRef: vars.customerNumber || String(customer.id),
        metadata: { templateKey, toAddress, error: e.message },
      });
    } catch {
      /* ignore */
    }
    return {
      ok: false,
      templateKey,
      error: e.message || `${label} email failed`,
    };
  }
}

async function sendCustomerWelcomeEmail(customer, options = {}) {
  const results = [];
  const welcome = await sendCustomerLifecycleEmail("welcome", customer, options);
  results.push(welcome);

  const trialOn =
    customer?.trialPeriodEnabled === true ||
    customer?.trialPeriod === true ||
    Boolean(customer?.trialEndsAt);
  if (trialOn) {
    results.push(
      await sendCustomerLifecycleEmail("trial_started", customer, {
        ...options,
        extraVars: {
          trialEndsAt: customer.trialEndsAt || options.extraVars?.trialEndsAt,
          ...(options.extraVars || {}),
        },
      })
    );
  }

  return {
    ok: results.some((r) => r.ok),
    results,
    ...(welcome.ok ? welcome : results.find((r) => r.ok) || welcome),
  };
}

module.exports = {
  sendCustomerLifecycleEmail,
  sendCustomerWelcomeEmail,
  applyTemplate,
  buildCustomerTemplateVars,
  buildWelcomeVars: buildCustomerTemplateVars,
  PLACEHOLDER_KEYS,
  wrapWelcomeHtml: wrapLifecycleHtml,
  wrapLifecycleHtml,
  ensureInstallationBlock,
  CUSTOMER_EMAIL_TEMPLATE_KEYS,
};
