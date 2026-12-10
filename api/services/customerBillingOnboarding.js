const {
  createInvoice_JS,
  emailInvoice_JS,
  getInvoices_JS,
  getRecurringInvoices_JS,
} = require("../controllers/zoho.controller");
const customerStore = require("./customerModuleStore");
const { logActivity } = require("./activityLogStore");
const { isMpesaPaymentChannel } = require("../utils/zohoDepositAccount");
const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");
const {
  isB2BCustomer,
  resolveEffectiveCustomerEmail,
} = require("../utils/b2bBilling");
const { buildSubscriptionLineItems, buildDstvDecoderFeeLineItem } = require("../utils/zohoInvoiceLineItems");
const {
  computeBillingPeriod,
  computeInvoiceDueDate,
  computeTrialEndDate,
  computeSignupRecurringWindow,
  resolveFutureRecurringStartFromDue,
  resolveZohoPaymentTerms,
} = require("../utils/billingPeriod");
const {
  buildZohoInvoiceNumber,
  buildCustomerInvoicePrefix,
} = require("../utils/zohoInvoiceNumber");
const {
  mapContextToCustomer,
  ensureRecurringSubscription,
} = require("./customerZohoSync");
const { isBlockingOpenInvoice } = require("../utils/mpesaInvoiceMatching");
const integrationSnapshot = require("../repositories/integrationSnapshot.repository");

const ZOHO_INVOICE_TAX_INCLUSIVE =
  String(process.env.ZOHO_INVOICE_TAX_INCLUSIVE || "true").toLowerCase() !==
  "false";
const SIGNUP_INVOICE_EMAIL_ENABLED =
  String(process.env.ZOHO_SIGNUP_INVOICE_EMAIL_ENABLED || "false").toLowerCase() ===
  "true";

async function resolveInvoiceCcMailIds() {
  const { resolveInvoiceCcMailIds: resolve } = require("./appSettingsStore");
  return resolve();
}

const EMAILED_INVOICE_STATUSES = new Set([
  "sent",
  "overdue",
  "paid",
  "partially_paid",
  "viewed",
]);

async function ensureZohoContactForCustomer(customer, options = {}) {
  const {
    ensureZohoContactForCustomer: ensure,
  } = require("../controllers/customers.controller");
  return ensure(customer, options);
}

function isInvoiceVoid(invoice) {
  return String(invoice?.status || "").toLowerCase() === "void";
}

function invoiceWasEmailed(invoice) {
  const status = String(invoice?.status || "").toLowerCase();
  if (EMAILED_INVOICE_STATUSES.has(status)) return true;
  if (invoice?.is_emailed === true || invoice?.is_email_sent === true) {
    return true;
  }
  if (Number(invoice?.mail_sent_count || invoice?.email_sent_count || 0) > 0) {
    return true;
  }
  return false;
}

function invoiceMatchesCustomer(invoice, customerNumber, invoicePrefix) {
  if (isInvoiceVoid(invoice)) return false;
  const ref = String(customerNumber || "").trim().toUpperCase();
  const orderRef = String(
    invoice.reference_number || invoice.order_number || ""
  )
    .trim()
    .toUpperCase();
  const invNum = String(invoice.invoice_number || "").toUpperCase();
  const prefix = String(invoicePrefix || "").toUpperCase();
  return (
    (ref && (orderRef === ref || orderRef.includes(ref))) ||
    (prefix && invNum.startsWith(`${prefix}INV`))
  );
}

/** Ignore former-tenant invoices created before this dashboard customer existed. */
function invoiceBelongsToCurrentCustomer(invoice, customer, skewMs = 120_000) {
  const customerCreated = customer?.createdAt || customer?.created_at;
  if (!customerCreated) return true;
  const invDate = invoice?.created_time || invoice?.date;
  if (!invDate) return true;
  const custMs = new Date(customerCreated).getTime();
  const invMs = new Date(invDate).getTime();
  if (Number.isNaN(custMs) || Number.isNaN(invMs)) return true;
  return invMs >= custMs - skewMs;
}

async function findSignupInvoiceForCustomer(contactId, customer) {
  const prefix = buildCustomerInvoicePrefix({
    customerNumber: customer.customerNumber,
    buildingCode: customer.buildingCode,
  });
  const stored = await customerStore.getCustomerById(customer.id);
  const storedId = stored?.zohoSignupInvoiceId;

  const invoices = await getInvoices_JS({
    customer_id: contactId,
    per_page: 200,
    page: 1,
    sort_column: "date",
    sort_order: "A",
  });

  const matching = (invoices || []).filter(
    (inv) =>
      invoiceBelongsToCurrentCustomer(inv, customer) &&
      (invoiceMatchesCustomer(inv, customer.customerNumber, prefix) ||
        (storedId && String(inv.invoice_id) === String(storedId)))
  );

  const blocking = (invoices || [])
    .filter((inv) => {
      if (!invoiceBelongsToCurrentCustomer(inv, customer)) return false;
      if (!isBlockingOpenInvoice(inv)) return false;
      if (isB2BCustomer(customer)) {
        return (
          invoiceMatchesCustomer(inv, customer.customerNumber, prefix) ||
          (storedId && String(inv.invoice_id) === String(storedId))
        );
      }
      return true;
    })
    .sort((a, b) => {
      const left = String(a.date || a.created_time || "");
      const right = String(b.date || b.created_time || "");
      return left.localeCompare(right);
    });
  if (blocking.length) return blocking[0];

  if (!matching.length) return null;

  if (storedId) {
    const storedInvoice = matching.find(
      (inv) => String(inv.invoice_id) === String(storedId)
    );
    if (storedInvoice && invoiceBelongsToCurrentCustomer(storedInvoice, customer)) {
      return storedInvoice;
    }
  }

  const openUnpaid = matching.find((inv) => {
    const status = String(inv.status || "").toLowerCase();
    const balance = inv.balance != null ? Number(inv.balance) : null;
    return (
      ["sent", "overdue", "partially_paid", "draft", "unpaid"].includes(
        status
      ) &&
      balance != null &&
      balance > 0
    );
  });
  if (openUnpaid) return openUnpaid;

  return matching.sort((a, b) => {
    const left = String(a.date || a.created_time || "");
    const right = String(b.date || b.created_time || "");
    return right.localeCompare(left);
  })[0];
}

async function emailSignupInvoiceOnce(invoice, customer, tracking = null, options = {}) {
  if (options.skipEmail === true) {
    return { emailed: false, reason: "skipped" };
  }
  if (!SIGNUP_INVOICE_EMAIL_ENABLED && options.forceEmail !== true) {
    return { emailed: false, reason: "disabled" };
  }

  const invoiceId = String(invoice.invoice_id);
  const toEmail = resolveEffectiveCustomerEmail(customer) || null;
  if (!toEmail) {
    return { emailed: false, reason: "no_email" };
  }

  const ccMailIds = await resolveInvoiceCcMailIds();
  if (!ccMailIds.length) {
    console.warn("signup invoice email skipped: invoice CC emails are required");
    return { emailed: false, reason: "no_cc" };
  }

  if (
    tracking?.zohoSignupInvoiceEmailedAt &&
    tracking?.zohoSignupInvoiceId === invoiceId
  ) {
    return { emailed: false, reason: "already_recorded" };
  }

  // Zoho Books may auto-send without our Invoice CC list. When the caller
  // explicitly requested email (edit-customer signup invoice), still send
  // via API so CCs are included.
  if (options.forceEmail !== true && invoiceWasEmailed(invoice)) {
    await customerStore.recordSignupInvoiceDelivery(customer.id, invoiceId, {
      emailed: true,
    });
    return { emailed: false, reason: "already_sent_in_zoho" };
  }

  try {
    const sent = await emailInvoice_JS({
      invoice_id: invoice.invoice_id,
      to_mail_ids: [toEmail],
      cc_mail_ids: ccMailIds,
    });
    if (sent) {
      await customerStore.recordSignupInvoiceDelivery(customer.id, invoiceId, {
        emailed: true,
      });
    }
    return { emailed: Boolean(sent), reason: sent ? "sent" : "email_failed" };
  } catch (e) {
    console.error("signup invoice email failed:", e.message);
    return { emailed: false, reason: e.message };
  }
}

function buildSignupLineItems(customer, period, options = {}) {
  return buildSubscriptionLineItems(customer, period, {
    includePackage: options.includePackage !== false,
    includeOneTimeDstvFee: options.includeOneTimeDstvFee === true,
    packageDiscountPercent: options.packageDiscountPercent || 0,
    appliesToDecoder: options.appliesToDecoder === true,
  });
}

/**
 * One-off decoder invoice (trial signups, or advance payment that covered
 * Internet only on a DSTV package). Recurring must not carry the decoder line.
 */
async function createDstvDecoderFeeInvoice(customer, zohoContact, options = {}) {
  const decoderLine = buildDstvDecoderFeeLineItem(customer, {
    name: "Decoder charge",
  });
  if (!decoderLine) {
    return { created: false, reason: "no_decoder_fee", invoiceId: null };
  }

  const invoiceNumber = await buildZohoInvoiceNumber({
    customerId: customer.id,
    customerNumber: customer.customerNumber,
    buildingCode: customer.buildingCode,
  });

  const notes =
    options.notes ||
    [
      "One-time DSTV decoder charge",
      "Issued separately because advance payment covered Internet/package only",
      Number(decoderLine.quantity || 1) > 1
        ? `Decoder (from plan): KES ${Math.round(Number(decoderLine.rate) || 0)} × ${decoderLine.quantity} = KES ${Math.round(Number(decoderLine.rate || 0) * Number(decoderLine.quantity || 1))}`
        : `Decoder (from plan): KES ${Math.round(Number(decoderLine.rate) || 0)}`,
    ].join("\n");

  const invoice = await createInvoice_JS({
    customer_id: zohoContact.contact_id,
    items: [decoderLine],
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
    reference_number: customer.customerNumber,
    invoice_number: invoiceNumber,
    due_date: computeInvoiceDueDate(customer),
    ...resolveZohoPaymentTerms(customer),
    customer,
    notes,
  });

  if (!invoice?.invoice_id) {
    throw new Error("Zoho DSTV decoder fee invoice creation failed");
  }

  const tracking = await customerStore.getCustomerById(customer.id);
  const emailResult = await emailSignupInvoiceOnce(
    invoice,
    customer,
    tracking,
    options
  );

  return {
    created: true,
    invoiceId: String(invoice.invoice_id),
    invoiceNumber: invoice.invoice_number || null,
    total: Number(
      invoice.total ||
        Number(decoderLine.rate || 0) * Number(decoderLine.quantity || 1)
    ),
    emailed: emailResult.emailed,
    emailReason: emailResult.reason,
    decoderOnly: true,
  };
}

/**
 * Package-only signup invoice when advance payment covered decoder only
 * (Internet/package still outstanding on a DSTV plan).
 */
async function createOutstandingPackageInvoice(customer, zohoContact, options = {}) {
  const {
    getSignupCampaignDiscount,
  } = require("./referralRewardService");
  const campaignDiscount = await getSignupCampaignDiscount(customer.id);
  const packageDiscountPercent = Number(
    campaignDiscount?.discountPercent || 0
  );

  const period = computeBillingPeriod({
    paymentFrequency: customer.paymentFrequency,
    customPeriodDays: customer.customPeriodDays,
  });
  const lineItems = buildSignupLineItems(customer, period, {
    includePackage: true,
    includeOneTimeDstvFee: false,
    packageDiscountPercent,
    appliesToDecoder: false,
  });
  if (!lineItems.length) {
    return { created: false, reason: "no_package_line", invoiceId: null };
  }

  const packagePrice = Number(customer.packagePrice || 0);
  const discounted =
    packageDiscountPercent > 0
      ? Math.round(packagePrice * (1 - packageDiscountPercent / 100) * 100) /
        100
      : packagePrice;
  const invoiceNumber = await buildZohoInvoiceNumber({
    customerId: customer.id,
    customerNumber: customer.customerNumber,
    buildingCode: customer.buildingCode,
  });

  const notes =
    options.notes ||
    [
      "Internet / package charge",
      "Issued separately because advance payment covered DSTV decoder only",
      `Package (from plan): KES ${Math.round(packagePrice)}`,
      packageDiscountPercent > 0
        ? `Campaign: ${packageDiscountPercent}% off package → KES ${Math.round(discounted)}`
        : null,
    ]
      .filter(Boolean)
      .join("\n");

  const invoice = await createInvoice_JS({
    customer_id: zohoContact.contact_id,
    items: lineItems,
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
    reference_number: customer.customerNumber,
    invoice_number: invoiceNumber,
    due_date: computeInvoiceDueDate(customer),
    ...resolveZohoPaymentTerms(customer),
    customer,
    notes,
  });

  if (!invoice?.invoice_id) {
    throw new Error("Zoho outstanding package invoice creation failed");
  }

  const tracking = await customerStore.getCustomerById(customer.id);
  const emailResult = await emailSignupInvoiceOnce(
    invoice,
    customer,
    tracking,
    { ...options, forceEmail: options.forceEmail === true }
  );

  return {
    created: true,
    invoiceId: String(invoice.invoice_id),
    invoiceNumber: invoice.invoice_number || null,
    total: Number(invoice.total || discounted),
    emailed: emailResult.emailed,
    emailReason: emailResult.reason,
    packageOnly: true,
    packageDiscountPercent,
  };
}

/**
 * Balance invoice when advance payment amount is short of the covered package total
 * (any package — Internet-only or DSTV).
 */
async function createOutstandingBalanceInvoice(
  customer,
  zohoContact,
  { amount, notes, forceEmail = true } = {}
) {
  const balance = Math.round(Number(amount) || 0);
  if (!(balance > 0)) {
    return { created: false, reason: "no_balance", invoiceId: null };
  }

  const invoiceNumber = await buildZohoInvoiceNumber({
    customerId: customer.id,
    customerNumber: customer.customerNumber,
    buildingCode: customer.buildingCode,
  });

  const packageLabel = String(
    customer.productName || customer.packageName || "Package"
  ).trim();

  const invoice = await createInvoice_JS({
    customer_id: zohoContact.contact_id,
    items: [
      {
        name: `Balance — ${packageLabel}`.slice(0, 100),
        rate: balance,
        quantity: 1,
        description:
          "Outstanding balance after advance payment (amount short of package total)",
      },
    ],
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
    reference_number: customer.customerNumber,
    invoice_number: invoiceNumber,
    due_date: computeInvoiceDueDate(customer),
    ...resolveZohoPaymentTerms(customer),
    customer,
    notes:
      notes ||
      [
        "Outstanding signup balance",
        `Package (from plan): KES ${Math.round(Number(customer.packagePrice || 0))}`,
        `Balance due: KES ${balance}`,
      ].join("\n"),
  });

  if (!invoice?.invoice_id) {
    throw new Error("Zoho outstanding balance invoice creation failed");
  }

  const tracking = await customerStore.getCustomerById(customer.id);
  const emailResult = await emailSignupInvoiceOnce(
    invoice,
    customer,
    tracking,
    { forceEmail, skipEmail: false }
  );

  return {
    created: true,
    invoiceId: String(invoice.invoice_id),
    invoiceNumber: invoice.invoice_number || null,
    total: Number(invoice.total || balance),
    emailed: emailResult.emailed,
    emailReason: emailResult.reason,
    balanceOnly: true,
  };
}

/**
 * Create (or reuse) the first subscription invoice and email it once to the customer.
 * C2B: invoice on customer contact. B2B: invoice on agency contact with customer line.
 *
 * options.forceEmail — email even when ZOHO_SIGNUP_INVOICE_EMAIL_ENABLED is off
 * options.skipEmail — create/reuse invoice but do not email (e.g. already paid)
 * options.disregardExistingInvoices — never reuse; always create a new signup invoice
 */
async function createSignupInvoice(customer, zohoContact, options = {}) {
  const {
    expectedSignupInvoiceTotal,
    resolveAdvancePaymentCoverage,
    buildAdvancePaymentInvoiceNotes,
    shouldIncludeDstvOneTimeFee,
    discountedPackageAmount,
  } = require("../utils/zohoInvoiceLineItems");
  const campaignStore = require("./campaignStore");
  const {
    getSignupCampaignDiscount,
  } = require("./referralRewardService");

  const campaignDiscount = await getSignupCampaignDiscount(customer.id);
  const packageDiscountPercent = Number(
    options.packageDiscountPercent != null
      ? options.packageDiscountPercent
      : campaignDiscount?.discountPercent || 0
  );
  const appliesToDecoder =
    options.appliesToDecoder === true ||
    campaignDiscount?.appliesToDecoder === true;

  const coverage = resolveAdvancePaymentCoverage(customer, options);
  if (options.paymentAlreadyMade === true) {
    if (!coverage.includePackage && !coverage.includeDecoder) {
      return {
        created: false,
        reason: "payment_coverage_required",
        invoiceId: null,
        invoiceNumber: null,
        emailed: false,
      };
    }
  }

  const expectedTotal = expectedSignupInvoiceTotal(customer, {
    includePackage: coverage.includePackage,
    includeOneTimeDstvFee: coverage.includeDecoder,
    paymentAlreadyMade: options.paymentAlreadyMade === true,
    paymentCoversInternet: coverage.includePackage,
    paymentCoversDecoder: coverage.includeDecoder,
    packageDiscountPercent,
    appliesToDecoder,
  });

  if (!(expectedTotal > 0)) {
    // Decoder-only is allowed when DSTV; otherwise need a package price.
    if (
      !(
        coverage.includeDecoder &&
        shouldIncludeDstvOneTimeFee(customer) &&
        !coverage.includePackage
      )
    ) {
      return {
        created: false,
        reason: "no_package_price",
        invoiceId: null,
        invoiceNumber: null,
        emailed: false,
      };
    }
  }

  const period = computeBillingPeriod({
    paymentFrequency: customer.paymentFrequency,
    customPeriodDays: customer.customPeriodDays,
  });

  const tracking = await customerStore.getCustomerById(customer.id);
  if (options.disregardExistingInvoices !== true) {
    const existing = await findSignupInvoiceForCustomer(
      zohoContact.contact_id,
      customer
    );
    if (existing?.invoice_id) {
      const existingTotal = Number(existing.total);
      // Never re-email / reuse a signup invoice that does not match the current
      // package (+ decoder coverage). That is how customers got KES 5,900 while on a
      // KES 9,250 DSTV plan.
      if (
        Number.isFinite(existingTotal) &&
        expectedTotal > 0 &&
        Math.abs(existingTotal - expectedTotal) > 1
      ) {
        const err = new Error(
          `Existing signup invoice ${
            existing.invoice_number || existing.invoice_id
          } totals KES ${existingTotal.toLocaleString()} but the current package requires KES ${expectedTotal.toLocaleString()} (package + one-time decoder when DSTV). Void or credit the wrong invoice in Zoho, then use Upgrade Package (or create a new signup invoice with disregardExistingInvoices).`
        );
        err.code = "SIGNUP_INVOICE_AMOUNT_MISMATCH";
        err.existingInvoiceId = String(existing.invoice_id);
        err.existingInvoiceNumber = existing.invoice_number || null;
        err.existingTotal = existingTotal;
        err.expectedTotal = expectedTotal;
        throw err;
      }

      const emailResult = await emailSignupInvoiceOnce(
        existing,
        customer,
        tracking,
        options
      );
      await customerStore.recordSignupInvoiceDelivery(
        customer.id,
        existing.invoice_id,
        { emailed: emailResult.emailed }
      );
      return {
        created: false,
        reused: true,
        invoiceId: String(existing.invoice_id),
        invoiceNumber: existing.invoice_number || null,
        invoiceDate: existing.date
          ? String(existing.date).slice(0, 10)
          : null,
        dueDate: existing.due_date
          ? String(existing.due_date).slice(0, 10)
          : existing.date
            ? computeInvoiceDueDate(customer, existing.date)
            : null,
        total: Number(existing.total || expectedTotal),
        period,
        emailed: emailResult.emailed,
        emailReason: emailResult.reason,
        coverage,
        expectedTotal,
        packageDiscountPercent,
      };
    }
  }

  const referenceNumber = customer.customerNumber;
  const invoiceNumber = await buildZohoInvoiceNumber({
    customerId: customer.id,
    customerNumber: customer.customerNumber,
    buildingCode: customer.buildingCode,
  });

  const lineItems = buildSignupLineItems(customer, period, {
    includePackage: coverage.includePackage,
    includeOneTimeDstvFee: coverage.includeDecoder,
    packageDiscountPercent,
    appliesToDecoder,
  });
  if (!lineItems.length) {
    return {
      created: false,
      reason: "no_line_items",
      invoiceId: null,
      invoiceNumber: null,
      emailed: false,
    };
  }

  const packageListPrice = Number(customer.packagePrice || 0);
  const packageDiscountAmount =
    packageDiscountPercent > 0 && coverage.includePackage
      ? Math.round(
          (packageListPrice -
            discountedPackageAmount(packageListPrice, packageDiscountPercent)) *
            100
        ) / 100
      : 0;

  let notes = options.notes || null;
  if (options.paymentAlreadyMade === true && !notes) {
    notes = buildAdvancePaymentInvoiceNotes({
      customer,
      coverage,
      paymentReference: options.paymentReference || null,
      paymentMethod: options.paymentMethod || null,
      paymentAmount: options.paymentAmount,
      expectedAmount: expectedTotal,
    });
  }
  if (packageDiscountPercent > 0) {
    const campaignNote = [
      `Campaign: ${packageDiscountPercent}% off package (first month only)`,
      `Package list price: KES ${Math.round(packageListPrice)}`,
      `Package after discount: KES ${Math.round(
        discountedPackageAmount(packageListPrice, packageDiscountPercent)
      )}`,
      "Recurring subscription remains at full package price",
    ].join("\n");
    notes = notes ? `${notes}\n${campaignNote}` : campaignNote;
  }

  const invoice = await createInvoice_JS({
    customer_id: zohoContact.contact_id,
    items: lineItems,
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
    reference_number: referenceNumber,
    invoice_number: invoiceNumber,
    due_date: computeInvoiceDueDate(customer),
    ...resolveZohoPaymentTerms(customer),
    customer,
    notes,
  });

  if (!invoice?.invoice_id) {
    throw new Error("Zoho signup invoice creation failed");
  }

  if (packageDiscountPercent > 0 && campaignDiscount?.campaignId) {
    try {
      await campaignStore.recordCampaignApplication({
        campaignId: campaignDiscount.campaignId,
        customerId: customer.id,
        discountPercent: packageDiscountPercent,
        packageListPrice,
        packageDiscountAmount,
        signupInvoiceId: String(invoice.invoice_id),
        signupInvoiceNumber: invoice.invoice_number || invoiceNumber,
      });
    } catch (e) {
      console.warn("campaign application persist failed:", e.message);
    }
  } else if (packageDiscountPercent > 0 && campaignDiscount?.campaign?.id) {
    try {
      await campaignStore.recordCampaignApplication({
        campaignId: campaignDiscount.campaign.id,
        customerId: customer.id,
        discountPercent: packageDiscountPercent,
        packageListPrice,
        packageDiscountAmount,
        signupInvoiceId: String(invoice.invoice_id),
        signupInvoiceNumber: invoice.invoice_number || invoiceNumber,
      });
    } catch (e) {
      console.warn("campaign application persist failed:", e.message);
    }
  }

  const emailResult = await emailSignupInvoiceOnce(
    invoice,
    customer,
    tracking,
    options
  );
  await customerStore.recordSignupInvoiceDelivery(
    customer.id,
    invoice.invoice_id,
    { emailed: emailResult.emailed }
  );

  const invoiceDate = invoice.date
    ? String(invoice.date).slice(0, 10)
    : null;
  const dueDate = invoice.due_date
    ? String(invoice.due_date).slice(0, 10)
    : computeInvoiceDueDate(customer, invoiceDate || undefined);

  return {
    created: true,
    reused: false,
    invoiceId: String(invoice.invoice_id),
    invoiceNumber: invoice.invoice_number || invoiceNumber,
    invoiceDate,
    dueDate,
    total: Number(invoice.total != null ? invoice.total : expectedTotal),
    period,
    emailed: emailResult.emailed,
    emailReason: emailResult.reason,
    coverage,
    expectedTotal,
    packageDiscountPercent,
    packageDiscountAmount,
    paymentMatch:
      options.paymentAmount != null &&
      Number.isFinite(Number(options.paymentAmount))
        ? Math.abs(Number(options.paymentAmount) - expectedTotal) <= 1
        : null,
  };
}

/**
 * Link customer in Zoho Books and issue the first subscription invoice.
 * When the Zoho contact already exists (matched by customer number / email /
 * phone / name), only link+update — do not auto-create signup or recurring
 * invoices (unless forceBilling). Use edit-customer options (or retry with
 * forceBilling) for those.
 * options.skipSignupInvoice — existing-customer import: no signup invoice and
 * no customer email. A recurring profile is always created from
 * options.serviceDueDate (7 days before that due, never starting today).
 *
 * options.paymentAlreadyMade + paymentMethod — create signup invoice and
 * reconcile / mark paid based on channel:
 *   - mpesa (+ mpesaCode): find Zoho payment by REFERENCE# / apply M-Pesa
 *   - paystack (+ paystackReference): find Zoho payment and attach
 *   - bank (+ optional bankReference): create invoice if needed, mark paid
 * options.forceEmail — email the signup invoice to the customer.
 */
async function onboardNewCustomerBilling(customerId, options = {}) {
  const forceBilling = options.forceBilling === true;
  const paymentAlreadyMade = options.paymentAlreadyMade === true;
  const paymentMethod = String(options.paymentMethod || "")
    .trim()
    .toLowerCase();
  const mpesaCode = options.mpesaCode
    ? String(options.mpesaCode).trim().toUpperCase()
    : "";
  const paystackReference = options.paystackReference
    ? String(options.paystackReference).trim()
    : "";
  const bankReference = options.bankReference
    ? String(options.bankReference).trim()
    : "";
  const paymentCoversInternet = options.paymentCoversInternet;
  const paymentCoversDecoder = options.paymentCoversDecoder;
  const forceEmail = options.forceEmail === true && !paymentAlreadyMade;
  const skipEmail = options.skipEmail === true || paymentAlreadyMade;

  const ctx = await customerStore.getCustomerContext(customerId);
  if (!ctx) {
    return { ok: false, error: "Customer not found" };
  }

  // B2B managed houses bill through the agency Zoho contact.
  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    if (!ctx.agency_id) {
      return {
        ok: false,
        error: "B2B customer has no agency linked",
        invoice: null,
        recurring: null,
      };
    }
    try {
      const {
        syncAgencyBillingAfterManagedHouseAdded,
      } = require("./agencyZohoBilling");
      return await syncAgencyBillingAfterManagedHouseAdded(
        ctx.agency_id,
        customerId,
        { skipSignupInvoice: options.skipSignupInvoice === true }
      );
    } catch (e) {
      try {
        await customerStore.updateCustomerZohoBillingStatus(
          customerId,
          "failed",
          e.message || "Agency Zoho billing failed"
        );
      } catch (persistErr) {
        console.error("zoho billing status persist failed:", persistErr.message);
      }
      return {
        ok: false,
        error: e.message || "Agency Zoho billing failed",
        invoice: null,
        recurring: null,
      };
    }
  }

  const customer = mapContextToCustomer(ctx, null);
  const hasTrial = Boolean(ctx.trial_period_enabled) && !paymentAlreadyMade;
  const trialEndsAt =
    ctx.trial_ends_at ||
    (hasTrial ? computeTrialEndDate() : null);

  const {
    resolveAdvancePaymentCoverage,
    shouldIncludeDstvOneTimeFee,
  } = require("../utils/zohoInvoiceLineItems");
  const coverage = resolveAdvancePaymentCoverage(customer, {
    paymentAlreadyMade,
    paymentCoversInternet,
    paymentCoversDecoder,
  });

  if (paymentAlreadyMade) {
    if (!coverage.includePackage && !coverage.includeDecoder) {
      return {
        ok: false,
        error:
          "Select what the payment covers (Internet/package, and DSTV decoder when applicable)",
        invoice: null,
        recurring: null,
      };
    }
    if (
      !shouldIncludeDstvOneTimeFee(customer) &&
      !coverage.includePackage
    ) {
      return {
        ok: false,
        error: "Select Internet/package — this plan has no DSTV decoder fee",
        invoice: null,
        recurring: null,
      };
    }
  }

  try {
    const thoroughMatch = options.thoroughMatch === true;
    const replaceFormerTenant =
      thoroughMatch ? false : options.replaceFormerTenant !== false;
    const skipSignupInvoice = options.skipSignupInvoice === true;
    let zohoContact = await ensureZohoContactForCustomer(
      {
        ...customer,
        customerType: ctx.customer_type,
        agencyId: ctx.agency_id,
        createdAt: ctx.created_at,
      },
      { replaceFormerTenant, thoroughMatch }
    );
    if (!zohoContact?.contact_id) {
      throw new Error("Zoho contact could not be linked");
    }
    const contactCreated = zohoContact._wasCreated === true;
    const retiredFormer = Boolean(zohoContact._retiredFormerTenant);

    const { updateZohoContactDetails } = require("./customerZohoSync");
    zohoContact = await updateZohoContactDetails(
      { ...customer, customerType: ctx.customer_type, agencyId: ctx.agency_id },
      zohoContact
    );

    let invoice;
    let outstandingInvoice = null;
    let recurring = null;
    let lookedUpPaymentAmount = null;
    const paymentReference =
      paymentMethod === "mpesa"
        ? mpesaCode
        : paymentMethod === "paystack"
          ? paystackReference
          : bankReference || null;

    // Prefer knowing the Zoho payment amount before creating the invoice so
    // reconciliation MATCH/MISMATCH can be written onto the invoice notes.
    if (
      paymentAlreadyMade &&
      (paymentMethod === "mpesa" || paymentMethod === "paystack") &&
      paymentReference
    ) {
      try {
        const { findCustomerPaymentByReference_JS, getCustomerPayment_JS } =
          require("../controllers/zoho.controller");
        const listed = await findCustomerPaymentByReference_JS(paymentReference);
        if (listed?.payment_id) {
          const full =
            (await getCustomerPayment_JS(listed.payment_id)) || listed;
          const amt = Number(full.amount);
          if (Number.isFinite(amt) && amt > 0) {
            lookedUpPaymentAmount = amt;
          }
        }
      } catch (e) {
        console.warn(
          "Advance payment amount lookup failed:",
          e.message || e
        );
      }
    }

    // Advance payment / forced billing override the "existing contact → skip" rule.
    // Also bill when we retired a former tenant and created a fresh Zoho customer.
    const shouldBill =
      !skipSignupInvoice &&
      (contactCreated || forceBilling || paymentAlreadyMade || retiredFormer);

    // Existing-customer import: never issue or email an onboarding invoice.
    // Always create or replace the Zoho Books recurring profile from the due
    // date they entered, including when the Zoho contact already existed.
    // The profile starts 7 days before that due. If that day is today or
    // earlier, the following cycle is used so Zoho does not email an invoice now.
    if (skipSignupInvoice) {
      invoice = {
        created: false,
        skipped: true,
        reason: "existing_customer",
        invoiceId: null,
        invoiceNumber: null,
        emailed: false,
      };
      const initialDue =
        options.serviceDueDate || computeInvoiceDueDate(customer);
      const scheduled = resolveFutureRecurringStartFromDue({
        dueDate: initialDue,
        paymentFrequency: customer.paymentFrequency,
        customPeriodDays: customer.customPeriodDays,
      });
      if (!scheduled?.startDate) {
        recurring = {
          created: false,
          updated: false,
          error: "Could not schedule the next recurring invoice from the due date",
          serviceDueDate: initialDue,
        };
      } else {
        try {
          recurring = await ensureRecurringSubscription(customer, zohoContact, {
            startDate: scheduled.startDate,
            recreateFromDueDate: true,
          });
          if (recurring && typeof recurring === "object") {
            recurring.serviceDueDate = initialDue;
            recurring.nextCycleDue = scheduled.dueDate;
            recurring.startDate = recurring.startDate || scheduled.startDate;
            recurring.emailed = false;
          }
        } catch (e) {
          console.error("existing-customer recurring setup failed:", e.message);
          recurring = {
            created: false,
            updated: false,
            error: e.message || "recurring_setup_failed",
            serviceDueDate: initialDue,
            nextCycleDue: scheduled.dueDate,
            startDate: scheduled.startDate,
          };
        }
      }
    } else if (!shouldBill) {
      invoice = {
        created: false,
        skipped: true,
        reason: "existing_zoho_contact",
        invoiceId: null,
        invoiceNumber: null,
        emailed: false,
      };
      recurring = {
        created: false,
        skipped: true,
        reason: "existing_zoho_contact",
      };
    } else if (hasTrial) {
      invoice = {
        created: false,
        skipped: true,
        reason: "trial_period",
        trialEndsAt,
        invoiceId: null,
        invoiceNumber: null,
        emailed: false,
      };
      // Decoder is one-time — bill it now on a separate invoice when the package
      // is DSTV. Do not put it on the recurring profile (would repeat monthly).
      try {
        const decoderInvoice = await createDstvDecoderFeeInvoice(
          customer,
          zohoContact,
          { forceEmail, skipEmail }
        );
        if (decoderInvoice?.created) {
          invoice = {
            ...invoice,
            skipped: false,
            created: true,
            decoderOnly: true,
            invoiceId: decoderInvoice.invoiceId,
            invoiceNumber: decoderInvoice.invoiceNumber,
            total: decoderInvoice.total,
            emailed: decoderInvoice.emailed,
            emailReason: decoderInvoice.emailReason,
          };
        }
      } catch (e) {
        console.error("trial DSTV decoder invoice failed:", e.message);
        throw e;
      }
      try {
        recurring = await ensureRecurringSubscription(customer, zohoContact, {
          startDate: trialEndsAt,
        });
      } catch (e) {
        console.error("trial recurring invoice setup failed:", e.message);
        throw e;
      }
    } else {
      invoice = await createSignupInvoice(customer, zohoContact, {
        forceEmail,
        skipEmail,
        disregardExistingInvoices:
          retiredFormer === true || paymentAlreadyMade === true,
        paymentAlreadyMade,
        paymentMethod: paymentAlreadyMade ? paymentMethod : undefined,
        paymentReference: paymentAlreadyMade ? paymentReference : undefined,
        paymentAmount: lookedUpPaymentAmount,
        paymentCoversInternet: coverage.includePackage,
        paymentCoversDecoder: coverage.includeDecoder,
      });

      if (paymentAlreadyMade && invoice.invoiceId) {
        if (paymentMethod === "paystack") {
          invoice = await applyAdvancePaystackToSignupInvoice({
            customer,
            zohoContact,
            invoice,
            paystackReference,
          });
        } else if (paymentMethod === "bank") {
          invoice = await applyAdvanceBankToSignupInvoice({
            customer,
            zohoContact,
            invoice,
            bankReference,
          });
        } else if (mpesaCode) {
          // Default / explicit M-Pesa
          invoice = await applyAdvanceMpesaToSignupInvoice({
            customer,
            zohoContact,
            invoice,
            mpesaCode,
          });
        }

        // Enrich response with reconciliation vs package amounts.
        if (invoice && typeof invoice === "object") {
          invoice.coverage = coverage;
          invoice.expectedTotal = invoice.expectedTotal;
          if (
            lookedUpPaymentAmount != null ||
            invoice.payment_amount != null ||
            invoice.total != null
          ) {
            const paidAmt = Number(
              lookedUpPaymentAmount != null
                ? lookedUpPaymentAmount
                : invoice.payment_amount != null
                  ? invoice.payment_amount
                  : invoice.total
            );
            const expected = Number(invoice.expectedTotal || invoice.total || 0);
            invoice.paymentAmount = paidAmt;
            invoice.paymentMatch =
              Number.isFinite(paidAmt) && expected > 0
                ? Math.abs(paidAmt - expected) <= 1
                : invoice.paymentMatch;
          }
        }

        // Unpaid first-invoice components → separate unpaid invoices (all packages).
        // 1) DSTV internet-only → outstanding decoder
        // 2) DSTV decoder-only → outstanding package
        // 3) Payment amount short of covered total → outstanding balance (any package)
        if (coverage.hasDstv && coverage.includePackage && !coverage.includeDecoder) {
          try {
            outstandingInvoice = await createDstvDecoderFeeInvoice(
              customer,
              zohoContact,
              {
                forceEmail: true,
                skipEmail: false,
                notes: [
                  "One-time DSTV decoder charge",
                  "Separate invoice — advance payment covered Internet/package only",
                  `Decoder (from plan): KES ${Math.round(
                    Number(customer.decoderFeeAmount || customer.decoder_fee_amount || 2900)
                  )}${
                    Number(customer.extraDecoderCount || customer.extra_decoder_count || 0) > 0
                      ? ` × ${Number(customer.extraDecoderCount || customer.extra_decoder_count || 0) + 1} decoders`
                      : ""
                  }`,
                ].join("\n"),
              }
            );
          } catch (e) {
            console.error(
              "outstanding decoder invoice after internet-only advance payment failed:",
              e.message
            );
            outstandingInvoice = {
              created: false,
              error: e.message || "decoder_invoice_failed",
              decoderOnly: true,
            };
          }
        } else if (
          coverage.hasDstv &&
          !coverage.includePackage &&
          coverage.includeDecoder
        ) {
          try {
            outstandingInvoice = await createOutstandingPackageInvoice(
              customer,
              zohoContact,
              {
                forceEmail: true,
                skipEmail: false,
              }
            );
          } catch (e) {
            console.error(
              "outstanding package invoice after decoder-only advance payment failed:",
              e.message
            );
            outstandingInvoice = {
              created: false,
              error: e.message || "package_invoice_failed",
              packageOnly: true,
            };
          }
        } else {
          const paidAmt = Number(
            lookedUpPaymentAmount != null
              ? lookedUpPaymentAmount
              : invoice.paymentAmount != null
                ? invoice.paymentAmount
                : invoice.payment_amount != null
                  ? invoice.payment_amount
                  : NaN
          );
          const expected = Number(invoice.expectedTotal || invoice.total || 0);
          const shortfall =
            Number.isFinite(paidAmt) && expected > 0
              ? Math.round(expected - paidAmt)
              : 0;
          if (shortfall > 1) {
            try {
              outstandingInvoice = await createOutstandingBalanceInvoice(
                customer,
                zohoContact,
                {
                  amount: shortfall,
                  forceEmail: true,
                  notes: [
                    "Outstanding signup balance",
                    `Expected (from plan coverage): KES ${Math.round(expected)}`,
                    `Payment received: KES ${Math.round(paidAmt)}`,
                    `Balance due: KES ${shortfall}`,
                  ].join("\n"),
                }
              );
            } catch (e) {
              console.error(
                "outstanding balance invoice after short advance payment failed:",
                e.message
              );
              outstandingInvoice = {
                created: false,
                error: e.message || "balance_invoice_failed",
                balanceOnly: true,
              };
            }
          }
        }
      }

      // Always create/ensure recurring profile after signup invoice
      // (both advance-paid and unpaid → invoice emailed paths).
      // Unpaid: first invoice due = Net 7/30. Next service due = signup +
      // payment frequency. Recurring starts 7 days before that next due
      // (e.g. created 14 Aug monthly → due 14 Sep → invoice 7 Sep).
      // Already paid for the package: the paid period starts on the payment
      // date, and the next due is that date plus the selected frequency.
      const paidThrough =
        paymentAlreadyMade && coverage.includePackage && options.paymentDate
          ? String(options.paymentDate).slice(0, 10)
          : null;
      const initialDue =
        options.serviceDueDate ||
        computeInvoiceDueDate(customer);
      const signupAnchor =
        paidThrough ||
        invoice?.period?.startDate ||
        invoice?.invoiceDate ||
        new Date();
      const recurringWindow = computeSignupRecurringWindow({
        signupDate: signupAnchor,
        paymentFrequency: customer.paymentFrequency,
        customPeriodDays: customer.customPeriodDays,
      });
      const nextCycleDue = recurringWindow.nextCycleDue;
      const recurringStart =
        recurringWindow.startDate || invoice.period?.endDate;
      try {
        recurring = await ensureRecurringSubscription(customer, zohoContact, {
          startDate: recurringStart,
        });
        if (recurring && typeof recurring === "object") {
          recurring.serviceDueDate = initialDue;
          recurring.nextCycleDue = nextCycleDue;
          recurring.startDate = recurringStart;
        }
      } catch (e) {
        console.error("recurring invoice setup failed:", e.message);
        recurring = {
          created: false,
          updated: false,
          error: e.message || "recurring_setup_failed",
          serviceDueDate: initialDue,
          nextCycleDue,
          startDate: recurringStart,
        };
      }
    }
    invalidateCustomerZoho(customerId);

    // Keep referral attribution tied to the signup invoice; qualify when paid.
    if (invoice?.invoiceId && !hasTrial) {
      try {
        const campaignStore = require("./campaignStore");
        const attribution = await campaignStore.getAttributionForReferee(
          customerId
        );
        if (attribution?.id) {
          await require("../config/db").query(
            `UPDATE referral_attributions
             SET signup_invoice_id = COALESCE(signup_invoice_id, ?)
             WHERE id = ?`,
            [String(invoice.invoiceId), Number(attribution.id)]
          );
        }
        await campaignStore.updateApplicationInvoice(
          customerId,
          String(invoice.invoiceId),
          invoice.invoiceNumber || null
        );
      } catch (e) {
        console.warn("campaign signup invoice link failed:", e.message);
      }
    }

    if (invoice?.paid && invoice?.invoiceId && !hasTrial) {
      try {
        const { onRefereeSignupPaid } = require("./referralRewardService");
        await onRefereeSignupPaid({
          customerId,
          invoiceId: invoice.invoiceId,
          source: "onboarding_advance_payment",
        });
      } catch (e) {
        console.warn("referral reward on onboard payment failed:", e.message);
      }
    }

    try {
      const invoices = await getInvoices_JS({
        customer_id: zohoContact.contact_id,
        per_page: 50,
        page: 1,
      });
      const recurringList = await getRecurringInvoices_JS({
        customer_id: zohoContact.contact_id,
        per_page: 50,
      });
      await integrationSnapshot.saveZohoBillingSnapshot(customerId, {
        contact: zohoContact,
        invoices: invoices || [],
        payments: [],
        recurring: recurringList || [],
      });
    } catch (e) {
      console.warn("billing onboarding snapshot failed:", e.message);
    }

    const linkedExisting =
      skipSignupInvoice ||
      (!contactCreated && invoice?.reason === "existing_zoho_contact");

    try {
      await logActivity({
        eventType: linkedExisting
          ? "zoho_customer_linked"
          : hasTrial
            ? "zoho_trial_started"
            : invoice.paid
              ? "zoho_invoice_updated"
              : invoice.created
                ? "zoho_invoice_created"
                : "zoho_customer_linked",
        title: skipSignupInvoice
          ? "Existing customer added (no email or onboarding invoice)"
          : linkedExisting
            ? "Existing Zoho contact linked"
            : hasTrial
            ? "Trial period started"
            : invoice.paid
              ? "Signup invoice marked paid"
              : invoice.created
                ? "Signup invoice created"
                : invoice.reused
                  ? "Signup invoice already open"
                  : "Customer linked in Zoho",
        message: skipSignupInvoice
          ? `${customer.customerNumber}: ${
              contactCreated
                ? "Zoho contact created"
                : "linked existing Zoho contact"
            } — no email, no onboarding invoice${
              recurring?.created || recurring?.updated
                ? ` — recurring starts ${recurring.startDate || "next cycle"}${
                    recurring.serviceDueDate
                      ? ` (due ${String(recurring.serviceDueDate).slice(0, 10)})`
                      : ""
                  }`
                : ` — recurring not created${
                    recurring?.error || recurring?.reason
                      ? `: ${recurring.error || recurring.reason}`
                      : ""
                  }`
            }`
          : linkedExisting
            ? `${customer.customerNumber}: linked existing Zoho contact — signup/recurring skipped (use edit to bill)`
            : hasTrial
            ? `${customer.customerNumber}: 30-day trial — first invoice scheduled ${trialEndsAt}`
            : invoice.paid
              ? `${customer.customerNumber}: ${invoice.invoiceNumber || invoice.invoiceId} paid (${
                  paymentMethod === "paystack"
                    ? `Paystack ${paystackReference || invoice.paymentReference || ""}`
                    : paymentMethod === "bank"
                      ? `Bank transfer${bankReference || invoice.paymentReference ? ` ${bankReference || invoice.paymentReference}` : ""}`
                      : `M-Pesa ${mpesaCode}`
                })${
                  invoice.receiptEmailed || invoice.emailed
                    ? " — receipt emailed"
                    : ""
                }`
              : invoice.invoiceNumber
                ? `${customer.customerNumber}: ${invoice.invoiceNumber}${
                    invoice.emailed ? " — emailed to customer" : ""
                  }`
                : `${customer.customerNumber} linked in Zoho Books`,
        source: "zoho",
        status: invoice.paymentError ||
          (skipSignupInvoice && !(recurring?.created || recurring?.updated))
          ? "failed"
          : invoice.emailed || invoice.receiptEmailed
            ? "pending"
            : "success",
        customerRef: customer.customerNumber,
        amount: invoice.total ?? null,
        referenceId:
          mpesaCode ||
          paystackReference ||
          bankReference ||
          invoice.paymentReference ||
          invoice.invoiceId ||
          recurring?.recurringInvoiceId ||
          null,
      });
    } catch (e) {
      console.error("billing onboarding activity log failed:", e.message);
    }

    try {
      await customerStore.updateCustomerZohoBillingStatus(
        customerId,
        "completed",
        null
      );
    } catch (persistErr) {
      console.error("zoho billing status persist failed:", persistErr.message);
    }

    return {
      ok: true,
      linked: true,
      zohoContactId: zohoContact.contact_id,
      contactCreated,
      contactUpdated: !contactCreated,
      retiredFormer,
      billingSkipped: linkedExisting,
      invoice,
      outstandingInvoice,
      recurring,
      trial: hasTrial && !linkedExisting ? { enabled: true, endsAt: trialEndsAt } : null,
    };
  } catch (e) {
    const message = e.message || "Billing onboarding failed";
    try {
      await customerStore.updateCustomerZohoBillingStatus(
        customerId,
        "failed",
        message
      );
    } catch (persistErr) {
      console.error("zoho billing status persist failed:", persistErr.message);
    }
    return {
      ok: false,
      linked: false,
      zohoContactId: null,
      invoice: null,
      error: message,
    };
  }
}

async function applyAdvancePaystackToSignupInvoice({
  customer,
  zohoContact,
  invoice,
  paystackReference,
}) {
  const {
    findCustomerPaymentByReference_JS,
    getCustomerPayment_JS,
    updateCustomerPayment_JS,
  } = require("../controllers/zoho.controller");

  const contactId = zohoContact?.contact_id
    ? String(zohoContact.contact_id)
    : null;
  const ref = String(paystackReference || "").trim();
  if (!contactId || !invoice.invoiceId) {
    return {
      ...invoice,
      paid: false,
      paymentError: "missing_zoho_contact_or_invoice",
      paymentReference: ref,
    };
  }
  if (!ref) {
    return {
      ...invoice,
      paid: false,
      paymentError: "missing_paystack_reference",
      paymentReference: ref,
    };
  }

  let attached = null;
  try {
    const listed = await findCustomerPaymentByReference_JS(ref);
    if (!listed?.payment_id) {
      return {
        ...invoice,
        paid: false,
        paymentError: "paystack_payment_not_found_in_zoho",
        paymentReference: ref,
      };
    }
    const full = (await getCustomerPayment_JS(listed.payment_id)) || listed;
    attached = await attachZohoPaymentToSignupInvoice({
      customer,
      contactId,
      invoice,
      payment: full,
      reference: ref,
      channelLabel: "Paystack",
      updateCustomerPayment_JS,
    });
  } catch (e) {
    console.error(
      "Paystack Zoho payment lookup/attach failed:",
      e.response?.data || e.message
    );
    return {
      ...invoice,
      paid: false,
      paymentError:
        e.response?.data?.message || e.message || "paystack_attach_failed",
      paymentReference: ref,
    };
  }

  if (attached?.paid || attached?.paymentError === "payment_already_on_invoice") {
    const payAmount = Number(
      attached.payment_amount || attached.payment?.amount || invoice.total || 0
    );
    const receiptEmail = await emailAdvancePaymentReceipt({
      customer,
      invoice,
      payResult: {
        invoice_id: invoice.invoiceId,
        invoice_number: invoice.invoiceNumber,
        payment_amount: payAmount,
        zoho_payment_id: attached.zoho_payment_id,
      },
      paymentReference: ref,
      paymentChannel: "Paystack",
      payAmount,
    });

    try {
      await logActivity({
        eventType: "zoho_invoice_updated",
        title: "Paystack payment reconciled",
        message: `${customer.customerNumber}: attached Zoho payment REFERENCE# ${ref} to ${invoice.invoiceNumber || invoice.invoiceId}`,
        source: "zoho",
        status: "success",
        customerRef: customer.customerNumber,
        amount: payAmount,
        referenceId: ref,
      });
    } catch {
      /* ignore */
    }

    return {
      ...invoice,
      paid: true,
      paymentAttached: true,
      payment: attached.payment || null,
      zohoPaymentId: attached.zoho_payment_id,
      paymentReference: ref,
      paymentMethod: "paystack",
      emailed: receiptEmail.emailed,
      emailReason: receiptEmail.reason,
      receiptEmailed: receiptEmail.emailed,
    };
  }

  return {
    ...invoice,
    paid: false,
    paymentError: attached?.paymentError || "paystack_reconcile_failed",
    paymentReference: ref,
    paymentMethod: "paystack",
  };
}

async function applyAdvanceBankToSignupInvoice({
  customer,
  zohoContact,
  invoice,
  bankReference,
}) {
  const { markInvoiceAsPaid_JS } = require("../controllers/zoho.controller");

  const contactId = zohoContact?.contact_id
    ? String(zohoContact.contact_id)
    : null;
  const ref = String(bankReference || "").trim();
  if (!contactId || !invoice.invoiceId) {
    return {
      ...invoice,
      paid: false,
      paymentError: "missing_zoho_contact_or_invoice",
      paymentReference: ref || null,
    };
  }

  const payAmount = Number(invoice.total || customer.packagePrice || 0);
  if (!(payAmount > 0)) {
    return {
      ...invoice,
      paid: false,
      paymentError: "invalid_payment_amount",
      paymentReference: ref || null,
    };
  }

  const paymentMode =
    process.env.ZOHO_BANK_PAYMENT_MODE || "Bank Remittance";

  const payment = await markInvoiceAsPaid_JS({
    invoice_id: invoice.invoiceId,
    customer_id: contactId,
    amount: payAmount,
    amount_applied: payAmount,
    reference_number: ref || undefined,
    description: `Direct bank transfer on signup (${customer.customerNumber})${
      ref ? ` — ${ref}` : ""
    }`,
    payment_mode: paymentMode,
  });

  if (!payment?.payment_id) {
    return {
      ...invoice,
      paid: false,
      paymentError: "bank_mark_paid_failed",
      paymentReference: ref || null,
      paymentMethod: "bank",
    };
  }

  try {
    const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
    await integrationSnapshot.recordZohoPaymentSnapshot(customer.id, {
      invoiceId: invoice.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      paymentId: String(payment.payment_id),
      amount: payAmount,
      referenceId: ref || null,
      remainingBalance: 0,
    });
  } catch (e) {
    console.warn("Zoho payment snapshot after bank mark-paid failed:", e.message);
  }

  const receiptEmail = await emailAdvancePaymentReceipt({
    customer,
    invoice,
    payResult: {
      invoice_id: invoice.invoiceId,
      invoice_number: invoice.invoiceNumber,
      payment_amount: payAmount,
      zoho_payment_id: payment.payment_id,
    },
    paymentReference: ref || null,
    paymentChannel: "Direct Bank",
    payAmount,
  });

  try {
    await logActivity({
      eventType: "zoho_invoice_updated",
      title: "Bank transfer marked paid",
      message: `${customer.customerNumber}: ${invoice.invoiceNumber || invoice.invoiceId} marked paid (Bank Remittance${ref ? ` ${ref}` : ""})`,
      source: "zoho",
      status: "success",
      customerRef: customer.customerNumber,
      amount: payAmount,
      referenceId: ref || invoice.invoiceId,
    });
  } catch {
    /* ignore */
  }

  return {
    ...invoice,
    paid: true,
    payment,
    zohoPaymentId: payment.payment_id,
    paymentReference: ref || null,
    paymentMethod: "bank",
    emailed: receiptEmail.emailed,
    emailReason: receiptEmail.reason,
    receiptEmailed: receiptEmail.emailed,
  };
}

async function applyAdvanceMpesaToSignupInvoice({
  customer,
  zohoContact,
  invoice,
  mpesaCode,
}) {
  const {
    findCustomerPaymentByReference_JS,
    getCustomerPayment_JS,
    updateCustomerPayment_JS,
  } = require("../controllers/zoho.controller");
  const { applyZohoPaymentForMpesa } = require("../controllers/mpesa.controller");
  const { isMpesaPaymentAllocated } = require("./reconciliationStore");
  const transactionStore = require("./transactionStore");

  const contactId = zohoContact?.contact_id
    ? String(zohoContact.contact_id)
    : null;
  if (!contactId || !invoice.invoiceId) {
    return {
      ...invoice,
      paid: false,
      paymentError: "missing_zoho_contact_or_invoice",
      mpesaCode,
    };
  }

  // Prefer an existing Zoho Received Payment whose REFERENCE# matches the code.
  let attached = null;
  try {
    const listed = await findCustomerPaymentByReference_JS(mpesaCode);
    if (listed?.payment_id) {
      const full =
        (await getCustomerPayment_JS(listed.payment_id)) || listed;
      attached = await attachZohoPaymentToSignupInvoice({
        customer,
        contactId,
        invoice,
        payment: full,
        reference: mpesaCode,
        channelLabel: "M-Pesa",
        updateCustomerPayment_JS,
      });
    }
  } catch (e) {
    console.error(
      "Zoho payment lookup/attach by reference failed:",
      e.response?.data || e.message
    );
    attached = {
      paid: false,
      paymentError:
        e.response?.data?.message || e.message || "attach_failed",
    };
  }

  if (attached?.paid) {
    const payAmount = Number(
      attached.payment_amount || attached.payment?.amount || invoice.total || 0
    );
    const receiptEmail = await emailAdvancePaymentReceipt({
      customer,
      invoice,
      payResult: {
        invoice_id: invoice.invoiceId,
        invoice_number: invoice.invoiceNumber,
        payment_amount: payAmount,
        zoho_payment_id: attached.zoho_payment_id,
      },
      paymentReference: mpesaCode,
      paymentChannel: "M-Pesa",
      payAmount,
    });

    try {
      await logActivity({
        eventType: "zoho_invoice_updated",
        title: "Zoho payment attached",
        message: `${customer.customerNumber}: attached Zoho payment REFERENCE# ${mpesaCode} to ${invoice.invoiceNumber || invoice.invoiceId}`,
        source: "zoho",
        status: "success",
        customerRef: customer.customerNumber,
        amount: payAmount,
        referenceId: mpesaCode,
      });
    } catch {
      /* ignore */
    }

    return {
      ...invoice,
      paid: true,
      paymentAttached: true,
      payment: attached.payment || null,
      zohoPaymentId: attached.zoho_payment_id,
      mpesaCode,
      emailed: receiptEmail.emailed,
      emailReason: receiptEmail.reason,
      receiptEmailed: receiptEmail.emailed,
    };
  }

  if (attached?.paymentError === "payment_already_on_invoice") {
    const receiptEmail = await emailAdvancePaymentReceipt({
      customer,
      invoice,
      payResult: {
        invoice_id: invoice.invoiceId,
        invoice_number: invoice.invoiceNumber,
        payment_amount: Number(invoice.total || 0),
        zoho_payment_id: attached.zoho_payment_id,
      },
      paymentReference: mpesaCode,
      paymentChannel: "M-Pesa",
      payAmount: Number(invoice.total || 0),
    });
    return {
      ...invoice,
      paid: true,
      paymentAttached: true,
      mpesaCode,
      zohoPaymentId: attached.zoho_payment_id,
      emailed: receiptEmail.emailed,
      emailReason: receiptEmail.reason,
      receiptEmailed: receiptEmail.emailed,
    };
  }

  // No Zoho payment found (or attach failed) — create/apply payment as before.
  if (await isMpesaPaymentAllocated(mpesaCode)) {
    return {
      ...invoice,
      paid: false,
      paymentError: attached?.paymentError || "mpesa_already_allocated",
      mpesaCode,
    };
  }

  let payAmount = Number(invoice.total || customer.packagePrice || 0);
  try {
    const existingTxn = await transactionStore.findByMpesaReceipt(mpesaCode);
    if (existingTxn?.amount != null && Number(existingTxn.amount) > 0) {
      payAmount = Number(existingTxn.amount);
    }
  } catch {
    /* use invoice total */
  }

  if (!(payAmount > 0)) {
    return {
      ...invoice,
      paid: false,
      paymentError: attached?.paymentError || "invalid_payment_amount",
      mpesaCode,
    };
  }

  const payResult = await applyZohoPaymentForMpesa({
    customerNumber: customer.customerNumber,
    amount: payAmount,
    transactionId: mpesaCode,
    source: "admin_signup",
    forceInvoiceId: invoice.invoiceId,
  });

  if (!payResult?.paid) {
    console.error(
      "signup advance M-Pesa apply failed:",
      payResult?.reason || payResult
    );
    return {
      ...invoice,
      paid: false,
      paymentError:
        attached?.paymentError ||
        payResult?.reason ||
        "payment_failed",
      payment: payResult || null,
      mpesaCode,
    };
  }

  const receiptEmail = await emailAdvancePaymentReceipt({
    customer,
    invoice,
    payResult,
    paymentReference: mpesaCode,
    paymentChannel: "M-Pesa",
    payAmount,
  });

  return {
    ...invoice,
    paid: true,
    payment: payResult,
    mpesaCode,
    emailed: receiptEmail.emailed,
    emailReason: receiptEmail.reason,
    receiptEmailed: receiptEmail.emailed,
  };
}

async function resolveMpesaAccountIdForAttach(channelLabel) {
  if (!isMpesaPaymentChannel(channelLabel)) return null;
  try {
    const { resolveMpesaDepositAccountId_JS } = require("../controllers/zoho.controller");
    return await resolveMpesaDepositAccountId_JS();
  } catch (e) {
    console.warn("M-Pesa Zoho deposit account lookup failed:", e.message);
    return null;
  }
}

async function attachZohoPaymentToSignupInvoice({
  customer,
  contactId,
  invoice,
  payment,
  reference,
  mpesaCode,
  channelLabel = "payment",
  updateCustomerPayment_JS,
}) {
  const paymentId = String(payment.payment_id || "").trim();
  const ref = String(reference || mpesaCode || "").trim();
  if (!paymentId) {
    return { paid: false, paymentError: "payment_not_found" };
  }

  const existingInvoices = Array.isArray(payment.invoices)
    ? payment.invoices
    : [];
  const alreadyOnInvoice = existingInvoices.some(
    (row) => String(row.invoice_id) === String(invoice.invoiceId)
  );
  const mpesaAccountId = await resolveMpesaAccountIdForAttach(channelLabel);
  const paymentMode =
    String(payment.payment_mode || "").trim() ||
    process.env.ZOHO_PAYMENT_MODE ||
    "Mobile Money";
  const paymentAmount = Number(payment.amount || 0);

  if (alreadyOnInvoice) {
    const currentAccountId = String(payment.account_id || "").trim();
    if (mpesaAccountId && currentAccountId !== String(mpesaAccountId)) {
      try {
        await updateCustomerPayment_JS(paymentId, {
          customer_id: contactId,
          payment_mode: paymentMode,
          amount: paymentAmount,
          date: payment.date || undefined,
          reference_number: payment.reference_number || ref,
          description: payment.description,
          account_id: mpesaAccountId,
          invoices: existingInvoices
            .filter((row) => row?.invoice_id)
            .map((row) => ({
              invoice_id: row.invoice_id,
              amount_applied: Number(row.amount_applied || 0),
            })),
        });
      } catch (e) {
        console.warn(
          "Could not reassign M-Pesa payment to paybill deposit account:",
          e.response?.data || e.message
        );
      }
    }
    return {
      paid: true,
      paymentError: "payment_already_on_invoice",
      zoho_payment_id: paymentId,
      payment,
      payment_amount: paymentAmount,
    };
  }

  const unused = Number(
    payment.unused_amount != null
      ? payment.unused_amount
      : payment.amount_refunded != null
        ? Math.max(0, paymentAmount - Number(payment.amount_refunded || 0))
        : paymentAmount
  );
  // Prefer unused credit; otherwise re-apply the full payment onto the signup invoice.
  const invoiceTotal = Number(invoice.total || 0);
  let amountApplied = unused > 0 ? unused : paymentAmount;
  if (invoiceTotal > 0) {
    amountApplied = Math.min(amountApplied, invoiceTotal);
  }
  if (!(amountApplied > 0)) {
    return { paid: false, paymentError: "payment_no_usable_amount" };
  }

  const updated = await updateCustomerPayment_JS(paymentId, {
    customer_id: contactId,
    payment_mode: paymentMode,
    amount: paymentAmount > 0 ? paymentAmount : amountApplied,
    date: payment.date || undefined,
    reference_number: payment.reference_number || ref,
    description:
      payment.description ||
      `Attached to ${customer.customerNumber} on signup (${channelLabel}${ref ? ` ${ref}` : ""})`,
    invoices: [
      {
        invoice_id: invoice.invoiceId,
        amount_applied: amountApplied,
      },
    ],
    ...(mpesaAccountId ? { account_id: mpesaAccountId } : {}),
  });

  try {
    const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
    await integrationSnapshot.recordZohoPaymentSnapshot(customer.id, {
      invoiceId: invoice.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      paymentId,
      amount: amountApplied,
      referenceId: ref || null,
      remainingBalance: 0,
    });
  } catch (e) {
    console.warn("Zoho payment snapshot after attach failed:", e.message);
  }

  return {
    paid: true,
    zoho_payment_id: paymentId,
    payment: updated || payment,
    payment_amount: amountApplied,
  };
}

/**
 * Email one payment receipt after an advance payment is applied.
 * Prefer the Zoho customer-payment receipt. Email the paid invoice only when
 * that call does not send — sending both delivers two "Payment receipt" emails.
 * A receipt already recorded for this signup invoice is not sent again.
 */
async function emailAdvancePaymentReceipt({
  customer,
  invoice,
  payResult,
  paymentReference,
  mpesaCode,
  paymentChannel = "M-Pesa",
  payAmount,
}) {
  const { emailCustomerPayment_JS } = require("../controllers/zoho.controller");
  const toEmail = resolveEffectiveCustomerEmail(customer) || null;
  if (!toEmail) {
    return { emailed: false, reason: "no_email" };
  }

  const ccMailIds = await resolveInvoiceCcMailIds();
  if (!ccMailIds.length) {
    console.warn(
      "advance payment receipt email skipped: invoice CC emails are required"
    );
    return { emailed: false, reason: "no_cc" };
  }

  const invoiceId = String(
    invoice.invoiceId || payResult.invoice_id || ""
  ).trim();
  const invoiceNumber =
    invoice.invoiceNumber || payResult.invoice_number || null;
  const amountLabel = Number(
    payResult.payment_amount || payAmount || invoice.total || 0
  ).toLocaleString("en-KE", {
    style: "currency",
    currency: "KES",
    maximumFractionDigits: 0,
  });
  const ref = String(paymentReference || mpesaCode || "").trim();
  const subject = `Payment receipt — ${
    invoiceNumber || customer.customerNumber
  }`;
  const paymentLine = ref
    ? `We have received your ${paymentChannel} payment <strong>${ref}</strong> for account <strong>${customer.customerNumber}</strong>.`
    : `We have received your ${paymentChannel} payment for account <strong>${customer.customerNumber}</strong>.`;
  const body = [
    `<p>Dear ${[customer.firstName, customer.lastName].filter(Boolean).join(" ") || "Customer"},</p>`,
    `<p>Thank you. ${paymentLine}</p>`,
    `<p>Amount: <strong>${amountLabel}</strong>${
      invoiceNumber ? `<br/>Invoice: <strong>${invoiceNumber}</strong>` : ""
    }</p>`,
    `<p>Please find your payment receipt attached.</p>`,
    `<p>Regards,<br/>Starlynx Billing</p>`,
  ].join("");

  if (invoiceId && customer?.id) {
    try {
      const tracking = await customerStore.getCustomerById(customer.id);
      if (
        tracking?.zohoSignupInvoiceEmailedAt &&
        String(tracking.zohoSignupInvoiceId || "") === invoiceId
      ) {
        return { emailed: false, reason: "already_recorded" };
      }
    } catch (e) {
      console.warn(
        "advance payment receipt idempotency check failed:",
        e.message
      );
    }
  }

  const paymentId = payResult?.zoho_payment_id
    ? String(payResult.zoho_payment_id)
    : "";
  let emailed = false;

  if (paymentId) {
    try {
      emailed = await emailCustomerPayment_JS({
        payment_id: paymentId,
        to_mail_ids: [toEmail],
        cc_mail_ids: ccMailIds,
        subject,
        body,
      });
    } catch (e) {
      console.warn("advance payment Zoho payment email failed:", e.message);
    }
  }

  if (!emailed && invoiceId) {
    try {
      emailed = await emailInvoice_JS({
        invoice_id: invoiceId,
        to_mail_ids: [toEmail],
        cc_mail_ids: ccMailIds,
        subject,
        body,
      });
    } catch (e) {
      console.error("advance payment invoice receipt email failed:", e.message);
    }
  }

  if (emailed && invoiceId && customer?.id) {
    try {
      await customerStore.recordSignupInvoiceDelivery(customer.id, invoiceId, {
        emailed: true,
      });
    } catch (e) {
      console.warn("advance payment receipt delivery record failed:", e.message);
    }
  }

  return {
    emailed,
    reason: emailed ? "receipt_sent" : "email_failed",
  };
}

/**
 * After B2B → C2B conversion: create/link a personal Zoho contact (never the
 * agency), issue a new C2B invoice, and create/update the personal recurring
 * profile. Agency invoices stay on the agency contact and are not snapshotted
 * onto this customer.
 */
async function provisionC2BBillingAfterB2BConversion(customerId, options = {}) {
  const ctx = await customerStore.getCustomerContext(customerId);
  if (!ctx) {
    return { ok: false, error: "Customer not found" };
  }
  if (String(ctx.status || "").toLowerCase() !== "active") {
    return { ok: true, skipped: true, reason: "inactive" };
  }
  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    return { ok: false, error: "Customer is still B2B" };
  }

  const customer = mapContextToCustomer(ctx);
  const previousCustomerNumber = options.previousCustomerNumber
    ? String(options.previousCustomerNumber).trim().toUpperCase()
    : null;
  const excludeContactIds = (options.excludeContactIds || [])
    .map((id) => String(id || "").trim())
    .filter(Boolean);

  let zohoContact = await ensureZohoContactForCustomer(
    {
      ...customer,
      customerType: ctx.customer_type,
      agencyId: null,
      createdAt: ctx.created_at,
    },
    {
      skipStoredContact: true,
      identityFallback: false,
      excludeContactIds,
      replaceFormerTenant: false,
      previousCustomerNumber: previousCustomerNumber || undefined,
    }
  );
  if (!zohoContact?.contact_id) {
    throw new Error("Zoho contact could not be linked");
  }
  if (excludeContactIds.includes(String(zohoContact.contact_id))) {
    throw new Error("Refusing to reuse the agency Zoho contact for C2B billing");
  }

  const {
    updateZohoContactDetails,
    renumberZohoContactCustomerNumber,
  } = require("./customerZohoSync");
  zohoContact = await updateZohoContactDetails(
    { ...customer, customerType: ctx.customer_type, agencyId: null },
    zohoContact
  );

  if (previousCustomerNumber) {
    try {
      const renamed = await renumberZohoContactCustomerNumber(zohoContact, {
        previousCustomerNumber,
        newCustomerNumber: customer.customerNumber,
        paymentFrequency: customer.paymentFrequency,
        customPeriodDays: customer.customPeriodDays,
      });
      if (renamed?.contact?.contact_id) {
        zohoContact = renamed.contact;
      }
    } catch (e) {
      console.warn(
        "Zoho customer-number update after C2B conversion failed:",
        e.message || e
      );
    }
  }

  const invoice = await createSignupInvoice(customer, zohoContact, {
    disregardExistingInvoices: true,
    skipDecoderFee: true,
    packageDiscountPercent: 0,
    forceEmail: options.forceEmail !== false,
    notes: options.notes || "Converted from B2B to C2B",
  });

  const initialDue = computeInvoiceDueDate(customer);
  const recurringWindow = computeSignupRecurringWindow({
    signupDate: invoice?.period?.startDate || invoice?.invoiceDate || new Date(),
    paymentFrequency: customer.paymentFrequency,
    customPeriodDays: customer.customPeriodDays,
  });
  const nextCycleDue = recurringWindow.nextCycleDue;
  const recurringStart = recurringWindow.startDate || initialDue;

  let recurring = null;
  try {
    recurring = await ensureRecurringSubscription(customer, zohoContact, {
      startDate: recurringStart,
      previousCustomerNumber: previousCustomerNumber || undefined,
    });
    if (recurring && typeof recurring === "object") {
      recurring.serviceDueDate = initialDue;
      recurring.nextCycleDue = nextCycleDue;
      recurring.startDate = recurringStart;
    }
  } catch (e) {
    console.error(
      "C2B recurring setup after B2B conversion failed:",
      e.message
    );
    recurring = {
      created: false,
      updated: false,
      error: e.message || "recurring_setup_failed",
    };
  }

  invalidateCustomerZoho(customerId);

  try {
    const invoices = await getInvoices_JS({
      customer_id: zohoContact.contact_id,
      per_page: 50,
      page: 1,
    });
    const recurringList = await getRecurringInvoices_JS({
      customer_id: zohoContact.contact_id,
      per_page: 50,
    });
    await integrationSnapshot.saveZohoBillingSnapshot(customerId, {
      contact: zohoContact,
      invoices: invoices || [],
      payments: [],
      recurring: recurringList || [],
    });
  } catch (e) {
    console.warn(
      "Zoho snapshot after B2B→C2B conversion failed:",
      e.message
    );
  }

  try {
    await customerStore.updateCustomerZohoBillingStatus(
      customerId,
      "completed",
      null
    );
  } catch (e) {
    console.warn("zoho billing status persist failed:", e.message);
  }

  return {
    ok: true,
    zohoContactId: String(zohoContact.contact_id),
    contactUpdated: true,
    invoice,
    recurring,
  };
}

module.exports = {
  onboardNewCustomerBilling,
  createSignupInvoice,
  createDstvDecoderFeeInvoice,
  provisionC2BBillingAfterB2BConversion,
};
