const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const { isExpiredDatedPause } = require("../../api/utils/autoResumePause");

describe("auto-resume expired dated pauses", () => {
  const base = {
    status: "active",
    subscriptionStatus: "Paused",
    pauseIndefinite: false,
    pauseEndDate: "2026-09-25",
  };

  it("resumes on the return date", () => {
    assert.equal(isExpiredDatedPause(base, "2026-09-25"), true);
  });

  it("resumes after the return date", () => {
    assert.equal(isExpiredDatedPause(base, "2026-11-19"), true);
  });

  it("waits until the return date", () => {
    assert.equal(isExpiredDatedPause(base, "2026-09-24"), false);
  });

  it("ignores indefinite pauses", () => {
    assert.equal(
      isExpiredDatedPause(
        {
          ...base,
          pauseIndefinite: true,
          subscriptionStatus: "Paused Indefinitely",
          pauseEndDate: null,
        },
        "2026-11-19"
      ),
      false
    );
  });

  it("ignores active customers", () => {
    assert.equal(
      isExpiredDatedPause({ ...base, subscriptionStatus: "Active" }, "2026-11-19"),
      false
    );
  });

  it("ignores cancelled customers", () => {
    assert.equal(
      isExpiredDatedPause({ ...base, status: "cancelled" }, "2026-11-19"),
      false
    );
  });

  it("ignores pauses with no end date", () => {
    assert.equal(
      isExpiredDatedPause({ ...base, pauseEndDate: null }, "2026-11-19"),
      false
    );
  });
});
