const store = require("./customerModuleStore");
const { resumeDatedPause } = require("./resumeDatedPause");
const { billingToday } = require("../utils/pauseCredit");
const { isExpiredDatedPause } = require("../utils/autoResumePause");
const { formatDateOnly } = require("../utils/lastPaymentDate");

/**
 * Turn dated pauses back on when the return date arrives so staff do not
 * have to remember to click Resume. Indefinite pauses stay manual.
 */
async function autoResumeExpiredPauses({ asOfDate = null, limit = 200 } = {}) {
  const today = formatDateOnly(asOfDate) || billingToday();
  const rows = await store.listExpiredDatedPauses(today, { limit });
  const summary = {
    ok: true,
    asOfDate: today,
    scanned: rows.length,
    resumed: 0,
    failed: 0,
    skipped: 0,
    lines: [],
  };

  for (const row of rows) {
    if (!isExpiredDatedPause(row, today)) {
      summary.skipped += 1;
      continue;
    }

    try {
      const result = await resumeDatedPause(row.id, { source: "auto" });
      if (!result.customer) {
        summary.failed += 1;
        summary.lines.push(
          `${row.customer_number || row.id}: ${result.error || "resume failed"}`
        );
        continue;
      }
      summary.resumed += 1;
      const due = result.tisp?.dueDate || null;
      const partial = result.ok === false;
      if (partial) summary.failed += 1;
      summary.lines.push(
        [
          row.customer_number || String(row.id),
          `auto-resumed (end ${formatDateOnly(row.pause_end_date) || "?"})`,
          due ? `TISP due ${due}` : null,
          partial ? result.error || "partial failure" : null,
        ]
          .filter(Boolean)
          .join(" · ")
      );
    } catch (err) {
      summary.failed += 1;
      summary.lines.push(
        `${row.customer_number || row.id}: ${err.message || "resume failed"}`
      );
    }
  }

  if (summary.failed > 0) summary.ok = false;
  if (!summary.lines.length) {
    summary.lines.push(
      summary.scanned
        ? "Checked expired pauses; nothing resumed."
        : "No expired dated pauses."
    );
  }
  return summary;
}

module.exports = {
  autoResumeExpiredPauses,
};
