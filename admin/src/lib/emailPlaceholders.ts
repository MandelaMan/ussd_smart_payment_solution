/**
 * Reusable-template variables. Keys must match REUSABLE_EMAIL_PLACEHOLDERS
 * in api/utils/emailPlaceholders.js (what bulk email actually substitutes).
 * Automatic-email variables live in lifecycleEmailTemplates.ts.
 */
export type PlaceholderOption = {
  key: string;
  label: string;
};

export const REUSABLE_EMAIL_PLACEHOLDER_OPTIONS: PlaceholderOption[] = [
  { key: "firstName", label: "First name" },
  { key: "lastName", label: "Last name" },
  { key: "fullName", label: "Full name" },
  { key: "customerNumber", label: "Account number" },
  { key: "email", label: "Email address" },
  { key: "phone", label: "Phone number" },
  { key: "packageName", label: "Package" },
  { key: "popName", label: "POP" },
  { key: "buildingName", label: "Building" },
  { key: "apartmentNumber", label: "Apartment" },
  { key: "paymentFrequency", label: "Billing frequency" },
];

export const REUSABLE_EMAIL_PLACEHOLDERS = REUSABLE_EMAIL_PLACEHOLDER_OPTIONS.map(
  (option) => option.key
);

export type PlaceholderProblem = {
  token: string;
  reason: "unknown" | "incomplete" | "extra";
  suggestion?: string;
};

function clipToken(token: string): string {
  const clean = token.replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 45)}…` : clean;
}

function suggestionFor(raw: string, allowed: readonly string[]): string | null {
  const name = raw.trim();
  if (!name || name.length > 40 || /[^A-Za-z0-9_]/.test(name)) return null;
  const lower = name.toLowerCase();
  const exact = allowed.find((key) => key.toLowerCase() === lower);
  if (exact && exact !== name) return exact;
  if (name.length < 3) return null;
  const partial = allowed.filter((key) => key.toLowerCase().includes(lower));
  return partial.length === 1 ? partial[0] : null;
}

/** Closed {{...}} tokens that are not an allowed variable, plus unclosed {{ and stray }}. */
export function findPlaceholderProblems(
  text: string,
  allowed: readonly string[]
): PlaceholderProblem[] {
  const allowedSet = new Set(allowed);
  const problems: PlaceholderProblem[] = [];
  const source = String(text || "");
  const re = /\{\{([\s\S]*?)\}\}/g;
  const gaps: string[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    gaps.push(source.slice(last, match.index));
    last = match.index + match[0].length;
    const name = match[1].trim();
    if (!allowedSet.has(name)) {
      const suggestion = suggestionFor(match[1], allowed);
      problems.push({
        token: clipToken(match[0]),
        reason: "unknown",
        ...(suggestion ? { suggestion } : {}),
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

export function describePlaceholderProblems(problems: PlaceholderProblem[]): string {
  const unknown: string[] = [];
  const incomplete: string[] = [];
  let extra = false;
  for (const problem of problems) {
    const hint = problem.suggestion ? ` — use {{${problem.suggestion}}}` : "";
    const label = `${problem.token}${hint}`;
    if (problem.reason === "unknown" && !unknown.includes(label)) unknown.push(label);
    else if (problem.reason === "incomplete" && !incomplete.includes(problem.token)) {
      incomplete.push(problem.token);
    } else if (problem.reason === "extra") extra = true;
  }
  const parts: string[] = [];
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
    parts.push(`Incomplete placeholder${shown.length > 1 ? "s" : ""}: ${shown.join(", ")}`);
  }
  if (extra) parts.push("Extra }} without an opening {{");
  return parts.join(". ");
}

/** Null when every {{...}} token is a known variable and every brace pair is closed. */
export function placeholderFieldError(
  label: string,
  text: string,
  allowed: readonly string[]
): string | null {
  const problems = findPlaceholderProblems(text, allowed);
  if (!problems.length) return null;
  return `${label} can't be saved. ${describePlaceholderProblems(problems)}.`;
}

export function filterPlaceholderOptions(
  options: readonly PlaceholderOption[],
  query: string
): PlaceholderOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  const starts: PlaceholderOption[] = [];
  const includes: PlaceholderOption[] = [];
  for (const option of options) {
    const key = option.key.toLowerCase();
    const name = option.label.toLowerCase();
    if (key.startsWith(q) || name.startsWith(q)) starts.push(option);
    else if (key.includes(q) || name.includes(q)) includes.push(option);
  }
  return [...starts, ...includes];
}

/** An unclosed `{{identifier` ending at the caret. */
export function findOpenPlaceholder(
  text: string,
  caret: number
): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, caret));
  const match = before.match(/\{\{([A-Za-z0-9_]*)$/);
  if (!match) return null;
  return { start: before.length - match[0].length, query: match[1] };
}
