/**
 * Fixed closing for every customer email template.
 * Kept out of the editable message and appended when a template is saved or sent.
 */

const NO_REPLY_LINE =
  "This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.";

const EMAIL_FOOTER_HTML = `<p align="left" style="margin:32px 0 0;padding-top:20px;border-top:1px solid #ececec;font-size:13px;line-height:1.6;color:#6b7280;text-align:left;">${NO_REPLY_LINE}</p>
<p align="left" style="margin:16px 0 0;font-size:15px;line-height:1.5;color:#111111;text-align:left;">Thank you,<br/>Starlynx Customer Support</p>`;

function paragraphText(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Closing lines that must not remain in the editable part of a template. */
function isFooterParagraph(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (/^this is a no-reply email\b/i.test(t)) return true;
  if (
    /^if this was unexpected or you wish to reconnect\b/i.test(t) &&
    /wecare@sulsolutions\.biz/i.test(t)
  ) {
    return true;
  }
  if (
    /^to restore service after payment\b/i.test(t) &&
    /no-reply email/i.test(t)
  ) {
    return true;
  }
  if (
    /^if you would like to (?:reply|reschedule)\b/i.test(t) &&
    /wecare@sulsolutions\.biz/i.test(t)
  ) {
    return true;
  }
  if (
    /^if you have any (?:issues|questions), please email wecare@sulsolutions\.biz\b/i.test(
      t
    )
  ) {
    return true;
  }
  if (/^(?:thank you|regards),\s*starlynx (?:customer support|billing)$/i.test(t)) {
    return true;
  }
  if (/^(?:thank you|regards),$/i.test(t)) return true;
  if (/^starlynx (?:customer support|billing)$/i.test(t)) return true;
  return false;
}

function stripEmailFooter(html) {
  const src = String(html || "");
  if (!src) return "";
  let changed = false;
  const out = src.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi, (block) => {
    if (!isFooterParagraph(paragraphText(block))) return block;
    changed = true;
    return "";
  });
  if (!changed) return src;
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function ensureEmailFooter(html) {
  const body = stripEmailFooter(html).trim();
  if (!body) return EMAIL_FOOTER_HTML;
  return `${body}\n${EMAIL_FOOTER_HTML}`;
}

module.exports = {
  NO_REPLY_LINE,
  EMAIL_FOOTER_HTML,
  isFooterParagraph,
  stripEmailFooter,
  ensureEmailFooter,
};
