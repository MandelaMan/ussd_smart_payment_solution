const store = require("./customerModuleStore");
const oltEmsService = require("./oltEmsService");
const { logActivity } = require("./activityLogStore");
const {
  resolvePauseBalance,
  exhaustedPauseDaysMessage,
  resolveResumeDueDate,
} = require("../utils/pauseCredit");
const { normalizeSubscriptionStatus } = require("../utils/subscriptionStatus");

/**
 * Resume a dated (non-indefinite) pause: restore TISP due, activate ONU,
 * realign Zoho recurring, set subscription Active. Pause credit stays pending
 * until the next subscription payment.
 */
async function resumeDatedPause(customerId, options = {}) {
  const id = Number(customerId);
  if (!id) {
    return { ok: false, error: "Customer not found" };
  }

  const ctx = await store.getCustomerContext(id);
  if (!ctx) {
    return { ok: false, error: "Customer not found" };
  }
  if (ctx.status === "cancelled") {
    return { ok: false, error: "Cannot resume a cancelled customer" };
  }

  const subscriptionStatus = normalizeSubscriptionStatus(ctx.subscription_status);
  if (subscriptionStatus !== "Paused") {
    return { ok: false, error: "Customer is not paused" };
  }

  const source = options.source === "auto" ? "auto" : "admin";
  const resumeDueDate = resolveResumeDueDate(ctx);

  const {
    extendTispDueDateForCustomer,
    syncRecurringInvoiceToServiceDue,
  } = require("../controllers/customers.controller");

  const tisp = resumeDueDate
    ? await extendTispDueDateForCustomer(ctx, resumeDueDate)
    : { ok: true, skipped: true, reason: "missing_due_date" };

  const olt = await oltEmsService.activateOnuForCustomer(ctx, {
    customerId: ctx.id,
    customerNumber: ctx.customer_number,
  });

  let zoho = { ok: true, skipped: true };
  try {
    zoho = await syncRecurringInvoiceToServiceDue(id, resumeDueDate);
  } catch (e) {
    zoho = { ok: false, error: e.message || "Zoho recurring update failed" };
  }

  await store.resumeCustomer(id, {
    notes:
      source === "auto"
        ? "Service auto-resumed on pause end date"
        : options.notes || null,
  });

  try {
    await store.updateCustomerTispSync(
      id,
      tisp.ok ? "synced" : "failed",
      tisp.ok ? null : tisp.error || "TISP resume failed"
    );
  } catch {
    /* best-effort */
  }

  const customer = await store.getCustomerById(id);
  const pauseBalance = resolvePauseBalance(customer);

  await logActivity({
    eventType: "customer_resumed",
    title: source === "auto" ? "Auto-resume after pause" : "Resume service",
    message: [
      customer?.customerNumber || "",
      source === "auto" ? "auto on pause end" : null,
      resumeDueDate ? `TISP due restored ${resumeDueDate}` : null,
      zoho.skipped
        ? null
        : zoho.updated
          ? `Zoho recurring updated (${zoho.updated})`
          : "Zoho recurring unchanged",
      zoho.error || null,
      pauseBalance.remaining > 0
        ? `${pauseBalance.remaining} of ${pauseBalance.allowance} pause days remaining`
        : exhaustedPauseDaysMessage(pauseBalance),
      tisp.error || null,
      olt.skipped ? null : olt.ok ? "OLT ONU activated" : olt.error,
      olt.skipped ? `OLT skipped (${olt.reason})` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    source: source === "auto" ? "system" : "admin",
    status:
      tisp.ok && zoho.ok !== false && (olt.ok || olt.skipped) ? "success" : "failed",
    customerRef: customer?.customerNumber,
  });

  return {
    ok: tisp.ok && zoho.ok !== false && (olt.ok || olt.skipped),
    customer,
    pause: {
      allowanceDays: pauseBalance.allowance,
      daysUsed: pauseBalance.used,
      daysRemaining: pauseBalance.remaining,
    },
    tisp,
    olt,
    zoho,
    source,
  };
}

module.exports = {
  resumeDatedPause,
};
