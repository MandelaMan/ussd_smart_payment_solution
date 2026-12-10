/** Today as YYYY-MM-DD in the browser's local calendar. */
export function todayYmd(from = new Date()): string {
  const y = from.getFullYear();
  const m = String(from.getMonth() + 1).padStart(2, "0");
  const d = String(from.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addCalendarMonths(
  year: number,
  month: number,
  day: number,
  months: number
): string {
  const shifted = new Date(year, month - 1 + months, 1);
  const last = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, "0");
  const d = String(Math.min(day, last)).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Next service due date after a payment that already covers the package.
 * Monthly / quarterly / yearly use calendar periods. Custom uses day count.
 * Matches api/utils/billingPeriod.js computeServiceDueDate.
 */
export function dueDateFromPaymentDate(
  paymentDate: string,
  paymentFrequency: string,
  customPeriodDays?: number | string | null
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) return "";
  const [year, month, day] = paymentDate.split("-").map(Number);
  if (!year || !month || !day) return "";
  const freq = String(paymentFrequency || "monthly").toLowerCase();
  if (freq === "quarterly") return addCalendarMonths(year, month, day, 3);
  if (freq === "yearly") return addCalendarMonths(year, month, day, 12);
  if (freq === "custom") {
    const days = Number(customPeriodDays);
    const base = new Date(year, month - 1, day);
    base.setDate(base.getDate() + (days > 0 ? days : 30));
    const y = base.getFullYear();
    const m = String(base.getMonth() + 1).padStart(2, "0");
    const d = String(base.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return addCalendarMonths(year, month, day, 1);
}
