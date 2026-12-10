const { query } = require("../config/db");
const { formatProductNameForDisplay } = require("../utils/productNameDisplay");
const { getUpcomingInvoiceForecast } = require("./billingForecastStore");
const {
  periodCollectionsSql,
  collectionDateParams,
  raisedZohoInvoiceSql,
} = require("../utils/collectedRevenueSql");

function resolveDateRange(from, to) {
  const now = new Date();
  const resolvedTo = to || now.toISOString().slice(0, 10);
  const fromDate = from
    ? new Date(from)
    : new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const resolvedFrom = from || fromDate.toISOString().slice(0, 10);
  return { from: resolvedFrom, to: resolvedTo };
}

function dateParams(from, to) {
  return [from, `${to} 23:59:59`];
}

async function getReportAnalytics({ from, to } = {}) {
  const range = resolveDateRange(from, to);
  const { from: resolvedFrom, to: resolvedTo } = range;
  const params = dateParams(resolvedFrom, resolvedTo);

  const [
    summaryRows,
    revenueTrend,
    paymentStatus,
    revenueByChannel,
    subscriberTypeMix,
    revenueByBuilding,
    packageMix,
    subscriberGrowth,
    agencyPerformance,
    lifecycleEvents,
    paymentFrequencyMix,
    tispSyncStatus,
    failureReasons,
    integrationHealth,
    arpuByBuilding,
    upcomingInvoicesForecast,
  ] = await Promise.all([
    query(
      `SELECT
        COALESCE(SUM(pay.amount), 0) AS total_revenue,
        COUNT(*) AS total_transactions,
        COUNT(*) AS success_count,
        COALESCE(AVG(pay.amount), 0) AS avg_transaction
       FROM ${periodCollectionsSql()} pay`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT pay.paid_on AS day,
        COALESCE(SUM(pay.amount), 0) AS revenue,
        COUNT(*) AS transactions,
        COUNT(*) AS success,
        0 AS failed
       FROM ${periodCollectionsSql()} pay
       GROUP BY pay.paid_on
       ORDER BY day ASC`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT
         CASE WHEN t.balance_due <= 0.5 THEN 'Settled' ELSE 'Open' END AS status,
         COUNT(*) AS count,
         COALESCE(SUM(t.total), 0) AS revenue
       FROM (
         SELECT invoice_id,
                MAX(total) AS total,
                MAX(GREATEST(COALESCE(balance_due, 0), 0)) AS balance_due
         FROM zoho_customer_invoices
         WHERE invoice_date >= ? AND invoice_date <= ?
           AND ${raisedZohoInvoiceSql("")}
         GROUP BY invoice_id
       ) t
       GROUP BY CASE WHEN t.balance_due <= 0.5 THEN 'Settled' ELSE 'Open' END`,
      [resolvedFrom, resolvedTo]
    ),
    query(
      `SELECT COALESCE(NULLIF(TRIM(pay.channel), ''), 'Unknown') AS channel,
        COUNT(*) AS count,
        COALESCE(SUM(pay.amount), 0) AS revenue
       FROM ${periodCollectionsSql()} pay
       GROUP BY COALESCE(NULLIF(TRIM(pay.channel), ''), 'Unknown')
       ORDER BY revenue DESC`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT customer_type AS type,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count
       FROM customers
       GROUP BY customer_type`
    ),
    query(
      `SELECT b.name AS building,
        COALESCE(MAX(rev.revenue), 0) AS revenue,
        COUNT(DISTINCT CASE WHEN c.status = 'active' THEN c.id END) AS subscribers
       FROM buildings b
       LEFT JOIN customers c ON c.building_id = b.id
       LEFT JOIN (
         SELECT c2.building_id, COALESCE(SUM(pay.amount), 0) AS revenue
         FROM ${periodCollectionsSql()} pay
         JOIN customers c2 ON c2.id = pay.customer_id
         GROUP BY c2.building_id
       ) rev ON rev.building_id = b.id
       GROUP BY b.id, b.name, rev.revenue
       HAVING revenue > 0 OR subscribers > 0
       ORDER BY revenue DESC
       LIMIT 10`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT p.name AS package, p.mbps,
        SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS subscribers,
        COALESCE(MAX(rev.revenue), 0) AS revenue
       FROM products p
       JOIN customers c ON c.product_id = p.id
       LEFT JOIN (
         SELECT c2.product_id, COALESCE(SUM(pay.amount), 0) AS revenue
         FROM ${periodCollectionsSql()} pay
         JOIN customers c2 ON c2.id = pay.customer_id
         GROUP BY c2.product_id
       ) rev ON rev.product_id = p.id
       GROUP BY p.id, p.name, p.mbps, rev.revenue
       HAVING subscribers > 0
       ORDER BY subscribers DESC
       LIMIT 8`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT day, SUM(new_count) AS new_subscribers, SUM(cancelled_count) AS churned
       FROM (
         SELECT DATE(created_at) AS day, COUNT(*) AS new_count, 0 AS cancelled_count
         FROM customers
         WHERE created_at >= ? AND created_at <= ?
         GROUP BY DATE(created_at)
         UNION ALL
         SELECT DATE(cancel_at) AS day, 0 AS new_count, COUNT(*) AS cancelled_count
         FROM (
           SELECT COALESCE(
             (SELECT MAX(e.created_at) FROM customer_events e
               WHERE e.customer_id = c.id AND e.event_type = 'cancel'),
             (SELECT MAX(h.moved_out_at) FROM apartment_history h
               WHERE h.customer_id = c.id AND h.reason = 'cancel'),
             c.updated_at
           ) AS cancel_at
           FROM customers c
           WHERE c.status = 'cancelled'
         ) cancelled
         WHERE cancel_at >= ? AND cancel_at <= ?
         GROUP BY DATE(cancel_at)
       ) combined
       GROUP BY day
       ORDER BY day ASC`,
      [...params, ...params]
    ),
    query(
      `SELECT a.name AS agency,
        COUNT(DISTINCT c.id) AS customers,
        COALESCE(MAX(rev.revenue), 0) AS revenue
       FROM agencies a
       LEFT JOIN customers c ON c.agency_id = a.id AND c.status = 'active'
       LEFT JOIN (
         SELECT c2.agency_id, COALESCE(SUM(pay.amount), 0) AS revenue
         FROM ${periodCollectionsSql()} pay
         JOIN customers c2 ON c2.id = pay.customer_id
         GROUP BY c2.agency_id
       ) rev ON rev.agency_id = a.id
       GROUP BY a.id, a.name, rev.revenue
       ORDER BY revenue DESC
       LIMIT 8`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    query(
      `SELECT event_type AS event, COUNT(*) AS count
       FROM customer_events
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY event_type
       ORDER BY count DESC`,
      params
    ),
    query(
      `SELECT payment_frequency AS frequency, COUNT(*) AS count
       FROM customers
       WHERE status = 'active'
       GROUP BY payment_frequency
       ORDER BY count DESC`
    ),
    query(
      `SELECT COALESCE(tisp_sync_status, 'unknown') AS status, COUNT(*) AS count
       FROM customers
       WHERE status = 'active'
       GROUP BY tisp_sync_status
       ORDER BY count DESC`
    ),
    query(
      `SELECT COALESCE(NULLIF(TRIM(result_desc), ''), 'Unknown') AS reason,
        COUNT(*) AS count
       FROM payment_transactions
       WHERE status = 'FAILED' AND created_at >= ? AND created_at <= ?
       GROUP BY reason
       ORDER BY count DESC
       LIMIT 6`,
      params
    ),
    query(
      `SELECT source,
        COUNT(*) AS total,
        SUM(CASE WHEN source = 'zoho' AND status IN ('paid','success') THEN 1
                 WHEN source = 'tisp' AND outcome = 'success' THEN 1 ELSE 0 END) AS success
       FROM integration_events
       WHERE created_at >= ? AND created_at <= ?
       GROUP BY source`,
      params
    ),
    query(
      `SELECT COALESCE(b.name, 'Unassigned') AS building,
        COALESCE(SUM(pay.amount), 0) AS revenue,
        COUNT(DISTINCT pay.customer_id) AS payers
       FROM ${periodCollectionsSql()} pay
       JOIN customers c ON c.id = pay.customer_id
       LEFT JOIN buildings b ON b.id = c.building_id
       GROUP BY b.id, b.name
       HAVING payers > 0
       ORDER BY revenue DESC
       LIMIT 8`,
      collectionDateParams(resolvedFrom, resolvedTo)
    ),
    getUpcomingInvoiceForecast({ days: 7 }),
  ]);

  const [subscriberCounts] = await query(
    `SELECT
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN created_at >= ? AND created_at <= ? THEN 1 ELSE 0 END) AS new_in_period,
      SUM(CASE
        WHEN status = 'cancelled' AND COALESCE(
          (SELECT MAX(e.created_at) FROM customer_events e
            WHERE e.customer_id = customers.id AND e.event_type = 'cancel'),
          (SELECT MAX(h.moved_out_at) FROM apartment_history h
            WHERE h.customer_id = customers.id AND h.reason = 'cancel'),
          updated_at
        ) >= ? AND COALESCE(
          (SELECT MAX(e.created_at) FROM customer_events e
            WHERE e.customer_id = customers.id AND e.event_type = 'cancel'),
          (SELECT MAX(h.moved_out_at) FROM apartment_history h
            WHERE h.customer_id = customers.id AND h.reason = 'cancel'),
          updated_at
        ) <= ?
        THEN 1 ELSE 0 END) AS churned
     FROM customers`,
    [...params, ...params]
  ).catch(() => [{ active: 0, new_in_period: 0, churned: 0 }]);

  const summary = summaryRows[0] || {};
  const totalTx = Number(summary.total_transactions || 0);
  const [gateway] = await query(
    `SELECT COUNT(*) AS attempts,
            COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END), 0) AS success_count
     FROM payment_transactions
     WHERE created_at >= ? AND created_at <= ?`,
    params
  ).catch(() => [{ attempts: 0, success_count: 0 }]);
  const gatewayAttempts = Number(gateway?.attempts || 0);

  return {
    period: range,
    summary: {
      totalRevenue: Number(summary.total_revenue || 0),
      totalTransactions: totalTx,
      successRate:
        gatewayAttempts > 0
          ? Math.round((Number(gateway.success_count || 0) / gatewayAttempts) * 100)
          : null,
      activeSubscribers: Number(subscriberCounts?.active || 0),
      newSubscribers: Number(subscriberCounts?.new_in_period || 0),
      churned: Number(subscriberCounts?.churned || 0),
      avgTransactionValue: Math.round(Number(summary.avg_transaction || 0)),
    },
    revenueTrend: revenueTrend.map((r) => ({
      day: r.day,
      revenue: Number(r.revenue),
      transactions: Number(r.transactions),
      success: Number(r.success),
      failed: Number(r.failed),
    })),
    paymentStatus: paymentStatus.map((r) => ({
      status: r.status,
      count: Number(r.count),
      revenue: Number(r.revenue),
    })),
    revenueByChannel: revenueByChannel.map((r) => ({
      channel: r.channel,
      count: Number(r.count),
      revenue: Number(r.revenue),
    })),
    subscriberTypeMix: subscriberTypeMix.map((r) => ({
      type: r.type,
      active: Number(r.active_count),
      cancelled: Number(r.cancelled_count),
    })),
    revenueByBuilding: revenueByBuilding.map((r) => ({
      building: r.building,
      revenue: Number(r.revenue),
      subscribers: Number(r.subscribers),
    })),
    packageMix: packageMix.map((r) => ({
      package: r.mbps
        ? `${formatProductNameForDisplay(r.package)} (${r.mbps}M)`
        : formatProductNameForDisplay(r.package),
      subscribers: Number(r.subscribers),
      revenue: Number(r.revenue),
    })),
    subscriberGrowth: subscriberGrowth.map((r) => ({
      day: r.day,
      new: Number(r.new_subscribers),
      churned: Number(r.churned),
    })),
    agencyPerformance: agencyPerformance.map((r) => ({
      agency: r.agency,
      customers: Number(r.customers),
      revenue: Number(r.revenue),
    })),
    lifecycleEvents: lifecycleEvents.map((r) => ({
      event: r.event,
      count: Number(r.count),
    })),
    paymentFrequencyMix: paymentFrequencyMix.map((r) => ({
      frequency: r.frequency,
      count: Number(r.count),
    })),
    tispSyncStatus: tispSyncStatus.map((r) => ({
      status: r.status,
      count: Number(r.count),
    })),
    failureReasons: failureReasons.map((r) => ({
      reason: r.reason,
      count: Number(r.count),
    })),
    integrationHealth: integrationHealth.map((r) => ({
      source: r.source,
      total: Number(r.total),
      success: Number(r.success),
      failed: Number(r.total) - Number(r.success),
    })),
    arpuByBuilding: arpuByBuilding.map((r) => {
      const payers = Number(r.payers);
      const revenue = Number(r.revenue);
      return {
        building: r.building,
        arpu: payers > 0 ? Math.round(revenue / payers) : 0,
        payers,
        revenue,
      };
    }),
    upcomingInvoices: {
      windowStart: upcomingInvoicesForecast.windowStart,
      windowEnd: upcomingInvoicesForecast.windowEnd,
      invoiceCount: upcomingInvoicesForecast.invoiceCount,
      anticipatedAmount: upcomingInvoicesForecast.anticipatedAmount,
    },
  };
}

module.exports = { getReportAnalytics };
