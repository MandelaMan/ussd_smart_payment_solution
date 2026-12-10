const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  expandGrantedModules,
  getPermission,
  MODULE_REQUIREMENTS,
} = require("../../api/rbac/permissionCatalog");

function sourcesFor(entries) {
  const sources = new Map();
  for (const [key, list] of Object.entries(entries)) {
    sources.set(key, new Set(list));
  }
  return sources;
}

describe("expandGrantedModules", () => {
  it("opens every permission in a module when one option is assigned", () => {
    const effective = new Set(["communication.view"]);
    const sources = sourcesFor({ "communication.view": ["user:grant"] });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("communication.send"), true);
    assert.equal(effective.has("communication.settings"), true);
    const sendSources = [...sources.get("communication.send")];
    assert.ok(sendSources.includes("module:communication"));
  });

  it("does not expand the baseline dashboard.view role default", () => {
    const effective = new Set(["dashboard.view"]);
    const sources = sourcesFor({ "dashboard.view": ["role:user"] });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("dashboard.finance"), false);
    assert.equal(effective.has("dashboard.executive"), false);
  });

  it("removes the whole module when any option is revoked", () => {
    const effective = new Set(["customers.view", "customers.create", "dashboard.view"]);
    const sources = sourcesFor({
      "customers.view": ["group:technician"],
      "customers.create": ["group:technician"],
      "customers.edit": ["user:deny"],
      "dashboard.view": ["role:user"],
    });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("customers.view"), false);
    assert.equal(effective.has("customers.create"), false);
    assert.equal(effective.has("customers.edit"), false);
    assert.equal(effective.has("customers.delete"), false);
    assert.equal(effective.has("dashboard.view"), true);
    assert.equal(sources.get("customers.view").has("user:deny"), true);
  });

  it("removes a role-default module when one of its options is revoked", () => {
    const effective = new Set(["dashboard.view"]);
    const sources = sourcesFor({
      "dashboard.view": ["role:user"],
      "dashboard.finance": ["user:deny"],
    });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("dashboard.view"), false);
    assert.equal(effective.has("dashboard.finance"), false);
    assert.equal(effective.has("dashboard.support"), false);
  });

  it("does not turn a support dashboard into partner access", () => {
    const effective = new Set(["dashboard.support", "communication.view"]);
    const sources = sourcesFor({
      "dashboard.support": ["group:technician"],
      "communication.view": ["user:grant"],
    });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("communication.send"), true);
    assert.equal(effective.has("customers.view"), true);
    assert.equal(effective.has("dashboard.finance"), false);
    assert.equal(effective.has("dashboard.executive"), false);
    assert.equal(effective.has("dashboard.activity"), false);
    assert.equal(effective.has("dashboard.partner"), false);
    assert.equal(effective.has("dashboard.investor"), false);
  });

  it("gives a communication grant the records it needs to send and read email", () => {
    const effective = new Set(["communication.view"]);
    const sources = sourcesFor({ "communication.view": ["user:grant"] });

    expandGrantedModules(effective, sources);

    for (const key of [
      "communication.send",
      "communication.settings",
      "customers.view",
      "leads.view",
      "leads.message",
      "pops.view",
      "packages.view",
    ]) {
      assert.equal(effective.has(key), true, `missing ${key}`);
    }
    assert.equal(effective.has("customers.delete"), false);
    assert.equal(effective.has("customers.edit"), false);
    assert.equal(effective.has("dashboard.partner"), false);
    assert.equal(sources.get("customers.view").has("requires:communication"), true);
  });

  it("does not restore a revoked module just because another module needs it", () => {
    const effective = new Set(["communication.view", "customers.view"]);
    const sources = sourcesFor({
      "communication.view": ["user:grant"],
      "customers.view": ["user:deny"],
    });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("communication.send"), true);
    assert.equal(effective.has("customers.view"), false);
    assert.equal(effective.has("customers.edit"), false);
  });

  it("aligns every module with its required lookup permissions", () => {
    for (const [modKey, required] of Object.entries(MODULE_REQUIREMENTS)) {
      const seed = getPermission(`${modKey}.view`)
        ? `${modKey}.view`
        : required.length
          ? null
          : null;
      assert.ok(seed, `${modKey} needs a .view key to seed the test`);
      for (const key of required) {
        assert.ok(getPermission(key), `${modKey} requirement ${key} is not in the catalog`);
      }
      const effective = new Set([seed]);
      const sources = sourcesFor({ [seed]: ["user:grant"] });
      expandGrantedModules(effective, sources);
      for (const key of required) {
        assert.equal(
          effective.has(key),
          true,
          `${modKey} did not receive required ${key}`
        );
      }
      assert.equal(effective.has("dashboard.partner"), false, modKey);
      assert.equal(effective.has("dashboard.investor"), false, modKey);
      assert.equal(effective.has("campaigns.create"), false, modKey);
      if (modKey !== "customers") {
        assert.equal(effective.has("customers.delete"), false, modKey);
      }
    }
  });

  it("leaves administrator-only campaign actions locked", () => {
    const effective = new Set(["campaigns.view"]);
    const sources = sourcesFor({ "campaigns.view": ["group:sales"] });

    expandGrantedModules(effective, sources);

    assert.equal(effective.has("campaigns.create"), false);
    assert.equal(effective.has("campaigns.edit"), false);
    assert.equal(getPermission("campaigns.view").moduleKey, "campaigns");
  });
});
