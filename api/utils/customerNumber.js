/**
 * Pure customer-number helpers (POP[-BUILDING]-APT, cancel archive).
 * Kept free of DB so process-flow tests can cover numbering without MySQL.
 */

const SHOP_NUMBER_SEGMENT = "SHP";
const SHOP_LOCATION_CODE_MAX = 20;
const APARTMENT_UNIT_MAX = 16;
const BLOCK_MAX = 50;
const APARTMENT_UNIT_ERROR =
  "Apartment is the unit only (e.g. 4G or 401A). Do not include POP, building code, or block. Use the Block field for the block.";

function normalizePremiseType(value) {
  return String(value || "")
    .trim()
    .toLowerCase() === "shop"
    ? "shop"
    : "apartment";
}

/**
 * Shop unit segment from "Location in building": uppercase, no spaces
 * or other punctuation (e.g. "s 18" → S18).
 */
function shopLocationCode(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, SHOP_LOCATION_CODE_MAX);
}

function normalizeBlock(value) {
  const s = String(value || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!s) return null;
  return s.slice(0, BLOCK_MAX);
}

function popCodesOf(building) {
  return [
    building?.c2b_code || building?.c2bCode,
    building?.b2b_code || building?.b2bCode,
    building?.building_code || building?.buildingCode,
  ]
    .map((code) => String(code || "").trim().toUpperCase())
    .filter(Boolean);
}

/**
 * Unit segment for apartments: 4G, 401A, APT-101.
 * Rejects stuffed account numbers like AZE-4G-BLOCK-A.
 */
function normalizeApartmentUnit(value, building) {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  if (/BLOCK/.test(raw) || (raw.match(/-/g) || []).length > 1) {
    throw new Error(APARTMENT_UNIT_ERROR);
  }
  const unit = raw
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, APARTMENT_UNIT_MAX);
  if (!/^[A-Z0-9]+(-[A-Z0-9]+)?$/.test(unit)) {
    throw new Error(
      "Apartment number must be letters and numbers only (e.g. 4G, 401A)"
    );
  }
  const compact = unit.replace(/-/g, "");
  const segments = unit.split("-").filter(Boolean);
  for (const code of popCodesOf(building)) {
    if (segments.includes(code)) {
      throw new Error(APARTMENT_UNIT_ERROR);
    }
    if (
      compact.startsWith(code) &&
      compact.length > code.length &&
      /[0-9]/.test(compact.slice(code.length))
    ) {
      throw new Error(APARTMENT_UNIT_ERROR);
    }
  }
  return unit;
}

/**
 * POP[-BUILDING]-APT for apartments; POP[-BUILDING]-SHP-{location} for shops.
 * Multi-building POPs: AZE-TGA-401A / AZE-TGA-SHP-S18.
 * Single-building POPs leave building_code empty → ET-401A / ET-SHP-S18.
 */
function buildCustomerNumber(
  building,
  customerType,
  apartmentNumber,
  premiseType
) {
  const popCode = String(
    customerType === "B2B"
      ? building?.b2b_code || building?.b2bCode
      : building?.c2b_code || building?.c2bCode
  )
    .trim()
    .toUpperCase();
  const buildingCode = String(
    building?.building_code || building?.buildingCode || ""
  )
    .trim()
    .toUpperCase();
  const isShop = normalizePremiseType(premiseType) === "shop";
  const unit = isShop
    ? shopLocationCode(apartmentNumber)
    : String(apartmentNumber || "")
        .trim()
        .toUpperCase();
  if (!popCode || !unit) return "";
  const unitSegment = isShop ? `${SHOP_NUMBER_SEGMENT}-${unit}` : unit;
  if (buildingCode && buildingCode !== popCode) {
    return `${popCode}-${buildingCode}-${unitSegment}`;
  }
  return `${popCode}-${unitSegment}`;
}

/**
 * Same unit, other billing type: CL-A10 ↔ CLB-A10, AZE-TGA-SHP-S18 ↔ AZEB-TGA-SHP-S18.
 */
function alternateTypeCustomerNumber(
  building,
  customerType,
  apartmentNumber,
  premiseType
) {
  const current = String(customerType || "").toUpperCase();
  if (current !== "C2B" && current !== "B2B") return "";
  const other = current === "B2B" ? "C2B" : "B2B";
  return String(
    buildCustomerNumber(building, other, apartmentNumber, premiseType) || ""
  )
    .trim()
    .toUpperCase();
}

/** Live apartment number with any cancel archive suffix stripped (H302-CXL-12 → H302). */
function liveCustomerNumber(customerNumber) {
  return String(customerNumber || "")
    .trim()
    .toUpperCase()
    .replace(/-CXL-\d+$/i, "");
}

/** Cancelled tenant whose number was archived so the apartment can be reused. */
function isArchivedCustomerNumber(customerNumber) {
  return /-CXL-/i.test(String(customerNumber || ""));
}

/**
 * Current dashboard account: status active, and not a cancelled archive number.
 * Missing status (older cache rows) stays included when the number is not archived.
 */
function isLiveDashboardAccount(row) {
  if (!row || typeof row !== "object") return false;
  const number = row.customerNumber || row.customer_number || "";
  if (isArchivedCustomerNumber(number)) return false;
  const status = String(
    row.status ??
      row.customerStatus ??
      row.accountStatus ??
      row.metrics?.accountStatus ??
      ""
  )
    .trim()
    .toLowerCase();
  if (!status) return true;
  return status === "active";
}

/**
 * Archive a cancelled customer's live account number so the next tenant can
 * reuse the apartment-based number. VARCHAR(50): {number}-CXL-{id}
 */
function archiveCancelledCustomerNumber(customerNumber, customerId) {
  const base = liveCustomerNumber(customerNumber);
  const idNum = Number(customerId);
  const idPart =
    Number.isFinite(idNum) && idNum > 0
      ? String(Math.trunc(idNum))
      : String(customerId || Date.now()).replace(/\D/g, "").slice(-8) ||
        String(Date.now()).slice(-8);
  const suffix = `-CXL-${idPart}`;
  const maxBase = Math.max(1, 50 - suffix.length);
  return `${base.slice(0, maxBase)}${suffix}`;
}

/** Alphanumeric-only compare key: ET-T506, et t506, ETT506 → ETT506 */
function compactCustomerNumber(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * Windows-1252 code points that are not the same byte.
 * Used to undo UTF-8 text that was read as Windows-1252 (Ð•… → Е…).
 */
const CP1252_UNICODE_TO_BYTE = new Map([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

/**
 * Cyrillic letters that look like Latin on a phone keypad.
 * ЕТ-А502 (Russian keyboard) is the account ET-A502.
 * Unmapped Cyrillic is left alone so a real word is not guessed into an account.
 */
const CYRILLIC_LOOKALIKES = new Map([
  ["\u0410", "A"],
  ["\u0430", "A"],
  ["\u0412", "B"],
  ["\u0432", "B"],
  ["\u0415", "E"],
  ["\u0435", "E"],
  ["\u0406", "I"],
  ["\u0456", "I"],
  ["\u0408", "J"],
  ["\u0458", "J"],
  ["\u041A", "K"],
  ["\u043A", "K"],
  ["\u041C", "M"],
  ["\u043C", "M"],
  ["\u041D", "H"],
  ["\u043D", "H"],
  ["\u041E", "O"],
  ["\u043E", "O"],
  ["\u0420", "P"],
  ["\u0440", "P"],
  ["\u0421", "C"],
  ["\u0441", "C"],
  ["\u0405", "S"],
  ["\u0455", "S"],
  ["\u0422", "T"],
  ["\u0442", "T"],
  ["\u0423", "Y"],
  ["\u0443", "Y"],
  ["\u0425", "X"],
  ["\u0445", "X"],
]);

function unicodeToCp1252Byte(codePoint) {
  if (codePoint <= 0x7f) return codePoint;
  if (codePoint >= 0xa0 && codePoint <= 0xff) return codePoint;
  if (codePoint >= 0x80 && codePoint <= 0x9f) return codePoint;
  return CP1252_UNICODE_TO_BYTE.get(codePoint) ?? null;
}

/**
 * Undo one UTF-8-read-as-Windows-1252 pass.
 * Returns the original string when the bytes are not valid UTF-8 account text.
 */
function repairPaybillMojibake(value) {
  const raw = String(value || "");
  if (!/[^\u0000-\u007F]/.test(raw)) return raw;

  const bytes = [];
  for (const ch of raw) {
    const byte = unicodeToCp1252Byte(ch.codePointAt(0));
    if (byte == null) return raw;
    bytes.push(byte);
  }

  const encoded = Buffer.from(bytes);
  const decoded = encoded.toString("utf8");
  if (!decoded || decoded.includes("\uFFFD")) return raw;
  if (!encoded.equals(Buffer.from(decoded, "utf8"))) return raw;
  if (decoded === raw) return raw;

  const revealedCyrillic = /[\u0400-\u04FF]/.test(decoded);
  const revealedAccount =
    /^[A-Za-z0-9][A-Za-z0-9 _./\\-]{2,}$/.test(decoded) &&
    /[A-Za-z]/.test(decoded) &&
    /\d/.test(decoded);
  if (!revealedCyrillic && !revealedAccount) return raw;
  return decoded;
}

/**
 * Map a Cyrillic lookalike account onto Latin.
 * If any Cyrillic letter is not a lookalike, keep the string unchanged.
 */
function foldCyrillicLookalikes(value) {
  const raw = String(value || "");
  if (!/[\u0400-\u04FF]/.test(raw)) return raw;

  let folded = "";
  for (const ch of raw) {
    if (/[\u0400-\u04FF]/.test(ch)) {
      const latin = CYRILLIC_LOOKALIKES.get(ch);
      if (!latin) return raw;
      folded += latin;
      continue;
    }
    folded += ch;
  }
  return folded;
}

/**
 * Put the POP hyphen back when the customer typed the account as one word.
 * Etq101 / ETT506 / CLA10 → ET-Q101 / ET-T506 / CL-A10.
 * Digit-led units (ET401A, ETB401A) and apartment-only tokens (Q101) stay as typed
 * so a longer POP code is not split in the wrong place.
 */
function expandCompactPaybillAccountRef(value) {
  const compact = String(value || "");
  if (!compact || compact.includes("-")) return compact;
  const letterUnit = compact.match(/^([A-Z]{2})([A-Z]\d+)$/);
  if (!letterUnit) return compact;
  return `${letterUnit[1]}-${letterUnit[2]}`;
}

/**
 * Canonical paybill shape: uppercase, spaces/underscores/slashes → hyphens.
 * "ET T506", "et_t506", "et-t506" → "ET-T506".
 * "Etq101" → "ET-Q101".
 * Also repairs encoding damage and Cyrillic lookalikes: "ЕТ-А502" → "ET-A502".
 */
function normalizePaybillAccountRef(value) {
  const repaired = foldCyrillicLookalikes(repairPaybillMojibake(value));
  const cleaned = String(repaired || "")
    .trim()
    .toUpperCase()
    .replace(/[\s_./\\]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return expandCompactPaybillAccountRef(cleaned);
}

function paybillRefTokens(value) {
  const normalized = normalizePaybillAccountRef(value);
  const compact = compactCustomerNumber(normalized);
  const lastSegment = normalized.split("-").filter(Boolean).pop() || "";
  return { normalized, compact, lastSegment };
}

/**
 * Paybill refs sometimes include the payer name after the account:
 * "GM-401 Roshan Verjee" → ["GM-401 Roshan Verjee", "GM-401-ROSHAN", "GM-401"].
 * Trailing segments without a digit are treated as a name, not a unit.
 */
function paybillRefCandidates(value) {
  const raw = String(value || "").trim();
  const normalized = normalizePaybillAccountRef(raw);
  const candidates = [];
  const seen = new Set();
  const add = (item) => {
    const key = String(item || "").trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push(key);
  };
  add(raw);
  add(normalized);
  const parts = normalized.split("-").filter(Boolean);
  while (parts.length > 1 && !/[0-9]/.test(parts[parts.length - 1])) {
    parts.pop();
    add(parts.join("-"));
  }
  return candidates;
}

function significantPhoneDigits(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 9) return "";
  return digits.slice(-9);
}

function paybillPhonesMatch(a, b) {
  const left = significantPhoneDigits(a);
  const right = significantPhoneDigits(b);
  return Boolean(left && right && left === right);
}

function customerNumberOf(customer) {
  return liveCustomerNumber(
    customer?.customerNumber || customer?.customer_number || ""
  );
}

function apartmentNumberOf(customer) {
  return String(
    customer?.apartmentNumber || customer?.apartment_number || ""
  )
    .trim()
    .toUpperCase();
}

function isCancelledPaybillCustomer(customer) {
  const status = String(customer?.status || "").toLowerCase();
  if (status === "cancelled") return true;
  const raw = String(
    customer?.customerNumber || customer?.customer_number || ""
  );
  return /-CXL-\d+$/i.test(raw);
}

/**
 * Score how well a stored customer matches a typed paybill BillRefNumber.
 * Higher is better. 0 = no match.
 * 100 exact canonical, 90 compact (ETT506), 70 hyphen-suffix (t506 → ET-T506),
 * 60 apartment number. Phone match adds 20 when MSISDN is provided.
 */
function scoreCustomerAgainstPaybillRef(customer, rawRef, options = {}) {
  if (!customer || isCancelledPaybillCustomer(customer)) return 0;
  const { normalized, compact, lastSegment } = paybillRefTokens(rawRef);
  if (!compact || compact.length < 3) return 0;

  const number = customerNumberOf(customer);
  if (!number) return 0;
  const numNorm = normalizePaybillAccountRef(number);
  const numCompact = compactCustomerNumber(number);
  const apt = apartmentNumberOf(customer);

  let score = 0;
  if (numNorm === normalized) score = 100;
  else if (numCompact === compact) score = 90;
  else if (lastSegment.length >= 3 && numNorm.endsWith(`-${lastSegment}`)) {
    score = 70;
  } else if (
    apt &&
    lastSegment.length >= 3 &&
    (apt === lastSegment || apt === normalized)
  ) {
    score = 60;
  } else {
    return 0;
  }

  if (options.msisdn && paybillPhonesMatch(options.msisdn, customer.phone)) {
    score += 20;
  }
  return score;
}

/**
 * Pick a unique live customer for a messy paybill ref.
 * Returns null when nothing matches or several customers share the top score.
 */
function pickUniquePaybillCustomer(customers, rawRef, options = {}) {
  const list = Array.isArray(customers) ? customers : [];
  const scored = list
    .map((customer) => ({
      customer,
      score: scoreCustomerAgainstPaybillRef(customer, rawRef, options),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || (a.customer.id || 0) - (b.customer.id || 0));

  if (!scored.length) return null;
  const best = scored[0].score;
  const ties = scored.filter((row) => row.score === best);
  if (ties.length !== 1) return null;
  return ties[0].customer;
}

/**
 * Acceptable paybill BillRefNumber / AccountReference shapes.
 * Tolerates spaces, mixed case, missing hyphens, Cyrillic lookalikes,
 * UTF-8 text saved as Windows-1252, and apartment-only tokens (t506) when
 * the last segment contains a digit. Rejects archived cancel numbers and
 * free-text placeholders like "Starlynx Utility".
 */
function isValidPaybillAccountRef(ref) {
  const { normalized, compact, lastSegment } = paybillRefTokens(ref);
  if (!normalized || compact.length < 3) return false;
  if (/-CXL-\d+$/i.test(normalized) || /CXL\d+$/i.test(compact)) return false;
  if (!/[0-9]/.test(lastSegment)) return false;

  // POP-APT, POP-BUILDING-APT, or POP[-BUILDING]-SHP-LOCATION
  if (/^[A-Z0-9]{2,10}(-[A-Z0-9]{1,20}){1,3}$/.test(normalized)) return true;

  // Compact missing hyphens (ETT506) or apartment-only (T506)
  return /^[A-Z0-9]{3,30}$/.test(compact) && /[A-Z]/.test(compact);
}

module.exports = {
  normalizePremiseType,
  shopLocationCode,
  normalizeBlock,
  normalizeApartmentUnit,
  APARTMENT_UNIT_MAX,
  BLOCK_MAX,
  APARTMENT_UNIT_ERROR,
  SHOP_NUMBER_SEGMENT,
  buildCustomerNumber,
  alternateTypeCustomerNumber,
  liveCustomerNumber,
  isArchivedCustomerNumber,
  isLiveDashboardAccount,
  archiveCancelledCustomerNumber,
  compactCustomerNumber,
  normalizePaybillAccountRef,
  paybillRefTokens,
  paybillRefCandidates,
  scoreCustomerAgainstPaybillRef,
  pickUniquePaybillCustomer,
  isValidPaybillAccountRef,
};
