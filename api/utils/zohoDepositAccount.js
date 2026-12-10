/**
 * Resolve the Zoho Books "Deposited To" account for a customer payment.
 * M-Pesa must land on the paybill bank account, not the Paystack Funds default.
 */

const DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME = "MPESA PAYBILL NO 4185091";
const DEFAULT_MPESA_PAYBILL = "4185091";

function normalizeAccountName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function accountLabel(account) {
  return normalizeAccountName(
    account?.account_name || account?.account_name_formatted || ""
  );
}

function isPaystackFundsAccount(account) {
  const name = accountLabel(account);
  return name.includes("paystack");
}

function accountNumberDigits(account) {
  return String(account?.account_number || "").replace(/\D/g, "");
}

function accountNameMatches(account, { exactName, paybillNumber } = {}) {
  const name = accountLabel(account);
  if (isPaystackFundsAccount(account)) return false;
  if (!name && !accountNumberDigits(account)) return false;

  if (exactName && name === normalizeAccountName(exactName)) return true;

  const digits = String(paybillNumber || "").replace(/\D/g, "");
  if (!digits) return false;
  if (accountNumberDigits(account) === digits) return true;
  if (name.includes(digits) && /mpesa|m pesa|paybill/.test(name)) return true;
  return false;
}

/**
 * Prefer the named paybill account. A configured id is only a fallback,
 * and it is ignored when that id is the Paystack Funds account.
 */
function resolveMpesaDepositAccountChoice(accounts, options = {}) {
  const namedId = pickDepositAccountId(accounts, {
    accountName: options.accountName,
    paybillNumber: options.paybillNumber,
  });
  if (namedId) return namedId;

  const configuredId = String(options.accountId || "").trim();
  if (!configuredId) return null;

  const list = Array.isArray(accounts) ? accounts : [];
  const configured = list.find(
    (account) => String(account?.account_id || "") === configuredId
  );
  if (configured && isPaystackFundsAccount(configured)) return null;
  return configuredId;
}

function looksLikeDepositAccount(item) {
  return Boolean(
    item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      item.account_id &&
      (item.account_name || item.account_name_formatted || item.account_number)
  );
}

function extractDepositAccounts(payload) {
  const found = [];
  const seen = new Set();
  const add = (item) => {
    if (!looksLikeDepositAccount(item)) return;
    const id = String(item.account_id);
    if (seen.has(id)) return;
    seen.add(id);
    found.push(item);
  };
  const visit = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 3) return;
    if (Array.isArray(node)) {
      node.forEach(add);
      return;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        value.forEach(add);
      } else if (value && typeof value === "object") {
        visit(value, depth + 1);
      }
    }
  };
  visit(payload, 0);
  return found;
}

function isAppMpesaDepositPayment(payment) {
  const description = String(payment?.description || "").trim();
  return /^m-?pesa\b/i.test(description);
}

function mpesaPaymentNeedsPaybillDeposit(payment, paybillAccountId) {
  if (!isAppMpesaDepositPayment(payment)) return false;
  if (!isPaystackFundsAccount(payment)) return false;
  const target = String(paybillAccountId || "").trim();
  if (target && String(payment?.account_id || "") === target) return false;
  return true;
}

function pickDepositAccountId(accounts, options = {}) {
  const configuredId = String(options.accountId || "").trim();
  if (configuredId) return configuredId;

  const list = Array.isArray(accounts) ? accounts : [];
  const exact = list.find((account) =>
    accountNameMatches(account, { exactName: options.accountName })
  );
  if (exact?.account_id) return String(exact.account_id);

  const fuzzy = list.find((account) =>
    accountNameMatches(account, { paybillNumber: options.paybillNumber })
  );
  return fuzzy?.account_id ? String(fuzzy.account_id) : null;
}

function mpesaDepositLookupOptions(env = process.env) {
  return {
    accountId: String(env.ZOHO_MPESA_ACCOUNT_ID || "").trim(),
    accountName:
      String(env.ZOHO_MPESA_DEPOSIT_ACCOUNT_NAME || "").trim() ||
      DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
    paybillNumber:
      String(env.ZOHO_MPESA_PAYBILL || "").trim() || DEFAULT_MPESA_PAYBILL,
  };
}

function isMpesaPaymentChannel(channelLabel) {
  return /m-?pesa/i.test(String(channelLabel || ""));
}

module.exports = {
  DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
  DEFAULT_MPESA_PAYBILL,
  normalizeAccountName,
  isPaystackFundsAccount,
  accountNameMatches,
  pickDepositAccountId,
  resolveMpesaDepositAccountChoice,
  extractDepositAccounts,
  isAppMpesaDepositPayment,
  mpesaPaymentNeedsPaybillDeposit,
  mpesaDepositLookupOptions,
  isMpesaPaymentChannel,
};
