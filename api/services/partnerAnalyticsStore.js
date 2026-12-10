const { query } = require("../config/db");
const { formatProductNameForDisplay } = require("../utils/productNameDisplay");
const {
  runWithPartnerCustomerScope,
  dstvCustomerSql,
  dstvProductSql,
  dstvPaymentSql,
} = require("../rbac/partnerAccess");
const { getUpcomingInvoiceForecast } = require("./billingForecastStore");
const { summarizeCamCardsByPop } = require("./camCardStore");

function monthLabel(year, month) {
  const d = new Date(year, month - 1, 1);
  return d.toLocaleString("en-US", { month: "short", year: "numeric" });
}

async function loadExpectedHorizon(days) {
  // Forecast store applies ALS DSTV SQL when partner scope is active.
  const forecast = await getUpcomingInvoiceForecast({ days });
  return {
    days,
    windowStart: forecast.windowStart,
    windowEnd: forecast.windowEnd,
    monthsLabel: forecast.monthsLabel,
    invoiceCount: Number(forecast.invoiceCount || 0),
    amount: Number(forecast.anticipatedAmount || 0),
  };
}

async function loadPartnerDashboard({ months = 12, partnerType = "internet" } = {}) {
  const monthsBack = Math.min(24, Math.max(3, Number(months) || 12));
  const dstvCustomers = dstvCustomerSql("c");
  const dstvProducts = dstvProductSql("p");
  const dstvPayments = dstvPaymentSql("payment_transactions");
  const dstvPaymentsPt = dstvPaymentSql("pt");
  const isDstv = partnerType === "dstv";

  const [
    customerSummary,
    monthlyRevenue,
    monthlyCustomers,
    packageChanges,
    packageMix,
    buildingMix,
    recentLifecycle,
    expected30,
    expected90,
  ] = await Promise.all([
    query(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS account_active,
        SUM(CASE WHEN c.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%active%'
            THEN 1 ELSE 0
          END
        ) AS service_active,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND (
               LOWER(COALESCE(c.subscription_status, '')) LIKE '%suspend%'
               OR COALESCE(TRIM(c.subscription_status), '') = ''
               OR LOWER(TRIM(c.subscription_status)) IN ('not on tisp', 'unknown', 'not_on_tisp', 'disconnected')
             )
            THEN 1 ELSE 0
          END
        ) AS disconnected,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%pause%'
            THEN 1 ELSE 0
          END
        ) AS paused,
        SUM(CASE WHEN c.status = 'active' AND c.customer_type = 'C2B' THEN 1 ELSE 0 END) AS c2b,
        SUM(CASE WHEN c.status = 'active' AND c.customer_type = 'B2B' THEN 1 ELSE 0 END) AS b2b,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND EXISTS (
               SELECT 1 FROM products __hp
               WHERE __hp.id = c.product_id AND __hp.has_dstv = 1
             )
            THEN 1 ELSE 0
          END
        ) AS dstv_accounts,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND EXISTS (
               SELECT 1 FROM products __hp
               WHERE __hp.id = c.product_id AND __hp.has_dstv = 1
             )
             AND NULLIF(TRIM(c.dstv_decoder_serial), '') IS NOT NULL
            THEN 1 ELSE 0
          END
        ) AS iuc_assigned,
        SUM(
          CASE
            WHEN c.status = 'active'
             AND EXISTS (
               SELECT 1 FROM products __hp
               WHERE __hp.id = c.product_id AND __hp.has_dstv = 1
             )
             AND NULLIF(TRIM(c.dstv_decoder_serial), '') IS NULL
            THEN 1 ELSE 0
          END
        ) AS iuc_missing
      FROM customers c
      WHERE 1=1${dstvCustomers}
    `),
    query(
      `SELECT YEAR(created_at) AS year, MONTH(created_at) AS month,
        COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN amount ELSE 0 END), 0) AS revenue,
        SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS payment_count
       FROM payment_transactions
       WHERE created_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL ? MONTH)
         ${dstvPayments}
       GROUP BY YEAR(created_at), MONTH(created_at)
       ORDER BY year ASC, month ASC`,
      [monthsBack - 1]
    ),
    query(
      `SELECT year, month,
        SUM(added) AS added,
        SUM(lost) AS lost
       FROM (
         SELECT YEAR(c.created_at) AS year, MONTH(c.created_at) AS month,
           COUNT(*) AS added, 0 AS lost
         FROM customers c
         WHERE c.created_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL ? MONTH)
           ${dstvCustomers}
         GROUP BY YEAR(c.created_at), MONTH(c.created_at)
         UNION ALL
         SELECT YEAR(c.updated_at) AS year, MONTH(c.updated_at) AS month,
           0 AS added, COUNT(*) AS lost
         FROM customers c
         WHERE c.status = 'cancelled'
           AND c.updated_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL ? MONTH)
           ${dstvCustomers}
         GROUP BY YEAR(c.updated_at), MONTH(c.updated_at)
       ) t
       GROUP BY year, month
       ORDER BY year ASC, month ASC`,
      [monthsBack - 1, monthsBack - 1]
    ),
    query(
      `SELECT
        SUM(CASE WHEN e.event_type = 'upgrade' THEN 1 ELSE 0 END) AS upgrades,
        SUM(CASE WHEN e.event_type = 'downgrade' THEN 1 ELSE 0 END) AS downgrades,
        SUM(CASE WHEN e.event_type = 'switch_apartment' THEN 1 ELSE 0 END) AS apartment_switches,
        SUM(CASE WHEN e.event_type = 'type_change' THEN 1 ELSE 0 END) AS type_changes,
        SUM(CASE WHEN e.event_type = 'cancel' THEN 1 ELSE 0 END) AS cancellations,
        SUM(CASE WHEN e.event_type = 'disconnect' THEN 1 ELSE 0 END) AS disconnects
       FROM customer_events e
       JOIN customers c ON c.id = e.customer_id
       WHERE e.created_at >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
         ${dstvCustomers}`,
      [monthsBack]
    ),
    query(`
      SELECT p.name AS package_name, p.mbps, p.has_dstv,
        COUNT(*) AS subscribers
      FROM products p
      JOIN customers c ON c.product_id = p.id
      WHERE c.status = 'active'
        AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%active%'
        ${dstvProducts}
      GROUP BY p.id, p.name, p.mbps, p.has_dstv
      ORDER BY subscribers DESC
      LIMIT 10
    `),
    query(`
      SELECT b.name AS building_name,
        COUNT(*) AS subscribers
      FROM buildings b
      JOIN customers c ON c.building_id = b.id
      WHERE c.status = 'active'
        AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%active%'
        ${dstvCustomers}
      GROUP BY b.id, b.name
      ORDER BY subscribers DESC
      LIMIT 10
    `),
    query(
      `SELECT e.event_type, COUNT(*) AS count
       FROM customer_events e
       JOIN customers c ON c.id = e.customer_id
       WHERE e.created_at >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
         AND e.event_type IN ('upgrade', 'downgrade', 'switch_apartment', 'type_change', 'cancel', 'created', 'disconnect')
         ${dstvCustomers}
       GROUP BY e.event_type
       ORDER BY count DESC`
    ),
    loadExpectedHorizon(30),
    loadExpectedHorizon(90),
  ]);

  const summary = customerSummary[0] || {};
  const changes = packageChanges[0] || {};

  const periodStart = new Date();
  periodStart.setMonth(periodStart.getMonth() - (monthsBack - 1));
  periodStart.setDate(1);

  const [periodRevenue] = await query(
    `SELECT COALESCE(SUM(CASE WHEN pt.status = 'SUCCESS' THEN pt.amount ELSE 0 END), 0) AS revenue
     FROM payment_transactions pt
     WHERE pt.created_at >= ?
       ${dstvPaymentsPt}`,
    [periodStart]
  );

  const [periodAdded] = await query(
    `SELECT COUNT(*) AS count FROM customers c WHERE c.created_at >= ?${dstvCustomers}`,
    [periodStart]
  );

  const [periodLost] = await query(
    `SELECT COUNT(*) AS count FROM customers c
     WHERE c.status = 'cancelled' AND c.updated_at >= ?${dstvCustomers}`,
    [periodStart]
  );

  const [periodPackageChanges] = await query(
    `SELECT COUNT(*) AS count FROM customer_events e
     JOIN customers c ON c.id = e.customer_id
     WHERE e.event_type IN ('upgrade', 'downgrade', 'switch_apartment', 'type_change')
       AND e.created_at >= ?
       ${dstvCustomers}`,
    [periodStart]
  );

  let camCards = { totalCards: 0, pops: [] };
  if (isDstv) {
    try {
      camCards = await summarizeCamCardsByPop();
    } catch {
      camCards = { totalCards: 0, pops: [] };
    }
  }

  const revenueByMonth = monthlyRevenue.map((row) => ({
    year: Number(row.year),
    month: Number(row.month),
    label: monthLabel(Number(row.year), Number(row.month)),
    revenue: Number(row.revenue || 0),
    paymentCount: Number(row.payment_count || 0),
  }));

  const customerTrend = monthlyCustomers.map((row) => ({
    year: Number(row.year),
    month: Number(row.month),
    label: monthLabel(Number(row.year), Number(row.month)),
    added: Number(row.added || 0),
    lost: Number(row.lost || 0),
    net: Number(row.added || 0) - Number(row.lost || 0),
  }));

  const serviceActive = Number(summary.service_active || 0);
  const disconnected = Number(summary.disconnected || 0);
  const accountActive = Number(summary.account_active || 0);

  return {
    period: { months: monthsBack, from: periodStart.toISOString().slice(0, 10) },
    customers: {
      total: Number(summary.total || 0),
      /** Active service (subscription Active) — primary partner metric. */
      active: serviceActive,
      serviceActive,
      accountActive,
      disconnected,
      paused: Number(summary.paused || 0),
      cancelled: Number(summary.cancelled || 0),
      c2b: Number(summary.c2b || 0),
      b2b: Number(summary.b2b || 0),
      dstvAccounts: Number(summary.dstv_accounts || 0),
      iucAssigned: Number(summary.iuc_assigned || 0),
      iucMissing: Number(summary.iuc_missing || 0),
    },
    collections: {
      collectedPeriod: Number(periodRevenue?.revenue || 0),
      expectedNext30Days: expected30,
      expectedNext90Days: expected90,
    },
    periodMetrics: {
      revenue: Number(periodRevenue?.revenue || 0),
      added: Number(periodAdded?.count || 0),
      lost: Number(periodLost?.count || 0),
      packageChanges: Number(periodPackageChanges?.count || 0),
    },
    packageChanges: {
      upgrades: Number(changes.upgrades || 0),
      downgrades: Number(changes.downgrades || 0),
      apartmentSwitches: Number(changes.apartment_switches || 0),
      typeChanges: Number(changes.type_changes || 0),
      cancellations: Number(changes.cancellations || 0),
      disconnects: Number(changes.disconnects || 0),
    },
    revenueByMonth,
    customerTrend,
    packageMix: packageMix.map((row) => ({
      packageName: formatProductNameForDisplay(row.package_name),
      mbps: Number(row.mbps || 0),
      hasDstv: Boolean(row.has_dstv),
      subscribers: Number(row.subscribers || 0),
    })),
    buildingMix: buildingMix.map((row) => ({
      buildingName: row.building_name,
      subscribers: Number(row.subscribers || 0),
    })),
    lifecycleBreakdown: recentLifecycle.map((row) => ({
      event: row.event_type,
      count: Number(row.count || 0),
    })),
    camCards: isDstv ? camCards : undefined,
  };
}

async function getPartnerDashboard({
  months = 12,
  customerScope = "all",
  partnerType = "internet",
} = {}) {
  return runWithPartnerCustomerScope(customerScope, () =>
    loadPartnerDashboard({ months, partnerType })
  );
}

module.exports = { getPartnerDashboard };
