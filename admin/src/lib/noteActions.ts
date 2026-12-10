/** Keep in sync with NOTE_ACTION_HINTS in api/services/customerNoteText.js */
const NOTE_ACTION_HINTS: Array<{ key: string; pattern: RegExp }> = [
  { key: "cancel_customer", pattern: /\bcancel/i },
  { key: "confirm_return", pattern: /\bpause|\bis back\b|\bcome back\b|\breturned\b/i },
  { key: "confirm_package", pattern: /\bpackage\b/i },
  { key: "missing_billing", pattern: /no payments|no invoices/i },
  { key: "collections_followup", pattern: /not paid|still active|unpaid/i },
  { key: "confirm_payment", pattern: /\bpayment|\binvoice/i },
  { key: "confirm_due_date", pattern: /due date/i },
];

/** Actions offered when tagging people on a note, in the order staff should see them. */
export const NOTE_ACTION_ORDER = [
  "confirm_due_date",
  "confirm_payment",
  "missing_billing",
  "collections_followup",
  "confirm_package",
  "confirm_return",
  "service_pause",
  "cancel_customer",
  "note_followup",
];

export function suggestNoteAction(text: string) {
  const note = String(text || "").trim();
  if (!note) return "";
  const match = NOTE_ACTION_HINTS.find((hint) => hint.pattern.test(note));
  return match ? match.key : "note_followup";
}
