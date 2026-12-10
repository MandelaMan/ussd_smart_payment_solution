const NOTE_SEPARATOR = "\n\n---\n\n";
const NOTE_SPLIT = /\n[ \t]*---[ \t]*\n/;
const NOTE_STATUSES = new Set(["open", "actioned", "resolved"]);
const MAX_NOTE_LENGTH = 4000;

/** Actions that match how staff actually write customer notes. Keep in sync with admin/src/lib/noteActions.ts */
const NOTE_ACTION_HINTS = [
  { key: "cancel_customer", pattern: /\bcancel/i },
  { key: "confirm_return", pattern: /\bpause|\bis back\b|\bcome back\b|\breturned\b/i },
  { key: "confirm_package", pattern: /\bpackage\b/i },
  { key: "missing_billing", pattern: /no payments|no invoices/i },
  { key: "collections_followup", pattern: /not paid|still active|unpaid/i },
  { key: "confirm_payment", pattern: /\bpayment|\binvoice/i },
  { key: "confirm_due_date", pattern: /due date/i },
];

function suggestNoteAction(text) {
  const note = String(text || "").trim();
  if (!note) return "";
  const match = NOTE_ACTION_HINTS.find((hint) => hint.pattern.test(note));
  return match ? match.key : "note_followup";
}

function splitNoteText(value) {
  return String(value || "")
    .split(NOTE_SPLIT)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function joinNoteText(bodies) {
  return (bodies || [])
    .map((body) => String(body || "").trim())
    .filter(Boolean)
    .join(NOTE_SEPARATOR);
}

/**
 * Compare saved note bodies (oldest first) with a rewritten blob.
 * same: text unchanged
 * append: one new note at the end
 * remove: one existing note deleted, order preserved
 * replace: anything else
 */
function diffNoteBodies(existingBodies, incomingBodies) {
  const existing = (existingBodies || []).map((body) => String(body || "").trim()).filter(Boolean);
  const incoming = splitNoteText(Array.isArray(incomingBodies) ? incomingBodies.join(NOTE_SEPARATOR) : incomingBodies);
  if (joinNoteText(existing) === joinNoteText(incoming)) {
    return { type: "same" };
  }
  if (
    incoming.length === existing.length + 1 &&
    existing.every((body, index) => body === incoming[index])
  ) {
    return { type: "append", body: incoming[incoming.length - 1] };
  }
  if (existing.length === incoming.length + 1) {
    let mismatch = -1;
    let incomingIndex = 0;
    for (let index = 0; index < existing.length; index += 1) {
      if (incomingIndex < incoming.length && existing[index] === incoming[incomingIndex]) {
        incomingIndex += 1;
      } else if (mismatch === -1) {
        mismatch = index;
      } else {
        return { type: "replace" };
      }
    }
    if (mismatch >= 0 && incomingIndex === incoming.length) {
      return { type: "remove", index: mismatch };
    }
  }
  return { type: "replace" };
}

module.exports = {
  NOTE_SEPARATOR,
  NOTE_STATUSES,
  MAX_NOTE_LENGTH,
  splitNoteText,
  joinNoteText,
  diffNoteBodies,
  suggestNoteAction,
};
