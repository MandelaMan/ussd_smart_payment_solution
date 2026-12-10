const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const gate = require("../../api/utils/stagingStaffGate");

const ENV_KEYS = ["STAGING_STAFF_LOGIN", "PRODUCTION_APP_ORIGIN", "ADMIN_EMAIL"];

describe("staging staff login gate", () => {
  const previous = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) previous[key] = process.env[key];
    delete process.env.STAGING_STAFF_LOGIN;
    delete process.env.PRODUCTION_APP_ORIGIN;
    delete process.env.ADMIN_EMAIL;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  it("stays off unless staging staff login is admin-only", () => {
    assert.equal(gate.stagingStaffGateEnabled(), false);
    assert.equal(gate.stagingStaffBlock({ email: "support@sulsolutions.biz" }), null);
    process.env.STAGING_STAFF_LOGIN = "admin-only";
    assert.equal(gate.stagingStaffGateEnabled(), true);
  });

  it("allows only the administrator and points everyone else at production", () => {
    process.env.STAGING_STAFF_LOGIN = "admin-only";
    assert.equal(gate.stagingStaffBlock({ email: "it@sulsolutions.biz" }), null);

    const blocked = gate.stagingStaffBlock({ email: "support@sulsolutions.biz" });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, "use_production");
    assert.equal(blocked.body.appUrl, "https://app.sulsolutions.biz/admin/login");
    assert.equal(
      blocked.body.error,
      "Navigate to https://app.sulsolutions.biz/admin/login"
    );
  });

  it("uses PRODUCTION_APP_ORIGIN when set", () => {
    process.env.STAGING_STAFF_LOGIN = "true";
    process.env.PRODUCTION_APP_ORIGIN = "https://app.example.com/";
    const blocked = gate.stagingStaffBlock({ email: "cfo@sulsolutions.biz" });
    assert.equal(blocked.body.appUrl, "https://app.example.com/admin/login");
  });
});
