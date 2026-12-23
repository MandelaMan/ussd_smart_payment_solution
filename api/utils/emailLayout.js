/**
 * Shared customer and staff email frame.
 * One small logo, a centered column, and left-aligned copy. Inline CSS only.
 * No web fonts or stylesheets, so the HTML stays small for Gmail, Outlook, Apple Mail, Yahoo, and Zoho.
 */

const { rewriteEmailAssetUrls } = require("./emailAssetUrls");

const FONT = "Segoe UI,Roboto,Helvetica,Arial,sans-serif";

const TONE_COLOR = {
  brand: "#0e4858",
  success: "#0f6e56",
  warning: "#8a5a00",
  danger: "#9b2c2c",
};

const BODY_END = "<!--slx:end-->";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Public site that serves /email-images. Localhost cannot be loaded from a customer's inbox. */
function emailPublicOrigin() {
  const candidates = [process.env.PRODUCTION_APP_ORIGIN, process.env.ADMIN_ORIGIN];
  for (const value of candidates) {
    const origin = String(value || "").trim().replace(/\/$/, "");
    if (/^https?:\/\//i.test(origin) && !/localhost|127\.0\.0\.1/i.test(origin)) return origin;
  }
  return "https://app.sulsolutions.biz";
}

function emailLogoHtml() {
  const src = `${emailPublicOrigin()}/email-images/starlynx-logo.png`;
  const img = `<img src="${src}" width="168" height="45" alt="Starlynx Utility" style="display:block;border:0;outline:none;text-decoration:none;width:168px;height:auto;" />`;
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr><td align="center">${img}</td></tr></table>`;
}

/**
 * Dates and money amounts. Kept as one pattern so a sentence and a receipt row
 * bold the same tokens.
 */
const IMPORTANT_SOURCE =
  "KES\\s?\\d[\\d,]*(?:\\.\\d{2})?|\\d{1,2}\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{4}(?:\\s+at\\s+\\d{1,2}:\\d{2}(?:\\s*[AP]M)?)?|\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?(?:\\.\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?)?|\\d{1,2}/\\d{1,2}/\\d{4}";

function importantRuns(text) {
  const src = String(text || "");
  const re = new RegExp(`\\b(?:${IMPORTANT_SOURCE})\\b`, "gi");
  const runs = [];
  let last = 0;
  for (const match of src.matchAll(re)) {
    if (match.index > last) runs.push({ text: src.slice(last, match.index), bold: false });
    runs.push({ text: match[0], bold: true });
    last = match.index + match[0].length;
  }
  if (last < src.length) runs.push({ text: src.slice(last), bold: false });
  if (!runs.length) runs.push({ text: src, bold: false });
  return runs;
}

/** Bold dates and amounts in text. Leaves tags, and text already inside strong, alone. */
function emphasizeHtml(html) {
  let strong = 0;
  return String(html || "").replace(
    /(<\/?strong\b[^>]*>)|(<[^>]+>)|([^<]+)/gi,
    (full, strongTag, tag, text) => {
      if (strongTag) {
        if (/^<\s*\//.test(strongTag)) strong = Math.max(0, strong - 1);
        else strong += 1;
        return strongTag;
      }
      if (tag || strong > 0 || !text) return full;
      return text.replace(
        new RegExp(`\\b(?:${IMPORTANT_SOURCE})\\b`, "gi"),
        (hit) => `<strong>${hit}</strong>`
      );
    }
  );
}

/**
 * Receipt rows: label on the left, value on the right.
 * Values stay regular so a date or amount in bold has contrast.
 * `label` and `value` are inserted as HTML (placeholders or already escaped text).
 */
function emailFacts(rows) {
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><td align="left" style="padding:16px 16px 16px 0;border-bottom:1px solid #ececec;color:#6b7280;font-size:15px;line-height:1.45;text-align:left;vertical-align:top;">${label}</td><td align="right" style="padding:16px 0;border-bottom:1px solid #ececec;color:#111111;font-size:15px;line-height:1.45;font-weight:400;text-align:right;vertical-align:top;">${value}</td></tr>`
    )
    .join("");
  return `<table data-slx="1" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;text-align:left;">${body}</table>`;
}

/** Text link styled as a button. No image. */
function emailButton(href, label) {
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0;"><tr><td align="left"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#0e4858" style="background:#0e4858;border-radius:8px;"><a href="${safeHref}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;">${safeLabel}</a></td></tr></table></td></tr></table>`;
}

const LIFECYCLE_CHROME = {
  welcome: {
    title: "Welcome to Starlynx",
    tone: "success",
    preheader: "Your internet service is set up.",
  },
  trial_started: {
    title: "Your trial has started",
    tone: "success",
    preheader: "Your 30-day Starlynx trial is active.",
  },
  referral_recorded: {
    title: "Referral recorded",
    tone: "brand",
    preheader: "A new customer used your referral.",
  },
  referral_reward: {
    title: "Referral discount applied",
    tone: "success",
    preheader: "Your next subscription includes a referral discount.",
  },
  upgrade: {
    title: "Package upgraded",
    tone: "success",
    preheader: "Your new Starlynx speeds should be available shortly.",
  },
  downgrade: {
    title: "Package changed",
    tone: "brand",
    preheader: "Your Starlynx package has been changed.",
  },
  apartment_move: {
    title: "Move complete",
    tone: "brand",
    preheader: "Your service has moved to a new apartment.",
  },
  cancellation: {
    title: "Subscription cancelled",
    tone: "danger",
    preheader: "Your Starlynx subscription has been cancelled.",
  },
  pause: {
    title: "Service paused",
    tone: "warning",
    preheader: "Your internet is paused. Here is when it switches off and on.",
  },
  disconnect: {
    title: "Service disconnected",
    tone: "danger",
    preheader: "Your Starlynx internet has been disconnected.",
  },
  action_opened: {
    title: "Follow-up opened",
    tone: "brand",
    preheader: "Our team opened a follow-up on your account.",
  },
  action_completed: {
    title: "Follow-up complete",
    tone: "success",
    preheader: "We completed a follow-up on your account.",
  },
  installation_completed: {
    title: "Installation complete",
    tone: "success",
    preheader: "Your Starlynx installation is complete.",
  },
  installation_cancelled: {
    title: "Installation cancelled",
    tone: "warning",
    preheader: "Your scheduled installation was cancelled.",
  },
};

function chromeForTemplate(key) {
  return (
    LIFECYCLE_CHROME[key] || {
      eyebrow: "Starlynx",
      title: "",
      tone: "brand",
      preheader: "",
    }
  );
}

/** Left-align copy that has not chosen its own alignment. Receipt cells keep theirs. */
function leftParagraphs(html) {
  return String(html || "").replace(/<p(\s[^>]*)?>/gi, (full, attrs = "") => {
    if (/text-align\s*:/i.test(full) || /\balign\s*=/i.test(full) || /border-left/i.test(full)) {
      return full;
    }
    if (/style\s*=\s*"/i.test(attrs)) {
      return full.replace(/style\s*=\s*"/i, 'style="text-align:left;');
    }
    return `<p align="left" style="margin:0 0 16px;text-align:left;"${attrs}>`;
  });
}

/** Full-width greeting cards keep their own layout instead of the letter frame. */
function isDesignedCardLayout(html) {
  const src = String(html || "");
  return (
    /data-slx-layout\s*=\s*["']card["']/i.test(src) ||
    /\/email-images\/christmas-tree\.jpg/i.test(src)
  );
}

function wrapDesignedCardDocument(src, { preheader = "", origin = "" } = {}) {
  const hidden = preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}</div>`
    : "";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Starlynx</title><style type="text/css">@media only screen and (max-width:620px){.slx-card-side,.slx-card-copy{display:block!important;width:100%!important;}.slx-card-side img{width:100%!important;max-width:100%!important;height:auto!important;}}</style></head><body style="margin:0;padding:0;background:#eef1f3;">${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef1f3" style="background:#eef1f3;"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;"><tr><td data-slx-body="1" align="center" style="padding:0;font-family:${FONT};">${src}${BODY_END}</td></tr></table></td></tr></table></body></html>`;
  return rewriteEmailAssetUrls(html, origin);
}

function wrapEmailDocument({
  bodyHtml,
  preheader = "",
  eyebrow = "Starlynx",
  title = "",
  assetOrigin,
} = {}) {
  const origin = assetOrigin == null ? emailPublicOrigin() : assetOrigin;
  const raw = rewriteEmailAssetUrls(String(bodyHtml || ""), origin);
  if (/<html[\s>]/i.test(raw)) return raw;
  if (isDesignedCardLayout(raw)) {
    return wrapDesignedCardDocument(raw, { preheader, origin });
  }
  const src = emphasizeHtml(leftParagraphs(raw));
  const hidden = preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}</div>`
    : "";
  const titleHtml = title
    ? `<p align="left" style="margin:28px 0 0;font-size:28px;line-height:1.25;font-weight:700;color:#111111;text-align:left;">${escapeHtml(title)}</p>`
    : "";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(eyebrow)}</title></head><body style="margin:0;padding:0;background:#f6f7f8;">${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f6f7f8" style="background:#f6f7f8;"><tr><td align="center" style="padding:40px 16px;"><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:560px;background:#ffffff;"><tr><td align="left" style="padding:40px 40px 0;font-family:${FONT};text-align:left;">${emailLogoHtml()}${titleHtml}</td></tr><tr><td data-slx-body="1" align="left" style="padding:20px 40px 44px;font-family:${FONT};font-size:16px;line-height:1.6;color:#3c3c3c;text-align:left;">${src}${BODY_END}</td></tr></table></td></tr></table></body></html>`;
  return rewriteEmailAssetUrls(html, origin);
}

function appendInsideEmail(html, extraHtml) {
  const src = String(html || "");
  const extra = String(extraHtml || "");
  if (!extra) return src;
  if (src.includes(BODY_END)) return src.replace(BODY_END, `${extra}${BODY_END}`);
  return `${src}${extra}`;
}

module.exports = {
  FONT,
  TONE_COLOR,
  escapeHtml,
  emailPublicOrigin,
  emailLogoHtml,
  emailFacts,
  emailButton,
  importantRuns,
  emphasizeHtml,
  wrapEmailDocument,
  isDesignedCardLayout,
  rewriteEmailAssetUrls,
  appendInsideEmail,
  LIFECYCLE_CHROME,
  chromeForTemplate,
};
