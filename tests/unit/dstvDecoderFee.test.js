const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  buildingUsesDecoder,
  resolveDstvSetup,
  rosterIucSerialLabel,
  resolveDecoderSerials,
  listDstvRosterSerials,
  formatDstvRosterSerialSlots,
  parseStoredDecoderSerials,
} = require("../../api/utils/dstvSetup");
const {
  shouldIncludeDstvOneTimeFee,
  resolveAdvancePaymentCoverage,
  expectedSignupInvoiceTotal,
  buildDstvDecoderFeeLineItem,
} = require("../../api/utils/zohoInvoiceLineItems");

describe("building DSTV setup", () => {
  it("treats missing setup as decoder (legacy default)", () => {
    assert.equal(resolveDstvSetup(null), "decoder");
    assert.equal(buildingUsesDecoder({}), true);
  });

  it("recognizes headend coax on camelCase and snake_case fields", () => {
    assert.equal(buildingUsesDecoder({ dstvSetup: "headend_coax" }), false);
    assert.equal(buildingUsesDecoder({ dstv_setup: "headend_coax" }), false);
    assert.equal(
      buildingUsesDecoder({ buildingDstvSetup: "headend_coax" }),
      false
    );
    assert.equal(
      buildingUsesDecoder({ building_dstv_setup: "headend_coax" }),
      false
    );
  });

  it("recognizes individual decoder buildings", () => {
    assert.equal(buildingUsesDecoder({ dstvSetup: "decoder" }), true);
    assert.equal(buildingUsesDecoder("decoder"), true);
  });

  it("labels headend serials as No decoder and leaves missing decoder serials blank", () => {
    assert.equal(rosterIucSerialLabel("", "headend_coax"), "No decoder");
    assert.equal(rosterIucSerialLabel("123456777", "headend_coax"), "No decoder");
    assert.equal(rosterIucSerialLabel("", "decoder"), "");
    assert.equal(rosterIucSerialLabel("  123456777  ", "decoder"), "123456777");
    assert.equal(rosterIucSerialLabel(null, null), "");
  });
});

describe("multiple DSTV decoder serials", () => {
  const decoderBuilding = { dstv_setup: "decoder" };
  const dstvProduct = { has_dstv: 1 };

  it("stores one serial per extra decoder", () => {
    assert.deepEqual(
      resolveDecoderSerials({
        product: dstvProduct,
        building: decoderBuilding,
        primary: " aaa111 ",
        extras: ["bbb222", "ccc333"],
        extraCount: 2,
      }),
      { primary: "AAA111", extras: ["BBB222", "CCC333"] }
    );
  });

  it("lets an extra decoder serial stay blank and still rejects duplicates", () => {
    assert.deepEqual(
      resolveDecoderSerials({
        product: dstvProduct,
        building: decoderBuilding,
        primary: "AAA111",
        extras: ["", "ccc333"],
        extraCount: 2,
      }),
      { primary: "AAA111", extras: ["", "CCC333"] }
    );
    assert.throws(
      () =>
        resolveDecoderSerials({
          product: dstvProduct,
          building: decoderBuilding,
          primary: "AAA111",
          extras: ["AAA111"],
          extraCount: 1,
        }),
      /own IUC/i
    );
  });

  it("clears serials for headend buildings", () => {
    assert.deepEqual(
      resolveDecoderSerials({
        product: dstvProduct,
        building: { dstv_setup: "headend_coax" },
        primary: "AAA111",
        extras: ["BBB222"],
        extraCount: 1,
      }),
      { primary: null, extras: [] }
    );
  });

  it("lists every decoder on the roster, including ones still missing a serial", () => {
    assert.deepEqual(
      formatDstvRosterSerialSlots(
        listDstvRosterSerials({
          primary: "AAA111",
          extras: '["BBB222"]',
          extraCount: 2,
          setup: "decoder",
        })
      ),
      ["Decoder 1: AAA111", "Decoder 2: BBB222", "Decoder 3: not set"]
    );
    assert.deepEqual(
      listDstvRosterSerials({
        primary: "AAA111",
        extras: ["BBB222"],
        extraCount: 2,
        setup: "headend_coax",
      }),
      ["No decoder"]
    );
    assert.deepEqual(parseStoredDecoderSerials('["abc123"]'), ["ABC123"]);
    assert.deepEqual(
      listDstvRosterSerials({
        primary: "AAA111",
        extras: ["", "CCC333"],
        extraCount: 2,
        setup: "decoder",
      }),
      ["AAA111", "", "CCC333"]
    );
  });
});

describe("DSTV decoder fee is skipped for headend buildings", () => {
  const dstvCustomer = {
    hasDstv: true,
    decoderFeeRequired: true,
    decoderFeeAmount: 2900,
    packagePrice: 9250,
  };

  it("still charges decoder fee for decoder buildings", () => {
    const customer = { ...dstvCustomer, buildingDstvSetup: "decoder" };
    assert.equal(shouldIncludeDstvOneTimeFee(customer), true);
    assert.equal(buildDstvDecoderFeeLineItem(customer)?.rate, 2900);
    const coverage = resolveAdvancePaymentCoverage(customer);
    assert.equal(coverage.includeDecoder, true);
    assert.equal(expectedSignupInvoiceTotal(customer), 9250 + 2900);
  });

  it("does not charge decoder fee for headend coax buildings", () => {
    const customer = { ...dstvCustomer, buildingDstvSetup: "headend_coax" };
    assert.equal(shouldIncludeDstvOneTimeFee(customer), false);
    assert.equal(buildDstvDecoderFeeLineItem(customer), null);
    const coverage = resolveAdvancePaymentCoverage(customer);
    assert.equal(coverage.includeDecoder, false);
    assert.equal(coverage.hasDstv, false);
    assert.equal(expectedSignupInvoiceTotal(customer), 9250);
  });

  it("ignores a leftover decoderFeeRequired flag on headend buildings", () => {
    const customer = {
      hasDstv: true,
      decoderFeeRequired: true,
      decoder_fee_required: 1,
      dstv_setup: "headend_coax",
      packagePrice: 5000,
    };
    assert.equal(shouldIncludeDstvOneTimeFee(customer), false);
    assert.equal(expectedSignupInvoiceTotal(customer), 5000);
  });
});

describe("advance payment uses the current package when coverage is omitted", () => {
  it("covers Internet/package for a customer already on a plan", () => {
    const coverage = resolveAdvancePaymentCoverage(
      { hasDstv: false, packagePrice: 16000 },
      { paymentAlreadyMade: true }
    );
    assert.equal(coverage.includePackage, true);
    assert.equal(coverage.includeDecoder, false);
  });

  it("also covers the decoder fee when the current package requires it", () => {
    const coverage = resolveAdvancePaymentCoverage(
      {
        hasDstv: true,
        decoderFeeRequired: true,
        decoderFeeAmount: 2900,
        packagePrice: 16000,
        buildingDstvSetup: "decoder",
      },
      { paymentAlreadyMade: true }
    );
    assert.equal(coverage.includePackage, true);
    assert.equal(coverage.includeDecoder, true);
  });

  it("still honors explicit coverage flags", () => {
    const coverage = resolveAdvancePaymentCoverage(
      { hasDstv: false, packagePrice: 16000 },
      {
        paymentAlreadyMade: true,
        paymentCoversInternet: false,
        paymentCoversDecoder: false,
      }
    );
    assert.equal(coverage.includePackage, false);
    assert.equal(coverage.includeDecoder, false);
  });
});
