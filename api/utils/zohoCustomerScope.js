const moment = require("moment-timezone");
const { isB2BCustomer } = require("./b2bBilling");

const DEFAULT_TZ = process.env.TZ || "Africa/Nairobi";
const CONTACT_AGE_SKEW_MS = 120_000;

function contactCreatedRaw(contact) {
  return contact?.created_time || contact?.created_at || null;
}

function customerCreatedRaw(customer) {
  return customer?.createdAt || customer?.created_at || null;
}

function invoiceIssuedRaw(invoice) {
  return invoice?.created_time || invoice?.date || invoice?.createdAt || null;
}

/**
 * Calendar day in the billing timezone. Date-only Zoho values (`YYYY-MM-DD`)
 * stay as that civil date — they must not be parsed as UTC midnight, which
 * makes a same-day signup invoice look older than the customer row.
 */
function calendarDateInTz(value, timeZone = DEFAULT_TZ) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return moment(value).tz(timeZone).format("YYYY-MM-DD");
  }
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = moment.tz(raw, timeZone);
  if (!parsed.isValid()) return null;
  return parsed.format("YYYY-MM-DD");
}

/**
 * Absolute instant. Dashboard `created_at` values are Nairobi wall time with no
 * offset (MySQL DATETIME). Zoho `created_time` includes an offset. `Date.parse`
 * treats the naive form as the machine's local zone, so a UTC server sees a
 * same-minute contact as hours older and retires a fresh tenant contact.
 */
function instantMs(value, timeZone = "Africa/Nairobi") {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? NaN : ms;
  }
  const raw = String(value || "").trim();
  if (!raw) return NaN;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const absolute = moment.parseZone(raw);
    return absolute.isValid() ? absolute.valueOf() : NaN;
  }
  const wall = moment.tz(raw, timeZone);
  return wall.isValid() ? wall.valueOf() : NaN;
}

/**
 * True when a Zoho contact predates this dashboard customer — i.e. it belonged
 * to a former apartment tenant (or was wrongly reactivated for the new one).
 */
function isZohoContactOlderThanCustomer(
  contact,
  customer,
  skewMs = CONTACT_AGE_SKEW_MS,
  timeZone = "Africa/Nairobi"
) {
  const customerCreated = customerCreatedRaw(customer);
  const contactCreated = contactCreatedRaw(contact);
  if (!customerCreated || !contactCreated) return false;
  const custMs = instantMs(customerCreated, timeZone);
  const zohoMs = instantMs(contactCreated, timeZone);
  if (Number.isNaN(custMs) || Number.isNaN(zohoMs)) return false;
  return zohoMs < custMs - skewMs;
}

function invoicesPredateCustomer(invoices, customer, timeZone = DEFAULT_TZ) {
  const custDate = calendarDateInTz(customerCreatedRaw(customer), timeZone);
  if (!custDate) return false;
  return (invoices || []).some((inv) => {
    const invDate = calendarDateInTz(invoiceIssuedRaw(inv), timeZone);
    return Boolean(invDate && invDate < custDate);
  });
}

/**
 * True when the linked Zoho contact still looks like the previous tenant's
 * record (old contact and/or invoices from an earlier calendar day).
 * A contact created for this tenant is never "reused", even on a unit that
 * previously had a cancelled occupant.
 */
function zohoContactLooksReusedByFormerTenant(
  contact,
  customer,
  invoices,
  timeZone = DEFAULT_TZ
) {
  if (!invoicesPredateCustomer(invoices, customer, timeZone)) return false;
  if (
    contactCreatedRaw(contact) &&
    !isZohoContactOlderThanCustomer(contact, customer, CONTACT_AGE_SKEW_MS, timeZone)
  ) {
    return false;
  }
  return true;
}

/**
 * Hide invoices issued on an earlier calendar day than this tenant.
 * Same-day signup invoices stay visible. The replace-contact banner is a
 * separate check (`zohoContactLooksReusedByFormerTenant`).
 */
function filterInvoicesForCurrentTenant(
  invoices,
  customer,
  { isChangeover = false, timeZone = DEFAULT_TZ } = {}
) {
  const list = invoices || [];
  if (!isChangeover) return list;
  const custDate = calendarDateInTz(customerCreatedRaw(customer), timeZone);
  if (!custDate) return list;
  return list.filter((inv) => {
    const invDate = calendarDateInTz(invoiceIssuedRaw(inv), timeZone);
    if (!invDate) return true;
    return invDate >= custDate;
  });
}

/** Compact compare: ET-RG02, etrg02, ET RG02 → ETRG02 */
function normalizeCustomerRef(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[\s\-_/]+/g, "");
}

function looksLikeCustomerNumber(value) {
  const s = String(value || "").trim();
  if (!s) return false;
  return /^[A-Z]{2,4}-[\w\d]+$/i.test(s);
}

function normalizePhoneDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

/** True when two phone strings share the same significant digits (last 9+). */
function phonesMatch(a, b) {
  const left = normalizePhoneDigits(a);
  const right = normalizePhoneDigits(b);
  if (!left || !right) return false;
  if (left === right) return true;
  const tail = (d) => (d.length >= 9 ? d.slice(-9) : d);
  return tail(left) === tail(right) && Math.min(left.length, right.length) >= 9;
}

function looksLikePhoneKey(value) {
  const s = String(value || "").trim();
  if (!s || s.includes("@")) return false;
  const digits = normalizePhoneDigits(s);
  return (
    digits.length >= 9 &&
    digits.length <= 15 &&
    /^[\d\s+\-().]+$/.test(s)
  );
}

function contactRefFields(contact) {
  return [
    contact?.company_name,
    contact?.contact_name,
    contact?.customer_name,
  ].filter(Boolean);
}

/**
 * Soft identity match for onboarding: email or phone, even when company_name
 * does not yet equal our customer number (pre-existing Zoho contacts).
 * Rejects contacts whose company_name is a different customer number.
 */
function zohoContactMatchesCustomerIdentity(contact, customer) {
  if (!contact?.contact_id || !customer) return false;

  const company = String(contact.company_name || "").trim();
  const ourNumber = String(
    customer.customerNumber || customer.customer_number || ""
  ).trim();
  if (
    looksLikeCustomerNumber(company) &&
    ourNumber &&
    normalizeCustomerRef(company) !== normalizeCustomerRef(ourNumber)
  ) {
    return false;
  }

  const custEmail = String(customer.email || "")
    .trim()
    .toLowerCase();
  const contactEmail = String(contact.email || "")
    .trim()
    .toLowerCase();
  if (custEmail && contactEmail && custEmail === contactEmail) {
    return true;
  }

  const custPhone =
    customer.phone || customer.mobile || customer.phoneNumber || null;
  if (
    phonesMatch(custPhone, contact.phone) ||
    phonesMatch(custPhone, contact.mobile)
  ) {
    return true;
  }

  return false;
}

function customerPersonNames(customer) {
  const first = String(customer?.firstName || customer?.first_name || "").trim();
  const middle = String(
    customer?.middleName || customer?.middle_name || ""
  ).trim();
  const last = String(customer?.lastName || customer?.last_name || "").trim();
  return {
    full: [first, middle, last].filter(Boolean).join(" ").trim(),
    short: [first, last].filter(Boolean).join(" ").trim(),
    first,
    last,
  };
}

function zohoContactPersonRecords(contact) {
  return Array.isArray(contact?.contact_persons) ? contact.contact_persons : [];
}

function zohoContactNameKeys(contact) {
  const names = [
    contact?.contact_name,
    contact?.customer_name,
    contact?.company_name,
  ];
  for (const person of zohoContactPersonRecords(contact)) {
    names.push(
      [person?.first_name, person?.last_name].filter(Boolean).join(" "),
      [person?.first_name, person?.middle_name, person?.last_name]
        .filter(Boolean)
        .join(" ")
    );
  }
  return names.map((value) => normalizeCustomerRef(value)).filter(Boolean);
}

function zohoContactEmails(contact) {
  const emails = [contact?.email];
  for (const person of zohoContactPersonRecords(contact)) {
    emails.push(person?.email);
  }
  return emails
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);
}

function zohoContactPhones(contact) {
  const phones = [contact?.phone, contact?.mobile];
  for (const person of zohoContactPersonRecords(contact)) {
    phones.push(person?.phone, person?.mobile);
  }
  return phones.filter(Boolean);
}

function zohoNamesCompatible(customer, contact) {
  const { full, short, first, last } = customerPersonNames(customer);
  const fields = zohoContactNameKeys(contact);
  const targets = [full, short]
    .map((value) => normalizeCustomerRef(value))
    .filter((value) => value.length >= 3);
  if (targets.some((target) => fields.includes(target))) return true;
  const firstKey = normalizeCustomerRef(first);
  const lastKey = normalizeCustomerRef(last);
  if (firstKey.length < 2 || lastKey.length < 2) return false;
  return fields.some(
    (field) => field.includes(firstKey) && field.includes(lastKey)
  );
}

function zohoCompanyIsForeignNumber(contact, customer) {
  const company = String(contact?.company_name || "").trim();
  if (!looksLikeCustomerNumber(company)) return false;
  const ourNumber = String(
    customer?.customerNumber || customer?.customer_number || ""
  ).trim();
  if (!ourNumber) return true;
  return normalizeCustomerRef(company) !== normalizeCustomerRef(ourNumber);
}

/**
 * Identity score for an already-existing customer being linked in Zoho.
 * Accept email, phone, person name, or business name. A contact whose
 * company_name is a different customer number is linked only when name and
 * email or phone agree, so another apartment is not overwritten.
 */
function scoreExistingZohoContact(contact, customer) {
  if (!contact?.contact_id || !customer) {
    return { score: 0, accept: false };
  }

  const ourEmail = String(customer.email || "")
    .trim()
    .toLowerCase();
  const emailHit = Boolean(ourEmail && zohoContactEmails(contact).includes(ourEmail));
  const custPhone = customer.phone || customer.mobile || customer.phoneNumber;
  const phoneHit = zohoContactPhones(contact).some((phone) =>
    phonesMatch(custPhone, phone)
  );
  const nameHit = zohoNamesCompatible(customer, contact);
  const business = String(
    customer.businessName || customer.business_name || ""
  ).trim();
  const businessHit = Boolean(
    business &&
      zohoContactNameKeys(contact).includes(normalizeCustomerRef(business))
  );
  const foreign = zohoCompanyIsForeignNumber(contact, customer);

  let score = 0;
  if (emailHit) score += 100;
  if (phoneHit) score += 80;
  if (nameHit) score += 70;
  if (businessHit) score += 60;

  const accept = foreign
    ? (emailHit || phoneHit) && nameHit
    : emailHit || phoneHit || nameHit || businessHit;

  return { score, accept, emailHit, phoneHit, nameHit, businessHit, foreign };
}

/**
 * True when a Zoho contact belongs to this dashboard customer (C2B: company_name
 * must match customer number; B2B: agency name).
 *
 * Stored contact id is trusted only when company_name is empty (legacy Zoho
 * contacts). A leftover agency contact must not keep showing B2B invoices after
 * the house converts to C2B.
 */
function zohoContactMatchesDashboardCustomer(
  contact,
  customer,
  storedContactId = null
) {
  if (!contact?.contact_id || !customer) return false;

  if (isB2BCustomer(customer)) {
    const agency = String(
      customer.agencyName || customer.agency_name || ""
    ).trim();
    if (
      storedContactId &&
      String(contact.contact_id) === String(storedContactId)
    ) {
      return true;
    }
    if (!agency) return false;
    const target = normalizeCustomerRef(agency);
    return contactRefFields(contact).some(
      (field) => normalizeCustomerRef(field) === target
    );
  }

  const customerNumber = String(
    customer.customerNumber || customer.customer_number || ""
  ).trim();
  if (!customerNumber) return false;

  const target = normalizeCustomerRef(customerNumber);
  const identityMatch = contactRefFields(contact).some(
    (field) => normalizeCustomerRef(field) === target
  );
  if (identityMatch) return true;

  if (
    storedContactId &&
    String(contact.contact_id) === String(storedContactId)
  ) {
    const company = String(contact.company_name || "").trim();
    // Empty company_name: keep the prior sync link. Any other name that is not
    // this customer number is a different Zoho customer (typically the agency).
    return !company;
  }

  return false;
}

function zohoRecordContactId(record) {
  if (!record || typeof record !== "object") return null;
  return (
    record.customer_id ??
    record.customer?.customer_id ??
    record.contact_id ??
    null
  );
}

function zohoErrorText(errorOrBody) {
  if (errorOrBody == null) return "";
  if (typeof errorOrBody === "string" || typeof errorOrBody === "number") {
    return String(errorOrBody);
  }
  const data = errorOrBody.response?.data || errorOrBody;
  const parts = [
    data?.message,
    data?.code,
    errorOrBody.message,
    data?.contact_name,
  ];
  return parts
    .flatMap((part) => {
      if (part == null || part === "") return [];
      if (typeof part === "string" || typeof part === "number") return [String(part)];
      if (Array.isArray(part)) {
        return part.map((item) =>
          item && typeof item === "object"
            ? String(item.message || item.code || "")
            : String(item || "")
        );
      }
      return [];
    })
    .filter(Boolean)
    .join(" ");
}

/**
 * Zoho Books code 1002 on a contact read/update.
 * The stored contact_id was deleted, merged, or this token cannot open it.
 * A stale contact_person_id on the same PUT can surface as this message too.
 */
function isZohoContactInaccessibleError(errorOrBody) {
  const text = zohoErrorText(errorOrBody).toLowerCase();
  if (text.includes("contact is not accessible")) return true;
  return (
    text.includes("may have been deleted") &&
    text.includes("permission to access")
  );
}

/** Zoho Books Display Name (contact_name) is unique org-wide. */
function isZohoDuplicateContactError(errorOrBody) {
  const data = errorOrBody?.response?.data || errorOrBody;
  const code = Number(data?.code);
  if (code === 3062) return true;
  return /already exists|duplicate contact|contact name already/i.test(
    zohoErrorText(errorOrBody)
  );
}

/**
 * Zoho Books rejects a second customer with the same Display Name.
 * Keep the person name, then suffix the BIX customer number.
 */
function uniquifyZohoContactDisplayName(contactName, customerNumber) {
  const name = String(contactName || "").trim();
  const number = String(customerNumber || "").trim();
  if (!number) return name;
  if (!name) return number;
  const nameNorm = normalizeCustomerRef(name);
  const numberNorm = normalizeCustomerRef(number);
  if (!numberNorm) return name;
  if (nameNorm === numberNorm || nameNorm.includes(numberNorm)) return name;
  const suffix = ` (${number})`;
  const maxLen = 200;
  if (name.length + suffix.length <= maxLen) return `${name}${suffix}`;
  const keep = Math.max(1, maxLen - suffix.length);
  return `${name.slice(0, keep)}${suffix}`;
}

/** Keep only invoices that belong to the resolved Zoho contact. */
function filterZohoInvoicesForContact(invoices, contactId, customer = null) {
  const id = contactId != null ? String(contactId) : null;
  if (!id) return [];

  const customerNumber = customer
    ? normalizeCustomerRef(
        customer.customerNumber || customer.customer_number || ""
      )
    : null;

  return (invoices || []).filter((inv) => {
    const invContactId = zohoRecordContactId(inv);
    if (invContactId && String(invContactId) !== id) return false;

    if (customerNumber && isB2BCustomer(customer)) {
      const refs = [
        inv.order_number,
        inv.salesorder_number,
        inv.reference_number,
        inv.invoice_number,
      ]
        .filter(Boolean)
        .map(normalizeCustomerRef);
      if (refs.length && !refs.some((ref) => ref.includes(customerNumber))) {
        return false;
      }
    }

    return true;
  });
}

/** Active Zoho contacts first. Inactive-only lists are left unchanged. */
function preferLiveZohoContacts(contacts) {
  const list = Array.isArray(contacts) ? contacts.filter(Boolean) : [];
  const live = list.filter(
    (contact) => String(contact.status || "").trim().toLowerCase() !== "inactive"
  );
  return live.length ? live : list;
}

/** Keep only payments that belong to the resolved Zoho contact. */
function filterZohoPaymentsForContact(payments, contactId) {
  const id = contactId != null ? String(contactId) : null;
  if (!id) return [];

  return (payments || []).filter((payment) => {
    const paymentContactId = zohoRecordContactId(payment);
    if (!paymentContactId) return true;
    return String(paymentContactId) === id;
  });
}

module.exports = {
  normalizeCustomerRef,
  looksLikeCustomerNumber,
  looksLikePhoneKey,
  phonesMatch,
  normalizePhoneDigits,
  zohoContactMatchesDashboardCustomer,
  zohoContactMatchesCustomerIdentity,
  scoreExistingZohoContact,
  preferLiveZohoContacts,
  filterZohoInvoicesForContact,
  filterZohoPaymentsForContact,
  zohoRecordContactId,
  calendarDateInTz,
  isZohoContactOlderThanCustomer,
  invoicesPredateCustomer,
  zohoContactLooksReusedByFormerTenant,
  filterInvoicesForCurrentTenant,
  zohoErrorText,
  isZohoContactInaccessibleError,
  isZohoDuplicateContactError,
  uniquifyZohoContactDisplayName,
};
