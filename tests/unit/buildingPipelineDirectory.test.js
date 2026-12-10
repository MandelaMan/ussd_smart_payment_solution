const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { listReportDefinitions } = require("../../api/services/reportStore");
const {
  BUILDING_PIPELINE_DIRECTORY_HEADERS,
  formatBuildingPipelineDirectoryRow,
} = require("../../api/services/reportStore");

describe("building pipeline directory", () => {
  it("is the buildings report for apartment, stage, units, and contact role", () => {
    const report = listReportDefinitions({ module: "buildings" }).find(
      (item) => item.id === "building-pipeline-roster"
    );
    assert.ok(report);
    assert.equal(report.title, "Building Pipeline Directory");
    assert.match(report.description, /contact person/);
    assert.match(report.description, /phone/);
    assert.match(report.description, /email/);
    assert.deepEqual(
      BUILDING_PIPELINE_DIRECTORY_HEADERS.map((header) => header.label),
      ["Apartment", "Stage", "Rooms / units", "Contact", "Role", "Phone", "Email"]
    );
  });

  it("labels the stage and keeps a blank unit count blank", () => {
    assert.deepEqual(
      formatBuildingPipelineDirectoryRow({
        name: "Azalea Annex",
        stage: "needs_assessment",
        estimated_units: 48,
        contact_name: "Wanjiku Kariuki",
        contact_role: "Property manager",
        contact_phone: "0712345678",
        contact_email: "wanjiku@example.com",
      }),
      {
        name: "Azalea Annex",
        stage: "Technical survey",
        estimated_units: 48,
        contact_name: "Wanjiku Kariuki",
        contact_role: "Property manager",
        contact_phone: "0712345678",
        contact_email: "wanjiku@example.com",
      }
    );
    assert.deepEqual(
      formatBuildingPipelineDirectoryRow({
        name: "Kilimani Court",
        stage: "new",
        estimated_units: null,
        contact_name: null,
        contact_role: null,
        contact_phone: null,
        contact_email: null,
      }),
      {
        name: "Kilimani Court",
        stage: "New",
        estimated_units: "",
        contact_name: "",
        contact_role: "",
        contact_phone: "",
        contact_email: "",
      }
    );
  });
});
