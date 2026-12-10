import type { BillingModuleId } from "./billingReconciliationNav";

export type BillingGuideId = BillingModuleId | "sync" | "metrics";

export type BillingGuide = {
  id: BillingGuideId;
  title: string;
  whenToUse: string;
  steps: string[];
  whereToCheck: string[];
};

export const BILLING_RECONCILIATION_GUIDES: BillingGuide[] = [
  {
    id: "metrics",
    title: "Financial summary strip",
    whenToUse:
      "Use the top row of figures to see portfolio health before drilling into individual customers.",
    steps: [
      "Outstanding — total open Zoho invoice balance across matched customers.",
      "Revenue at Risk — expected subscription revenue from customers with billing or service issues.",
      "Expected (month) vs Collected (month) — compare what should have been billed against M-Pesa and Zoho payments this month.",
      "Collection Rate — if low, start with Billing Gaps and Manual Review.",
      "Customers with Issues — count of dashboard customers flagged in the modules below.",
    ],
    whereToCheck: [
      "Run Sync on this page to refresh figures from Zoho, M-Pesa, and TISP.",
      "Open Reports for longer-term revenue trends.",
      "Use Transactions for raw M-Pesa payment history.",
    ],
  },
  {
    id: "sync",
    title: "Keeping data fresh",
    whenToUse: "Counts look stale, a customer was just fixed, or you need the latest Zoho/TISP status.",
    steps: [
      "Click Sync on Billing (or Settings → Synchronization for full integration jobs).",
      "Wait for the progress banner to finish — quick sync uses cached DB snapshots where possible.",
      "Search a customer in Billing Gaps to force a live Zoho lookup for that account only.",
      "After fixing a customer in Customers, use Retry billing or TISP sync on their profile.",
    ],
    whereToCheck: [
      "Settings → Synchronization — job history and integration health.",
      "Customer detail — TISP sync status and Zoho invoice panel.",
      "Settings → Logs — API errors from Zoho or TISP.",
    ],
  },
  {
    id: "billing-gaps",
    title: "Billing gaps (Zoho & TISP)",
    whenToUse:
      "Service and billing are out of sync — free service while overdue, paid but disconnected, missing Zoho setup, or invoice gaps.",
    steps: [
      "Read What's wrong — it states the mismatch in one sentence, such as internet on while a balance is unpaid.",
      "Use Fix on the row. It runs the step that closes that gap: suspend or restore service, create the invoice, link Zoho, apply M-Pesa, or email the customer.",
      "Service on, unpaid — Fix suspends internet. If an M-Pesa receipt is sitting unallocated, Fix applies that payment instead of suspending.",
      "Paid, service off — Fix restores service and moves the TISP due date forward by one billing period.",
      "Not in Zoho Books — Fix links the Zoho contact. No invoice this period or Off and not invoiced — Fix creates the Zoho invoice. Invoices stopped — Fix resumes automatic invoices.",
      "Missed a month — Fix emails the customer about the skipped payment.",
      "Expand a row for dates, system checks, and any extra steps (keep service on, review a payment, open the customer).",
      "Browse shows up to 10 local records. Search a customer to live-check Zoho invoices, payments, and TISP.",
    ],
    whereToCheck: [
      "Customers → customer detail → Billing & Zoho sections.",
      "Zoho Books — Contacts and Invoices for the customer name (not only customer number).",
      "TISP — account status and due date on the customer profile.",
    ],
  },
  {
    id: "manual-review",
    title: "Manual review cases",
    whenToUse:
      "Sync errors, conflicting data, or validations that need a human decision.",
    steps: [
      "Read the issue label on each row — it describes the validation that failed.",
      "Expand the customer panel and review System status for TISP vs Zoho mismatch.",
      "Fix the root cause (wrong reference, duplicate invoice, frequency mismatch, etc.).",
      "Re-run Sync or refresh that customer from their profile.",
      "If the issue persists, check Settings → Logs for the underlying API message.",
    ],
    whereToCheck: [
      "Customer expand panel — validations and recommended actions.",
      "Settings → Logs — filter by customer number or zoho/tisp service.",
      "Settings → Synchronization — failed job details.",
    ],
  },
];
