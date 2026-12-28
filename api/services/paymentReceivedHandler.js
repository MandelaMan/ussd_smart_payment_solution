const moment = require("moment-timezone");
const { postSetISPPayment } = require("../controllers/tisp.controller");
const customerStore = require("./customerModuleStore");
const oltEmsService = require("./oltEmsService");
const { logActivity } = require("./activityLogStore");
const { formatDateOnly } = require("../utils/lastPaymentDate");
const { DEFAULT_TZ } = require("../utils/billingPeriod");

const MPESA_SHORTCODE = process.env.MPESA_SHORTCODE || "";

function normalizeMsisdn(msisdn) {
  const s = String(msisdn || "");
  if (/^2547\d{8}$/.test(s)) return `0${s.slice(3)}`;
  return s;
}

/** Notify TISP that a subscription payment was received (M-Pesa, Zoho Books, etc.). */
function buildExternalTispPaymentPayload({
  customerNumber,
  amount,
  referenceId,
  source = "External",
  phone = "",
}) {
  const ref = String(referenceId || `EXT-${Date.now()}`);
  return {
    TransactionType: source === "M-Pesa" ? "Paybill" : "Credit Card",
    TransID: ref,
    TransTime: moment.tz(DEFAULT_TZ).format("YYYYMMDDHHmmss"),
    TransAmount: String(amount ?? "0"),
    BusinessShortCode: String(MPESA_SHORTCODE || ""),
    BillRefNumber: String(customerNumber || ""),
    InvoiceNumber: String(customerNumber || ""),
    OrgAccountBalance: "0",
    ThirdPartyTransID: ref,
    MSISDN: normalizeMsisdn(phone),
    FirstName: "",
  };
}

function resolveCustomerNumberFromInvoice(invoice) {
  const ref = String(invoice.reference_number || "").trim();
  if (ref) {
    const embedded = ref.match(/\b([A-Z]{2,4}-[A-Z0-9]+)\b/i);
    if (embedded) return embedded[1].toUpperCase();
    if (/^[A-Z]{2,4}-/i.test(ref)) return ref.toUpperCase();
  }
  const name = String(invoice.customer_name || "").trim();
  if (/^[A-Z]{2,4}-/i.test(name)) return name.toUpperCase();
  return ref || name || null;
}

/**
 * Reconcile a received payment: update local records and extend TISP via SetISPPayment.
 * Zoho invoice marking is handled by the caller (M-Pesa flow / Zoho webhook).
 */
async function handleSubscriptionPaymentReceived({
  customerNumber,
  amount,
  paymentDate,
  referenceId,
  source = "External",
  phone = "",
  skipTisp = false,
  meta = {},
}) {
  const accountRef = String(customerNumber || "").trim().toUpperCase();
  if (!accountRef) {
    return { ok: false, reason: "missing_customer_number" };
  }

  const paidOn = formatDateOnly(paymentDate) || moment.tz(DEFAULT_TZ).format("YYYY-MM-DD");

  const customerRow = await customerStore.resolveCustomerByPaybillRef(accountRef, {
    msisdn: phone,
  });
  const canonicalRef = customerRow?.customerNumber || accountRef;
  let subscriptionStatus = null;
  let skipTispForDstvOnly = false;
  if (customerRow?.id) {
    const ctx = await customerStore.getCustomerContext(customerRow.id);
    subscriptionStatus = ctx?.subscription_status;
    const { isDstvOnlyRecord } = require("./packageCatalogStore");
    skipTispForDstvOnly = isDstvOnlyRecord(ctx);
  }

  await customerStore.recordCustomerLastPayment(canonicalRef, paidOn);

  // If this payment settled a campaign referee's signup invoice, qualify referrer reward.
  try {
    const { onRefereeSignupPaid } = require("./referralRewardService");
    await onRefereeSignupPaid({
      customerId: customerRow?.id || null,
      customerNumber: canonicalRef,
      invoiceId: meta.invoiceId || meta.invoice_id || null,
      source: source || "payment",
    });
  } catch (e) {
    console.warn("referral reward on payment failed:", e.message);
  }

  let tispOk = false;
  let tispError = null;
  let olt = { ok: true, skipped: true, reason: "not_checked" };

  let skipReason = skipTispForDstvOnly
    ? "dstv_only"
    : skipTisp
      ? "caller_skip"
      : null;
  if (!skipReason && Number(amount) > 0) {
    try {
      const { shouldSkipSetIspPayment } = require("../utils/tispPaymentIdempotency");
      const dedupe = await shouldSkipSetIspPayment({
        referenceId,
        customerNumber: canonicalRef,
        amount,
        source,
      });
      if (dedupe.skip) {
        skipReason = dedupe.reason || "already_notified";
        console.log(
          `SetISPPayment skipped (${skipReason}) for ${canonicalRef}:`,
          dedupe.existing?.reference_id || referenceId
        );
      }
    } catch (e) {
      console.warn("SetISPPayment idempotency check failed:", e.message);
    }
  }

  const effectiveSkipTisp = Boolean(skipReason);
  if (!effectiveSkipTisp && Number(amount) > 0) {
    const payload = buildExternalTispPaymentPayload({
      customerNumber: canonicalRef,
      amount,
      referenceId,
      source,
      phone,
    });
    try {
      await postSetISPPayment(payload, {
        customerNumber: canonicalRef,
        referenceId,
        amount,
        channel: source,
        parentLogId: meta.parentLogId ?? null,
      });
      tispOk = true;
    } catch (e) {
      tispError = e.message || "TISP payment notification failed";
    }
  } else if (effectiveSkipTisp) {
    // Still treat as ok so pause credit / OLT reconnect can run.
    tispOk = true;
  }

  if (tispOk && !skipTispForDstvOnly) {
    const { extendPaidCoverageAfterPayment } = require("./overdueTispEnforcement");
    await extendPaidCoverageAfterPayment(canonicalRef);
  }

  if (customerRow?.id && (tispOk || skipTispForDstvOnly)) {
    try {
      const { applyPendingPauseCreditSafe } = require("./pauseCreditService");
      await applyPendingPauseCreditSafe(customerRow.id, { paymentDate: paidOn });
    } catch (e) {
      console.warn("pause credit after payment failed:", e.message);
    }
  }

  if (
    customerRow?.id &&
    tispOk &&
    !skipTispForDstvOnly &&
    oltEmsService.shouldActivateOnPayment(subscriptionStatus)
  ) {
    const ctx = await customerStore.getCustomerContext(customerRow.id);
    olt = await oltEmsService.activateOnuForCustomer(ctx, {
      customerId: customerRow.id,
      customerNumber: canonicalRef,
    });
  }

  try {
    await logActivity({
      eventType: tispOk ? "subscription_payment_reconciled" : "subscription_payment_partial",
      title: tispOk
        ? skipTispForDstvOnly
          ? "DSTV Only payment recorded (Zoho)"
          : "Subscription payment reconciled"
        : "Payment recorded (TISP sync failed)",
      message: tispOk
        ? skipTispForDstvOnly
          ? `${canonicalRef}: ${source} payment applied — DSTV Only (no TISP)`
          : `${canonicalRef}: ${source} payment applied — service extended`
        : `${canonicalRef}: ${tispError || "TISP update pending"}`,
      source: source.toLowerCase().includes("zoho") ? "zoho" : "mpesa",
      status: tispOk && (olt.ok || olt.skipped) ? "success" : "failed",
      customerRef: canonicalRef,
      amount: amount != null ? Number(amount) : null,
      referenceId: referenceId ? String(referenceId) : null,
    });
  } catch (e) {
    console.error("payment reconciliation activity log failed:", e.message);
  }

  return {
    ok: (tispOk || effectiveSkipTisp) && (olt.ok || olt.skipped),
    tispOk,
    tispSkipped: effectiveSkipTisp,
    tispSkipReason: skipReason,
    tispError,
    olt,
    customerNumber: canonicalRef,
    paymentDate: paidOn,
  };
}

module.exports = {
  buildExternalTispPaymentPayload,
  resolveCustomerNumberFromInvoice,
  handleSubscriptionPaymentReceived,
};
