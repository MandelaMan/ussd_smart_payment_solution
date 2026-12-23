/**
 * Unedited lifecycle bodies from before the lightweight layout.
 * Used only to detect saved copies that were never customized.
 */

const LEGACY_DEFAULT_BODY_HTML = {
  "welcome": "<p>Dear {{firstName}},</p>\n<p>Welcome to <strong>Starlynx</strong>! Your internet service has been set up.</p>\n<p>\n  <strong>Account number:</strong> {{customerNumber}}<br/>\n  <strong>Building:</strong> {{buildingName}}<br/>\n  <strong>Apartment:</strong> {{apartmentNumber}}<br/>\n  <strong>Package:</strong> {{productName}}<br/>\n  <strong>Installation:</strong> {{installationDateTime}}\n</p>\n<p>Please use your account number as the M-Pesa Paybill reference for payments.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "upgrade": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx package has been upgraded.</p>\n<p>\n  <strong>Account:</strong> {{customerNumber}}<br/>\n  <strong>Previous package:</strong> {{previousProductName}} ({{previousMbps}} Mbps)<br/>\n  <strong>New package:</strong> {{productName}} ({{productMbps}} Mbps)<br/>\n  <strong>Billing:</strong> {{paymentFrequency}} · {{packagePrice}}\n</p>\n<p>Your new speeds should be available shortly.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "downgrade": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx package has been changed as requested.</p>\n<p>\n  <strong>Account:</strong> {{customerNumber}}<br/>\n  <strong>Previous package:</strong> {{previousProductName}} ({{previousMbps}} Mbps)<br/>\n  <strong>New package:</strong> {{productName}} ({{productMbps}} Mbps)<br/>\n  <strong>Billing:</strong> {{paymentFrequency}} · {{packagePrice}}\n</p>\n<p>If a credit applies, it will appear on your Zoho Books account.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "apartment_move": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx service has been moved to a new apartment.</p>\n<p>\n  <strong>Previous account:</strong> {{previousCustomerNumber}} (apt {{previousApartment}})<br/>\n  <strong>New account:</strong> {{customerNumber}} (apt {{apartmentNumber}})<br/>\n  <strong>Building:</strong> {{buildingName}}<br/>\n  <strong>Package:</strong> {{productName}}<br/>\n  <strong>Installation:</strong> {{installationDateTime}}\n</p>\n<p>Please use your <strong>new</strong> account number as the M-Pesa Paybill reference going forward.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "cancellation": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx subscription on account <strong>{{customerNumber}}</strong> has been cancelled.</p>\n<p>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}<br/>\n  <strong>Package:</strong> {{productName}}<br/>\n  <strong>Reason:</strong> {{cancellationReason}}\n</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "pause": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx internet service on account <strong>{{customerNumber}}</strong> has been paused.</p>\n<p>{{serviceSwitchNote}}</p>\n<p>\n  <strong>Service switched off:</strong> {{serviceOffDate}}<br/>\n  <strong>Service switched on:</strong> {{serviceOnDate}}<br/>\n  <strong>Away period:</strong> {{pauseStartDate}} → {{pauseEndDate}}<br/>\n  <strong>Reason:</strong> {{pauseReason}}<br/>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}\n</p>\n<p><strong>Pause policy.</strong> Each paid period you may pause for up to 1 week on a monthly plan, 2 weeks on a quarterly plan, or 1 month on a yearly plan. Those days can be used in shorter stays until the allowance for that period is finished. A new allowance starts after your next payment. Days you are away are credited to your next subscription.</p>\n<p>{{pauseAllowanceNote}}</p>\n<p>{{pauseCreditNote}}</p>\n<p>Service stays off until it is switched back on. You can ask us to resume sooner.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "disconnect": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx internet service on account <strong>{{customerNumber}}</strong> has been disconnected.</p>\n<p>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}<br/>\n  <strong>Package:</strong> {{productName}}\n</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "trial_started": "<p>Dear {{firstName}},</p>\n<p>Your 30-day Starlynx trial is active.</p>\n<p>\n  <strong>Account:</strong> {{customerNumber}}<br/>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}<br/>\n  <strong>Package:</strong> {{productName}}<br/>\n  <strong>Trial ends:</strong> {{trialEndsAt}}\n</p>\n<p>After the trial, billing continues on your selected plan. Use your account number as the M-Pesa Paybill reference.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "referral_recorded": "<p>Dear {{firstName}},</p>\n<p>A new Starlynx customer has been registered using your referral.</p>\n<p>\n  <strong>Referred customer:</strong> {{referredCustomerName}} ({{referredCustomerNumber}})<br/>\n  <strong>Your account:</strong> {{customerNumber}}<br/>\n  <strong>Pending reward:</strong> {{referralDiscountPercent}}% off your next subscription after they complete their first payment\n</p>\n<p>We will email you again when the discount is applied to your next billing cycle.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "referral_reward": "<p>Dear {{firstName}},</p>\n<p>Thank you for referring a new Starlynx customer (<strong>{{referredCustomerNumber}}</strong>).</p>\n<p>As a thank you, your <strong>next subscription</strong> will be discounted by <strong>{{referralDiscountPercent}}%</strong>.</p>\n<p>\n  <strong>Your account:</strong> {{customerNumber}}<br/>\n  <strong>Usual package price:</strong> {{packagePrice}}<br/>\n  <strong>Next cycle with referral discount:</strong> {{referralDiscountedPrice}}\n</p>\n<p>After that billing cycle, your recurring amount returns to the normal package price automatically.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "action_opened": "<p>Dear {{firstName}},</p>\n<p>Our team has opened a follow-up on your Starlynx account <strong>{{customerNumber}}</strong>.</p>\n<p>\n  <strong>Type:</strong> {{actionTypeName}}<br/>\n  <strong>Details:</strong> {{actionTitle}}<br/>\n  <strong>Scheduled for:</strong> {{dueDate}}<br/>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}\n</p>\n<p>{{actionNotes}}</p>\n<p>{{checklistSummary}}</p>\n<p>A team member may contact you if we need access to the apartment or equipment.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "action_completed": "<p>Dear {{firstName}},</p>\n<p>We have completed the following follow-up on your Starlynx account <strong>{{customerNumber}}</strong>.</p>\n<p>\n  <strong>Type:</strong> {{actionTypeName}}<br/>\n  <strong>Details:</strong> {{actionTitle}}<br/>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}\n</p>\n<p>{{actionNotes}}</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "installation_completed": "<p>Dear {{firstName}},</p>\n<p>Your Starlynx installation is complete.</p>\n<p>\n  <strong>Account:</strong> {{customerNumber}}<br/>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}<br/>\n  <strong>Visit:</strong> {{installationDateTime}}<br/>\n  <strong>Technician:</strong> {{technicianName}}\n</p>\n<p>Your service should now be ready to use.</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>",
  "installation_cancelled": "<p>Dear {{firstName}},</p>\n<p>The scheduled Starlynx installation for account <strong>{{customerNumber}}</strong> has been cancelled.</p>\n<p>\n  <strong>Building:</strong> {{buildingName}} · apt {{apartmentNumber}}<br/>\n  <strong>Scheduled visit:</strong> {{installationDateTime}}<br/>\n  <strong>Reason:</strong> {{cancellationReason}}\n</p>\n<p>This is a no-reply email. If you have any issues, please email wecare@sulsolutions.biz or support@sulsolutions.biz.</p>\n<p>Thank you,<br/>Starlynx Customer Support</p>"
};

function visibleText(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function coreText(html) {
  return visibleText(html)
    .replace(/\s*This is a no-reply email\b[\s\S]*$/i, "")
    .trim();
}

function isUneditedLegacyBody(key, html) {
  const legacy = LEGACY_DEFAULT_BODY_HTML[key];
  if (!legacy || !String(html || "").trim()) return false;
  if (/data-slx\s*=/i.test(html)) return false;
  return coreText(html) === coreText(legacy);
}

module.exports = {
  LEGACY_DEFAULT_BODY_HTML,
  isUneditedLegacyBody,
  coreText,
};
