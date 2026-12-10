const { describe, it } = require("node:test");
const { assert } = require("../helpers");

/** Mirror of admin/src/lib/iptvUsers.ts — keep in sync. */
function looksLikeCustomerNumber(username) {
  const raw = String(username || "").trim().toUpperCase();
  if (!raw) return false;
  const live = raw.replace(/-CXL-\d+$/i, "");
  if (/^IPTVTEST\b/.test(live)) return false;
  if (!/\d/.test(live)) return false;
  return /^[A-Z]{2,}(-[A-Z0-9]+){1,4}$/.test(live);
}

function isIptvTestUser(user) {
  return !looksLikeCustomerNumber(user?.username);
}

function isIptvRealUser(user) {
  return looksLikeCustomerNumber(user?.username);
}

describe("IPTV real vs test username", () => {
  it("treats customer numbers as real accounts", () => {
    for (const username of [
      "ET-H101",
      "ET-401A",
      "ET-T506",
      "AZE-TGA-401A",
      "AZE-AH-SHP-S18",
      "et-h101",
    ]) {
      assert.equal(looksLikeCustomerNumber(username), true, username);
      assert.equal(isIptvRealUser({ username }), true, username);
      assert.equal(isIptvTestUser({ username }), false, username);
    }
  });

  it("treats named / lab usernames as test accounts", () => {
    for (const username of [
      "123",
      "heskey",
      "LEONTESTER",
      "IPTVTEST-NELSON",
      "test",
      "test1",
      "poc-lab",
      "claudedrm",
      "GANIWALLA_AZL 4G",
      "admin",
    ]) {
      assert.equal(looksLikeCustomerNumber(username), false, username);
      assert.equal(isIptvTestUser({ username }), true, username);
      assert.equal(isIptvRealUser({ username }), false, username);
    }
  });
});
