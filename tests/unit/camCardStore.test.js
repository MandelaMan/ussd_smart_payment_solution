const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const { mapCamCardRow } = require("../../api/services/camCardStore");

describe("cam card store mapping", () => {
  it("maps POP CAM card rows", () => {
    const card = mapCamCardRow({
      id: 3,
      pop_id: 2,
      pop_name: "Azalea",
      serial_number: "cam-abc-001",
      label: "Rack A",
      notes: null,
      created_at: "2026-01-01",
      updated_at: "2026-01-02",
    });
    assert.equal(card.id, 3);
    assert.equal(card.popId, 2);
    assert.equal(card.popName, "Azalea");
    assert.equal(card.serialNumber, "cam-abc-001");
    assert.equal(card.label, "Rack A");
  });
});
