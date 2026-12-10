/**
 * ORDER BY fragments for the customer list.
 * Each function receives ASC or DESC and keeps blank values last in both directions.
 * The expressions match the text shown in the customers table, not a hidden column.
 */

function customerName(dir) {
  const displayed = `LOWER(TRIM(CASE
    WHEN LOWER(COALESCE(c.premise_type, '')) = 'shop'
      AND NULLIF(TRIM(c.business_name), '') IS NOT NULL
    THEN TRIM(c.business_name)
    ELSE TRIM(CONCAT_WS(' ',
      NULLIF(TRIM(c.first_name), ''),
      NULLIF(TRIM(c.middle_name), ''),
      NULLIF(TRIM(c.last_name), '')
    ))
  END))`;
  return `(${displayed} = '' OR ${displayed} IS NULL) ASC, ${displayed} ${dir}, c.id ASC`;
}

/** Prefix, then the first number, then the remainder. SKY-902 sorts before SKY-1006. */
function customerNumber(dir) {
  const raw = `UPPER(TRIM(c.customer_number))`;
  const prefix = `COALESCE(REGEXP_SUBSTR(${raw}, '^[^0-9]*'), '')`;
  const num = `CAST(NULLIF(REGEXP_SUBSTR(${raw}, '[0-9]+'), '') AS UNSIGNED)`;
  const rest = `COALESCE(REGEXP_REPLACE(${raw}, '^[^0-9]*[0-9]*', ''), '')`;
  return `(${raw} = '') ASC, ${prefix} ${dir}, (${num} IS NULL) ASC, ${num} ${dir}, ${rest} ${dir}`;
}

/** Price is the bold line in the Package cell; speed is the line under it. */
function packagePrice(dir) {
  return `(c.package_price IS NULL) ASC, c.package_price ${dir}, (p.mbps IS NULL) ASC, p.mbps ${dir}`;
}

function productMbps(dir) {
  return `(p.mbps IS NULL) ASC, p.mbps ${dir}, (c.package_price IS NULL) ASC, c.package_price ${dir}`;
}

function paymentFrequency(dir) {
  const rank = `CASE LOWER(COALESCE(c.payment_frequency, ''))
    WHEN 'monthly' THEN 1
    WHEN 'quarterly' THEN 2
    WHEN 'yearly' THEN 3
    WHEN 'custom' THEN 4
    ELSE 5
  END`;
  return `${rank} ${dir}, COALESCE(c.custom_period_days, 0) ${dir}, c.id ASC`;
}

/** Same labels the status cell shows: Active, Cancelled, Paused, Paused indefinitely, Suspended. */
function subscriptionStatus(dir) {
  const label = `CASE
    WHEN c.status = 'cancelled' THEN 'cancelled'
    WHEN LOWER(COALESCE(c.subscription_status, '')) LIKE '%cancel%' THEN 'cancelled'
    WHEN LOWER(TRIM(COALESCE(c.subscription_status, ''))) = 'active'
      OR LOWER(COALESCE(c.subscription_status, '')) LIKE 'active %' THEN 'active'
    WHEN LOWER(COALESCE(c.subscription_status, '')) LIKE '%indefinite%' THEN 'paused indefinitely'
    WHEN LOWER(COALESCE(c.subscription_status, '')) LIKE '%pause%' THEN 'paused'
    ELSE 'suspended'
  END`;
  return `${label} ${dir}, c.id ASC`;
}

/** Calendar order. Missing dates stay at the bottom for both directions. */
function tispDueDate(dir) {
  const parsed = `COALESCE(
    STR_TO_DATE(LEFT(NULLIF(TRIM(ts.due_date), ''), 10), '%Y-%m-%d'),
    STR_TO_DATE(SUBSTRING_INDEX(NULLIF(TRIM(ts.due_date), ''), ' ', 3), '%d %b %Y')
  )`;
  return `(${parsed} IS NULL) ASC, ${parsed} ${dir}, c.id ASC`;
}

module.exports = {
  customerName,
  customerNumber,
  packagePrice,
  productMbps,
  paymentFrequency,
  subscriptionStatus,
  tispDueDate,
};
