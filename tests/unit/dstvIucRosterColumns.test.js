const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  listReportDefinitions,
  listPartnerReportDefinitions,
  resolveDstvIucRosterColumns,
  publicDstvIucRosterColumns,
  applyReportColumns,
  scrubPartnerColumnsParam,
  DEFAULT_DSTV_PARTNER_BASE_AMOUNT,
  resolveDstvPartnerBaseAmount,
  buildingDstvPartnerAmount,
} = require("../../api/services/reportStore");

const REQUIRED = ["iuc_serial", "customer_number", "building"];

describe("DSTV IUC roster columns", () => {
  it("keeps IUC/serial, customer number, and building, with account status on by default", () => {
    const keys = resolveDstvIucRosterColumns().map((col) => col.key);
    assert.deepEqual(keys, [...REQUIRED, "account_status"]);
  });

  it("drops optional columns that were not requested and ignores unknown keys", () => {
    const keys = resolveDstvIucRosterColumns("full_name,phone,drop_table").map((col) => col.key);
    assert.deepEqual(keys, [...REQUIRED, "full_name", "phone"]);
  });

  it("can remove account status", () => {
    const keys = resolveDstvIucRosterColumns("iuc_serial,customer_number,building").map(
      (col) => col.key
    );
    assert.deepEqual(keys, REQUIRED);
  });

  it("keeps catalog order when columns are requested out of order", () => {
    const keys = resolveDstvIucRosterColumns("email,building,full_name").map((col) => col.key);
    assert.deepEqual(keys, [...REQUIRED, "full_name", "email"]);
  });

  it("hides price from viewers who cannot see pricing", () => {
    const keys = resolveDstvIucRosterColumns("all", { allowPricing: false }).map((col) => col.key);
    assert.equal(keys.includes("package_price"), false);
    assert.equal(keys.includes("full_name"), true);
    assert.equal(
      publicDstvIucRosterColumns({ allowPricing: false }).some((col) => col.key === "package_price"),
      false
    );
  });

  it("publishes locked columns on the report definition", () => {
    const def = listReportDefinitions().find((report) => report.id === "dstv-iuc-roster");
    assert.ok(def);
    const locked = def.columns.filter((col) => col.required).map((col) => col.key);
    assert.deepEqual(locked, REQUIRED);
    const status = def.columns.find((col) => col.key === "account_status");
    assert.equal(status.required, false);
    assert.equal(status.defaultOn, true);
    assert.equal(def.columns.some((col) => col.key === "package_price"), true);
    assert.equal(def.columns.some((col) => Object.prototype.hasOwnProperty.call(col, "sql")), false);
    assert.equal(
      listReportDefinitions({ allowPricing: false })
        .find((report) => report.id === "dstv-iuc-roster")
        .columns.some((col) => col.key === "package_price"),
      false
    );
  });

  it("hides contact columns from DSTV partner catalog and SQL selection", () => {
    const partnerDef = listPartnerReportDefinitions("dstv").find(
      (report) => report.id === "dstv-iuc-roster"
    );
    assert.ok(partnerDef);
    for (const key of ["full_name", "phone", "email", "business_name", "customer_type"]) {
      assert.equal(
        partnerDef.columns.some((col) => col.key === key),
        false,
        `${key} should be hidden from DSTV partners`
      );
    }
    assert.equal(partnerDef.columns.some((col) => col.key === "package"), true);
    assert.equal(partnerDef.columns.some((col) => col.key === "account_status"), true);

    const requested = resolveDstvIucRosterColumns("full_name,phone,email,package", {
      omitContact: true,
    }).map((col) => col.key);
    assert.deepEqual(requested, [...REQUIRED, "package"]);
    assert.equal(scrubPartnerColumnsParam("phone,email,package"), "package");
  });

  it("exposes the DSTV partner amount column instead of retail package price", () => {
    assert.equal(DEFAULT_DSTV_PARTNER_BASE_AMOUNT, 3370);
    assert.equal(resolveDstvPartnerBaseAmount(3370), 3370);
    assert.equal(buildingDstvPartnerAmount({ dstv_partner_amount: 4100 }), 4100);
    assert.equal(buildingDstvPartnerAmount({}), DEFAULT_DSTV_PARTNER_BASE_AMOUNT);
    const partnerDef = listPartnerReportDefinitions("dstv").find(
      (report) => report.id === "dstv-iuc-roster"
    );
    const amountCol = partnerDef.columns.find((col) => col.key === "package_price");
    assert.ok(amountCol);
    assert.equal(amountCol.label, "DSTV amount (KES)");
    assert.equal(amountCol.defaultOn, true);
    assert.match(partnerDef.description, /building's DSTV partner rate/i);
    const selected = resolveDstvIucRosterColumns("", {
      omitContact: true,
      dstvPartnerAmount: 3370,
    }).map((col) => col.key);
    assert.ok(selected.includes("package_price"));
  });
});

describe("report column picker", () => {
  it("locks the three columns that define that report", () => {
    const source = {
      headers: [
        { key: "cancelled_at", label: "Cancelled" },
        { key: "customer_number", label: "Customer No." },
        { key: "full_name", label: "Name" },
        { key: "building", label: "Building" },
        { key: "cancellation_reason", label: "Reason" },
      ],
      rows: [
        {
          cancelled_at: "2026-01-01",
          customer_number: "CL-A10",
          full_name: "Ada",
          building: "Enaki",
          cancellation_reason: "Moved",
        },
      ],
    };
    const untouched = applyReportColumns(source, "", "churn-analysis");
    assert.equal(untouched.rows[0].building, "Enaki");
    assert.equal(source.rows[0].building, "Enaki");

    const report = applyReportColumns(source, "full_name", "churn-analysis");
    assert.deepEqual(
      report.columnOptions.filter((col) => col.required).map((col) => col.key),
      ["cancelled_at", "customer_number", "cancellation_reason"]
    );
    assert.equal(report.columnOptions.find((col) => col.key === "building").required, false);
    assert.deepEqual(
      report.headers.map((header) => header.key),
      ["cancelled_at", "customer_number", "full_name", "cancellation_reason"]
    );
  });

  it("uses a different trio on a revenue report", () => {
    const report = applyReportColumns(
      {
        headers: [
          { key: "day", label: "Date" },
          { key: "total_count", label: "Transactions" },
          { key: "success_count", label: "Successful" },
          { key: "failed_count", label: "Failed" },
          { key: "revenue", label: "Revenue (KES)" },
        ],
        rows: [
          {
            day: "2026-01-01",
            total_count: 3,
            success_count: 2,
            failed_count: 1,
            revenue: 100,
          },
        ],
      },
      "failed_count",
      "revenue-summary"
    );
    assert.deepEqual(
      report.columnOptions.filter((col) => col.required).map((col) => col.key),
      ["day", "success_count", "revenue"]
    );
    assert.equal(
      report.headers.some((header) => header.key === "total_count"),
      false
    );
    assert.equal(report.rows[0].revenue, 100);
  });

  it("keeps the billing matrix customer column and drops an unchecked month column", () => {
    const report = applyReportColumns(
      {
        headers: [
          { key: "customer", label: "Customer" },
          { key: "m01_invoice_amount", label: "Invoice Amount" },
          { key: "m01_payment_amount", label: "Payment Amount" },
        ],
        rows: [{ customer: "CL-A10", m01_invoice_amount: 5, m01_payment_amount: 4 }],
        matrix: {
          rowHeaderKey: "customer",
          rowHeaderLabel: "Customer",
          groups: [
            {
              label: "January",
              columns: [
                { key: "m01_invoice_amount", label: "Invoice Amount" },
                { key: "m01_payment_amount", label: "Payment Amount" },
              ],
            },
          ],
        },
      },
      "m01_invoice_amount",
      "customer-monthly-billing-matrix"
    );

    assert.equal(report.columnOptions.find((col) => col.key === "customer").required, true);
    assert.equal(
      report.columnOptions.find((col) => col.key === "m01_invoice_amount").required,
      false
    );
    assert.deepEqual(
      report.matrix.groups[0].columns.map((col) => col.key),
      ["m01_invoice_amount"]
    );
    assert.equal(report.rows[0].m01_payment_amount, undefined);
  });
});
