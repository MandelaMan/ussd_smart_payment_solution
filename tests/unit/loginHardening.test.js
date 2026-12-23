const { describe, it, beforeEach } = require("node:test");
const bcrypt = require("bcrypt");
const { assert } = require("../helpers");
const {
  MAX_FAILED_ATTEMPTS,
  PUBLIC_LOCKOUT_ERROR,
  publicLockoutResponse,
  isUnknownLoginLocked,
  noteUnknownLoginFailure,
  resetUnknownLoginAttempts,
} = require("../../api/utils/accountLockout");
const {
  DUMMY_PASSWORD_HASH,
  readLoginCredentials,
  passwordMatches,
} = require("../../api/utils/loginCredentials");

describe("login credential checks", () => {
  it("accepts a normal email and password", () => {
    const creds = readLoginCredentials({
      email: "  Staff@Example.com ",
      password: "Secret12",
    });
    assert.equal(creds.ok, true);
    assert.equal(creds.email, "staff@example.com");
    assert.equal(creds.password, "Secret12");
  });

  it("rejects missing, non-string, oversized, and control-character input", () => {
    assert.equal(readLoginCredentials({}).ok, false);
    assert.equal(readLoginCredentials({ email: "a@b.co", password: "" }).reason, "required");
    assert.equal(
      readLoginCredentials({ email: { toString: () => "a@b.co" }, password: "Secret12" }).reason,
      "required"
    );
    assert.equal(
      readLoginCredentials({ email: "a@b.co", password: "x".repeat(129) }).reason,
      "invalid"
    );
    assert.equal(
      readLoginCredentials({ email: "a@\nb.co", password: "Secret12" }).reason,
      "invalid"
    );
  });

  it("never treats the timing pad as a successful password", async () => {
    assert.equal(DUMMY_PASSWORD_HASH.startsWith("$2b$12$"), true);
    assert.equal(await passwordMatches("login-timing-pad.not-a-password", null), false);
    assert.equal(await passwordMatches("anything", ""), false);
    const real = await bcrypt.hash("Secret12", 4);
    assert.equal(await passwordMatches("Secret12", real), true);
    assert.equal(await passwordMatches("wrong-pass", real), false);
    assert.equal(await passwordMatches("Secret12", "not-a-hash"), false);
  });
});

describe("unknown-account login lockout", () => {
  beforeEach(() => {
    resetUnknownLoginAttempts();
  });

  it("locks after the same threshold as a real account and hides the unlock time", () => {
    const start = Date.UTC(2026, 0, 1, 12, 0, 0);
    const email = "missing@example.com";
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i += 1) {
      assert.equal(noteUnknownLoginFailure(email, start + i), false);
    }
    assert.equal(noteUnknownLoginFailure(email, start + 10), true);
    assert.equal(isUnknownLoginLocked(email, start + 11), true);
    assert.deepEqual(publicLockoutResponse(), { error: PUBLIC_LOCKOUT_ERROR });
    assert.equal("lockedUntil" in publicLockoutResponse(), false);
  });

  it("locks again on the next failure after the window ends", () => {
    const start = Date.UTC(2026, 0, 1, 12, 0, 0);
    const email = "missing@example.com";
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) {
      noteUnknownLoginFailure(email, start);
    }
    const later = start + 31 * 60 * 1000;
    assert.equal(isUnknownLoginLocked(email, later), false);
    assert.equal(noteUnknownLoginFailure(email, later), true);
  });
});
