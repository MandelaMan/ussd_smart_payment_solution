const {
  getRecurringInvoices_JS,
  getRecurringInvoice_JS,
  createRecurringInvoice_JS,
  updateRecurringInvoice_JS,
  deleteRecurringInvoice_JS,
  resumeRecurringInvoice_JS,
  getInvoices_JS,
  updateInvoice_JS,
  resolveInvoiceEmailContactPersons,
  associateEmailContactPersonsOnOpenInvoices,
  resolveZohoInvoiceTransactionSeries,
} = require("../controllers/zoho.controller");
const { isB2BCustomer, resolveAgencyForCustomer } = require("../utils/b2bBilling");
const {
  buildSubscriptionLineItems,
  mergeRecurringLineItems,
} = require("../utils/zohoInvoiceLineItems");
const {
  computeBillingPeriod,
  computeSignupRecurringWindow,
  computeRecurringStartBeforeDue,
  clampRecurringStartDate,
  coerceRecurringStartAfterToday,
} = require("../utils/billingPeriod");
const {
  mapPaymentFrequencyToRecurrence,
  recurrenceConflicts,
  cadenceFromRecurringProfile,
  isActiveRecurring,
  selectRecurringProfileToUpdate,
  listRecurringIdsToRemove,
  recurringProfileId,
  selectProfilesForCustomer,
  profilesToReplaceForCustomer,
  recurringIdsForCustomerRemoval,
} = require("../utils/zohoRecurrence");
const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");
const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
const customerStore = require("./customerModuleStore");

const ZOHO_INVOICE_TAX_INCLUSIVE =
  String(process.env.ZOHO_INVOICE_TAX_INCLUSIVE || "true").toLowerCase() !==
  "false";

function mapContextToCustomer(ctx, agencyName = null) {
  const {
    isDstvOnlyRecord,
    DSTV_ONLY_PRODUCT_NAME,
  } = require("./packageCatalogStore");
  const dstvOnly = isDstvOnlyRecord(ctx);
  return {
    id: ctx.id,
    firstName: ctx.first_name,
    middleName: ctx.middle_name,
    lastName: ctx.last_name,
    fullName: [ctx.first_name, ctx.middle_name, ctx.last_name]
      .filter(Boolean)
      .join(" "),
    phone: ctx.phone,
    email: ctx.email,
    billingAttention: ctx.billing_attention || null,
    billingAddress: ctx.billing_address || null,
    billingStreet2: ctx.billing_street2 || null,
    billingCity: ctx.billing_city || null,
    billingState: ctx.billing_state || null,
    billingZip: ctx.billing_zip || null,
    billingCountry: ctx.billing_country || null,
    customerType: ctx.customer_type,
    customerNumber: ctx.customer_number,
    apartmentNumber: ctx.apartment_number,
    paymentFrequency: ctx.payment_frequency,
    customPeriodDays: ctx.custom_period_days,
    buildingName: ctx.building_name,
    popName: ctx.pop_name || ctx.popName || null,
    c2bCode: ctx.c2b_code || ctx.c2bCode || null,
    b2bCode: ctx.b2b_code || ctx.b2bCode || null,
    productName: dstvOnly ? DSTV_ONLY_PRODUCT_NAME : ctx.product_name,
    productMbps: dstvOnly ? 0 : ctx.product_mbps,
    productExtraBandwidth: dstvOnly ? 0 : ctx.product_extra_bandwidth,
    planName: dstvOnly ? DSTV_ONLY_PRODUCT_NAME : ctx.plan_name,
    packagePrice: Number(ctx.package_price || 0),
    agencyId: ctx.agency_id,
    agencyName: agencyName || ctx.agency_name || null,
    buildingCode:
      ctx.customer_type === "B2B" ? ctx.b2b_code : ctx.c2b_code,
    hasDstv: Boolean(ctx.product_has_dstv),
    buildingDstvSetup: ctx.dstv_setup || ctx.building_dstv_setup || "decoder",
    decoderFeeAmount:
      ctx.decoder_fee_amount != null ? Number(ctx.decoder_fee_amount) : null,
    decoderFeeRequired: Boolean(ctx.decoder_fee_required),
    dstvDecoderSerial: ctx.dstv_decoder_serial || null,
    tvCount: Math.max(1, Number(ctx.tv_count) || 1),
    extraDecoderCount: Math.max(0, Number(ctx.extra_decoder_count) || 0),
    categoryCode: ctx.category_code || null,
    trialPeriodEnabled: Boolean(ctx.trial_period_enabled),
    trialEndsAt: ctx.trial_ends_at || null,
    createdAt: ctx.created_at || null,
  };
}

function buildRecurringLineItems(customer, period, options = {}) {
  return buildSubscriptionLineItems(customer, period, {
    includeOneTimeDstvFee: options.includeOneTimeDstvFee === true,
    // Zoho expands %(d)% / %(m+1)% etc. when each child invoice is generated.
    dynamicBillingCycleDates: true,
  });
}

function buildRecurringLineItem(customer, period) {
  return buildRecurringLineItems(customer, period)[0];
}

/**
 * Zoho profile name, e.g. "ET-P204 - Quarterly Invoice".
 * Order number (reference_number) stays the bare customer number.
 */
function buildRecurringProfileName(
  customerNumber,
  paymentFrequency,
  customPeriodDays
) {
  const number = String(customerNumber || "").trim();
  const freq = String(paymentFrequency || "monthly").toLowerCase();
  let freqLabel = "Monthly";
  if (freq === "quarterly") freqLabel = "Quarterly";
  else if (freq === "yearly") freqLabel = "Yearly";
  else if (freq === "custom") {
    const days = Number(customPeriodDays);
    freqLabel = days > 0 ? `${days}-Day` : "Custom";
  }
  return `${number} - ${freqLabel} Invoice`;
}

function dedupeRecurringRows(rows = []) {
  const seen = new Set();
  const merged = [];
  for (const row of rows) {
    const id = recurringProfileId(row);
    const key = id || JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }
  return merged;
}

/**
 * Active profiles are loaded without filter_by. Zoho's Status.All filter can
 * come back empty or error, which used to look like "no profile" and caused a
 * second recurring invoice to be created next to the current one.
 */
async function listContactRecurringInvoices(contactId) {
  if (!contactId) return [];
  let active = [];
  try {
    active = await getRecurringInvoices_JS({
      customer_id: contactId,
      per_page: 200,
      throwOnError: true,
    });
  } catch (e) {
    throw new Error(
      `Could not list Zoho recurring invoices: ${e.message || e}`
    );
  }

  const extras = [];
  for (const filter_by of ["Status.Stopped", "Status.Expired"]) {
    try {
      const rows = await getRecurringInvoices_JS({
        customer_id: contactId,
        per_page: 200,
        filter_by,
        throwOnError: true,
      });
      extras.push(...(rows || []));
    } catch (e) {
      console.warn(
        `Zoho recurring list ${filter_by} skipped:`,
        e.message || e
      );
    }
  }

  return dedupeRecurringRows([...(active || []), ...extras]);
}

async function listMatchedRecurringForCustomer(
  contactId,
  customerNumber,
  previousCustomerNumber = null
) {
  const rows = await listContactRecurringInvoices(contactId);
  const refs = [
    String(customerNumber || "").trim().toUpperCase(),
    String(previousCustomerNumber || "").trim().toUpperCase(),
  ].filter(Boolean);
  return selectProfilesForCustomer(rows, contactId, refs);
}

async function listActiveRecurringForCustomer(
  contactId,
  customerNumber,
  previousCustomerNumber = null
) {
  const matched = await listMatchedRecurringForCustomer(
    contactId,
    customerNumber,
    previousCustomerNumber
  );
  return matched.filter(isActiveRecurring);
}

async function findRecurringForCustomer(
  contactId,
  customerNumber,
  previousCustomerNumber = null
) {
  const { existing } = selectRecurringProfileToUpdate(
    await listMatchedRecurringForCustomer(
      contactId,
      customerNumber,
      previousCustomerNumber
    )
  );
  return existing || null;
}

/**
 * Permanently delete every Zoho recurring profile for this customer,
 * including stopped leftovers. Nothing is kept.
 */
async function deleteMatchedRecurringForCustomer(
  contactId,
  customerNumber,
  previousCustomerNumber = null
) {
  if (!contactId || !customerNumber) {
    return { deleted: 0, matched: 0, failed: 0 };
  }
  const refs = [customerNumber, previousCustomerNumber];
  const listIds = async () =>
    recurringIdsForCustomerRemoval(
      (await listContactRecurringInvoices(contactId)) || [],
      refs,
      contactId
    );
  const ids = await listIds();
  let deleted = 0;
  const errors = new Map();
  const attempt = async (id) => {
    try {
      await deleteRecurringInvoice_JS(id);
      errors.delete(id);
      return true;
    } catch (e) {
      errors.set(id, e.message || String(e));
      console.warn(
        `delete recurring ${id} for ${customerNumber} failed:`,
        e.message || e
      );
      return false;
    }
  };
  for (const id of ids) {
    if (await attempt(id)) deleted += 1;
  }

  // Cancelled customers must not keep stopped leftovers: re-list and retry
  // anything still on the contact (a first DELETE can fail after the stop).
  let remaining = ids;
  try {
    remaining = await listIds();
    for (const id of remaining) {
      if (await attempt(id)) deleted += 1;
    }
    remaining = await listIds();
  } catch (e) {
    console.warn(
      `re-check recurring removal for ${customerNumber} failed:`,
      e.message || e
    );
    remaining = [...errors.keys()];
  }
  return {
    deleted,
    matched: ids.length,
    failed: remaining.length,
    remainingIds: remaining,
    errors: remaining.map((id) => errors.get(id)).filter(Boolean),
  };
}

/**
 * Delete previous Zoho recurring profiles. Stopped leftovers are removed, not kept.
 * strict: a failed delete aborts so we do not add a second active profile.
 */
async function removeRecurringProfiles(profiles = [], { keepId = "", strict = false } = {}) {
  const failures = [];
  for (const extraId of listRecurringIdsToRemove(profiles, keepId)) {
    try {
      await deleteRecurringInvoice_JS(extraId);
    } catch (e) {
      const message = e.message || String(e);
      failures.push(`${extraId}: ${message}`);
      console.warn("delete Zoho recurring profile failed:", message);
    }
  }
  if (strict && failures.length) {
    throw new Error(
      `Could not remove the current Zoho recurring invoice (${failures.join("; ")})`
    );
  }
}

async function applyRecurringInvoiceEmailCcs(recurringInvoiceId, zohoContact = null) {
  if (!recurringInvoiceId) return false;
  try {
    const { resolveInvoiceCcMailIds } = require("./appSettingsStore");
    const ccMailIds = await resolveInvoiceCcMailIds();
    const payload = {};
    if (ccMailIds.length) {
      payload.cc_mail_ids = ccMailIds;
    } else {
      console.warn(
        "Zoho recurring invoice CC skipped: invoice CC emails are required"
      );
    }
    const customerId = zohoContact?.contact_id;
    if (customerId) {
      const personFields = await resolveInvoiceEmailContactPersons(customerId, {
        contact: zohoContact,
      });
      if (personFields) Object.assign(payload, personFields);
    }
    if (!Object.keys(payload).length) return false;
    await updateRecurringInvoice_JS(String(recurringInvoiceId), payload);
    return true;
  } catch (e) {
    console.warn(
      "Zoho recurring invoice CC update skipped:",
      e.message || e
    );
    return false;
  }
}

async function applyRecurringStartDate(
  recurringInvoiceId,
  startDate,
  currentNext = null
) {
  if (!recurringInvoiceId || !startDate) return null;
  const next = clampRecurringStartDate(startDate);
  if (!next) return null;
  const current = currentNext ? String(currentNext).slice(0, 10) : "";
  if (current && current === next) return null;
  return updateRecurringInvoice_JS(String(recurringInvoiceId), {
    start_date: next,
  });
}

/**
 * Shift an existing Zoho recurring profile so the next invoice is sent 7 days
 * before the (new) TISP / service due date.
 */
async function syncRecurringStartToDueDate(
  zohoContact,
  customer,
  dueDate,
  options = {}
) {
  const startDate = clampRecurringStartDate(
    computeRecurringStartBeforeDue(dueDate)
  );
  if (!startDate || !zohoContact?.contact_id) {
    return { updated: false, reason: "no_start_date" };
  }

  const matched = await listActiveRecurringForCustomer(
    zohoContact.contact_id,
    customer.customerNumber,
    options.previousCustomerNumber
  );
  if (!matched.length) {
    return {
      created: false,
      updated: false,
      reason: "no_active_recurring",
      startDate,
      dueDate: String(dueDate).slice(0, 10),
    };
  }

  let last = null;
  let updatedCount = 0;
  const profiles = [];
  for (const row of matched) {
    const id = String(row.recurring_invoice_id || row.recurringinvoice_id || "");
    if (!id) continue;
    const previousNext = row.next_invoice_date || row.start_date || null;
    try {
      const updated = await applyRecurringStartDate(id, startDate, previousNext);
      if (!updated) continue;
      last = updated;
      updatedCount += 1;
      profiles.push({
        recurringInvoiceId: id,
        previousNextInvoiceDate: previousNext
          ? String(previousNext).slice(0, 10)
          : null,
        startDate,
      });
    } catch (e) {
      console.warn(
        "Zoho recurring start_date sync for due date failed:",
        e.message || e
      );
      throw e;
    }
  }

  return {
    created: false,
    updated: updatedCount > 0,
    startDate,
    dueDate: String(dueDate).slice(0, 10),
    profilesUpdated: updatedCount,
    profiles,
    recurring: last,
  };
}

async function updateRecurringProfileFields(
  recurringInvoiceId,
  { recurrenceName, referenceNumber, lineItems = null, customer = null, zohoContact = null }
) {
  const seriesFields =
    (await resolveZohoInvoiceTransactionSeries(customer)) || {};
  const personFields = zohoContact?.contact_id
    ? (await resolveInvoiceEmailContactPersons(zohoContact.contact_id, {
        contact: zohoContact,
      })) || {}
    : {};
  // Identity fields first — Zoho often rejects line_items without line_item_id.
  let updated = await updateRecurringInvoice_JS(recurringInvoiceId, {
    recurrence_name: recurrenceName,
    reference_number: referenceNumber,
    ...seriesFields,
    ...personFields,
  });

  if (!lineItems?.length) {
    return { updated, identityUpdated: true, lineItemsUpdated: false };
  }

  try {
    const full =
      (await getRecurringInvoice_JS(recurringInvoiceId)) || updated || {};
    const existingItems = Array.isArray(full.line_items) ? full.line_items : [];
    const merged = mergeRecurringLineItems(existingItems, lineItems);
    updated = await updateRecurringInvoice_JS(recurringInvoiceId, {
      recurrence_name: recurrenceName,
      reference_number: referenceNumber,
      line_items: merged,
      is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
      ...personFields,
    });
    return { updated, identityUpdated: true, lineItemsUpdated: true };
  } catch (e) {
    console.warn(
      "Zoho recurring line-item update failed after profile rename:",
      e.message || e
    );
    return {
      updated,
      identityUpdated: true,
      lineItemsUpdated: false,
      warning: e.message || String(e),
    };
  }
}

async function loadKeeperRecurringProfile(profiles, recurrence) {
  const list = Array.isArray(profiles) ? profiles : [];
  const active = list.filter(isActiveRecurring);
  const pool = active.length ? active : list;
  const loaded = [];
  for (const row of pool) {
    const id = recurringProfileId(row);
    if (!id) continue;
    const full = (await getRecurringInvoice_JS(id)) || row;
    loaded.push({
      id,
      row,
      full,
      conflicts: recurrenceConflicts(full, recurrence),
    });
  }
  const proven = loaded.find(
    (item) => !item.conflicts && cadenceFromRecurringProfile(item.full)
  );
  if (proven) return proven;
  return loaded.find((item) => !item.conflicts) || null;
}

/**
 * Delete every recurring profile on this contact that belongs to the customer,
 * including list rows that omit the name. keepId is the replacement to retain.
 * Throws if any previous profile is still there, so we never add a second one.
 */
async function deleteRecurringProfilesForReplacement(
  contactId,
  customerNumber,
  previousCustomerNumber,
  keepId = ""
) {
  const refs = [customerNumber, previousCustomerNumber].filter(Boolean);
  const keep = String(keepId || "");
  const sweep = async () => {
    const rows = await listContactRecurringInvoices(contactId);
    return profilesToReplaceForCustomer(rows, contactId, refs).filter(
      (row) => recurringProfileId(row) !== keep
    );
  };
  let extras = await sweep();
  if (!extras.length) return;
  await removeRecurringProfiles(extras, { strict: true });
  extras = await sweep();
  if (extras.length) {
    throw new Error(
      "Could not remove the current Zoho recurring invoice before saving the new one"
    );
  }
}

async function clearOtherActiveRecurring(
  contactId,
  customerNumber,
  previousCustomerNumber,
  keepId = ""
) {
  const keep = String(keepId || "");
  const sweep = async () => {
    const remaining = await listMatchedRecurringForCustomer(
      contactId,
      customerNumber,
      previousCustomerNumber
    );
    return remaining.filter((row) => recurringProfileId(row) !== keep);
  };

  let extras = await sweep();
  if (!extras.length) return;
  await removeRecurringProfiles(extras, { strict: true });
  extras = await sweep();
  if (extras.length) {
    throw new Error(
      "Could not remove the current Zoho recurring invoice before saving the correct one"
    );
  }
}

const RECURRING_LOCK_TIMEOUT_SEC = 90;
const recurringLockChains = new Map();

/**
 * Serialize recurring create/update per Zoho contact. Two overlapping saves
 * would both see "no profile", both create one, then each sweep deletes the
 * other's. In-process chain covers the API; MySQL GET_LOCK covers the worker.
 */
async function withRecurringLock(contactId, fn) {
  const key = String(contactId || "").trim();
  if (!key) return fn();

  const previous = recurringLockChains.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chain = previous.then(() => current);
  recurringLockChains.set(key, chain);
  await previous;

  let conn = null;
  const lockName = `zoho_recurring:${key}`.slice(0, 64);
  try {
    try {
      const { getPool } = require("../config/db");
      conn = await getPool().getConnection();
      const [rows] = await conn.query("SELECT GET_LOCK(?, ?) AS got", [
        lockName,
        RECURRING_LOCK_TIMEOUT_SEC,
      ]);
      if (Number(rows?.[0]?.got) !== 1) {
        throw new Error(
          "Another Zoho recurring update for this customer is still running. Try again shortly."
        );
      }
    } catch (e) {
      if (conn) {
        conn.release();
        conn = null;
      }
      if (/still running/.test(e.message || "")) throw e;
      console.warn("Zoho recurring DB lock unavailable:", e.message || e);
    }
    return await fn();
  } finally {
    if (conn) {
      try {
        await conn.query("SELECT RELEASE_LOCK(?)", [lockName]);
      } catch {
        /* lock drops with the session */
      }
      conn.release();
    }
    release();
    if (recurringLockChains.get(key) === chain) {
      recurringLockChains.delete(key);
    }
  }
}

/**
 * Create or update the Zoho recurring invoice profile for a customer.
 * A customer ends with exactly one profile: the matching one is updated (or
 * all are removed and one is created) and every other profile is deleted.
 * recreateFromDueDate deletes every current profile first, then creates one
 * whose next invoice is after today (7 days before the due date, or the
 * following cycle when that day is today or earlier). Updating start_date on
 * the live profile sends an invoice when that date is today.
 * On apartment / account renumber (previousCustomerNumber), always rename
 * profile name + order number to the new customer number — even when package
 * price is missing (identity-only update).
 */
function ensureRecurringSubscription(customer, zohoContact, options = {}) {
  return withRecurringLock(zohoContact?.contact_id, () =>
    ensureRecurringSubscriptionUnlocked(customer, zohoContact, options)
  );
}

async function ensureRecurringSubscriptionUnlocked(
  customer,
  zohoContact,
  options = {}
) {
  const amount = Number(customer.packagePrice || 0);
  const previousCustomerNumber = options.previousCustomerNumber
    ? String(options.previousCustomerNumber).trim().toUpperCase()
    : null;
  // Order Number in Zoho Books = reference_number
  const referenceNumber = String(customer.customerNumber || "").trim();
  // Profile Name in Zoho Books = recurrence_name
  const recurrenceName = buildRecurringProfileName(
    referenceNumber,
    customer.paymentFrequency,
    customer.customPeriodDays
  );

  const matchedProfiles = await listMatchedRecurringForCustomer(
    zohoContact.contact_id,
    customer.customerNumber,
    previousCustomerNumber
  );
  const { existing } = selectRecurringProfileToUpdate(matchedProfiles);

  // Apartment move with no package price: still rename existing profile(s).
  if (amount <= 0) {
    if (!previousCustomerNumber || !matchedProfiles.length) {
      return { created: false, updated: false, reason: "no_package_price" };
    }
    let last = null;
    let renamed = 0;
    for (const row of matchedProfiles) {
      const id = String(row.recurring_invoice_id || row.recurringinvoice_id || "");
      if (!id) continue;
      last = await updateRecurringProfileFields(id, {
        recurrenceName,
        referenceNumber,
        lineItems: null,
        customer,
        zohoContact,
      });
      renamed += 1;
    }
    return {
      created: false,
      updated: renamed > 0,
      renameOnly: true,
      profilesRenamed: renamed,
      recurringInvoiceId: existing?.recurring_invoice_id
        ? String(existing.recurring_invoice_id)
        : matchedProfiles[0]?.recurring_invoice_id
          ? String(matchedProfiles[0].recurring_invoice_id)
          : null,
      recurring: last?.updated || null,
      recurrenceName,
      referenceNumber,
      warning: last?.warning,
    };
  }

  const recurrence = mapPaymentFrequencyToRecurrence(
    customer.paymentFrequency,
    customer.customPeriodDays,
  );
  const period = computeBillingPeriod({
    paymentFrequency: customer.paymentFrequency,
    customPeriodDays: customer.customPeriodDays,
  });
  let lineItem = buildRecurringLineItems(customer, period, options);
  try {
    const {
      overlayReferralDiscountOnLineItems,
    } = require("./referralRewardService");
    lineItem = await overlayReferralDiscountOnLineItems(customer.id, lineItem);
  } catch (e) {
    console.warn("referral overlay on recurring lines failed:", e.message);
  }

  const keeper = options.recreateFromDueDate
    ? null
    : await loadKeeperRecurringProfile(matchedProfiles, recurrence);
  if (keeper) {
    const id = keeper.id;
    const full = keeper.full;
    if (!isActiveRecurring(full)) {
      try {
        await resumeRecurringInvoice_JS(id);
      } catch (e) {
        console.warn("resume recurring before update failed:", e.message);
      }
    }
    const syncLineItems = options.syncLineItems !== false;
    const result = await updateRecurringProfileFields(id, {
      recurrenceName,
      referenceNumber,
      lineItems: syncLineItems ? lineItem : null,
      customer,
      zohoContact,
    });
    await applyRecurringInvoiceEmailCcs(id, zohoContact);
    let startDateApplied = null;
    let startDateWarning = null;
    if (options.startDate) {
      try {
        startDateApplied = clampRecurringStartDate(options.startDate);
        const shifted = await applyRecurringStartDate(
          id,
          startDateApplied,
          full.next_invoice_date || full.start_date
        );
        if (shifted) result.updated = shifted;
      } catch (e) {
        console.warn(
          "Zoho recurring start_date update failed:",
          e.message || e
        );
        startDateWarning = `Next invoice date not moved to ${startDateApplied}: ${
          e.message || e
        }`;
        startDateApplied = null;
      }
    }
    try {
      await associateEmailContactPersonsOnOpenInvoices(zohoContact.contact_id, {
        contact: zohoContact,
      });
    } catch (e) {
      console.warn(
        "Zoho open-invoice contact person repair skipped:",
        e.message || e
      );
    }
    // Wrong-cadence profiles (for example the old monthly invoice) are
    // deleted before we report success. Zoho will not change frequency
    // on an existing profile, so leftovers must not stay active.
    await removeRecurringProfiles(matchedProfiles, { keepId: id, strict: true });
    await clearOtherActiveRecurring(
      zohoContact.contact_id,
      customer.customerNumber,
      previousCustomerNumber,
      id
    );
    return {
      created: false,
      updated: true,
      recurringInvoiceId: id,
      recurring: result.updated,
      recurrenceName,
      referenceNumber,
      startDate: startDateApplied || undefined,
      startDateWarning: startDateWarning || undefined,
      lineItemsUpdated: result.lineItemsUpdated,
      warning: result.warning,
      previousCustomerNumber: previousCustomerNumber || undefined,
    };
  }

  if (options.recreateFromDueDate) {
    await deleteRecurringProfilesForReplacement(
      zohoContact.contact_id,
      customer.customerNumber,
      previousCustomerNumber,
      ""
    );
  } else if (matchedProfiles.length) {
    await removeRecurringProfiles(matchedProfiles, { strict: true });
    await clearOtherActiveRecurring(
      zohoContact.contact_id,
      customer.customerNumber,
      previousCustomerNumber,
      ""
    );
  }

  const startDate = options.recreateFromDueDate
    ? coerceRecurringStartAfterToday(options.startDate, {
        paymentFrequency: customer.paymentFrequency,
        customPeriodDays: customer.customPeriodDays,
      })
    : clampRecurringStartDate(
        options.startDate ||
          computeSignupRecurringWindow({
            paymentFrequency: customer.paymentFrequency,
            customPeriodDays: customer.customPeriodDays,
          }).startDate
      );
  if (options.recreateFromDueDate && !startDate) {
    throw new Error(
      "Could not schedule the next recurring invoice from the due date"
    );
  }

  const { resolveZohoPaymentTerms } = require("../utils/billingPeriod");
  const terms = resolveZohoPaymentTerms(customer);

  const created = await createRecurringInvoice_JS({
    customer_id: zohoContact.contact_id,
    recurrence_name: recurrenceName,
    reference_number: referenceNumber,
    start_date: startDate,
    recurrence_frequency: recurrence.recurrence_frequency,
    repeat_every: recurrence.repeat_every,
    line_items: lineItem,
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
    payment_terms: terms.payment_terms,
    payment_terms_label: terms.payment_terms_label,
    customer,
    contact: zohoContact,
  });

  if (!created?.recurring_invoice_id) {
    throw new Error("Zoho recurring invoice creation failed");
  }

  await applyRecurringInvoiceEmailCcs(created.recurring_invoice_id, zohoContact);
  const createdId = String(created.recurring_invoice_id);
  if (options.recreateFromDueDate) {
    await deleteRecurringProfilesForReplacement(
      zohoContact.contact_id,
      customer.customerNumber,
      previousCustomerNumber,
      createdId
    );
  } else {
    await removeRecurringProfiles(matchedProfiles, {
      keepId: createdId,
      strict: true,
    });
    await clearOtherActiveRecurring(
      zohoContact.contact_id,
      customer.customerNumber,
      previousCustomerNumber,
      createdId
    );
  }
  try {
    await associateEmailContactPersonsOnOpenInvoices(zohoContact.contact_id, {
      contact: zohoContact,
    });
  } catch (e) {
    console.warn(
      "Zoho open-invoice contact person repair skipped:",
      e.message || e
    );
  }

  return {
    created: true,
    updated: false,
    recurringInvoiceId: String(created.recurring_invoice_id),
    recurring: created,
    recurrenceName,
    referenceNumber,
    startDate,
    previousCustomerNumber: previousCustomerNumber || undefined,
  };
}

/**
 * Point open Zoho invoices that still use the previous customer number at the
 * new number. Paid and void invoices are left as history. A locked invoice
 * does not fail the apartment move.
 */
async function renameZohoInvoiceReferences(
  contactId,
  previousCustomerNumber,
  nextCustomerNumber
) {
  const { selectInvoicesToRenumber } = require("../utils/apartmentMoveSync");
  if (!contactId) return { updated: 0, failed: 0, matched: 0 };
  let invoices = [];
  try {
    invoices = await getInvoices_JS({
      customer_id: contactId,
      per_page: 200,
      page: 1,
    });
  } catch (e) {
    console.warn(
      "Zoho invoice list for apartment renumber failed:",
      e.message || e
    );
    return { updated: 0, failed: 0, matched: 0, error: e.message || String(e) };
  }

  const targets = selectInvoicesToRenumber(
    invoices,
    previousCustomerNumber,
    nextCustomerNumber
  );
  let updated = 0;
  let failed = 0;
  for (const row of targets) {
    try {
      await updateInvoice_JS(row.invoiceId, {
        reference_number: row.referenceNumber,
      });
      updated += 1;
    } catch (e) {
      failed += 1;
      console.warn(
        `Zoho invoice ${row.invoiceId} reference renumber failed:`,
        e.message || e
      );
    }
  }
  return { updated, failed, matched: targets.length };
}

async function updateZohoContactDetails(customer, zohoContact) {
  if (isB2BCustomer(customer)) {
    const { syncAgencyZohoContact } = require("../controllers/agencies.controller");
    const agency = await resolveAgencyForCustomer(customer, customerStore);
    if (!agency) return zohoContact;
    return syncAgencyZohoContact(agency, zohoContact);
  }

  const {
    buildZohoContactPayload,
    enforceZohoCompanyName,
  } = require("../controllers/customers.controller");
  const { updateContact_JS, getContactFull_JS } = require("../controllers/zoho.controller");
  const fullContact =
    (await getContactFull_JS(zohoContact.contact_id)) || zohoContact;
  const payload = await buildZohoContactPayload(customer, fullContact);
  await updateContact_JS(zohoContact.contact_id, payload);

  const expected = String(
    customer.customerNumber || customer.customer_number || ""
  ).trim();
  // Always re-assert company_name = customer number (Zoho often ignores it on
  // the combined contact_persons update, especially after apartment moves).
  if (expected) {
    const enforced = await enforceZohoCompanyName(
      zohoContact.contact_id,
      expected,
      getContactFull_JS,
      updateContact_JS
    );
    if (enforced) return enforced;
  }
  return (await getContactFull_JS(zohoContact.contact_id)) || fullContact;
}

/**
 * C2B ↔ B2B conversion: rename Zoho company_name and recurring profile
 * identity (name + order number) onto the new customer number.
 */
async function renumberZohoContactCustomerNumber(contact, options = {}) {
  const previousCustomerNumber = String(options.previousCustomerNumber || "")
    .trim()
    .toUpperCase();
  const newCustomerNumber = String(options.newCustomerNumber || "")
    .trim()
    .toUpperCase();
  if (!contact?.contact_id || !newCustomerNumber) {
    return { updated: false, skipped: true, reason: "missing_contact_or_number" };
  }
  if (previousCustomerNumber && previousCustomerNumber === newCustomerNumber) {
    return { updated: false, skipped: true, reason: "unchanged" };
  }

  const {
    enforceZohoCompanyName,
  } = require("../controllers/customers.controller");
  const { updateContact_JS, getContactFull_JS } = require("../controllers/zoho.controller");

  const updatedContact =
    (await enforceZohoCompanyName(
      contact.contact_id,
      newCustomerNumber,
      getContactFull_JS,
      updateContact_JS
    )) || contact;

  const recurrenceName = buildRecurringProfileName(
    newCustomerNumber,
    options.paymentFrequency,
    options.customPeriodDays
  );
  const matched = await listMatchedRecurringForCustomer(
    contact.contact_id,
    newCustomerNumber,
    previousCustomerNumber || null
  );
  let profilesRenamed = 0;
  for (const row of matched) {
    const id = String(row.recurring_invoice_id || row.recurringinvoice_id || "");
    if (!id) continue;
    try {
      await updateRecurringProfileFields(id, {
        recurrenceName,
        referenceNumber: newCustomerNumber,
        lineItems: null,
        customer: { customerNumber: newCustomerNumber },
        zohoContact: contact,
      });
      profilesRenamed += 1;
    } catch (e) {
      console.warn(
        "Zoho recurring rename during type conversion failed:",
        e.message || e
      );
    }
  }

  return {
    updated: true,
    contact: updatedContact,
    companyName: updatedContact?.company_name || newCustomerNumber,
    profilesRenamed,
    previousCustomerNumber: previousCustomerNumber || undefined,
    newCustomerNumber,
  };
}

/**
 * Push customer changes to Zoho Books (contact + recurring subscription).
 * When previousCustomerNumber is set (apartment move / type renumber), forces
 * company_name + recurring profile name/order number onto the new number.
 */
async function pushCustomerBillingToZoho(ctx, options = {}) {
  const previousCustomerNumber = options.previousCustomerNumber
    ? String(options.previousCustomerNumber).trim().toUpperCase()
    : null;
  const renumbering = Boolean(previousCustomerNumber);
  // Apartment / account renumber always refreshes recurring identity fields.
  const syncRecurring = options.syncRecurring !== false || renumbering;

  if (isB2BCustomer({ customerType: ctx.customer_type })) {
    return {
      skipped: true,
      reason: "b2b_no_zoho",
      contact: null,
      recurring: null,
    };
  }

  const agencyName = ctx.agency_name || null;

  const customer = mapContextToCustomer(ctx, agencyName);
  const {
    ensureZohoContactForCustomer,
    enforceZohoCompanyName,
  } = require("../controllers/customers.controller");

  const zohoContact = await ensureZohoContactForCustomer(
    {
      ...customer,
      customerType: ctx.customer_type,
      agencyId: ctx.agency_id,
    },
    { previousCustomerNumber: previousCustomerNumber || undefined },
  );
  if (!zohoContact?.contact_id) {
    throw new Error("Zoho contact could not be linked");
  }

  let updatedContact = await updateZohoContactDetails(
    { ...customer, customerType: ctx.customer_type, agencyId: ctx.agency_id },
    zohoContact,
  );

  // Apartment move: dedicated company_name pass + full contact refresh so
  // Display Name and company_name both reflect the new customer number.
  let companyNameUpdated = false;
  if (renumbering) {
    const { updateContact_JS, getContactFull_JS } = require("../controllers/zoho.controller");
    const expectedCompany = String(customer.customerNumber || "").trim();
    if (expectedCompany) {
      updatedContact =
        (await enforceZohoCompanyName(
          updatedContact.contact_id,
          expectedCompany,
          getContactFull_JS,
          updateContact_JS
        )) || updatedContact;
      companyNameUpdated = true;
    }
    updatedContact = await updateZohoContactDetails(
      { ...customer, customerType: ctx.customer_type, agencyId: ctx.agency_id },
      updatedContact,
    );
  }

  let invoiceReferences = null;
  if (renumbering && updatedContact?.contact_id) {
    invoiceReferences = await renameZohoInvoiceReferences(
      updatedContact.contact_id,
      previousCustomerNumber,
      customer.customerNumber
    );
  }

  let recurring = null;
  if (syncRecurring) {
    recurring = await ensureRecurringSubscription(customer, updatedContact, {
      startDate: options.recurringStartDate,
      previousCustomerNumber: previousCustomerNumber || undefined,
    });
  } else {
    try {
      await associateEmailContactPersonsOnOpenInvoices(updatedContact.contact_id, {
        contact: updatedContact,
      });
    } catch (e) {
      console.warn(
        "Zoho open-invoice contact person repair skipped:",
        e.message || e
      );
    }
  }

  invalidateCustomerZoho(ctx.id);

  try {
    const invoices = await getInvoices_JS({
      customer_id: updatedContact.contact_id,
      per_page: 50,
      page: 1,
    });
    const recurringList = await getRecurringInvoices_JS({
      customer_id: updatedContact.contact_id,
      per_page: 50,
    });
    await integrationSnapshot.saveZohoBillingSnapshot(ctx.id, {
      contact: updatedContact,
      invoices: invoices || [],
      payments: [],
      recurring: recurringList || [],
    });
  } catch (e) {
    console.warn("Zoho billing snapshot after push failed:", e.message);
  }

  return {
    ok: true,
    zohoContactId: updatedContact.contact_id,
    contactUpdated: true,
    companyName: updatedContact?.company_name || customer.customerNumber || null,
    companyNameUpdated: companyNameUpdated || renumbering,
    previousCustomerNumber: previousCustomerNumber || undefined,
    invoiceReferences,
    recurring,
  };
}

module.exports = {
  mapContextToCustomer,
  buildRecurringProfileName,
  ensureRecurringSubscription,
  syncRecurringStartToDueDate,
  updateZohoContactDetails,
  renameZohoInvoiceReferences,
  renumberZohoContactCustomerNumber,
  pushCustomerBillingToZoho,
  isActiveRecurring,
  selectRecurringProfileToUpdate,
  deleteMatchedRecurringForCustomer,
  listContactRecurringInvoices,
};
