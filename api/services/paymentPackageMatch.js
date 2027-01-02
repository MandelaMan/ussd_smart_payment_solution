const { query } = require("../config/db");
const { loadEnv } = require("../config/env");
const { todayInTimeZone } = require("../utils/overdueTispDueDate");
const {
  planPaymentPackageMatch,
  describePaymentPackageMatch,
} = require("../utils/paymentPackageMatch");
const { extraTvAmount, resolveDstvOneTimeFee } = require("../utils/zohoInvoiceLineItems");
const {
  canRunBackgroundBatch,
  getZohoBudgetStatus,
  logBudgetSkip,
} = require("../lib/zohoApiBudget");
const { syncLog } = require("../lib/structuredLogger");

const PAID_LOOKBACK_DAYS = 400;
const SETTLED_BALANCE = 0.5;
const OPEN_INVOICE_SQL = `
  LOWER(COALESCE(status, '')) NOT LIKE '%void%'
  AND LOWER(COALESCE(status, '')) NOT LIKE '%draft%'
  AND LOWER(COALESCE(status, '')) NOT LIKE '%cancel%'
`;

const DEFAULT_MAX_ZOHO_FIXES = 12;
const DEFAULT_ZOHO_CALLS_PER_FIX = 15;

function maxZohoFixesPerRun() {
  const env = loadEnv();
  const n = Number(env.PAYMENT_PACKAGE_MATCH_MAX_ZOHO_FIXES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_ZOHO_FIXES;
}

function zohoCallsPerFix() {
  const env = loadEnv();
  const n = Number(env.PAYMENT_PACKAGE_MATCH_ZOHO_CALLS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_ZOHO_CALLS_PER_FIX;
}

async function listMatchCandidates(today) {
  const customers = await query(
    `SELECT c.id,
            c.customer_number,
            c.customer_type,
            c.status AS account_status,
            c.subscription_status,
            c.payment_frequency,
            c.custom_period_days,
            c.package_price,
            c.last_payment_date,
            c.tv_count,
            c.decoder_fee_amount,
            c.decoder_fee_required,
            c.product_id,
            p.has_dstv,
            cat.code AS category_code,
            ts.due_date AS tisp_due_date,
            CASE WHEN EXISTS (
              SELECT 1 FROM pending_upgrades pu
              WHERE pu.customer_id = c.id AND pu.status = 'payment_pending'
            ) THEN 1 ELSE 0 END AS has_pending_upgrade
     FROM customers c
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     LEFT JOIN products p ON p.id = c.product_id
     LEFT JOIN package_plan_variants v ON v.id = p.plan_variant_id
     LEFT JOIN package_plans pl ON pl.id = v.plan_id
     LEFT JOIN package_categories cat ON cat.id = pl.category_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%pause%'
       AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%cancel%'
       AND LOWER(COALESCE(c.payment_frequency, 'monthly')) <> 'custom'
     ORDER BY c.id ASC`
  );
  if (!customers.length) return [];

  const invoices = await query(
    `SELECT zi.customer_id,
            zi.invoice_id,
            zi.invoice_number,
            zi.invoice_date,
            zi.due_date,
            zi.total,
            zi.balance_due,
            JSON_UNQUOTE(JSON_EXTRACT(zi.raw_json, '$.last_payment_date')) AS last_payment_date
     FROM zoho_customer_invoices zi
     JOIN customers c ON c.id = zi.customer_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND zi.invoice_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)
       AND ${OPEN_INVOICE_SQL.replace(/status/g, "zi.status")}`,
    [today]
  );
  const payments = await query(
    `SELECT zp.customer_id,
            zp.payment_id,
            zp.invoice_number,
            zp.payment_date,
            zp.amount,
            zp.reference_number
     FROM zoho_customer_payments zp
     JOIN customers c ON c.id = zp.customer_id
     WHERE c.status = 'active'
       AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'
       AND zp.amount > 0
       AND zp.payment_date >= DATE_SUB(?, INTERVAL ${PAID_LOOKBACK_DAYS} DAY)`,
    [today]
  );
  const overdue = await query(
    `SELECT DISTINCT customer_id
     FROM zoho_customer_invoices
     WHERE balance_due > ?
       AND due_date IS NOT NULL
       AND due_date < ?
       AND ${OPEN_INVOICE_SQL}`,
    [SETTLED_BALANCE, today]
  );
  const recurring = await query(
    `SELECT customer_id, recurring_invoice_id, status, next_invoice_date, raw_json
     FROM zoho_recurring_invoices`
  );
  const prices = await query(
    `SELECT cur.id AS product_id,
            sib_v.payment_frequency AS frequency,
            sib.price AS price
     FROM products cur
     JOIN package_plan_variants cur_v ON cur_v.id = cur.plan_variant_id
     JOIN package_plan_variants sib_v ON sib_v.plan_id = cur_v.plan_id
     JOIN products sib ON sib.plan_variant_id = sib_v.id
       AND sib.building_id = cur.building_id
       AND sib.premise_type <=> cur.premise_type`
  );

  const invoicesByCustomer = new Map();
  for (const row of invoices) {
    const id = Number(row.customer_id);
    if (!invoicesByCustomer.has(id)) invoicesByCustomer.set(id, []);
    invoicesByCustomer.get(id).push({
      invoiceNumber: row.invoice_number || null,
      invoiceId: row.invoice_id || null,
      invoiceDate: row.invoice_date,
      dueDate: row.due_date,
      total: row.total,
      balanceDue: row.balance_due,
      lastPaymentDate: row.last_payment_date || null,
    });
  }
  const paymentsByCustomer = new Map();
  for (const row of payments) {
    const id = Number(row.customer_id);
    if (!paymentsByCustomer.has(id)) paymentsByCustomer.set(id, []);
    paymentsByCustomer.get(id).push({
      paymentId: row.payment_id || null,
      invoiceNumber: row.invoice_number || null,
      paymentDate: row.payment_date,
      amount: row.amount,
      referenceNumber: row.reference_number || null,
    });
  }
  const recurringByCustomer = new Map();
  for (const row of recurring) {
    const id = Number(row.customer_id);
    if (!recurringByCustomer.has(id)) recurringByCustomer.set(id, []);
    recurringByCustomer.get(id).push(row);
  }
  const pricesByProduct = new Map();
  for (const row of prices) {
    const id = Number(row.product_id);
    if (!pricesByProduct.has(id)) pricesByProduct.set(id, []);
    pricesByProduct.get(id).push({
      frequency: row.frequency,
      price: row.price,
    });
  }
  const overdueIds = new Set(overdue.map((row) => Number(row.customer_id)));

  return customers.map((row) => ({
    ...row,
    invoices: invoicesByCustomer.get(Number(row.id)) || [],
    payments: paymentsByCustomer.get(Number(row.id)) || [],
    recurringRows: recurringByCustomer.get(Number(row.id)) || [],
    catalogPrices: pricesByProduct.get(Number(row.product_id)) || [],
    hasOverdueUnpaid: overdueIds.has(Number(row.id)),
    hasPendingUpgrade: Number(row.has_pending_upgrade) === 1,
  }));
}

async function saveLocalRecurringSnapshot(customerId, recurring) {
  if (!customerId || !recurring) return;
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  const id =
    recurring.recurring_invoice_id ||
    recurring.recurringinvoice_id ||
    recurring.id ||
    null;
  if (!id) return;
  await integrationSnapshot.replaceRecurringInvoices(customerId, [
    {
      ...recurring,
      recurring_invoice_id: String(id),
    },
  ]);
}

async function applyDueDate(ctx, dueDate) {
  const { updateCustomerOnTisp } = require("../controllers/customers.controller");
  const { isTispAccountMissingError } = require("../controllers/tisp.controller");
  try {
    await updateCustomerOnTisp(ctx, {
      dueDate,
      skipCooldown: true,
      allowMissingAccountCreate: false,
      skipStatusRefresh: true,
    });
    return { ok: true };
  } catch (err) {
    if (isTispAccountMissingError(err)) {
      return { ok: true, skipped: true, reason: "not_on_tisp" };
    }
    return { ok: false, error: err.message || "TISP due date update failed" };
  }
}

async function applyPackageAndTisp(row, plan) {
  const customerStore = require("./customerModuleStore");
  const { pushCustomerToTisp } = require("../controllers/customers.controller");
  let moved = false;

  if (plan.movePackage) {
    await customerStore.changeCustomerPaymentFrequency(row.id, plan.targetFrequency);
    moved = true;
  }

  const ctx = await customerStore.getCustomerContext(row.id);
  if (!ctx) {
    return { ok: false, error: "Customer not found", moved };
  }

  if (plan.movePackage || plan.fixDueDate) {
    try {
      await pushCustomerToTisp(ctx, {
        skipCooldown: true,
        dueDate: plan.dueDate,
      });
    } catch (err) {
      if (plan.fixDueDate) {
        const due = await applyDueDate(ctx, plan.dueDate);
        if (!due.ok) {
          return {
            ok: false,
            error: err.message || due.error || "TISP package update failed",
            moved,
          };
        }
      } else {
        return { ok: false, error: err.message || "TISP package update failed", moved };
      }
    }
  }

  if (plan.fixDueDate) {
    const due = await applyDueDate(ctx, plan.dueDate);
    if (!due.ok) {
      return { ok: false, error: due.error, moved };
    }
    const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
    await integrationSnapshot.upsertTispSnapshot(ctx.id, {
      DueDate: plan.dueDate,
      dueDate: plan.dueDate,
      duedate: plan.dueDate,
    });
  }

  return { ok: true, moved, ctx };
}

const ZOHO_INVOICE_TAX_INCLUSIVE =
  String(process.env.ZOHO_INVOICE_TAX_INCLUSIVE || "true").toLowerCase() !== "false";
const ZOHO_CALLS_PER_INVOICE = 8;

function invoiceBalance(invoice) {
  const balance = Number(invoice?.balance ?? invoice?.balance_due ?? invoice?.balanceDue);
  return Number.isFinite(balance) ? balance : 0;
}

function paymentUnused(payment) {
  const unused = Number(payment?.unused_amount);
  if (Number.isFinite(unused) && unused >= 0) return unused;
  return Number(payment?.amount) || 0;
}

async function persistInvoiceAndPayments(customerId, invoice, payments) {
  const zohoEntityRepo = require("../repositories/zohoEntity.repository");
  if (invoice?.invoice_id) {
    try {
      await zohoEntityRepo.upsertInvoiceRecord(invoice);
    } catch (err) {
      console.warn("local invoice snapshot after package match failed:", err.message);
    }
  }
  for (const payment of payments || []) {
    if (!payment?.payment_id) continue;
    try {
      await zohoEntityRepo.upsertPaymentRecord(payment);
    } catch (err) {
      console.warn("local payment snapshot after package match failed:", err.message);
    }
  }
}

function lineItemsForPayment(customer, plan) {
  const { buildPackageLabel, computeBillingPeriod } = require("../utils/billingPeriod");
  const period = computeBillingPeriod({
    anchorDate: plan.paymentDate,
    paymentFrequency: plan.targetFrequency,
  });
  const item = {
    name: buildPackageLabel({
      ...customer,
      paymentFrequency: plan.targetFrequency,
    }),
    rate: plan.invoiceAmount,
    quantity: 1,
    description: `${plan.targetFrequency} package for payment on ${plan.paymentDate} (${period.startLabel} to ${period.endLabel})`,
  };
  if (process.env.ZOHO_VAT_TAX_ID) item.tax_id = process.env.ZOHO_VAT_TAX_ID;
  return [item];
}

async function markInvoiceSentIfNeeded(invoice) {
  const { markInvoiceAsSent_JS } = require("../controllers/zoho.controller");
  const status = String(invoice?.status || "").toLowerCase();
  if (!invoice?.invoice_id) return invoice;
  if (status && status !== "draft") return invoice;
  try {
    const sent = await markInvoiceAsSent_JS(invoice.invoice_id);
    return { ...invoice, ...(sent || {}), invoice_id: invoice.invoice_id, status: sent?.status || "sent" };
  } catch (err) {
    console.warn("invoice could not be marked sent:", err.message);
    return invoice;
  }
}

async function applyExistingPaymentsToInvoice({ contactId, invoice, payments }) {
  const {
    getCustomerPayment_JS,
    updateCustomerPayment_JS,
    getInvoice_JS,
  } = require("../controllers/zoho.controller");

  let current = invoice;
  const updatedPayments = [];
  for (const row of payments || []) {
    const paymentId = row.paymentId || row.payment_id;
    if (!paymentId) continue;
    const livePayment = await getCustomerPayment_JS(paymentId);
    if (!livePayment) {
      throw new Error(`Zoho payment ${paymentId} could not be loaded`);
    }
    current = (await getInvoice_JS(current.invoice_id)) || current;
    const balance = invoiceBalance(current);
    if (!(balance > 0.5)) break;

    const already = (livePayment.invoices || []).find(
      (line) => String(line.invoice_id) === String(current.invoice_id)
    );
    const unused = paymentUnused(livePayment);
    const applyAmount = Math.min(
      balance,
      unused > 0 ? unused : Number(livePayment.amount) || 0
    );
    if (!(applyAmount > 0) && already) {
      updatedPayments.push(livePayment);
      continue;
    }
    if (!(applyAmount > 0)) continue;

    const nextApplied = (already ? Number(already.amount_applied) || 0 : 0) + applyAmount;
    const otherLines = (livePayment.invoices || [])
      .filter((line) => String(line.invoice_id) !== String(current.invoice_id))
      .map((line) => ({
        invoice_id: line.invoice_id,
        amount_applied: Number(line.amount_applied) || 0,
      }));
    const updated = await updateCustomerPayment_JS(paymentId, {
      customer_id: contactId,
      payment_mode: livePayment.payment_mode || process.env.ZOHO_PAYMENT_MODE || "Mobile Money",
      amount: Number(livePayment.amount) || applyAmount,
      date: livePayment.date || undefined,
      reference_number: livePayment.reference_number || row.reference || undefined,
      invoices: [
        ...otherLines,
        { invoice_id: current.invoice_id, amount_applied: nextApplied },
      ],
    });
    updatedPayments.push(updated || livePayment);
  }

  current = (await getInvoice_JS(current.invoice_id)) || current;
  if (invoiceBalance(current) > 0.5) {
    throw new Error(
      `Invoice ${current.invoice_number || current.invoice_id} is still unpaid after applying the payment`
    );
  }
  return { invoice: current, payments: updatedPayments };
}

async function unapplyPaymentsFromInvoice(invoiceId, contactId, extraPaymentIds = []) {
  const {
    getCustomerPayment_JS,
    updateCustomerPayment_JS,
    getInvoice_JS,
  } = require("../controllers/zoho.controller");
  const invoice = await getInvoice_JS(invoiceId);
  const applied = Array.isArray(invoice?.payments) ? invoice.payments : [];
  const paymentIds = [
    ...new Set(
      [
        ...applied.map((row) => row.payment_id || row.paymentId),
        ...extraPaymentIds,
      ]
        .map((id) => (id == null || id === "" ? "" : String(id)))
        .filter(Boolean)
    ),
  ];
  for (const paymentId of paymentIds) {
    if (!paymentId) continue;
    const livePayment = await getCustomerPayment_JS(paymentId);
    if (!livePayment) continue;
    const remaining = (livePayment.invoices || [])
      .filter((line) => String(line.invoice_id) !== String(invoiceId))
      .map((line) => ({
        invoice_id: line.invoice_id,
        amount_applied: Number(line.amount_applied) || 0,
      }));
    await updateCustomerPayment_JS(paymentId, {
      customer_id: contactId,
      payment_mode: livePayment.payment_mode || process.env.ZOHO_PAYMENT_MODE || "Mobile Money",
      amount: Number(livePayment.amount) || 0,
      date: livePayment.date || undefined,
      reference_number: livePayment.reference_number || undefined,
      invoices: remaining,
    });
  }
}

async function ensureBackingInvoice(ctx, plan) {
  if (!plan.invoiceAction) {
    return { ok: true, skipped: true, invoiceNumber: plan.invoiceNumber };
  }

  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  const { mapContextToCustomer } = require("./customerZohoSync");
  const {
    createInvoice_JS,
    updateInvoice_JS,
    getInvoice_JS,
  } = require("../controllers/zoho.controller");
  const { computeInvoiceDueDate, resolveZohoPaymentTerms } = require("../utils/billingPeriod");
  const { buildZohoInvoiceNumber } = require("../utils/zohoInvoiceNumber");

  const contactId = await integrationSnapshot.getStoredZohoContactId(ctx.id);
  if (!contactId) {
    return { ok: false, error: "No local Zoho contact snapshot" };
  }

  const customer = mapContextToCustomer(ctx);
  const items = lineItemsForPayment(customer, plan);
  let invoice = null;

  if (plan.invoiceAction === "create") {
    const invoiceNumber = await buildZohoInvoiceNumber({
      customerId: customer.id,
      customerNumber: customer.customerNumber,
      buildingCode: customer.buildingCode,
    });
    invoice = await createInvoice_JS({
      customer_id: contactId,
      items,
      is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
      reference_number: customer.customerNumber,
      invoice_number: invoiceNumber,
      due_date: computeInvoiceDueDate(customer, plan.paymentDate),
      ...resolveZohoPaymentTerms(customer),
      customer,
      notes: `Raised to back payment of ${plan.invoiceAmount} on ${plan.paymentDate}`,
    });
    if (!invoice?.invoice_id) {
      return { ok: false, error: "Zoho did not return the new invoice" };
    }
    if (plan.paymentDate) {
      try {
        invoice =
          (await updateInvoice_JS(invoice.invoice_id, { date: plan.paymentDate })) || invoice;
      } catch (err) {
        console.warn("invoice date could not be set to the payment date:", err.message);
      }
    }
  } else {
    const invoiceId = plan.invoiceId;
    if (!invoiceId) {
      return { ok: false, error: "Current invoice has no Zoho id" };
    }
    invoice = await getInvoice_JS(invoiceId);
    if (!invoice?.invoice_id) {
      return { ok: false, error: "Current invoice could not be loaded from Zoho" };
    }
    if (plan.invoiceAction === "rewrite") {
      if (invoiceBalance(invoice) + 0.5 < Number(invoice.total || 0)) {
        await unapplyPaymentsFromInvoice(
          invoiceId,
          contactId,
          (plan.payments || []).map((row) => row.paymentId || row.payment_id)
        );
      }
      const existing = Array.isArray(invoice.line_items) ? invoice.line_items : [];
      const packageLine = existing.find((item) => item?.line_item_id) || existing[0];
      const nextItems = items.map((item, index) =>
        index === 0 && packageLine?.line_item_id
          ? { ...item, line_item_id: packageLine.line_item_id }
          : item
      );
      for (const leftover of existing) {
        if (
          leftover?.line_item_id &&
          !nextItems.some((item) => String(item.line_item_id) === String(leftover.line_item_id))
        ) {
          nextItems.push({ line_item_id: leftover.line_item_id, delete: true });
        }
      }
      invoice =
        (await updateInvoice_JS(invoiceId, {
          customer_id: contactId,
          line_items: nextItems,
          is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
        })) || invoice;
    }
  }

  invoice = await markInvoiceSentIfNeeded(invoice);
  const paid = await applyExistingPaymentsToInvoice({
    contactId,
    invoice,
    payments: plan.payments,
  });
  await persistInvoiceAndPayments(ctx.id, paid.invoice, paid.payments);
  return {
    ok: true,
    invoiceNumber: paid.invoice?.invoice_number || plan.invoiceNumber,
    invoiceId: paid.invoice?.invoice_id || plan.invoiceId,
  };
}

async function applyRecurringFix(ctx, plan) {
  const integrationSnapshot = require("../repositories/integrationSnapshot.repository");
  const {
    mapContextToCustomer,
    ensureRecurringSubscription,
  } = require("./customerZohoSync");

  const contactId = await integrationSnapshot.getStoredZohoContactId(ctx.id);
  if (!contactId) {
    return { ok: false, error: "No local Zoho contact snapshot", deferred: false };
  }

  const customer = mapContextToCustomer(ctx);
  const result = await ensureRecurringSubscription(
    customer,
    { contact_id: contactId },
    { startDate: plan.nextInvoiceDate }
  );
  const recurring = result?.recurring || null;
  if (recurring) {
    try {
      await saveLocalRecurringSnapshot(ctx.id, {
        ...recurring,
        recurring_invoice_id:
          result.recurringInvoiceId ||
          recurring.recurring_invoice_id ||
          recurring.recurringinvoice_id,
        next_invoice_date:
          recurring.next_invoice_date || plan.nextInvoiceDate || null,
        recurrence_status: recurring.recurrence_status || recurring.status || "active",
      });
    } catch (err) {
      console.warn(
        `local recurring snapshot after package match failed for ${ctx.customer_number}:`,
        err.message
      );
    }
  }
  return { ok: true, result };
}

async function realignOneCustomer(row, plan, zohoState) {
  const base = {
    customerId: Number(row.id),
    customerNumber: row.customer_number,
    currentFrequency: plan.currentFrequency,
    targetFrequency: plan.targetFrequency,
    paidAmount: plan.paidAmount,
    paymentDate: plan.paymentDate,
    dueDate: plan.dueDate,
    nextInvoiceDate: plan.nextInvoiceDate,
    payments: plan.payments || [],
    invoiceNumber: plan.invoiceNumber,
    invoiceAction: plan.invoiceAction || null,
    movePackage: plan.movePackage === true,
    reason: plan.reason,
  };

  let invoiceDeferred = false;
  if (plan.invoiceAction) {
    const needed = ZOHO_CALLS_PER_INVOICE;
    const underCap = zohoState.fixes < zohoState.maxFixes;
    const budgetOk = underCap && (await canRunBackgroundBatch(needed));
    if (!budgetOk) {
      zohoState.deferred += 1;
      if (!underCap) zohoState.capHit = true;
      else zohoState.budgetHit = true;
      return {
        ...base,
        ok: true,
        skipped: true,
        invoiceDeferred: true,
        reason: "invoice_deferred",
      };
    }
    try {
      const customerStore = require("./customerModuleStore");
      const ctx = await customerStore.getCustomerContext(row.id);
      if (!ctx) {
        return { ...base, ok: false, skipped: false, error: "Customer not found" };
      }
      const invoiceFix = await ensureBackingInvoice(ctx, plan);
      if (!invoiceFix.ok) {
        return { ...base, ok: false, skipped: false, error: invoiceFix.error };
      }
      zohoState.fixes += 1;
      if (invoiceFix.invoiceNumber) base.invoiceNumber = invoiceFix.invoiceNumber;
    } catch (err) {
      return {
        ...base,
        ok: false,
        skipped: false,
        error: err.message || "Invoice repair failed",
      };
    }
  }

  let applied;
  try {
    applied = await applyPackageAndTisp(row, plan);
  } catch (err) {
    return { ...base, ok: false, skipped: false, error: err.message || "Package update failed" };
  }
  if (!applied.ok) {
    return { ...base, ok: false, skipped: false, error: applied.error };
  }

  let recurringDeferred = false;
  let recurringError = null;
  if (plan.fixRecurring) {
    const needed = zohoCallsPerFix();
    const underCap = zohoState.fixes < zohoState.maxFixes;
    const budgetOk = underCap && (await canRunBackgroundBatch(needed));
    if (!budgetOk) {
      recurringDeferred = true;
      zohoState.deferred += 1;
      if (!underCap) zohoState.capHit = true;
      else zohoState.budgetHit = true;
    } else {
      try {
        const zoho = await applyRecurringFix(applied.ctx, plan);
        if (!zoho.ok) {
          recurringError = zoho.error;
        } else {
          zohoState.fixes += 1;
        }
      } catch (err) {
        recurringError = err.message || "Zoho recurring update failed";
      }
    }
  }

  try {
    const { logActivity } = require("./activityLogStore");
    await logActivity({
      eventType: "customer_package_matched_to_payment",
      title: "Match package to last payment",
      message: describePaymentPackageMatch({
        ...base,
        ok: !recurringError,
        recurringDeferred,
        error: recurringError,
      }),
      source: "worker",
      status: recurringError ? "failed" : "success",
      customerRef: row.customer_number,
      metadata: {
        paidAmount: plan.paidAmount,
        paymentDate: plan.paymentDate,
        fromFrequency: plan.currentFrequency,
        toFrequency: plan.targetFrequency,
        dueDate: plan.dueDate,
        nextInvoiceDate: plan.nextInvoiceDate,
        movePackage: plan.movePackage === true,
        recurringDeferred,
        invoiceAction: plan.invoiceAction || null,
        customerEmailed: false,
      },
    });
  } catch (err) {
    console.warn(`package match log failed for ${row.customer_number}:`, err.message);
  }

  if (recurringError) {
    return {
      ...base,
      ok: false,
      skipped: false,
      error: recurringError,
      recurringDeferred,
    };
  }

  return {
    ...base,
    ok: true,
    skipped: false,
    recurringDeferred,
    invoiceDeferred,
  };
}

/**
 * Scan local billing snapshots for customers whose last payment belongs on a
 * longer package. Package and TISP due date are corrected from local data.
 * Zoho recurring is updated only for those mismatches, with a per-run cap and
 * the daily background API budget.
 */
async function matchPackagesToLastPayments() {
  const today = todayInTimeZone();
  const rows = await listMatchCandidates(today);
  const planned = [];
  for (const row of rows) {
    const plan = planPaymentPackageMatch({
      customerType: row.customer_type,
      accountStatus: row.account_status,
      subscriptionStatus: row.subscription_status,
      paymentFrequency: row.payment_frequency,
      customPeriodDays: row.custom_period_days,
      packagePrice: row.package_price,
      catalogPrices: row.catalogPrices,
      extraTv: extraTvAmount({
        tv_count: row.tv_count,
        tvCount: row.tv_count,
        category_code: row.category_code,
        has_dstv: row.has_dstv,
        hasDstv: row.has_dstv,
      }),
      decoder: Number(row.decoder_fee_required) ? resolveDstvOneTimeFee(row) : 0,
      tispDueDate: row.tisp_due_date,
      payments: row.payments,
      invoices: row.invoices,
      lastPaymentDate: row.last_payment_date,
      recurringRows: row.recurringRows,
      hasOverdueUnpaid: row.hasOverdueUnpaid,
      hasPendingUpgrade: row.hasPendingUpgrade,
      today,
    });
    if (plan.action === "realign") planned.push({ row, plan });
  }

  const zohoState = {
    fixes: 0,
    deferred: 0,
    maxFixes: maxZohoFixesPerRun(),
    capHit: false,
    budgetHit: false,
  };

  const results = [];
  for (const item of planned) {
    results.push(await realignOneCustomer(item.row, item.plan, zohoState));
  }

  const updated = results.filter((row) => row.ok && !row.skipped);
  const failed = results.filter((row) => !row.ok);
  const lines = results.map((row) => describePaymentPackageMatch(row));
  if (!rows.length) {
    lines.push("No active C2B customers to check.");
  } else if (!planned.length) {
    lines.push(
      `Checked ${rows.length} customer(s). Last payments already match the packages on file.`
    );
  }
  if (zohoState.deferred) {
    const budget = await getZohoBudgetStatus();
    lines.push(
      `${zohoState.deferred} Zoho recurring update(s) deferred to protect the daily API budget (${budget.used}/${budget.dailyLimit} used).`
    );
    if (zohoState.budgetHit) {
      logBudgetSkip("payment-package-match", "background_budget", budget);
    }
  }

  const summary = {
    ok: failed.length === 0,
    today,
    scanned: rows.length,
    matched: planned.length,
    updated: updated.length,
    moved: updated.filter((row) => row.movePackage).length,
    deferred: zohoState.deferred,
    zohoFixes: zohoState.fixes,
    failed: failed.length,
    skipped: rows.length - planned.length,
    lines: lines.slice(0, 200),
    linesOmitted: Math.max(0, lines.length - 200),
  };

  syncLog.info("payment_package_match_finished", {
    scanned: summary.scanned,
    matched: summary.matched,
    updated: summary.updated,
    zohoFixes: summary.zohoFixes,
    deferred: summary.deferred,
    failed: summary.failed,
    asOfDate: today,
  });

  return summary;
}

module.exports = {
  matchPackagesToLastPayments,
  listMatchCandidates,
  maxZohoFixesPerRun,
  zohoCallsPerFix,
};
