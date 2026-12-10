const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  addCalendarMonths,
  buildEquipmentCollectionPlan,
  customerUsesDstvOnly,
  nairobiDateOnly,
  parseDecoderSerialsFromPickupText,
} = require("../../api/utils/equipmentHold");

describe("equipment hold after cancel", () => {
  it("adds one calendar month and clamps short months", () => {
    assert.equal(addCalendarMonths("2026-03-10", 1), "2026-04-10");
    assert.equal(addCalendarMonths("2026-01-31", 1), "2026-02-28");
    assert.equal(addCalendarMonths("2024-01-31", 1), "2024-02-29");
    assert.equal(addCalendarMonths("2026-12-10", 1), "2027-01-10");
  });

  it("reads Nairobi calendar dates", () => {
    assert.equal(nairobiDateOnly(new Date("2026-11-10T20:30:00Z")), "2026-11-10");
    assert.equal(nairobiDateOnly(new Date("2026-11-10T21:30:00Z")), "2026-11-11");
  });

  it("collects an ONU for internet-only service", () => {
    const plan = buildEquipmentCollectionPlan(
      {
        category_code: "internet_only",
        category_name: "Internet Only",
        product_name: "Basic - Internet Only",
        product_mbps: 100,
        product_has_dstv: 0,
        onu_sn: "HWTC1234",
        first_name: "Amina",
        last_name: "Otieno",
        customer_number: "ET-H302",
        building_name: "Enaki",
        apartment_number: "H302",
        cancellation_reason: "Moved out",
      },
      "2026-11-10"
    );
    assert.equal(plan.hasEquipment, true);
    assert.equal(plan.dueDate, "2026-12-10");
    assert.deepEqual(plan.collectLabels, ["ONU"]);
    assert.deepEqual(
      plan.steps.map((step) => step.key),
      ["collect_onu", "restock"]
    );
    assert.match(plan.steps[0].description, /HWTC1234/);
    assert.match(plan.description, /Enaki H302/);
    assert.match(plan.description, /2026-12-10/);
  });

  it("collects the ONU and every DSTV decoder on a decoder package", () => {
    const plan = buildEquipmentCollectionPlan(
      {
        category_code: "internet_dstv_apartonet",
        category_name: "Internet + DSTV Channels + Apartonet Channels",
        product_has_dstv: 1,
        product_mbps: 100,
        dstv_setup: "decoder",
        extra_decoder_count: 1,
        dstv_decoder_serial: "IUC100",
        dstv_extra_decoder_serials: JSON.stringify(["IUC200"]),
        onu_sn: "ONU9",
        customer_number: "ET-C12-CXL-44",
      },
      "2026-11-10"
    );
    assert.deepEqual(plan.collectLabels, ["ONU", "2 DSTV decoders"]);
    assert.equal(plan.dueDate, "2026-12-10");
    assert.match(plan.description, /ET-C12/);
    assert.doesNotMatch(plan.description, /CXL/);
    assert.match(plan.steps[1].description, /IUC100/);
    assert.match(plan.steps[1].description, /IUC200/);
  });

  it("skips the ONU on DSTV-only and skips decoders on a headend", () => {
    const decoderOnly = buildEquipmentCollectionPlan(
      {
        category_code: "dstv_only",
        product_name: "DSTV Only",
        product_has_dstv: 1,
        product_mbps: 0,
        dstv_setup: "decoder",
        dstv_decoder_serial: "IUC9",
      },
      "2026-05-01"
    );
    assert.deepEqual(decoderOnly.collectLabels, ["DSTV decoder"]);
    assert.deepEqual(
      decoderOnly.steps.map((step) => step.key),
      ["collect_dstv", "restock"]
    );

    const headend = buildEquipmentCollectionPlan(
      {
        category_code: "dstv_only",
        product_name: "DSTV Only",
        product_has_dstv: 1,
        product_mbps: 0,
        dstv_setup: "headend_coax",
      },
      "2026-05-01"
    );
    assert.equal(headend.hasEquipment, false);
    assert.equal(customerUsesDstvOnly({ product_name: "DSTV Only" }), true);
    assert.equal(
      customerUsesDstvOnly({ category_code: "internet_only", product_mbps: 100 }),
      false
    );
  });

  it("leaves the ONU and not a decoder when DSTV is on the headend", () => {
    const plan = buildEquipmentCollectionPlan(
      {
        category_code: "internet_dstv_apartonet",
        product_has_dstv: 1,
        product_mbps: 150,
        dstv_setup: "headend_coax",
        onu_sn: "ONU1",
      },
      "2026-08-15"
    );
    assert.deepEqual(plan.collectLabels, ["ONU"]);
    assert.equal(plan.dueDate, "2026-09-15");
  });

  it("reads decoder serials back out of a collection reminder", () => {
    assert.deepEqual(
      parseDecoderSerialsFromPickupText(
        "IUC/serial on file: ABC123, def-45. Collect both decoders if the new tenant did not take the service."
      ),
      ["ABC123", "DEF-45"]
    );
    assert.deepEqual(
      parseDecoderSerialsFromPickupText("IUC/serial was not on file."),
      []
    );
  });
});
