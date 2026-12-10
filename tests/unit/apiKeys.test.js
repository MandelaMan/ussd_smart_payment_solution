const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  generateApiKey,
  hashApiKey,
  parsePresentedKey,
  normalizeIp,
  parseAllowlist,
  ipAllowed,
  resolveExpiry,
  clampRateLimit,
} = require("../../api/services/apiKeyFormat");
const { timingSafeEqualString } = require("../../api/utils/timingSafeEqual");
const {
  resolveGrantableScopes,
  isAgentScope,
  endpointsForScopes,
} = require("../../api/rbac/agentScopes");
const { requirePermission, requireAdministrator } = require("../../api/middleware/permissions");
const { toPublicLead, mapCustomer } = require("../../api/controllers/agent.controller");

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe("API key format", () => {
  it("generates a secret that parses and hashes", () => {
    const generated = generateApiKey();
    assert.match(generated.prefix, /^slx_(live|test)_[A-Za-z0-9]{12}$/);
    assert.equal(generated.token.startsWith(generated.prefix), true);
    assert.equal(generated.hash, hashApiKey(generated.token));
    const parsed = parsePresentedKey(generated.token);
    assert.equal(parsed.prefix, generated.prefix);
    assert.equal(parsed.token, generated.token);
    assert.equal(timingSafeEqualString(hashApiKey(generated.token), generated.hash), true);
  });

  it("rejects query-sized and malformed tokens", () => {
    assert.equal(parsePresentedKey(""), null);
    assert.equal(parsePresentedKey("Bearer slx_live_abcdefghijklsecret"), null);
    assert.equal(parsePresentedKey("slx_live_short"), null);
    assert.equal(parsePresentedKey("x".repeat(300)), null);
  });

  it("normalizes mapped IPv6 and allowlists exact addresses", () => {
    assert.equal(normalizeIp("::ffff:10.1.2.3"), "10.1.2.3");
    assert.equal(normalizeIp("::1"), "127.0.0.1");
    assert.equal(normalizeIp("not-an-ip"), null);
    assert.deepEqual(parseAllowlist("10.0.0.1, ::ffff:10.0.0.2"), ["10.0.0.1", "10.0.0.2"]);
    assert.equal(ipAllowed(["10.0.0.1"], "::ffff:10.0.0.1"), true);
    assert.equal(ipAllowed(["10.0.0.1"], "10.0.0.9"), false);
    assert.equal(ipAllowed([], "10.0.0.9"), true);
    assert.throws(() => parseAllowlist("nope"), /Invalid IP address/);
  });

  it("defaults expiry to 90 days and caps the rate limit", () => {
    const expiry = resolveExpiry({});
    const delta = expiry.getTime() - Date.now();
    assert.ok(delta > 89 * 24 * 60 * 60 * 1000);
    assert.ok(delta < 91 * 24 * 60 * 60 * 1000);
    assert.equal(resolveExpiry({ expiresInDays: null }), null);
    assert.equal(clampRateLimit("nope"), 60);
    assert.equal(clampRateLimit(1), 10);
    assert.equal(clampRateLimit(9000), 600);
  });
});

describe("API key scopes", () => {
  it("refuses scopes that are not on the agent allowlist", () => {
    const owner = new Set(["customers.view", "customers.delete", "billing.refund", "users.reset_password"]);
    const result = resolveGrantableScopes({
      requested: ["customers.view", "customers.delete", "billing.refund", "users.reset_password"],
      ownerPermissions: owner,
      creatorIsAdmin: true,
    });
    assert.deepEqual(result.accepted, ["customers.view"]);
    assert.ok(result.unknown.includes("customers.delete"));
    assert.ok(result.unknown.includes("billing.refund"));
    assert.equal(isAgentScope("api_keys.manage"), false);
  });

  it("cannot grant a scope the owner or a non-admin creator lacks", () => {
    const result = resolveGrantableScopes({
      requested: ["customers.view", "transactions.view"],
      ownerPermissions: new Set(["customers.view"]),
      creatorPermissions: new Set(["customers.view"]),
      creatorIsAdmin: false,
    });
    assert.deepEqual(result.accepted, ["customers.view"]);
    assert.deepEqual(result.denied, ["transactions.view"]);
  });

  it("hides endpoints the key cannot call", () => {
    const paths = endpointsForScopes(["customers.view"]).map((endpoint) => endpoint.path);
    assert.ok(paths.includes("/api/v1/customers"));
    assert.ok(paths.includes("/api/v1/me"));
    assert.equal(paths.includes("/api/v1/transactions"), false);
  });
});

describe("API key permission ceiling", () => {
  it("does not let an administrator-owned key bypass its scopes", async () => {
    const req = {
      authMethod: "api_key",
      user: { id: 1, role: "admin" },
      userPermissionSet: new Set(["customers.view"]),
    };
    const res = mockRes();
    let passed = false;
    await requirePermission("customers.delete")(req, res, () => {
      passed = true;
    });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);

    const allowed = mockRes();
    let ok = false;
    await requirePermission("customers.view")(req, allowed, () => {
      ok = true;
    });
    assert.equal(ok, true);

    const adminRes = mockRes();
    let adminPassed = false;
    requireAdministrator(req, adminRes, () => {
      adminPassed = true;
    });
    assert.equal(adminPassed, false);
    assert.equal(adminRes.statusCode, 403);
  });

  it("still lets a cookie administrator through", async () => {
    const req = { user: { id: 1, role: "admin" } };
    const res = mockRes();
    let passed = false;
    await requirePermission("billing.refund")(req, res, () => {
      passed = true;
    });
    assert.equal(passed, true);
  });
});

describe("agent response projection", () => {
  it("drops lead metadata and customer secrets", () => {
    const lead = toPublicLead({
      id: 4,
      source: "manual",
      status: "new",
      name: "Amina",
      phone: "254700000000",
      email: "amina@example.com",
      metadata: { secret: "nope" },
      whatsappWaId: "254700000000",
      notes: "internal",
      message: "Need internet",
    });
    assert.equal(lead.metadata, undefined);
    assert.equal(lead.whatsappWaId, undefined);
    assert.equal(lead.notes, undefined);
    assert.equal(lead.message, "Need internet");

    const customer = mapCustomer(
      {
        id: 9,
        customer_number: "EN-1",
        first_name: "Amina",
        last_name: "Otieno",
        phone: "254700000000",
        email: "amina@example.com",
        customer_type: "C2B",
        apartment_number: "A1",
        building_id: 2,
        building_name: "Enaki",
        product_name: "Premium",
        payment_frequency: "monthly",
        package_price: 2500,
        subscription_status: "active",
        status: "active",
        has_dstv: 1,
        tv_count: 1,
        last_payment_date: "2026-10-01",
        dstv_decoder_serial: "IUC123",
        tisp_password: "hidden",
        ip_address: "10.0.0.5",
        created_at: "2026-01-01",
        updated_at: "2026-01-02",
      },
      { userPermissionSet: new Set(["customers.view"]) }
    );
    assert.equal(customer.packagePrice, undefined);
    assert.equal(customer.lastPaymentDate, undefined);
    assert.equal(customer.dstvDecoderSerial, undefined);
    assert.equal(customer.tisp_password, undefined);
    assert.equal(customer.ip_address, undefined);
    assert.equal(customer.fullName, "Amina Otieno");
  });
});
