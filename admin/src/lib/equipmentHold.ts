/** Preview of what a cancellation leaves on site. Keep aligned with api/utils/equipmentHold.js. */

export type EquipmentHoldCustomer = {
  categoryCode?: string | null;
  categoryName?: string | null;
  productName?: string | null;
  planName?: string | null;
  productMbps?: number | null;
  productExtraBandwidth?: number | null;
  hasDstv?: boolean;
  dstvSerialRequired?: boolean;
  extraDecoderCount?: number | null;
  buildingDstvSetup?: string | null;
  premiseType?: string | null;
};

function isDstvOnlyLabel(value: unknown) {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
  if (!raw) return false;
  return raw === "dstv only" || raw.includes("dstv only");
}

function usesDstvOnly(customer: EquipmentHoldCustomer) {
  if (
    [customer.categoryCode, customer.categoryName, customer.productName, customer.planName].some(
      isDstvOnlyLabel
    )
  ) {
    return true;
  }
  const mbps = Number(customer.productMbps);
  const extra = Number(customer.productExtraBandwidth ?? 0);
  return (
    Boolean(customer.hasDstv) &&
    Number.isFinite(mbps) &&
    mbps <= 0 &&
    (!Number.isFinite(extra) || extra <= 0)
  );
}

export function nairobiToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addCalendarMonths(isoDate: string, months: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clamped = Math.min(day, lastDay);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), clamped))
    .toISOString()
    .slice(0, 10);
}

export function equipmentHoldDueDate(cancelledOn = nairobiToday()) {
  return addCalendarMonths(cancelledOn, 1);
}

export function equipmentCollectLabels(customer: EquipmentHoldCustomer | null | undefined) {
  if (!customer) return [];
  const labels: string[] = [];
  if (!usesDstvOnly(customer)) labels.push("ONU");
  const decoder =
    customer.dstvSerialRequired === true ||
    (customer.dstvSerialRequired !== false &&
      Boolean(customer.hasDstv) &&
      customer.buildingDstvSetup !== "headend_coax");
  if (decoder && customer.hasDstv) {
    const count = 1 + Math.max(0, Math.floor(Number(customer.extraDecoderCount) || 0));
    labels.push(count === 1 ? "DSTV decoder" : `${count} DSTV decoders`);
  }
  return labels;
}
