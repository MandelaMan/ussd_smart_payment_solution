const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
  pickDepositAccountId,
  accountNameMatches,
  resolveMpesaDepositAccountChoice,
  extractDepositAccounts,
  isAppMpesaDepositPayment,
  mpesaPaymentNeedsPaybillDeposit,
  mpesaDepositLookupOptions,
  isMpesaPaymentChannel,
} = require("../../api/utils/zohoDepositAccount");

const mpesaAccount = {
  account_id: "acc-mpesa",
  account_name: "MPESA PAYBILL NO 4185091",
};
const paystackAccount = {
  account_id: "acc-paystack",
  account_name: "Paystack Funds",
};
const pettyCash = {
  account_id: "acc-cash",
  account_name: "Petty Cash",
};

describe("Zoho M-Pesa deposit account matching", () => {
  it("uses an explicit Zoho account_id when provided", () => {
    assert.equal(
      pickDepositAccountId([mpesaAccount, paystackAccount], {
        accountId: "  acc-configured  ",
        accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
      }),
      "acc-configured"
    );
  });

  it("matches MPESA PAYBILL NO 4185091 by exact name", () => {
    assert.equal(
      pickDepositAccountId([paystackAccount, pettyCash, mpesaAccount], {
        accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
        paybillNumber: "4185091",
      }),
      "acc-mpesa"
    );
  });

  it("matches a paybill number inside an M-Pesa / Paybill account name", () => {
    assert.equal(
      pickDepositAccountId(
        [
          paystackAccount,
          { account_id: "acc-alt", account_name: "M-Pesa Paybill 4185091" },
        ],
        { accountName: "Something Else", paybillNumber: "4185091" }
      ),
      "acc-alt"
    );
  });

  it("matches the paybill name when punctuation differs", () => {
    assert.equal(
      pickDepositAccountId(
        [
          paystackAccount,
          {
            account_id: "acc-dotted",
            account_name: "MPESA PAYBILL NO. 4185091",
          },
        ],
        {
          accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
          paybillNumber: "4185091",
        }
      ),
      "acc-dotted"
    );
  });

  it("matches the paybill account number", () => {
    assert.equal(
      pickDepositAccountId(
        [
          paystackAccount,
          {
            account_id: "acc-number",
            account_name: "Paybill account",
            account_number: "4185091",
          },
        ],
        { accountName: "Missing", paybillNumber: "4185091" }
      ),
      "acc-number"
    );
  });

  it("prefers the named paybill over a configured Paystack account id", () => {
    assert.equal(
      resolveMpesaDepositAccountChoice([paystackAccount, mpesaAccount], {
        accountId: "acc-paystack",
        accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
        paybillNumber: "4185091",
      }),
      "acc-mpesa"
    );
  });

  it("reads deposit accounts from the customer payment edit page", () => {
    const accounts = extractDepositAccounts({
      code: 0,
      deposit_to_account_list: [paystackAccount, mpesaAccount],
      payment_modes: [{ name: "Mobile Money" }],
    });
    assert.equal(accounts.length, 2);
    assert.equal(
      resolveMpesaDepositAccountChoice(accounts, {
        accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
        paybillNumber: "4185091",
      }),
      "acc-mpesa"
    );
  });

  it("flags app M-Pesa receipts deposited to Paystack Funds", () => {
    const payment = {
      description: "M-Pesa C2B UK1100AHUO",
      account_id: "acc-paystack",
      account_name: "Paystack Funds",
    };
    assert.equal(isAppMpesaDepositPayment(payment), true);
    assert.equal(mpesaPaymentNeedsPaybillDeposit(payment, "acc-mpesa"), true);
    assert.equal(mpesaPaymentNeedsPaybillDeposit(payment, "acc-paystack"), false);
    assert.equal(
      mpesaPaymentNeedsPaybillDeposit(
        { ...payment, account_id: "acc-mpesa", account_name: "MPESA PAYBILL NO 4185091" },
        "acc-mpesa"
      ),
      false
    );
    assert.equal(
      mpesaPaymentNeedsPaybillDeposit(
        { description: "Paystack checkout", account_name: "Paystack Funds" },
        "acc-mpesa"
      ),
      false
    );
  });

  it("never selects Paystack Funds", () => {
    assert.equal(
      accountNameMatches(paystackAccount, {
        exactName: "Paystack Funds",
        paybillNumber: "4185091",
      }),
      false
    );
    assert.equal(
      pickDepositAccountId([paystackAccount, pettyCash], {
        accountName: DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
        paybillNumber: "4185091",
      }),
      null
    );
  });

  it("reads M-Pesa deposit env with paybill 4185091 as default", () => {
    const opts = mpesaDepositLookupOptions({
      ZOHO_MPESA_DEPOSIT_ACCOUNT_NAME: "",
      ZOHO_MPESA_ACCOUNT_ID: "",
      ZOHO_MPESA_PAYBILL: "",
    });
    assert.equal(opts.accountName, DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME);
    assert.equal(opts.paybillNumber, "4185091");
  });

  it("treats M-Pesa channel labels as deposit-to-paybill", () => {
    assert.equal(isMpesaPaymentChannel("M-Pesa"), true);
    assert.equal(isMpesaPaymentChannel("mpesa"), true);
    assert.equal(isMpesaPaymentChannel("Paystack"), false);
    assert.equal(isMpesaPaymentChannel("Direct Bank"), false);
  });
});
