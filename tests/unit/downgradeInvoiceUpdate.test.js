const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  pickCurrentOpenInvoice,
  invoiceAmountPaid,
  canRewriteInvoiceToAmount,
  buildDowngradedInvoiceLineItems,
  lineItemsTotal,
  invoiceAlreadyAtDowngradedAmount,
  invoiceIncludesCustomer,
  isOneTimeDecoderLine,
} = require("../../api/utils/downgradeInvoiceUpdate");

describe("downgrade invoice selection", () => {
  it("picks the latest unpaid invoice as the current invoice", () => {
    const current = pickCurrentOpenInvoice([
      {
        invoice_id: "old",
        invoice_number: "INV-1",
        date: "2026-10-01",
        status: "overdue",
        total: 4500,
        balance: 4500,
      },
      {
        invoice_id: "paid",
        invoice_number: "INV-2",
        date: "2026-11-01",
        status: "paid",
        total: 4500,
        balance: 0,
      },
      {
        invoice_id: "current",
        invoice_number: "INV-3",
        date: "2026-12-01",
        status: "sent",
        total: 4500,
        balance: 4500,
      },
    ]);
    assert.equal(current.invoice_id, "current");
  });

  it("ignores paid and void invoices", () => {
    assert.equal(
      pickCurrentOpenInvoice([
        {
          invoice_id: "paid",
          date: "2026-12-01",
          status: "paid",
          balance: 0,
        },
        {
          invoice_id: "void",
          date: "2026-12-02",
          status: "void",
          balance: 4500,
        },
      ]),
      null
    );
  });
});

describe("downgrade invoice rewrite", () => {
  const c2bCustomer = {
    customerType: "C2B",
    customerNumber: "ET-401A",
    productName: "Apartonet 10",
    productMbps: 10,
    packagePrice: 3000,
    paymentFrequency: "monthly",
    categoryCode: "internet_apartonet",
    tvCount: 1,
  };

  it("rewrites a C2B package line to the downgraded amount and keeps the decoder charge", () => {
    const invoice = {
      invoice_id: "inv-1",
      date: "2026-12-01",
      total: 7400,
      balance: 7400,
      line_items: [
        {
          line_item_id: "pkg-1",
          name: "Apartonet 20 — 20 Mbps",
          rate: 4500,
          quantity: 1,
        },
        {
          line_item_id: "dec-1",
          name: "Decoder charge",
          rate: 2900,
          quantity: 1,
        },
      ],
    };

    const next = buildDowngradedInvoiceLineItems(c2bCustomer, invoice);
    const packageLine = next.find((item) => item.line_item_id === "pkg-1");
    const decoderLine = next.find((item) => item.line_item_id === "dec-1");

    assert.equal(packageLine.rate, 3000);
    assert.equal(decoderLine.rate, 2900);
    assert.equal(isOneTimeDecoderLine(decoderLine), true);
    assert.equal(lineItemsTotal(next), 5900);
  });

  it("drops extra TV when the downgraded package has no TV service", () => {
    const invoice = {
      invoice_id: "inv-2",
      date: "2026-12-01",
      line_items: [
        {
          line_item_id: "pkg-1",
          name: "Apartonet 20 — 20 Mbps",
          rate: 4500,
          quantity: 1,
        },
        {
          line_item_id: "tv-1",
          name: "Extra TV",
          rate: 500,
          quantity: 1,
        },
      ],
    };
    const next = buildDowngradedInvoiceLineItems(
      {
        ...c2bCustomer,
        categoryCode: "internet_only",
        productName: "Internet 10",
        tvCount: 2,
      },
      invoice
    );
    assert.equal(
      next.some((item) => item.line_item_id === "tv-1" && item.delete),
      true
    );
    assert.equal(lineItemsTotal(next), 3000);
  });

  it("updates only the downgraded house on a B2B agency invoice", () => {
    const invoice = {
      invoice_id: "agency-1",
      reference_number: "AGENCY-9",
      date: "2026-12-01",
      line_items: [
        {
          line_item_id: "h1",
          name: "Tower · Apt 401A · Apartonet 20 — 20 Mbps",
          description: "ET-401A · Jane Doe",
          rate: 4500,
          quantity: 1,
        },
        {
          line_item_id: "h2",
          name: "Tower · Apt 402B · Apartonet 20 — 20 Mbps",
          description: "ET-402B · John Doe",
          rate: 4500,
          quantity: 1,
        },
      ],
    };
    const customer = {
      customerType: "B2B",
      customerNumber: "ET-401A",
      buildingName: "Tower",
      apartmentNumber: "401A",
      productName: "Apartonet 10",
      productMbps: 10,
      packagePrice: 3000,
      paymentFrequency: "monthly",
      categoryCode: "internet_apartonet",
    };

    assert.equal(invoiceIncludesCustomer(invoice, customer), true);
    const next = buildDowngradedInvoiceLineItems(customer, invoice);
    const house = next.find((item) => item.line_item_id === "h1");
    const other = next.find((item) => item.line_item_id === "h2");
    assert.equal(house.rate, 3000);
    assert.equal(other.rate, 4500);
    assert.equal(lineItemsTotal(next), 7500);
  });

  it("does not rewrite an invoice when the paid amount is already above the new total", () => {
    const invoice = { total: 4500, balance: 200, payment_made: 4300 };
    assert.equal(invoiceAmountPaid(invoice), 4300);
    assert.equal(canRewriteInvoiceToAmount(invoice, 3000), false);
    assert.equal(canRewriteInvoiceToAmount(invoice, 4500), true);
  });

  it("treats an invoice already at the new package amount as unchanged", () => {
    const invoice = {
      invoice_id: "inv-3",
      date: "2026-12-01",
      line_items: [
        {
          line_item_id: "pkg-1",
          name: "Apartonet 10 — 10 Mbps",
          rate: 3000,
          quantity: 1,
        },
      ],
    };
    const next = buildDowngradedInvoiceLineItems(c2bCustomer, invoice);
    assert.equal(invoiceAlreadyAtDowngradedAmount(invoice, c2bCustomer, next), true);
  });
});

describe("upgrade invoice rewrite", () => {
  it("rewrites a C2B unpaid invoice to the upgraded package amount", () => {
    const invoice = {
      invoice_id: "inv-up",
      date: "2026-12-01",
      total: 3000,
      balance: 3000,
      line_items: [
        {
          line_item_id: "pkg-1",
          name: "Apartonet 10 — 10 Mbps",
          rate: 3000,
          quantity: 1,
        },
      ],
    };
    const customer = {
      customerType: "C2B",
      customerNumber: "ET-401A",
      productName: "Apartonet 20",
      productMbps: 20,
      packagePrice: 4500,
      paymentFrequency: "monthly",
      categoryCode: "internet_apartonet",
      tvCount: 1,
    };
    const next = buildDowngradedInvoiceLineItems(customer, invoice);
    const packageLine = next.find((item) => item.line_item_id === "pkg-1");
    assert.equal(packageLine.rate, 4500);
    assert.equal(lineItemsTotal(next), 4500);
    assert.equal(canRewriteInvoiceToAmount(invoice, 4500), true);
  });

  it("adds the one-time decoder charge when the upgrade adds DSTV", () => {
    const invoice = {
      invoice_id: "inv-dstv",
      date: "2026-12-01",
      total: 3000,
      balance: 3000,
      line_items: [
        {
          line_item_id: "pkg-1",
          name: "Internet 10 — 10 Mbps",
          rate: 3000,
          quantity: 1,
        },
      ],
    };
    const customer = {
      customerType: "C2B",
      customerNumber: "ET-401A",
      productName: "Internet + DSTV 10",
      productMbps: 10,
      packagePrice: 4500,
      paymentFrequency: "monthly",
      categoryCode: "internet_dstv",
      hasDstv: true,
      decoderFeeAmount: 2900,
      buildingDstvSetup: "decoder",
      tvCount: 1,
    };
    const next = buildDowngradedInvoiceLineItems(customer, invoice, {
      includeOneTimeDstvFee: true,
    });
    assert.equal(
      next.some((item) => isOneTimeDecoderLine(item) && Number(item.rate) === 2900),
      true
    );
    assert.equal(lineItemsTotal(next), 7400);
  });
});
