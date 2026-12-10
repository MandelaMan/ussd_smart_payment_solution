/**
 * Variables substituted into customer emails.
 * Reusable templates: communication.controller templateVariables.
 * Automatic emails: customerWelcomeEmail PLACEHOLDER_KEYS (imported from here).
 * Admin suggestions live in admin/src/lib/emailPlaceholders.ts and
 * admin/src/components/communication/lifecycleEmailTemplates.ts — keep the keys aligned.
 */

const REUSABLE_EMAIL_PLACEHOLDERS = [
  "firstName",
  "lastName",
  "fullName",
  "customerNumber",
  "email",
  "phone",
  "packageName",
  "popName",
  "buildingName",
  "apartmentNumber",
  "paymentFrequency",
];

const LIFECYCLE_EMAIL_PLACEHOLDERS = [
  "firstName",
  "lastName",
  "fullName",
  "customerNumber",
  "email",
  "phone",
  "buildingName",
  "apartmentNumber",
  "productName",
  "productMbps",
  "paymentFrequency",
  "packagePrice",
  "previousProductName",
  "previousMbps",
  "previousApartment",
  "previousCustomerNumber",
  "cancellationReason",
  "pauseStartDate",
  "pauseEndDate",
  "pauseReason",
  "pauseCreditDays",
  "pauseCreditedDueDate",
  "pauseCreditAmount",
  "pauseCreditNote",
  "pausePolicy",
  "pauseAllowanceNote",
  "serviceOffDate",
  "serviceOnDate",
  "serviceSwitchNote",
  "trialEndsAt",
  "installationDate",
  "installationTime",
  "installationDateTime",
  "technicianName",
  "referralDiscountPercent",
  "referralDiscountedPrice",
  "referredCustomerNumber",
  "referredCustomerName",
  "campaignName",
  "actionTitle",
  "actionTypeName",
  "dueDate",
  "assignedStaff",
  "actionNotes",
  "checklistSummary",
];

function clipToken(token) {
  const clean = String(token || "").replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 45)}…` : clean;
}

function suggestionFor(raw, allowed) {
  const name = String(raw || "").trim();
  if (!name || name.length > 40 || /[^A-Za-z0-9_]/.test(name)) return null;
  const lower = name.toLowerCase();
  const exact = allowed.find((key) => key.toLowerCase() === lower);
  if (exact && exact !== name) return exact;
  if (name.length < 3) return null;
  const partial = allowed.filter((key) => key.toLowerCase().includes(lower));
  return partial.length === 1 ? partial[0] : null;
}

/** Closed {{...}} tokens that are not an allowed variable, plus unclosed {{ and stray }}. */
function findPlaceholderProblems(text, allowed) {
  const allowedSet = new Set(allowed);
  const problems = [];
  const source = String(text || "");
  const re = /\{\{([\s\S]*?)\}\}/g;
  const gaps = [];
  let last = 0;
  let match;
  while ((match = re.exec(source))) {
    gaps.push(source.slice(last, match.index));
    last = match.index + match[0].length;
    const name = match[1].trim();
    if (!allowedSet.has(name)) {
      problems.push({
        token: clipToken(match[0]),
        reason: "unknown",
        suggestion: suggestionFor(match[1], allowed),
      });
    }
  }
  gaps.push(source.slice(last));
  const rest = gaps.join("");
  const unclosed = rest.match(/\{\{[^}<]{0,40}/);
  if (unclosed) {
    problems.push({ token: clipToken(unclosed[0]), reason: "incomplete" });
  } else if (rest.includes("}}")) {
    problems.push({ token: "}}", reason: "extra" });
  }
  return problems;
}

function describePlaceholderProblems(problems) {
  const unknown = [];
  const incomplete = [];
  let extra = false;
  for (const problem of problems) {
    const hint = problem.suggestion ? ` — use {{${problem.suggestion}}}` : "";
    const label = `${problem.token}${hint}`;
    if (problem.reason === "unknown" && !unknown.includes(label)) unknown.push(label);
    else if (problem.reason === "incomplete" && !incomplete.includes(problem.token)) {
      incomplete.push(problem.token);
    } else if (problem.reason === "extra") extra = true;
  }
  const parts = [];
  if (unknown.length) {
    const shown = unknown.slice(0, 6);
    const more =
      unknown.length > shown.length ? ` and ${unknown.length - shown.length} more` : "";
    parts.push(
      `Unknown or incorrect placeholder${shown.length > 1 ? "s" : ""}: ${shown.join(", ")}${more}`
    );
  }
  if (incomplete.length) {
    const shown = incomplete.slice(0, 4);
    parts.push(
      `Incomplete placeholder${shown.length > 1 ? "s" : ""}: ${shown.join(", ")}`
    );
  }
  if (extra) parts.push("Extra }} without an opening {{");
  return parts.join(". ");
}

function assertEmailPlaceholders(text, allowed, label) {
  const problems = findPlaceholderProblems(text, allowed);
  if (!problems.length) return;
  const err = new Error(
    `${label} can't be saved. ${describePlaceholderProblems(problems)}.`
  );
  err.statusCode = 400;
  throw err;
}

module.exports = {
  REUSABLE_EMAIL_PLACEHOLDERS,
  LIFECYCLE_EMAIL_PLACEHOLDERS,
  findPlaceholderProblems,
  describePlaceholderProblems,
  assertEmailPlaceholders,
};
