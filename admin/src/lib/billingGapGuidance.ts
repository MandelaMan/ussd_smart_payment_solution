import {
  formatCurrency,
  type ReconciliationMetrics,
  type ReconciliationRecommendation,
} from "./api";
import { BILLING_GAP_STATUSES, isBillingGapStatus } from "./billingReconciliationNav";
import { formatBillingIssueText } from "./formatText";

export type GapFixKind = "run" | "navigate" | "payments";

export type GapFix = {
  action: string;
  label: string;
  summary: string;
  effect: string;
  confirm: string;
  kind: GapFixKind;
  danger?: boolean;
};

type Metrics = Pick<
  ReconciliationMetrics,
  "outstandingBalance" | "expectedAmount" | "unmatchedMpesaCount" | "billingFrequency"
> | null;

function money(amount: number | null | undefined) {
  return formatCurrency(amount || 0);
}

function actionFix(
  action: string,
  summary: string,
  recommendation?: ReconciliationRecommendation | null
): GapFix {
  const detail = recommendation?.detail || "";
  switch (action) {
    case "disconnect_service":
      return {
        action,
        label: "Suspend service",
        summary,
        effect: "Stops internet today. The Zoho balance stays open so they can still pay.",
        confirm: "Suspend internet now? Zoho invoices stay open.",
        kind: "run",
        danger: true,
      };
    case "reconnect_service":
      return {
        action,
        label: "Restore service",
        summary,
        effect:
          "Moves the TISP due date forward by one billing period and turns service back on.",
        confirm: "Restore service and move the TISP due date forward by one billing period?",
        kind: "run",
      };
    case "generate_missing_invoice":
      return {
        action,
        label: "Create invoice",
        summary,
        effect:
          "Creates this period's Zoho invoice from the package price and turns automatic invoices on. Service is not changed.",
        confirm: "Create the missing Zoho invoice for this billing period?",
        kind: "run",
      };
    case "link_zoho_contact":
      return {
        action,
        label: "Link Zoho contact",
        summary,
        effect: "Creates or links the Zoho Books contact and checks recurring billing.",
        confirm: "Link this customer in Zoho Books and check recurring billing?",
        kind: "run",
      };
    case "resume_recurring_invoice":
      return {
        action,
        label: "Resume invoices",
        summary,
        effect:
          "Turns automatic invoices back on. If the profile is missing, creates one from the current package.",
        confirm: "Resume automatic invoices for this customer?",
        kind: "run",
      };
    case "allocate_payment":
      return {
        action,
        label: "Apply M-Pesa",
        summary,
        effect: "Applies the latest unallocated M-Pesa receipt to the open Zoho invoice.",
        confirm: "Apply the latest unallocated M-Pesa payment to the open invoice?",
        kind: "run",
      };
    case "contact_customer":
      return {
        action,
        label: "Email IT",
        summary,
        effect: "Sends the billing-gap note to it@sulsolutions.biz. The customer is not emailed.",
        confirm: "Send this billing note to IT only?",
        kind: "run",
      };
    case "refresh_tisp_status":
      return {
        action,
        label: "Refresh service status",
        summary,
        effect: "Reads TISP again and updates this row.",
        confirm: "Refresh the live TISP status?",
        kind: "run",
      };
    case "leave_service_active":
      return {
        action,
        label: "Keep service on",
        summary,
        effect: "Records that you are leaving service on. The unpaid gap stays open.",
        confirm: "Leave service on without suspending?",
        kind: "run",
      };
    case "correct_billing_frequency":
      return {
        action,
        label: "Update frequency",
        summary,
        effect: "Opens the customer so you can set the billing cycle to match what they pay.",
        confirm: "Open the customer to update the billing frequency?",
        kind: "navigate",
      };
    case "manual_review":
      return {
        action,
        label: "Open customer",
        summary: summary || detail || "This account needs a person to check it before billing or service changes.",
        effect: "Opens the customer record so you can correct the account.",
        confirm: "Open the customer record?",
        kind: "navigate",
      };
    case "investigate_payment":
      return {
        action,
        label: "Review payment",
        summary,
        effect: "Opens payments so you can see which M-Pesa receipt is not on an invoice.",
        confirm: "Open payments for this customer?",
        kind: "payments",
      };
    default:
      return {
        action,
        label: recommendation?.label || "Review",
        summary: summary || detail || "This billing gap needs a decision.",
        effect: detail || "Review the account before changing billing or service.",
        confirm: recommendation?.label || "Continue?",
        kind: "navigate",
      };
  }
}

function summaryForGap(status: string, metrics: Metrics): string {
  const outstanding = metrics?.outstandingBalance || 0;
  const expected = metrics?.expectedAmount || 0;
  const frequency = metrics?.billingFrequency || "monthly";

  switch (status) {
    case "connected_without_payment":
      return outstanding > 0
        ? `Internet is still on, and ${money(outstanding)} has not been paid.`
        : "Internet is still on, but Zoho shows this account is not paid up.";
    case "paid_but_disconnected":
      return "Nothing is owed, but internet is off.";
    case "no_zoho_link":
      return "This customer is not in Zoho Books, so invoices cannot be raised.";
    case "recurring_invoice_stopped":
      return "Automatic invoices have stopped, so the next bill may never be created.";
    case "missing_invoice":
      return expected > 0
        ? `No invoice was raised for this ${frequency} period. Expected ${money(expected)}.`
        : `No invoice was raised for this ${frequency} period.`;
    case "disconnected_not_invoiced":
      return expected > 0
        ? `Internet is off, and this period was never invoiced. Expected ${money(expected)}.`
        : "Internet is off, and this billing period was never invoiced.";
    case "skipped_payment":
      return outstanding > 0
        ? `A monthly invoice was left unpaid after earlier payments. ${money(outstanding)} is still open.`
        : "A monthly invoice was left unpaid after earlier payments.";
    default:
      return "Billing and service do not match.";
  }
}

function actionForGap(status: string): string {
  switch (status) {
    case "connected_without_payment":
      return "disconnect_service";
    case "paid_but_disconnected":
      return "reconnect_service";
    case "no_zoho_link":
      return "link_zoho_contact";
    case "recurring_invoice_stopped":
      return "resume_recurring_invoice";
    case "missing_invoice":
    case "disconnected_not_invoiced":
      return "generate_missing_invoice";
    case "skipped_payment":
      return "contact_customer";
    default:
      return "manual_review";
  }
}

export function describeBillingGap(input: {
  primaryStatus: string;
  statuses?: string[];
  metrics?: Metrics;
  recommendations?: ReconciliationRecommendation[];
  issueBasis?: string | null;
}): GapFix | null {
  const statuses = input.statuses?.length ? input.statuses : [input.primaryStatus];
  const gap =
    BILLING_GAP_STATUSES.find((status) => statuses.includes(status)) ||
    (isBillingGapStatus(input.primaryStatus) ? input.primaryStatus : null);
  const outstanding = input.metrics?.outstandingBalance || 0;
  const unmatched = input.metrics?.unmatchedMpesaCount || 0;
  const recommendation = input.recommendations?.[0] || null;

  if ((statuses.includes("payment_under_review") || unmatched > 0) && outstanding > 0) {
    return actionFix(
      "allocate_payment",
      `A payment is in, but ${money(outstanding)} is still open on Zoho.`,
      recommendation
    );
  }

  if (gap) {
    return actionFix(actionForGap(gap), summaryForGap(gap, input.metrics || null), recommendation);
  }

  if (!recommendation || recommendation.action === "leave_service_active") {
    return null;
  }

  return actionFix(
    recommendation.action,
    formatBillingIssueText(input.issueBasis) ||
      recommendation.detail ||
      "This account needs a check before billing or service changes.",
    recommendation
  );
}

export function describeRecommendation(
  recommendation: ReconciliationRecommendation,
  summary: string
): GapFix {
  return actionFix(recommendation.action, summary || recommendation.detail || recommendation.label, recommendation);
}
