const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  STAGES,
  SOURCES,
  normalizeLeadDraft,
  assertStageMove,
  missingForStage,
  requirementsThroughStage,
  normalizeNote,
} = require("../../api/services/buildingPipelineRules");

describe("building pipeline rules", () => {
  it("covers the sales path from find to live", () => {
    assert.deepEqual(STAGES, [
      "new",
      "contacted",
      "qualified",
      "proposal_sent",
      "needs_assessment",
      "negotiation",
      "won",
      "installing",
      "active_client",
      "lost",
    ]);
    assert.ok(SOURCES.includes("referral"));
    assert.ok(SOURCES.includes("walk_by"));
  });

  it("requires a building name and a real contact email", () => {
    assert.throws(() => normalizeLeadDraft({}), /Building name is required/);
    assert.throws(
      () => normalizeLeadDraft({ name: "Azalea Annex", contactEmail: "not-an-email" }),
      /valid contact email/
    );
    const draft = normalizeLeadDraft({
      name: "  Azalea Annex  ",
      estimatedUnits: "48",
      source: "walk_by",
      nextActionOn: "2026-10-20",
    });
    assert.equal(draft.name, "Azalea Annex");
    assert.equal(draft.estimatedUnits, 48);
    assert.equal(draft.source, "walk_by");
    assert.equal(draft.priority, null);
    assert.equal(draft.nextActionOn, "2026-10-20");
  });

  it("rejects partial units and unknown sources", () => {
    assert.throws(
      () => normalizeLeadDraft({ name: "Block A", estimatedUnits: 0 }),
      /whole number/
    );
    assert.throws(
      () => normalizeLeadDraft({ name: "Block A", source: "billboard" }),
      /lead source/
    );
  });

  it("requires a building only when converting to active client", () => {
    const ready = {
      contactName: "Jane",
      contactPhone: "0712345678",
      estimatedUnits: 40,
      priority: "high",
      address: "Ngong Road",
      nextAction: "Install",
      nextActionOn: "2026-11-01",
      score: 80,
    };
    assert.throws(
      () => assertStageMove({ to: "active_client", lead: { ...ready, buildingId: null } }),
      /Active Client/
    );
    // Installing is site work — no building record required yet.
    assert.doesNotThrow(() =>
      assertStageMove({ to: "installing", lead: { ...ready, buildingId: null } })
    );
    assert.doesNotThrow(() =>
      assertStageMove({ to: "active_client", lead: { ...ready, buildingId: 4 } })
    );
    assert.throws(
      () => assertStageMove({ to: "lost", lead: { lostReason: "  " } }),
      /reason is required/
    );
    assert.doesNotThrow(() => assertStageMove({ to: "new", lead: {} }));
  });

  it("lists the details each stage still needs", () => {
    assert.deepEqual(missingForStage("contacted", { contactName: "Jane" }), ["contactPhone"]);
    assert.deepEqual(requirementsThroughStage("proposal_sent"), [
      "contactName",
      "contactPhone",
      "estimatedUnits",
      "priority",
      "score",
    ]);
    assert.deepEqual(requirementsThroughStage("needs_assessment"), [
      "contactName",
      "contactPhone",
      "estimatedUnits",
      "priority",
      "score",
      "address",
      "nextAction",
      "nextActionOn",
    ]);
    assert.throws(
      () => assertStageMove({ to: "proposal_sent", lead: { contactName: "Jane" } }),
      /Proposal Sent needs: contact phone, estimated units, priority, score/
    );
    assert.throws(
      () =>
        assertStageMove({
          to: "needs_assessment",
          lead: {
            contactName: "Jane",
            contactPhone: "0712345678",
            estimatedUnits: 40,
            priority: "high",
            score: 80,
            nextActionOn: "2026-11-01",
          },
        }),
      /Technical survey needs: address, next step/
    );
    assert.doesNotThrow(() =>
      assertStageMove({
        to: "proposal_sent",
        lead: {
          contactName: "Jane",
          contactPhone: "0712345678",
          estimatedUnits: 40,
          priority: "high",
          address: "Ngong Road",
          nextAction: "Send commercial offer",
          nextActionOn: "2026-11-01",
          score: 80,
        },
      })
    );
    assert.doesNotThrow(() =>
      assertStageMove({
        to: "won",
        lead: {
          contactName: "Jane",
          contactPhone: "0712345678",
          estimatedUnits: 40,
          priority: "high",
          address: "Ngong Road",
          nextAction: "Kick off install",
          nextActionOn: "2026-11-01",
          score: 80,
        },
      })
    );
  });

  it("requires a note body", () => {
    assert.throws(() => normalizeNote("   "), /Note is required/);
    assert.equal(normalizeNote("  Site visit Thursday  "), "Site visit Thursday");
  });
});
