const customerStore = require("./customerModuleStore");
const { isLiveDashboardAccount } = require("../utils/customerNumber");
const { logActivity } = require("./activityLogStore");
const { isB2BCustomer } = require("../utils/b2bBilling");
const { usableRecurringId } = require("../utils/billingGapFixes");

const ZOHO_INVOICE_TAX_INCLUSIVE =
  String(process.env.ZOHO_INVOICE_TAX_INCLUSIVE || "true").toLowerCase() !== "false";

function assertLiveAccount(customer) {
  if (isLiveDashboardAccount(customer)) return;
  const err = new Error(
    "Billing gaps only handles live accounts. This customer is cancelled or archived."
  );
  err.status = 400;
  throw err;
}

function actorFields(user) {
  return {
    actorUserId: user?.id || null,
    actorName: user?.name || user?.email || null,
  };
}

async function loadContext(customer) {
  const ctx = await customerStore.getCustomerContext(customer.id);
  if (!ctx) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  return ctx;
}

function agencyBillingError(ctx) {
  const agency = ctx.agency_name ? ` (${ctx.agency_name})` : "";
  return new Error(
    `This house is billed through its agency${agency}. Fix the invoice on the agency, not on this customer.`
  );
}

async function disconnectService(customer, user) {
  const ctx = await loadContext(customer);
  if (String(ctx.status || "").toLowerCase() === "cancelled") {
    throw new Error("Cannot suspend a cancelled customer");
  }
  if (String(ctx.status || "").toLowerCase() !== "active") {
    throw new Error("Customer is not active");
  }

  const {
    stopTispServiceToday,
    stopIptvForCustomer,
  } = require("../controllers/customers.controller");
  const oltEmsService = require("./oltEmsService");
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");

  const tisp = await stopTispServiceToday(ctx);
  const olt = await oltEmsService.deactivateOnuForCustomer(ctx, {
    customerId: ctx.id,
    customerNumber: ctx.customer_number,
  });
  const iptv = await stopIptvForCustomer(ctx);

  await customerStore.disconnectCustomer(
    ctx.id,
    "Billing gap: service was on with an unpaid Zoho balance"
  );

  try {
    await integrationSnapshot.upsertTispSnapshot(ctx.id, {
      status: "Suspended",
      DueDate: tisp.dueDate,
      dueDate: tisp.dueDate,
      duedate: tisp.dueDate,
    });
  } catch (e) {
    console.warn("TISP snapshot save (billing gap disconnect) failed:", e.message);
  }

  try {
    await customerStore.updateCustomerTispSync(
      ctx.id,
      tisp.ok ? "synced" : "failed",
      tisp.ok ? null : tisp.error || "TISP disconnect failed"
    );
  } catch {
    /* best-effort */
  }

  try {
    const { sendInternalNotice, escapeHtml } = require("./internalNoticeEmail");
    await sendInternalNotice({
      subject: `Service suspended: ${customer.customerNumber}`,
      html: `<p>${escapeHtml(customer.customerNumber)} was suspended because service was on with an unpaid Zoho balance. The customer was not emailed.</p>`,
    });
  } catch (e) {
    console.warn("billing gap disconnect email failed:", e.message);
  }

  await logActivity({
    eventType: "customer_disconnected",
    title: "Suspend on TISP",
    message: [
      customer.customerNumber,
      "billing gap: unpaid while service was on",
      tisp.skipped ? "not on TISP" : null,
      tisp.error || null,
      olt.skipped ? null : olt.ok ? "OLT ONU deactivated" : olt.error,
      iptv.skipped
        ? null
        : iptv.ok
          ? "IPTV disconnected on media server"
          : iptv.error,
    ]
      .filter(Boolean)
      .join(" · "),
    source: "reconciliation",
    status:
      tisp.ok &&
      (olt.ok || olt.skipped) &&
      (iptv.ok || iptv.skipped)
        ? "success"
        : "failed",
    customerRef: customer.customerNumber,
    ...actorFields(user),
  });

  if (!tisp.ok) {
    return {
      ok: true,
      message: `Marked suspended, but TISP did not update: ${tisp.error || "unknown error"}`,
    };
  }
  if (tisp.skipped) {
    return {
      ok: true,
      message: "Marked suspended. This customer is not on TISP, so nothing was cut on the network.",
    };
  }
  return {
    ok: true,
    message: "Internet suspended. The Zoho balance is still open so they can pay.",
  };
}

async function reconnectService(customer, user) {
  const ctx = await loadContext(customer);
  if (String(ctx.status || "").toLowerCase() === "cancelled") {
    throw new Error("Cannot restore a cancelled customer");
  }

  const { extendTispDueDateForCustomer } = require("../controllers/customers.controller");
  const { computeServiceDueDate } = require("../utils/billingPeriod");
  const oltEmsService = require("./oltEmsService");

  const dueDate = computeServiceDueDate({
    anchorDate: new Date(),
    paymentFrequency: ctx.payment_frequency || "monthly",
    customPeriodDays: ctx.custom_period_days,
  });

  const tisp = await extendTispDueDateForCustomer(ctx, dueDate);
  if (!tisp.ok) {
    throw new Error(tisp.error || "Could not update the TISP due date");
  }
  if (tisp.skipped && tisp.reason === "not_on_tisp") {
    throw new Error(
      "This customer is not on TISP, so service cannot be restored from billing gaps. Create them on TISP from the customer record."
    );
  }

  const olt = await oltEmsService.activateOnuForCustomer(ctx, {
    customerId: ctx.id,
    customerNumber: ctx.customer_number,
  });

  await customerStore.updateCustomerSubscriptionStatus(ctx.id, "Active");
  await customerStore.recordCustomerReconnect(
    ctx.id,
    `Reconnected after billing-gap restore. TISP due ${dueDate}`
  );
  try {
    await customerStore.updateCustomerTispSync(ctx.id, "synced", null);
  } catch {
    /* best-effort */
  }

  let emailNote = null;
  try {
    const billingCommunicationStore = require("./billingCommunicationStore");
    if (billingCommunicationStore.isZohoMailConfigured()) {
      const sent = await billingCommunicationStore.sendCommunication(ctx.id, {
        templateKey: "reconnection",
        user,
      });
      emailNote = sent.message;
    }
  } catch (e) {
    emailNote = `Reconnection email was not sent: ${e.message}`;
  }

  await logActivity({
    eventType: "customer_reconnected",
    title: "Restore service",
    message: [
      customer.customerNumber,
      `TISP due ${dueDate}`,
      olt.skipped ? null : olt.ok ? "OLT ONU activated" : olt.error,
      emailNote,
    ]
      .filter(Boolean)
      .join(" · "),
    source: "reconciliation",
    status: olt.ok || olt.skipped ? "success" : "failed",
    customerRef: customer.customerNumber,
    ...actorFields(user),
  });

  const oltNote =
    olt.skipped || olt.ok ? "" : ` ONU did not come back on: ${olt.error || "unknown error"}.`;
  return {
    ok: true,
    message: `Service restored. TISP due date is ${dueDate}.${oltNote}`,
  };
}

async function emailCustomerAboutGap(customer, user) {
  const billingCommunicationStore = require("./billingCommunicationStore");
  const sent = await billingCommunicationStore.sendCommunication(customer.id, { user });
  return { ok: true, message: sent.message || "Email sent" };
}

async function linkZohoContact(customer) {
  const ctx = await loadContext(customer);
  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    throw agencyBillingError(ctx);
  }
  const { runZohoSyncForCustomer } = require("../controllers/customers.controller");
  const result = await runZohoSyncForCustomer(customer.id, {});
  if (!result?.ok) {
    throw new Error(result?.error || "Could not link the Zoho contact");
  }
  if (result.skipped && result.reason === "b2b_no_zoho") {
    throw agencyBillingError(ctx);
  }
  const contactId = result.zohoContactId ? String(result.zohoContactId) : null;
  return {
    ok: true,
    message: contactId
      ? `Zoho contact linked (${contactId}) and recurring billing checked.`
      : "Zoho contact linked and recurring billing checked.",
  };
}

function recurringNote(recurring) {
  if (!recurring) return "Recurring invoice was not changed.";
  if (recurring.created) return "Automatic invoices are now on.";
  if (recurring.updated) return "Recurring invoice is up to date.";
  if (recurring.reason === "no_package_price") {
    return "Recurring invoice was not created because there is no package price.";
  }
  return "Recurring invoice checked.";
}

async function ensureMappedContact(ctx) {
  const { mapContextToCustomer, ensureRecurringSubscription } = require("./customerZohoSync");
  const { ensureZohoContactForCustomer } = require("../controllers/customers.controller");
  const mapped = mapContextToCustomer(ctx);
  const contact = await ensureZohoContactForCustomer(mapped);
  if (!contact?.contact_id) {
    throw new Error("Zoho contact could not be linked, so billing cannot be created");
  }
  return { mapped, contact, ensureRecurringSubscription };
}

async function createMissingInvoice(customer) {
  const ctx = await loadContext(customer);
  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    throw agencyBillingError(ctx);
  }

  const { mapped, contact, ensureRecurringSubscription } = await ensureMappedContact(ctx);
  const { getInvoices_JS, createInvoice_JS } = require("../controllers/zoho.controller");
  const { hasInvoiceForCurrentPeriod } = require("../utils/reconciliationEngine");
  const {
    computeBillingPeriod,
    computeInvoiceDueDate,
    resolveZohoPaymentTerms,
  } = require("../utils/billingPeriod");
  const { buildSubscriptionLineItems } = require("../utils/zohoInvoiceLineItems");
  const { buildZohoInvoiceNumber } = require("../utils/zohoInvoiceNumber");
  const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");

  const rawInvoices = await getInvoices_JS({
    customer_id: contact.contact_id,
    per_page: 50,
    page: 1,
  });
  const invoices = (rawInvoices || [])
    .filter((inv) => String(inv.status || "").toLowerCase() !== "void")
    .map((inv) => ({
      date: inv.date,
      dueDate: inv.due_date,
      invoiceNumber: inv.invoice_number,
      status: inv.status,
    }));

  let invoiceMessage;
  if (
    hasInvoiceForCurrentPeriod(
      {
        paymentFrequency: mapped.paymentFrequency,
        customPeriodDays: mapped.customPeriodDays,
      },
      invoices
    )
  ) {
    const recent = invoices[0];
    invoiceMessage = recent?.invoiceNumber
      ? `Invoice ${recent.invoiceNumber} already covers this period`
      : "An invoice for this period is already in Zoho";
  } else {
    const period = computeBillingPeriod({
      paymentFrequency: mapped.paymentFrequency,
      customPeriodDays: mapped.customPeriodDays,
    });
    const items = buildSubscriptionLineItems(mapped, period, {
      includeOneTimeDstvFee: false,
    }).filter((item) => Number(item.rate) > 0);
    if (!items.length) {
      throw new Error(
        "No package price is set, so an invoice cannot be created. Set the package on the customer first."
      );
    }
    const invoiceNumber = await buildZohoInvoiceNumber({
      customerId: mapped.id,
      customerNumber: mapped.customerNumber,
      buildingCode: mapped.buildingCode,
    });
    const invoice = await createInvoice_JS({
      customer_id: contact.contact_id,
      items,
      is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
      reference_number: mapped.customerNumber,
      invoice_number: invoiceNumber,
      due_date: computeInvoiceDueDate(mapped),
      ...resolveZohoPaymentTerms(mapped),
      customer: mapped,
      notes: `Raised from billing gaps for ${period.startLabel} to ${period.endLabel}`,
    });
    if (!invoice?.invoice_id) {
      throw new Error("Zoho did not return the new invoice");
    }
    invoiceMessage = `Created invoice ${invoice.invoice_number || invoiceNumber}`;
  }

  let recurringMessage = "Recurring invoice was not changed.";
  try {
    const recurring = await ensureRecurringSubscription(mapped, contact, {});
    recurringMessage = recurringNote(recurring);
  } catch (e) {
    recurringMessage = `Recurring invoice was not updated: ${e.message}`;
  }

  invalidateCustomerZoho(mapped.id);

  await logActivity({
    eventType: "billing_gap_invoice",
    title: "Billing gap invoice",
    message: `${customer.customerNumber}: ${invoiceMessage}. ${recurringMessage}`,
    source: "reconciliation",
    status: "success",
    customerRef: customer.customerNumber,
  });

  return { ok: true, message: `${invoiceMessage}. ${recurringMessage}` };
}

async function resumeRecurringBilling(customer, recurringId) {
  assertLiveAccount(customer);
  const id = usableRecurringId(recurringId);
  if (id) {
    const { resumeRecurringInvoice_JS } = require("../controllers/zoho.controller");
    await resumeRecurringInvoice_JS(id);
    return { ok: true, message: "Automatic invoices resumed" };
  }

  const ctx = await loadContext(customer);
  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    throw agencyBillingError(ctx);
  }
  const { mapped, contact, ensureRecurringSubscription } = await ensureMappedContact(ctx);
  const recurring = await ensureRecurringSubscription(mapped, contact, {});
  const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");
  invalidateCustomerZoho(mapped.id);

  if (recurring?.reason === "no_package_price") {
    throw new Error(
      "No package price is set, so a recurring invoice cannot be created. Set the package on the customer first."
    );
  }
  if (recurring?.created) {
    return { ok: true, message: "Created the recurring invoice from the current package" };
  }
  if (recurring?.updated) {
    return { ok: true, message: "Recurring invoice is active" };
  }
  throw new Error("No recurring invoice to resume");
}

async function leaveServiceActive(customer, user) {
  await logActivity({
    eventType: "billing_gap_left_active",
    title: "Service left on",
    message: `Billing gap left active for ${customer.customerNumber}. Service was not suspended.`,
    source: "reconciliation",
    status: "success",
    customerRef: customer.customerNumber,
    ...actorFields(user),
  });
  return {
    ok: true,
    message: "Service left on. The unpaid gap stays open until they pay or you suspend.",
  };
}

async function applyBillingGapAction({ customer, action, user }) {
  assertLiveAccount(customer);
  switch (action) {
    case "disconnect_service":
      return disconnectService(customer, user);
    case "reconnect_service":
      return reconnectService(customer, user);
    case "contact_customer":
      return emailCustomerAboutGap(customer, user);
    case "link_zoho_contact":
      return linkZohoContact(customer);
    case "generate_missing_invoice":
      return createMissingInvoice(customer);
    case "leave_service_active":
      return leaveServiceActive(customer, user);
    default:
      return null;
  }
}

module.exports = {
  applyBillingGapAction,
  resumeRecurringBilling,
};
