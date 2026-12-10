const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  addCalendarDays,
  assertPauseDurationAllowed,
  computePauseCredit,
  computePauseCreditAmount,
  exhaustedPauseDaysMessage,
  maxPauseEndDate,
  nextRecurringStartAfterPause,
  pauseAllowanceDays,
  pauseMaxDuration,
  resolvePauseBalance,
  pauseStatusToRestore,
  resolveStoredPauseCredit,
  resolveResumeDueDate,
  PAUSE_POLICY_TEXT,
  pauseAllowanceNote,
  pauseServiceSwitchNotice,
} = require("../../api/utils/pauseCredit");
const {
  CUSTOMER_EMAIL_TEMPLATE_DEFS,
  migratePauseEmailCopy,
} = require("../../api/services/appSettingsStore");

describe("pause subscription credit", () => {
  it("credits the away days onto the original due date", () => {
    const credit = computePauseCredit({
      pauseStart: "2026-03-10",
      pauseEnd: "2026-03-25",
      originalDueDate: "2026-04-01",
    });
    assert.equal(credit.creditDays, 15);
    assert.equal(credit.creditedDueDate, "2026-04-16");
  });

  it("does not count the return date as a day away", () => {
    const credit = computePauseCredit({
      pauseStart: "2026-03-10",
      pauseEnd: "2026-03-11",
      originalDueDate: "2026-04-01",
    });
    assert.equal(credit.creditDays, 1);
    assert.equal(credit.creditedDueDate, "2026-04-02");
  });

  it("credits from the return date when there is no original due", () => {
    const credit = computePauseCredit({
      pauseStart: "2026-03-10",
      pauseEnd: "2026-03-25",
    });
    assert.equal(credit.creditDays, 15);
    assert.equal(credit.creditedDueDate, "2026-04-09");
  });

  it("shifts the next Zoho invoice by the credited days, not before pause end", () => {
    assert.equal(
      nextRecurringStartAfterPause({
        nextInvoiceDate: "2026-03-25",
        pauseEnd: "2026-03-25",
        creditDays: 15,
      }),
      "2026-04-09"
    );
    assert.equal(
      nextRecurringStartAfterPause({
        nextInvoiceDate: "2026-03-20",
        pauseEnd: "2026-04-10",
        creditDays: 15,
      }),
      "2026-04-10"
    );
  });

  it("adds calendar days without UTC drift", () => {
    assert.equal(addCalendarDays("2026-03-25", 15), "2026-04-09");
  });

  it("caps pause length by payment frequency", () => {
    assert.equal(pauseMaxDuration("monthly").label, "1 week");
    assert.equal(pauseMaxDuration("quarterly").label, "2 weeks");
    assert.equal(pauseMaxDuration("yearly").label, "1 month");
    assert.equal(maxPauseEndDate("2026-03-10", "monthly"), "2026-03-17");
    assert.equal(maxPauseEndDate("2026-03-10", "quarterly"), "2026-03-24");
    assert.equal(maxPauseEndDate("2026-01-31", "yearly"), "2026-02-28");
    assert.doesNotThrow(() =>
      assertPauseDurationAllowed({
        pauseStart: "2026-03-10",
        pauseEnd: "2026-03-17",
        paymentFrequency: "monthly",
      })
    );
    assert.throws(
      () =>
        assertPauseDurationAllowed({
          pauseStart: "2026-03-10",
          pauseEnd: "2026-03-18",
          paymentFrequency: "monthly",
        }),
      /1 week only/
    );
    assert.throws(
      () =>
        assertPauseDurationAllowed({
          pauseStart: "2026-03-10",
          pauseEnd: "2026-03-25",
          paymentFrequency: "quarterly",
        }),
      /2 weeks only/
    );
  });

  it("prorates unused pause days as a Zoho credit amount", () => {
    const { computeBillingPeriod } = require("../../api/utils/billingPeriod");
    const monthlyPeriod = computeBillingPeriod({ paymentFrequency: "monthly" });
    assert.equal(
      computePauseCreditAmount({
        packagePrice: 3100,
        paymentFrequency: "monthly",
        creditDays: 7,
      }),
      Math.round((3100 * 7) / monthlyPeriod.periodDays)
    );
    const quarterlyPeriod = computeBillingPeriod({
      paymentFrequency: "quarterly",
    });
    assert.equal(
      computePauseCreditAmount({
        packagePrice: 16000,
        paymentFrequency: "quarterly",
        creditDays: 14,
      }),
      Math.round((16000 * 14) / quarterlyPeriod.periodDays)
    );
    assert.equal(
      computePauseCreditAmount({
        packagePrice: 16000,
        paymentFrequency: "quarterly",
        creditDays: 0,
      }),
      0
    );
  });

  it("treats stored unused credit as pending until applied", () => {
    const pending = resolveStoredPauseCredit({
      pauseCreditDays: 12,
      pauseStartDate: "2026-03-10",
      pauseEndDate: "2026-03-22",
      pauseCreditedDueDate: "2026-04-13",
    });
    assert.equal(pending.pending, true);
    assert.equal(pending.creditDays, 12);

    const applied = resolveStoredPauseCredit({
      pauseCreditDays: 12,
      pauseCreditAppliedAt: "2026-04-10T08:00:00.000Z",
    });
    assert.equal(applied.pending, false);
    assert.equal(applied.applied, true);
  });

  it("restores the original due on resume when it is still ahead", () => {
    assert.equal(
      resolveResumeDueDate(
        { pause_original_due_date: "2026-11-12" },
        "2026-09-25"
      ),
      "2026-11-12"
    );
  });

  it("uses today on late resume so service is not restored to a past stop/due day", () => {
    assert.equal(
      resolveResumeDueDate(
        {
          pause_original_due_date: "2026-11-12",
          tisp_due_date: "2026-09-18",
        },
        "2026-11-19"
      ),
      "2026-11-19"
    );
    assert.equal(
      resolveResumeDueDate({ tisp_due_date: "2026-09-18" }, "2026-11-19"),
      "2026-11-19"
    );
  });

  it("tracks remaining pause days across split stays in one billing period", () => {
    assert.equal(pauseAllowanceDays("monthly", null, "2026-03-01"), 7);
    assert.equal(pauseAllowanceDays("quarterly", null, "2026-03-01"), 14);

    const first = resolvePauseBalance({
      paymentFrequency: "monthly",
      lastPaymentDate: "2026-03-01",
      pauseCreditDays: 3,
    });
    assert.equal(first.used, 3);
    assert.equal(first.remaining, 4);
    assert.equal(first.exhausted, false);

    const second = resolvePauseBalance({
      paymentFrequency: "monthly",
      lastPaymentDate: "2026-03-01",
      pauseCreditDays: 5,
    });
    assert.equal(second.used, 5);
    assert.equal(second.remaining, 2);

    const last = resolvePauseBalance({
      paymentFrequency: "monthly",
      lastPaymentDate: "2026-03-01",
      pauseCreditDays: 7,
    });
    assert.equal(last.remaining, 0);
    assert.equal(last.exhausted, true);
    assert.match(exhaustedPauseDaysMessage(last), /exhausted pause days/);
  });

  it("resets used pause days after the next subscription credits them", () => {
    const nextPeriod = resolvePauseBalance({
      paymentFrequency: "monthly",
      lastPaymentDate: "2026-04-01",
      pauseCreditDays: 7,
      pauseCreditAppliedAt: "2026-04-01T08:00:00.000Z",
    });
    assert.equal(nextPeriod.used, 0);
    assert.equal(nextPeriod.remaining, 7);
    assert.equal(nextPeriod.exhausted, false);
  });

  it("rejects a stay that is longer than remaining pause days", () => {
    assert.doesNotThrow(() =>
      assertPauseDurationAllowed({
        pauseStart: "2026-03-20",
        pauseEnd: "2026-03-23",
        paymentFrequency: "monthly",
        remainingDays: 4,
      })
    );
    assert.throws(
      () =>
        assertPauseDurationAllowed({
          pauseStart: "2026-03-20",
          pauseEnd: "2026-03-25",
          paymentFrequency: "monthly",
          remainingDays: 4,
        }),
      /4 pause days remaining/
    );
    assert.throws(
      () =>
        assertPauseDurationAllowed({
          pauseStart: "2026-03-20",
          pauseEnd: "2026-03-21",
          paymentFrequency: "monthly",
          remainingDays: 0,
        }),
      /exhausted pause days/
    );
  });
});

describe("open pause restore", () => {
  const openPause = {
    status: "active",
    subscriptionStatus: "Active",
    pauseStartDate: "2026-09-20",
    pauseEndDate: "2026-10-15",
    pauseCreditAppliedAt: null,
  };

  it("restores a dated pause that a TISP refresh cleared", () => {
    assert.equal(
      pauseStatusToRestore(openPause, [{ eventType: "pause", notes: "away" }], "2026-09-28"),
      "Paused"
    );
  });

  it("leaves an explicit resume active", () => {
    assert.equal(
      pauseStatusToRestore(
        openPause,
        [
          { eventType: "resume", notes: "Service resumed" },
          { eventType: "pause", notes: "away" },
        ],
        "2026-09-28"
      ),
      null
    );
  });

  it("does not restore after the return date", () => {
    assert.equal(
      pauseStatusToRestore(openPause, [{ eventType: "pause", notes: "away" }], "2026-10-16"),
      null
    );
  });

  it("restores an indefinite pause from the flag", () => {
    assert.equal(
      pauseStatusToRestore(
        {
          status: "active",
          subscriptionStatus: "Active",
          pauseIndefinite: true,
        },
        [{ eventType: "pause", notes: "Indefinite pause" }],
        "2026-09-28"
      ),
      "Paused Indefinitely"
    );
  });
});

describe("pause customer email", () => {
  it("states the allowance policy", () => {
    assert.match(PAUSE_POLICY_TEXT, /1 week on a monthly plan/);
    assert.match(PAUSE_POLICY_TEXT, /2 weeks on a quarterly plan/);
    assert.match(PAUSE_POLICY_TEXT, /1 month on a yearly plan/);
    assert.match(PAUSE_POLICY_TEXT, /new allowance starts after your next payment/);
  });

  it("tells a monthly customer how many pause days remain", () => {
    const note = pauseAllowanceNote({
      paymentFrequency: "monthly",
      allowanceDays: 7,
      daysRemaining: 4,
    });
    assert.match(note, /monthly plan allows 1 week \(7 days\)/);
    assert.match(note, /4 pause days remaining/);
  });

  it("says an open-ended pause does not use the day allowance", () => {
    const note = pauseAllowanceNote({ indefinite: true, allowanceDays: 7 });
    assert.match(note, /does not use your pause-day allowance/);
    assert.match(note, /until you ask us to restart/);
  });

  it("names the switch-off and switch-on dates", () => {
    const notice = pauseServiceSwitchNotice({
      offDate: "2026-11-05",
      onDate: "2026-11-12",
      pauseStart: "2026-11-05",
    });
    assert.match(notice, /switched off on 2026-11-05/);
    assert.match(notice, /switched back on 2026-11-12/);
    assert.doesNotMatch(notice, /away period starts/);
  });

  it("says internet stops immediately when the away period starts later", () => {
    const notice = pauseServiceSwitchNotice({
      offDate: "2026-11-05",
      onDate: "2026-11-12",
      pauseStart: "2026-11-08",
    });
    assert.match(notice, /Internet stops on 2026-11-05/);
    assert.match(notice, /away period starts on 2026-11-08/);
  });

  it("includes the policy and switch dates in the pause template", () => {
    const body = CUSTOMER_EMAIL_TEMPLATE_DEFS.pause.defaultBodyHtml;
    assert.match(body, /Pause policy/);
    assert.match(body, /1 week on a monthly plan/);
    assert.match(body, /\{\{serviceOffDate\}\}/);
    assert.match(body, /\{\{serviceOnDate\}\}/);
    assert.match(body, /\{\{serviceSwitchNote\}\}/);
    assert.match(body, /\{\{pauseAllowanceNote\}\}/);
    const again = migratePauseEmailCopy(body);
    assert.equal(again, body);
  });

  it("adds the policy to a previously saved pause email", () => {
    const legacy = `<p>Dear {{firstName}},</p>
<p>Your Starlynx service on account <strong>{{customerNumber}}</strong> has been paused.</p>
<p>Unused pause days have been credited in Zoho Books and your recurring invoice has been updated.</p>
<p>Service will remain stopped until the pause ends (or you ask us to resume earlier).</p>
<p>This is a no-reply email.</p>`;
    const next = migratePauseEmailCopy(legacy);
    assert.match(next, /\{\{serviceOffDate\}\}/);
    assert.match(next, /\{\{serviceOnDate\}\}/);
    assert.match(next, /\{\{pausePolicy\}\}/);
    assert.match(next, /\{\{pauseAllowanceNote\}\}/);
    assert.doesNotMatch(next, /Service will remain stopped/);
    assert.doesNotMatch(next, /Unused pause days have been credited/);
    assert.equal(migratePauseEmailCopy(next), next);
  });
});
