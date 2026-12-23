const DEFAULT_RECOVERY_EMAIL = "it@sulsolutions.biz";
const { TOKEN_TTL_MINUTES } = require("./passwordResetToken");
const { wrapEmailDocument, emailButton, emailFacts } = require("./emailLayout");

function recoveryInboxEmail() {
  const fromEnv = String(process.env.ACCOUNT_RECOVERY_EMAIL || "")
    .trim()
    .toLowerCase();
  return fromEnv.includes("@") ? fromEnv : DEFAULT_RECOVERY_EMAIL;
}

function genericRecoveryResponse() {
  return {
    ok: true,
    message:
      "If an account exists for that email, we sent a password reset link.",
  };
}

function accountStatusLabel(user) {
  if (!user) return "No matching staff account";
  if (!user.is_active) return "Inactive";
  if (user.lockedUntil) return `Locked until ${user.lockedUntil}`;
  return "Active";
}

function shouldSendPasswordResetEmail(user) {
  return Boolean(user?.id && user.is_active);
}

function adminResetPasswordUrl(token) {
  const origin = String(process.env.ADMIN_ORIGIN || "").replace(/\/$/, "");
  const path = `/admin/reset-password?token=${encodeURIComponent(String(token || ""))}`;
  return origin ? `${origin}${path}` : path;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPasswordResetEmail({ name, email, resetUrl, expiresMinutes = TOKEN_TTL_MINUTES }) {
  const safeName = escapeHtml(name || "there");
  const safeUrl = escapeHtml(resetUrl);
  const minutes = Number(expiresMinutes) || TOKEN_TTL_MINUTES;
  return {
    toAddress: String(email || "").trim().toLowerCase(),
    subject: "Reset your SUL Bix password",
    content: wrapEmailDocument({
      eyebrow: "SUL Bix",
      title: "Reset your password",
      tone: "brand",
      preheader: `This link expires in ${minutes} minutes.`,
      bodyHtml: `
      <p>Hello ${safeName},</p>
      <p>We received a request to reset the password for your SUL Bix staff account.</p>
      ${emailButton(resetUrl, "Reset your password")}
      <p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#5c6b73;">Or copy this link:<br/>${safeUrl}</p>
      <p>This link expires in ${minutes} minutes and can be used only once. If you did not request a reset, you can ignore this email.</p>
    `,
    }),
  };
}

function buildTemporaryPasswordEmail({ name, email, temporaryPassword, loginUrl }) {
  const safeName = escapeHtml(name || "there");
  const safePassword = escapeHtml(temporaryPassword);
  const safeUrl = escapeHtml(loginUrl);
  return {
    toAddress: String(email || "").trim().toLowerCase(),
    subject: "Your temporary admin password",
    content: wrapEmailDocument({
      eyebrow: "SUL Bix",
      title: "Temporary password",
      tone: "warning",
      preheader: "Use this temporary password to sign in, then choose a new one.",
      bodyHtml: `
      <p>Hello ${safeName},</p>
      <p>An administrator reset your account password. Use this temporary password to sign in:</p>
      <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px auto 8px;"><tr><td align="center" style="padding:22px 16px;border:1px solid #e7e7e7;border-radius:12px;background:#fafafa;font-family:Consolas,Menlo,monospace;font-size:28px;letter-spacing:0.16em;font-weight:700;color:#111111;text-align:center;">${safePassword}</td></tr></table>
      <p>Sign in at <a href="${safeUrl}" style="color:#0e4858;">${safeUrl}</a>. You will be asked to choose a new password immediately.</p>
      <p>If you did not expect this message, contact your administrator.</p>
    `,
    }),
  };
}

function buildAccountRecoveryEmail({
  requesterEmail,
  user,
  note,
  ip,
  userAgent,
  requestedAt,
  usersUrl,
  staffLinkSent = false,
}) {
  const email = String(requesterEmail || "").trim().toLowerCase();
  const found = Boolean(user);
  const safe = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rows = [
    ["Requested email", email || "—"],
    ["Account found", found ? "Yes" : "No"],
    ["Name", user?.name || "—"],
    ["Role", user?.role || "—"],
    ["Job title", user?.jobTitle || "—"],
    ["Status", accountStatusLabel(user)],
    ["Must change password", user?.mustChangePassword ? "Yes" : found ? "No" : "—"],
    ["Reset link emailed to staff", staffLinkSent ? "Yes" : "No"],
    ["Requester note", note || "—"],
    ["Submitted at", requestedAt || new Date().toISOString()],
    ["IP address", ip || "—"],
    ["User agent", userAgent || "—"],
  ];

  const tableRows = emailFacts(rows.map(([label, value]) => [safe(label), safe(value)]));

  let resetHint;
  if (staffLinkSent) {
    resetHint =
      "<p>A reset link was emailed to the staff member. Review this request if it looks unexpected.</p>";
  } else if (found) {
    resetHint = `<p>No reset link was sent to the staff member. Reset this account from <a href="${safe(usersUrl)}">${safe(usersUrl)}</a> (Settings → Users &amp; permissions), or send a reset link from that page.</p>`;
  } else {
    resetHint =
      "<p>No staff account matched this email. Confirm the address with the requester before creating or resetting a user.</p>";
  }

  return {
    toAddress: recoveryInboxEmail(),
    subject: `SUL Bix password reset requested — ${email || "unknown"}`,
    content: wrapEmailDocument({
      eyebrow: "SUL Bix",
      title: "Password reset requested",
      tone: "warning",
      preheader: "Someone requested a password reset from the login page.",
      bodyHtml: `
      <p>Super Admin notice: someone requested a password reset from the SUL Bix login page. This includes administrator accounts.</p>
      ${tableRows}
      ${resetHint}
    `,
    }),
  };
}

module.exports = {
  DEFAULT_RECOVERY_EMAIL,
  recoveryInboxEmail,
  genericRecoveryResponse,
  accountStatusLabel,
  shouldSendPasswordResetEmail,
  adminResetPasswordUrl,
  buildPasswordResetEmail,
  buildTemporaryPasswordEmail,
  buildAccountRecoveryEmail,
};
