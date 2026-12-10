const { buildingUsesDecoder, parseStoredDecoderSerials } = require("./dstvSetup");
const { liveCustomerNumber } = require("./customerNumber");

const PICKUP_TYPE_KEY = "post_cancel_pickup";
const HOLD_MONTHS = 1;

function isDstvOnlyLabel(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
  if (!raw) return false;
  return raw === "dstv only" || raw.includes("dstv only");
}

/** Same DSTV-only rule as packageCatalogStore, kept here so planning stays pure. */
function customerUsesDstvOnly(record) {
  if (!record || typeof record !== "object") return isDstvOnlyLabel(record);
  const labels = [
    record.category_code,
    record.categoryCode,
    record.category_name,
    record.categoryName,
    record.product_name,
    record.productName,
    record.plan_name,
    record.planName,
    record.name,
  ];
  if (labels.some((value) => isDstvOnlyLabel(value))) return true;
  const mbps = Number(record.product_mbps ?? record.productMbps ?? record.mbps);
  const extra = Number(
    record.product_extra_bandwidth ??
      record.productExtraBandwidth ??
      record.extra_bandwidth ??
      record.extraBandwidth ??
      0
  );
  const hasDstv = Boolean(
    record.has_dstv ||
      record.hasDstv ||
      record.product_has_dstv ||
      record.productHasDstv
  );
  return (
    hasDstv &&
    Number.isFinite(mbps) &&
    mbps <= 0 &&
    (!Number.isFinite(extra) || extra <= 0)
  );
}

function nairobiDateOnly(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function isRealIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").slice(0, 10));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/** Same calendar day, N months later. 31 Jan + 1 month is 28 or 29 Feb. */
function addCalendarMonths(isoDate, months) {
  const raw = String(isoDate || "").slice(0, 10);
  if (!isRealIsoDate(raw)) {
    throw new Error("Date must be YYYY-MM-DD");
  }
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(5, 7));
  const day = Number(raw.slice(8, 10));
  const shifted = new Date(Date.UTC(year, month - 1 + Number(months || 0), 1));
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clamped = Math.min(day, lastDay);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), clamped)
  )
    .toISOString()
    .slice(0, 10);
}

function customerHasDstv(customer) {
  return Boolean(
    customer?.product_has_dstv ||
      customer?.productHasDstv ||
      customer?.has_dstv ||
      customer?.hasDstv
  );
}

function decoderCountFor(customer) {
  if (!customerHasDstv(customer) || !buildingUsesDecoder(customer)) return 0;
  const extra = Math.max(
    0,
    Math.floor(Number(customer.extra_decoder_count ?? customer.extraDecoderCount) || 0)
  );
  return 1 + extra;
}

function decoderSerials(customer) {
  const primary = String(
    customer?.dstv_decoder_serial || customer?.dstvDecoderSerial || ""
  ).trim();
  const extras = parseStoredDecoderSerials(
    customer?.dstv_extra_decoder_serials ?? customer?.dstvExtraDecoderSerials
  );
  return [primary, ...extras].filter(Boolean);
}

function serviceName(customer) {
  return (
    String(
      customer?.category_name ||
        customer?.categoryName ||
        customer?.product_name ||
        customer?.productName ||
        ""
    ).trim() || "this service"
  );
}

function customerDisplayName(customer) {
  const full = String(customer?.fullName || customer?.full_name || "").trim();
  if (full) return full;
  return [customer?.first_name, customer?.middle_name, customer?.last_name]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");
}

function unitPhrase(customer) {
  const shop = String(customer?.premise_type || customer?.premiseType || "") === "shop";
  const building = String(customer?.building_name || customer?.buildingName || "").trim();
  const unit = String(customer?.apartment_number || customer?.apartmentNumber || "").trim();
  const place = shop ? "shop" : "apartment";
  const where = [building, unit].filter(Boolean).join(" ");
  return where ? `${place} ${where}` : `the ${place}`;
}

function clip(value, max = 500) {
  const text = String(value || "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * What to collect one month after cancel, based on the package.
 * Internet services leave an ONU. DSTV decoder buildings also leave decoder(s).
 * DSTV-only on a headend leaves nothing on site.
 */
function buildEquipmentCollectionPlan(customer, cancelledOn) {
  const start = isRealIsoDate(cancelledOn) ? String(cancelledOn).slice(0, 10) : nairobiDateOnly();
  const dueDate = addCalendarMonths(start, HOLD_MONTHS);
  const hasOnu = !customerUsesDstvOnly(customer);
  const decoders = decoderCountFor(customer || {});
  const collectLabels = [];
  const steps = [];

  if (hasOnu) {
    collectLabels.push("ONU");
    const serial = String(customer?.onu_sn || customer?.onuSn || "").trim();
    steps.push({
      key: "collect_onu",
      label: "Collect ONU",
      description: clip(
        serial
          ? `ONU serial ${serial}. Collect it if the new tenant did not take the service.`
          : "ONU serial was not on file. Collect the ONU left in the unit if the new tenant did not take the service."
      ),
    });
  }

  if (decoders > 0) {
    const label = decoders === 1 ? "DSTV decoder" : `${decoders} DSTV decoders`;
    collectLabels.push(label);
    const serials = decoderSerials(customer);
    steps.push({
      key: "collect_dstv",
      label: decoders === 1 ? "Collect DSTV decoder" : `Collect ${decoders} DSTV decoders`,
      description: clip(
        serials.length
          ? `IUC/serial on file: ${serials.join(", ")}. Collect ${
              decoders === 1 ? "the decoder" : `all ${decoders} decoders`
            } if the new tenant did not take the service.`
          : `Collect ${
              decoders === 1 ? "the DSTV decoder" : `all ${decoders} DSTV decoders`
            } left in the unit. IUC/serial was not on file.`
      ),
    });
  }

  if (!steps.length) {
    return {
      hasEquipment: false,
      dueDate: null,
      collectLabels: [],
      steps: [],
      description: "",
      notes: "",
      serviceName: serviceName(customer),
    };
  }

  steps.push({
    key: "restock",
    label: "Inspect and restock",
    description:
      "Check the gear and return it to stock. If a new tenant already subscribed, leave the equipment and skip the collection steps.",
  });

  const liveNumber =
    liveCustomerNumber(customer?.customer_number || customer?.customerNumber) || "";
  const name = customerDisplayName(customer);
  const reason = String(
    customer?.cancellation_reason || customer?.cancellationReason || ""
  ).trim();
  const description = [
    `${name || "Customer"}${liveNumber ? ` (${liveNumber})` : ""} cancelled ${serviceName(customer)}.`,
    `Leave the ${collectLabels.join(" and ")} in ${unitPhrase(customer)} until ${dueDate}.`,
    `Collect ${collectLabels.join(" and ")} on that date if the new tenant has not taken the service.`,
    reason ? `Cancellation reason: ${reason}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    hasEquipment: true,
    dueDate,
    collectLabels,
    steps,
    description,
    notes:
      "Created when the subscription was cancelled. The equipment stays in the unit for one month.",
    serviceName: serviceName(customer),
  };
}

/** Serials written into the collect-decoder step when a subscription is cancelled. */
function parseDecoderSerialsFromPickupText(text) {
  const match = String(text || "").match(/IUC\/serial on file:\s*([^.]*)/i);
  if (!match) return [];
  const seen = [];
  for (const part of match[1].split(",")) {
    const serial = part.trim().toUpperCase();
    if (serial.length < 4 || serial.length > 40) continue;
    if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(serial)) continue;
    if (!seen.includes(serial)) seen.push(serial);
  }
  return seen;
}

module.exports = {
  PICKUP_TYPE_KEY,
  HOLD_MONTHS,
  customerUsesDstvOnly,
  nairobiDateOnly,
  addCalendarMonths,
  buildEquipmentCollectionPlan,
  parseDecoderSerialsFromPickupText,
};
