#!/usr/bin/env node
/**
 * Delete Zoho recurring invoices (active or stopped) left on cancelled C2B
 * customers' Zoho contacts. Contacts still linked to a non-cancelled customer
 * are skipped.
 *
 * Usage:
 *   node scripts/delete-cancelled-recurring.js           # dry-run
 *   node scripts/delete-cancelled-recurring.js --execute # delete
 */
require("dotenv").config();
const { query } = require("../api/config/db");
const {
  listContactRecurringInvoices,
  deleteMatchedRecurringForCustomer,
} = require("../api/services/customerZohoSync");
const { recurringIdsForCustomerRemoval } = require("../api/utils/zohoRecurrence");
const integrationSnapshot = require("../api/repositories/integrationSnapshot.repository");

const EXECUTE = process.argv.includes("--execute");

function liveNumber(customerNumber) {
  return String(customerNumber || "")
    .trim()
    .toUpperCase()
    .replace(/-CXL-\d+$/i, "");
}

async function contactSharedWithActiveCustomer(contactId) {
  if (!contactId) return false;
  const rows = await query(
    `SELECT c.id
       FROM zoho_customer_contacts z
       JOIN customers c ON c.id = z.customer_id
      WHERE z.zoho_contact_id = ? AND LOWER(c.status) <> 'cancelled'
      LIMIT 1`,
    [contactId]
  );
  return rows.length > 0;
}

async function main() {
  const customers = await query(
    `SELECT c.id, c.customer_number, z.zoho_contact_id
       FROM customers c
       JOIN zoho_customer_contacts z ON z.customer_id = c.id
      WHERE LOWER(c.status) = 'cancelled'
        AND UPPER(COALESCE(c.customer_type, 'C2B')) = 'C2B'
        AND z.zoho_contact_id IS NOT NULL AND z.zoho_contact_id <> ''
      ORDER BY c.id`
  );

  console.log(
    `${EXECUTE ? "EXECUTE" : "DRY-RUN"}: ${customers.length} cancelled C2B customer(s) with a Zoho contact`
  );

  let found = 0;
  let deleted = 0;
  let failed = 0;
  const seenContacts = new Set();

  for (const row of customers) {
    const contactId = String(row.zoho_contact_id);
    const number = liveNumber(row.customer_number);
    const archived = String(row.customer_number || "").trim().toUpperCase();
    const key = `${contactId}:${number}`;
    if (seenContacts.has(key)) continue;
    seenContacts.add(key);

    if (await contactSharedWithActiveCustomer(contactId)) {
      console.log(`skip ${archived}: contact ${contactId} linked to an active customer`);
      continue;
    }

    let ids = [];
    try {
      const rows = await listContactRecurringInvoices(contactId);
      ids = recurringIdsForCustomerRemoval(rows, [number, archived], contactId);
    } catch (e) {
      console.warn(`list ${archived} (${contactId}) failed: ${e.message || e}`);
      failed += 1;
      continue;
    }
    if (!ids.length) continue;
    found += ids.length;
    console.log(`${archived}: ${ids.length} recurring profile(s) ${ids.join(", ")}`);

    if (!EXECUTE) continue;
    const result = await deleteMatchedRecurringForCustomer(contactId, number, archived);
    deleted += result.deleted;
    failed += result.failed;
    if (result.failed) {
      console.warn(`  still present: ${result.remainingIds.join(", ")} ${result.errors.join("; ")}`);
    } else {
      await integrationSnapshot.replaceRecurringInvoices(row.id, []).catch(() => {});
    }
  }

  console.log(
    EXECUTE
      ? `Done. deleted=${deleted} failed=${failed}`
      : `Found ${found} profile(s). Re-run with --execute to delete.`
  );
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
