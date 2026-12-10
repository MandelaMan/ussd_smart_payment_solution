/**
 * Buildings (via their POP) are either individual DSTV decoders or a shared
 * headend coax feed. Decoder one-time fees and IUC/serial only apply to decoder buildings.
 */

function resolveDstvSetup(source) {
  if (source == null) return "decoder";
  if (typeof source === "string") {
    const trimmed = source.trim();
    return trimmed || "decoder";
  }
  return (
    source.buildingDstvSetup ||
    source.building_dstv_setup ||
    source.dstvSetup ||
    source.dstv_setup ||
    "decoder"
  );
}

function buildingUsesDecoder(source) {
  return String(resolveDstvSetup(source)) === "decoder";
}

/**
 * Roster display for the IUC/serial column.
 * Decoder buildings show the serial, or blank when it has not been entered.
 * Headend buildings have no per-customer decoder.
 */
function rosterIucSerialLabel(serial, source) {
  if (!buildingUsesDecoder(source)) return "No decoder";
  return String(serial ?? "").trim();
}

function normalizeDecoderSerial(value) {
  const serial = String(value ?? "").trim().toUpperCase();
  return serial || null;
}

function parseDecoderSerialJson(value) {
  if (value == null || value === "") return [];
  let parsed = value;
  if (Buffer.isBuffer(parsed)) parsed = parsed.toString("utf8");
  if (typeof parsed === "string") {
    const trimmed = parsed.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed) ? parsed : [];
}

/** Keeps blank slots so decoder 3 stays decoder 3 when decoder 2 is empty. */
function parseStoredDecoderSerialSlots(value) {
  return parseDecoderSerialJson(value).map((item) => normalizeDecoderSerial(item) || "");
}

/** JSON column, JSON string, or array → uppercase serials, blanks removed. */
function parseStoredDecoderSerials(value) {
  return parseStoredDecoderSerialSlots(value).filter(Boolean);
}

function assertSerialShape(serial, label) {
  if (!serial) {
    throw new Error(`${label} is required`);
  }
  if (serial.length < 4 || serial.length > 50) {
    throw new Error(`${label} must be between 4 and 50 characters`);
  }
}

/**
 * Serials to persist. The included decoder serial stays required.
 * Extra decoder serials can be filled in or changed independently; a blank
 * extra slot is left empty instead of blocking the save.
 */
function resolveDecoderSerials({
  product,
  building,
  primary,
  extras,
  extraCount,
}) {
  const hasDstv = Boolean(product?.has_dstv || product?.hasDstv);
  const count = Math.max(0, Math.floor(Number(extraCount) || 0));
  if (!hasDstv || !buildingUsesDecoder(building)) {
    return { primary: null, extras: [] };
  }

  const normalizedPrimary = normalizeDecoderSerial(primary);
  if (!normalizedPrimary) {
    throw new Error(
      "DSTV decoder IUC/Serial number is required for DSTV packages in decoder buildings"
    );
  }
  assertSerialShape(normalizedPrimary, "DSTV decoder serial");

  const rawExtras = Array.isArray(extras)
    ? extras
    : parseStoredDecoderSerialSlots(extras);
  const normalizedExtras = [];
  for (let i = 0; i < count; i += 1) {
    const serial = normalizeDecoderSerial(rawExtras[i]);
    if (!serial) {
      normalizedExtras.push("");
      continue;
    }
    assertSerialShape(serial, `DSTV decoder ${i + 2} IUC/Serial number`);
    normalizedExtras.push(serial);
  }

  const filled = [normalizedPrimary, ...normalizedExtras.filter(Boolean)];
  if (new Set(filled).size !== filled.length) {
    throw new Error("Each DSTV decoder needs its own IUC/Serial number");
  }
  return { primary: normalizedPrimary, extras: normalizedExtras };
}

/**
 * One display slot per owned decoder.
 * Headend customers stay a single "No decoder" row.
 * Extra decoders without a serial yet stay visible as blank slots.
 */
function listDstvRosterSerials({ primary, extras, extraCount, setup }) {
  if (!buildingUsesDecoder(setup)) return ["No decoder"];
  const extraList = parseStoredDecoderSerialSlots(extras);
  const owned = 1 + Math.max(0, Math.floor(Number(extraCount) || 0));
  const slots = [String(primary ?? "").trim()];
  for (let i = 0; i < owned - 1; i += 1) {
    slots.push(extraList[i] || "");
  }
  return slots;
}

function formatDstvRosterSerialSlots(slots) {
  if (!Array.isArray(slots) || slots.length <= 1) {
    return Array.isArray(slots) ? slots.slice() : [];
  }
  return slots.map((serial, index) => {
    const value = String(serial ?? "").trim();
    if (value === "No decoder") return value;
    return `Decoder ${index + 1}: ${value || "not set"}`;
  });
}

module.exports = {
  resolveDstvSetup,
  buildingUsesDecoder,
  rosterIucSerialLabel,
  normalizeDecoderSerial,
  parseStoredDecoderSerials,
  parseStoredDecoderSerialSlots,
  resolveDecoderSerials,
  listDstvRosterSerials,
  formatDstvRosterSerialSlots,
};
