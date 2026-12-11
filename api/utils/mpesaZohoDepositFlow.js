/**
 * M-Pesa customer payments must be deposited to the paybill account.
 * Zoho Books otherwise uses the org default, which is Paystack Funds.
 */

const {
  pickDepositAccountId,
  resolveMpesaDepositAccountChoice,
  extractDepositAccounts,
  mpesaPaymentNeedsPaybillDeposit,
} = require("./zohoDepositAccount");

function mpesaPaymentDescription(source, transactionId) {
  return `M-Pesa ${source || "payment"} ${transactionId || ""}`.trim();
}

async function listPagedDepositAccounts(callZoho, endpoint, extraParams = {}) {
  const rows = [];
  for (let page = 1; page <= 5; page += 1) {
    const data = await callZoho(endpoint, "GET", null, {
      page,
      per_page: 200,
      ...extraParams,
    });
    rows.push(...extractDepositAccounts(data));
    if (!data?.page_context?.has_more_page) break;
  }
  return rows;
}

/**
 * Deposit-to accounts, stopping once the paybill account is present.
 * A failed source (missing banking scope, for example) does not skip the rest.
 */
async function loadDepositAccounts(callZoho, opts) {
  const accounts = [];
  const sources = [
    async () =>
      extractDepositAccounts(
        await callZoho("customerpayments/editpage", "GET")
      ),
    () => listPagedDepositAccounts(callZoho, "bankaccounts"),
    () =>
      listPagedDepositAccounts(callZoho, "chartofaccounts", {
        filter_by: "AccountType.Bank",
      }),
    () =>
      listPagedDepositAccounts(callZoho, "chartofaccounts", {
        filter_by: "AccountType.Cash",
      }),
  ];

  for (const load of sources) {
    try {
      const rows = await load();
      if (Array.isArray(rows) && rows.length) accounts.push(...rows);
    } catch (error) {
      console.warn(
        "M-Pesa deposit account lookup source failed:",
        error.response?.data?.message || error.message
      );
    }
    if (
      pickDepositAccountId(accounts, {
        accountName: opts.accountName,
        paybillNumber: opts.paybillNumber,
      })
    ) {
      return accounts;
    }
  }
  return accounts;
}

async function resolveDepositAccountId({
  callZoho,
  opts,
  now,
  cache,
  cacheMs,
}) {
  if (cache?.id && now < cache.expiresAt) {
    return { accountId: cache.id, cache, accounts: [], fromCache: true };
  }

  const accounts = await loadDepositAccounts(callZoho, opts);
  const accountId = resolveMpesaDepositAccountChoice(accounts, opts);
  if (accountId) {
    return {
      accountId,
      cache: { id: accountId, expiresAt: now + cacheMs },
      accounts,
      fromCache: false,
    };
  }
  return {
    accountId: null,
    cache: cache || { id: null, expiresAt: 0 },
    accounts,
    fromCache: false,
  };
}

function customerPaymentDepositPayload(payment, accountId, paymentMode) {
  const invoices = (Array.isArray(payment?.invoices) ? payment.invoices : [])
    .filter((row) => row?.invoice_id)
    .map((row) => {
      const line = {
        invoice_id: row.invoice_id,
        amount_applied: Number(row.amount_applied || 0),
      };
      // Without the existing allocation id, Zoho treats this as a new
      // application and rejects it once the invoice balance is already zero.
      if (row.invoice_payment_id) line.invoice_payment_id = row.invoice_payment_id;
      if (row.tax_amount_withheld != null && row.tax_amount_withheld !== "") {
        line.tax_amount_withheld = Number(row.tax_amount_withheld);
      }
      return line;
    })
    .filter((row) => row.amount_applied > 0);

  const payload = {
    customer_id: payment.customer_id,
    payment_mode: payment.payment_mode || paymentMode,
    amount: Number(payment.amount),
    date: payment.date,
    account_id: String(accountId),
  };
  if (payment.reference_number) payload.reference_number = payment.reference_number;
  if (payment.description) payload.description = payment.description;
  if (invoices.length) payload.invoices = invoices;
  if (payment.location_id) payload.location_id = payment.location_id;
  if (payment.branch_id) payload.branch_id = payment.branch_id;
  return payload;
}

async function ensureDepositAccount(
  payment,
  accountId,
  updatePayment,
  paymentMode,
  getPayment
) {
  const target = String(accountId || "").trim();
  if (!payment?.payment_id || !target) return payment;
  if (String(payment.account_id || "") === target) return payment;

  let source = payment;
  const lines = Array.isArray(payment.invoices) ? payment.invoices : [];
  const missingAllocationId = lines.some(
    (row) => row?.invoice_id && !row.invoice_payment_id
  );
  if (missingAllocationId && getPayment) {
    const full = await getPayment(payment.payment_id);
    if (full?.payment_id) source = full;
  }

  const updated = await updatePayment(
    source.payment_id,
    customerPaymentDepositPayload(source, target, paymentMode)
  );
  return updated || source;
}

async function recordMpesaDepositPayment({
  resolveAccountId,
  markPaid,
  updatePayment,
  getPayment,
  paymentMode,
  invoice_id,
  customer_id,
  paymentAmount,
  amountApplied,
  invoices,
  transactionId,
  source,
  location_id,
}) {
  let account_id;
  try {
    account_id = await resolveAccountId();
  } catch (error) {
    console.warn("M-Pesa Zoho deposit account lookup failed:", error.message);
  }
  if (!account_id) {
    console.error(
      "Refusing M-Pesa Zoho payment without the paybill deposit account. " +
        "Zoho would otherwise deposit it to Paystack Funds."
    );
    return { failed: true, reason: "mpesa_deposit_account_unresolved" };
  }

  const payment = await markPaid({
    invoice_id,
    customer_id,
    amount: paymentAmount,
    amount_applied: amountApplied,
    invoices,
    reference_number: transactionId ? String(transactionId) : undefined,
    description: mpesaPaymentDescription(source, transactionId),
    account_id,
    location_id,
  });
  if (!payment?.payment_id) return null;

  try {
    return await ensureDepositAccount(
      payment,
      account_id,
      updatePayment,
      paymentMode,
      getPayment
    );
  } catch (error) {
    console.error(
      "M-Pesa payment was created but could not be moved onto the paybill account:",
      error.response?.data || error.message
    );
    return payment;
  }
}

async function repairPaystackMpesaDeposits({
  now,
  cleanUntil,
  cooldownMs,
  maxPages,
  maxUpdates,
  resolveAccountId,
  searchPage,
  getPayment,
  updatePayment,
  paymentMode,
}) {
  if (now < cleanUntil) {
    return {
      skipped: true,
      updated: 0,
      candidates: 0,
      pages: 0,
      cleanUntil,
    };
  }

  const accountId = await resolveAccountId();
  if (!accountId) {
    return {
      skipped: true,
      reason: "unresolved",
      updated: 0,
      candidates: 0,
      pages: 0,
      cleanUntil,
    };
  }

  let updated = 0;
  let candidates = 0;
  let pages = 0;
  let searchFailed = false;

  for (let page = 1; page <= maxPages; page += 1) {
    pages += 1;
    let data;
    try {
      data = await searchPage(page);
    } catch (error) {
      searchFailed = true;
      console.warn(
        "M-Pesa deposit repair search failed:",
        error.response?.data?.message || error.message
      );
      break;
    }

    const payments = data.customerpayments || data.payments || [];
    for (const payment of payments) {
      if (!mpesaPaymentNeedsPaybillDeposit(payment, accountId)) continue;
      candidates += 1;
      if (updated >= maxUpdates) continue;
      try {
        const full = (await getPayment(payment.payment_id)) || payment;
        if (!mpesaPaymentNeedsPaybillDeposit(full, accountId)) continue;
        await ensureDepositAccount(
          full,
          accountId,
          updatePayment,
          paymentMode,
          getPayment
        );
        updated += 1;
      } catch (error) {
        console.warn(
          "Could not move M-Pesa payment off Paystack Funds:",
          payment.payment_id,
          error.response?.data?.message || error.message
        );
      }
    }

    if (!data.page_context?.has_more_page) break;
    if (updated >= maxUpdates) break;
  }

  const nextCleanUntil =
    !searchFailed && (candidates === 0 || updated >= candidates)
      ? now + cooldownMs
      : cleanUntil;

  return {
    skipped: false,
    updated,
    candidates,
    pages,
    cleanUntil: nextCleanUntil,
  };
}

module.exports = {
  mpesaPaymentDescription,
  loadDepositAccounts,
  resolveDepositAccountId,
  customerPaymentDepositPayload,
  ensureDepositAccount,
  recordMpesaDepositPayment,
  repairPaystackMpesaDeposits,
};
