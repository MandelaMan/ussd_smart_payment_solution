const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  shouldEnqueueDailyRun,
  shouldProceedDailyRun,
  overdueNoticeFingerprint,
  dailyNoticeAlreadySent,
  formatScheduleLabel,
  nairobiYmd,
} = require("../../api/utils/dailyJobRun");
const { describeOverdueTispAction } = require("../../api/utils/overdueTispDueDate");
const { defaultJobOptions } = require("../../api/queue/connection");
const { INTEGRATIONS } = require("../../api/queue/definitions");
const { remediationAlreadyDone } = require("../../api/services/dailyJobGuard");

const TODAY = "2026-11-06";
const NOW = new Date("2026-11-06T12:00:00.000Z").getTime();

describe("once a day job check", () => {
  it("queues the job when nothing has run today", () => {
    const decision = shouldEnqueueDailyRun([], TODAY, NOW);
    assert.equal(decision.enqueue, true);
    assert.equal(decision.reason, "not_run_today");
  });

  it("does not queue a second run after today's job finished", () => {
    const decision = shouldEnqueueDailyRun(
      [
        {
          id: 4,
          status: "completed",
          runDate: TODAY,
          skipped: false,
          createdAt: "2026-11-06T06:15:00.000Z",
        },
      ],
      TODAY,
      NOW
    );
    assert.equal(decision.enqueue, false);
    assert.equal(decision.reason, "already_ran");
  });

  it("queues again after today's job failed, because the work did not finish", () => {
    const decision = shouldEnqueueDailyRun(
      [{ id: 5, status: "failed", runDate: TODAY, skipped: false, createdAt: "2026-11-06T06:20:00.000Z" }],
      TODAY,
      NOW
    );
    assert.equal(decision.enqueue, true);
    assert.equal(decision.reason, "retry_after_failure");
  });

  it("does not keep retrying after a second failure the same day", () => {
    const decision = shouldEnqueueDailyRun(
      [
        { id: 5, status: "failed", runDate: TODAY, skipped: false, createdAt: "2026-11-06T06:20:00.000Z" },
        { id: 6, status: "failed", runDate: TODAY, skipped: false, createdAt: "2026-11-06T06:40:00.000Z" },
      ],
      TODAY,
      NOW
    );
    assert.equal(decision.enqueue, false);
    assert.equal(decision.reason, "already_ran");
  });

  it("queues today when the only finished run was yesterday", () => {
    const decision = shouldEnqueueDailyRun(
      [
        {
          id: 2,
          status: "completed",
          runDate: "2026-11-05",
          skipped: false,
          createdAt: "2026-11-05T06:15:00.000Z",
        },
      ],
      TODAY,
      NOW
    );
    assert.equal(decision.enqueue, true);
  });

  it("lets a stuck queued row be replaced after two hours", () => {
    const decision = shouldEnqueueDailyRun(
      [
        {
          id: 9,
          status: "queued",
          runDate: TODAY,
          skipped: false,
          createdAt: new Date(NOW - 3 * 60 * 60 * 1000).toISOString(),
        },
      ],
      TODAY,
      NOW
    );
    assert.equal(decision.enqueue, true);
  });

  it("skips a second start when another run is already going", () => {
    const decision = shouldProceedDailyRun(
      [
        { id: 8, status: "running", runDate: TODAY, skipped: false, startedAt: new Date(NOW).toISOString() },
        { id: 9, status: "running", runDate: TODAY, skipped: false, startedAt: new Date(NOW).toISOString() },
      ],
      TODAY,
      9,
      NOW
    );
    assert.equal(decision.proceed, false);
  });

  it("ignores a same-day check that did no work", () => {
    const decision = shouldProceedDailyRun(
      [
        { id: 3, status: "completed", runDate: TODAY, skipped: true, createdAt: "2026-11-06T15:00:00.000Z" },
      ],
      TODAY,
      4,
      NOW
    );
    assert.equal(decision.proceed, true);
  });

  it("describes the daily schedule and a disconnect", () => {
    assert.match(
      formatScheduleLabel({ pattern: "15 6 * * *", tz: "Africa/Nairobi" }),
      /Once a day at 06:15 \(Africa\/Nairobi\)/
    );
    assert.equal(
      describeOverdueTispAction({
        ok: true,
        skipped: false,
        wasConnected: true,
        customerNumber: "CL-1",
        invoiceNumber: "INV-9",
        invoiceDueDate: "2026-10-02",
      }),
      "CL-1: disconnected. TISP due date set to 2026-10-02 from invoice INV-9"
    );
  });

  it("reads Nairobi's calendar day", () => {
    assert.equal(nairobiYmd(new Date("2026-11-06T22:30:00.000Z")), "2026-11-07");
  });

  it("treats the same overdue notice as already sent", () => {
    const outcomes = [
      {
        kind: "failed",
        customerNumber: "SKY-710",
        invoiceNumber: "INV000866",
        invoiceDueDate: "2026-11-14",
        detail: "Failed. Router Unreachable.",
      },
      {
        kind: "skipped",
        customerNumber: "SKY-1",
        invoiceNumber: "INV1",
        invoiceDueDate: "2026-11-01",
        detail: "already aligned",
      },
    ];
    const fingerprint = overdueNoticeFingerprint(outcomes);
    const again = overdueNoticeFingerprint([...outcomes].reverse());
    assert.equal(fingerprint, again);
    assert.equal(
      dailyNoticeAlreadySent({ date: TODAY, fingerprint }, TODAY, fingerprint),
      true
    );
    assert.equal(
      dailyNoticeAlreadySent({ date: "2026-11-05", fingerprint }, TODAY, fingerprint),
      false
    );
    assert.equal(
      dailyNoticeAlreadySent({ date: TODAY, fingerprint: "other" }, TODAY, fingerprint),
      false
    );
  });

  it("does not replay the overdue TISP job after a failed customer", () => {
    assert.equal(defaultJobOptions(INTEGRATIONS.OVERDUE_TISP).attempts, 1);
    assert.equal(
      defaultJobOptions(INTEGRATIONS.INVOICE).attempts,
      Number(process.env.MAX_RETRIES || 3) + 1
    );
  });

  it("treats deploy remediation as done only after completedAt is stored", () => {
    assert.equal(remediationAlreadyDone(null, "force-cut-2026-11-26-v7"), false);
    assert.equal(
      remediationAlreadyDone(
        { version: "force-cut-2026-11-26-v7", queuedAt: "2026-11-26T10:00:00.000Z" },
        "force-cut-2026-11-26-v7"
      ),
      false
    );
    assert.equal(
      remediationAlreadyDone(
        {
          version: "force-cut-2026-11-26-v7",
          completedAt: "2026-11-26T10:05:00.000Z",
        },
        "force-cut-2026-11-26-v7"
      ),
      true
    );
  });
});
