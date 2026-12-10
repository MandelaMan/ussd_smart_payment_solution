const moment = require("moment-timezone");
const { DEFAULT_TZ } = require("./billingPeriod");

/**
 * Map internal payment frequency to Zoho Books recurring invoice fields.
 */
function mapPaymentFrequencyToRecurrence(paymentFrequency, customPeriodDays) {
  switch (paymentFrequency) {
    case "quarterly":
      return { recurrence_frequency: "months", repeat_every: 3 };
    case "yearly":
      return { recurrence_frequency: "years", repeat_every: 1 };
    case "custom": {
      const days = Number(customPeriodDays);
      return {
        recurrence_frequency: "days",
        repeat_every: days > 0 ? days : 30,
      };
    }
    case "monthly":
    default:
      return { recurrence_frequency: "months", repeat_every: 1 };
  }
}

/** Next billing cycle start (after the current/signup period). */
function computeRecurringStartDate({
  paymentFrequency,
  customPeriodDays,
  anchorDate = new Date(),
  timeZone = DEFAULT_TZ,
} = {}) {
  const start = moment.tz(anchorDate, timeZone).startOf("day");
  switch (paymentFrequency) {
    case "quarterly":
      return start.add(3, "months").format("YYYY-MM-DD");
    case "yearly":
      return start.add(1, "year").format("YYYY-MM-DD");
    case "custom": {
      const days = Number(customPeriodDays);
      return start.add(days > 0 ? days : 30, "days").format("YYYY-MM-DD");
    }
    case "monthly":
    default:
      return start.add(1, "month").format("YYYY-MM-DD");
  }
}

const CANONICAL_UNITS = new Set(["days", "weeks", "months", "years"]);

/**
 * Normalize Zoho frequency values ("month", "months", "Every 3 Months")
 * to canonical units used on create: days | weeks | months | years.
 */
function normalizeRecurrenceFrequency(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (CANONICAL_UNITS.has(s)) return s;
  if (s === "day" || s === "week" || s === "month" || s === "year") {
    return `${s}s`;
  }
  if (s.includes("year")) return "years";
  if (s.includes("month")) return "months";
  if (s.includes("week")) return "weeks";
  if (s.includes("day")) return "days";
  return null;
}

function parseRepeatEvery(existing) {
  if (existing?.repeat_every != null && existing.repeat_every !== "") {
    const n = Number(existing.repeat_every);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const display = String(
    existing?.frequency || existing?.recurrence_frequency || existing?.repeat_unit || "",
  );
  const everyMatch = display.match(/every\s+(\d+)/i);
  if (everyMatch) return Number(everyMatch[1]);
  if (/^(monthly|yearly|weekly|daily)$/i.test(display.trim())) return 1;
  return null;
}

/**
 * Whether an existing Zoho profile already uses the expected cadence.
 * Zoho's list endpoint omits recurrence_frequency / repeat_every — missing
 * fields must NOT be treated as a mismatch (that recreates the profile).
 * Only return false when we can positively confirm a different cadence.
 */
function recurrenceMatches(existing, expected) {
  if (!existing || !expected) return true;
  const freq = normalizeRecurrenceFrequency(
    existing.recurrence_frequency || existing.repeat_unit || existing.frequency,
  );
  if (!freq) return true;
  if (freq !== expected.recurrence_frequency) return false;

  const every = parseRepeatEvery(existing);
  if (every == null) return true;
  return every === Number(expected.repeat_every);
}

function isActiveRecurring(recurring) {
  const status = String(
    recurring?.status || recurring?.recurrence_status || "active",
  ).toLowerCase();
  return !["stopped", "expired", "inactive"].includes(status);
}

function selectRecurringProfileToUpdate(profiles = [], expected = null) {
  const list = Array.isArray(profiles) ? profiles : [];
  const active = list.filter(isActiveRecurring);
  const pool = active.length ? active : list;
  let existing = pool[0] || null;
  if (expected && pool.length > 1) {
    const fitting = pool.find((row) => !recurrenceConflicts(row, expected));
    if (fitting) existing = fitting;
  }
  const existingId = recurringProfileId(existing);
  return {
    existing,
    extraActives: active.filter((row) => recurringProfileId(row) !== existingId),
  };
}

/**
 * Cadence implied by a profile name such as "ET-Q502 - Yearly Invoice".
 * Used when Zoho omits recurrence_frequency on the payload we have.
 */
function cadenceFromProfileName(name) {
  const s = String(name || "").toLowerCase();
  if (!s) return null;
  if (s.includes("yearly") || s.includes("annual")) {
    return { recurrence_frequency: "years", repeat_every: 1 };
  }
  if (s.includes("quarter")) {
    return { recurrence_frequency: "months", repeat_every: 3 };
  }
  const day = s.match(/(\d+)\s*-?\s*day/);
  if (day) {
    return { recurrence_frequency: "days", repeat_every: Number(day[1]) };
  }
  if (s.includes("monthly")) {
    return { recurrence_frequency: "months", repeat_every: 1 };
  }
  return null;
}

/** Best cadence we can prove from a Zoho recurring invoice payload. */
function cadenceFromRecurringProfile(row) {
  if (!row) return null;
  const freq = normalizeRecurrenceFrequency(
    row.recurrence_frequency || row.repeat_unit || row.frequency
  );
  const every = parseRepeatEvery(row);
  if (freq && every != null) {
    return { recurrence_frequency: freq, repeat_every: every };
  }
  const fromName = cadenceFromProfileName(row.recurrence_name);
  if (fromName) return fromName;
  if (freq === "years" || freq === "weeks" || freq === "days") {
    return { recurrence_frequency: freq, repeat_every: 1 };
  }
  if (freq) {
    return { recurrence_frequency: freq, repeat_every: every || 1 };
  }
  return null;
}

/**
 * True only when the profile is positively a different cadence.
 * Missing fields are not a conflict — callers must not recreate on a guess.
 */
function recurrenceConflicts(existing, expected) {
  if (!existing || !expected) return false;
  const cadence = cadenceFromRecurringProfile(existing);
  if (!cadence) return false;
  return (
    cadence.recurrence_frequency !== expected.recurrence_frequency ||
    Number(cadence.repeat_every) !== Number(expected.repeat_every)
  );
}

function recurringRowContactId(row) {
  return String(row?.customer_id || row?.contact_id || "").trim();
}

const CUSTOMER_NUMBER_IN_TEXT_RE = /\b[A-Z]{2,5}-[A-Z0-9][A-Z0-9-]*/g;

/** Profile text cites a customer number that is not one of ours. */
function recurringNamesOtherCustomer(row, refs = []) {
  const text = `${row?.reference_number || ""} ${row?.recurrence_name || ""}`
    .toUpperCase();
  const found = text.match(CUSTOMER_NUMBER_IN_TEXT_RE) || [];
  if (!found.length) return false;
  const ours = new Set(
    (Array.isArray(refs) ? refs : [refs])
      .map((value) => String(value || "").trim().toUpperCase())
      .filter(Boolean)
  );
  return found.every((token) => !ours.has(token));
}

/**
 * Recurring profiles on this Zoho contact that belong to the customer.
 * A contact-scoped row is included even when the list omits the profile name,
 * so a frequency change replaces the current invoice instead of adding another.
 */
function selectProfilesForCustomer(rows = [], contactId = "", refs = []) {
  const contact = String(contactId || "").trim();
  const refList = (Array.isArray(refs) ? refs : [refs])
    .map((value) => String(value || "").trim().toUpperCase())
    .filter(Boolean);
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const rowContact = recurringRowContactId(row);
    if (contact && rowContact && rowContact !== contact) return false;
    if (recurringNamesOtherCustomer(row, refList)) return false;
    if (recurringMatchesCustomerRefs(row, refList)) return true;
    if (contact && rowContact === contact) return true;
    return false;
  });
}

/**
 * Profiles to delete before creating a replacement on this contact.
 * Zoho's list often omits customer_id and the profile name; those rows still
 * belong to the contact and must be removed or a second profile is created.
 * A row that names a different customer number is left alone.
 */
function profilesToReplaceForCustomer(rows = [], contactId = "", refs = []) {
  const contact = String(contactId || "").trim();
  const refList = (Array.isArray(refs) ? refs : [refs])
    .map((value) => String(value || "").trim().toUpperCase())
    .filter(Boolean);
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!recurringProfileId(row)) return false;
    const rowContact = recurringRowContactId(row);
    if (contact && rowContact && rowContact !== contact) return false;
    if (recurringNamesOtherCustomer(row, refList)) return false;
    return true;
  });
}

function recurringProfileId(row) {
  return String(row?.recurring_invoice_id || row?.recurringinvoice_id || "").trim();
}

/**
 * Active recurring profiles to stop for one customer.
 * Contact-scoped rows are included even when Zoho omits the profile name.
 * A lone active profile on the contact is stopped when the list payload has no name.
 */
function selectRecurringProfilesToStop(rows = [], contactId = "", customerNumber = "") {
  const contact = String(contactId || "").trim();
  const ref = String(customerNumber || "").trim().toUpperCase();
  const refs = ref ? [ref] : [];
  const list = Array.isArray(rows) ? rows : [];
  const named = selectProfilesForCustomer(list, contact, refs).filter(isActiveRecurring);
  if (named.length) return named;

  const activeOnContact = list.filter((row) => {
    if (!isActiveRecurring(row)) return false;
    const rowContact = recurringRowContactId(row);
    if (contact && rowContact && rowContact !== contact) return false;
    if (refs.length && recurringNamesOtherCustomer(row, refs)) return false;
    return true;
  });
  return activeOnContact.length === 1 ? activeOnContact : [];
}

function recurringMatchesCustomerRefs(row, refs = []) {
  const rowRef = String(row?.reference_number || "").trim().toUpperCase();
  const rowName = String(row?.recurrence_name || "").trim().toUpperCase();
  return refs.some(
    (ref) =>
      rowRef === ref ||
      rowRef.includes(ref) ||
      rowName === ref ||
      rowName.startsWith(`${ref} `) ||
      rowName.startsWith(`${ref}-`) ||
      rowName.includes(`${ref} `)
  );
}

/** Every matching profile, including stopped leftovers, with nothing kept. */
function recurringIdsForCustomerRemoval(
  profiles = [],
  customerNumbers = [],
  contactId = ""
) {
  const refs = (Array.isArray(customerNumbers) ? customerNumbers : [customerNumbers])
    .map((value) => String(value || "").trim().toUpperCase())
    .filter(Boolean);
  if (!refs.length && !contactId) return [];
  const matched = selectProfilesForCustomer(profiles, contactId, refs);
  return listRecurringIdsToRemove(matched, "");
}

function listRecurringIdsToRemove(profiles = [], keepId = "") {
  const keep = String(keepId || "").trim();
  const seen = new Set();
  const ids = [];
  for (const row of profiles) {
    const id = recurringProfileId(row);
    if (!id || id === keep || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function zohoErrorText(err) {
  return String(err?.response?.data?.message || err?.message || "");
}

function isZohoRecurringAlreadyGone(err) {
  const status = Number(err?.response?.status || err?.status || 0);
  if (status === 404) return true;
  const lower = zohoErrorText(err).toLowerCase();
  return (
    lower.includes("not found") ||
    lower.includes("does not exist") ||
    lower.includes("has been deleted") ||
    lower.includes("already deleted")
  );
}

function zohoRecurringDeleteNeedsStop(err) {
  if (isZohoRecurringAlreadyGone(err)) return false;
  const lower = zohoErrorText(err).toLowerCase();
  return (
    lower.includes("stop") ||
    (lower.includes("active") && lower.includes("delete")) ||
    lower.includes("cannot be deleted") ||
    lower.includes("cannot delete")
  );
}

module.exports = {
  mapPaymentFrequencyToRecurrence,
  computeRecurringStartDate,
  normalizeRecurrenceFrequency,
  recurrenceMatches,
  recurrenceConflicts,
  cadenceFromProfileName,
  cadenceFromRecurringProfile,
  isActiveRecurring,
  selectRecurringProfileToUpdate,
  recurringProfileId,
  recurringMatchesCustomerRefs,
  recurringNamesOtherCustomer,
  selectProfilesForCustomer,
  profilesToReplaceForCustomer,
  selectRecurringProfilesToStop,
  recurringIdsForCustomerRemoval,
  listRecurringIdsToRemove,
  isZohoRecurringAlreadyGone,
  zohoRecurringDeleteNeedsStop,
};
