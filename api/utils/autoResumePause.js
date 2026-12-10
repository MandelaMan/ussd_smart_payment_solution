const { formatDateOnly } = require("./lastPaymentDate");
const { normalizeSubscriptionStatus } = require("./subscriptionStatus");
const { billingToday } = require("./pauseCredit");

/**
 * Dated pauses whose return day has arrived (or passed).
 * Indefinite pauses are never auto-resumed.
 */
function isExpiredDatedPause(customer = {}, asOfDate = null) {
  if (!customer) return false;
  if (String(customer.status || "").toLowerCase() === "cancelled") return false;

  const indefinite =
    customer.pauseIndefinite === true ||
    Number(customer.pause_indefinite) === 1 ||
    normalizeSubscriptionStatus(
      customer.subscriptionStatus || customer.subscription_status
    ) === "Paused Indefinitely";
  if (indefinite) return false;

  const status = normalizeSubscriptionStatus(
    customer.subscriptionStatus || customer.subscription_status
  );
  if (status !== "Paused") return false;

  const end = formatDateOnly(
    customer.pauseEndDate || customer.pause_end_date || null
  );
  if (!end) return false;

  const today = formatDateOnly(asOfDate) || billingToday();
  return end <= today;
}

module.exports = {
  isExpiredDatedPause,
};
