import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Box,
  Button,
  Dialog,
  Field,
  Flex,
  IconButton,
  Input,
  Stack,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react";
import type { IconType } from "react-icons";
import {
  FiAlertTriangle,
  FiCalendar,
  FiCheckCircle,
  FiCreditCard,
  FiFileText,
  FiInfo,
  FiMonitor,
  FiPackage,
  FiRefreshCw,
  FiRepeat,
  FiUser,
  FiWifi,
  FiX,
  FiXCircle,
} from "react-icons/fi";
import { isApartonetCustomer } from "../../lib/customerStatus";
import { Link as RouterLink } from "react-router-dom";
import {
  api,
  ApiError,
  formatCurrency,
  formatDate,
  formatDateOnly,
  type Customer,
  type CustomerNoteItem,
  type CustomerConnectionCycle,
  type CustomerConnectionLogs,
  type CustomerPayment,
  type CustomerZohoStatus,
  type ZohoInvoice,
} from "../../lib/api";
import {
  isOverdueZohoInvoice,
  summarizeOverdueZohoInvoices,
} from "../../lib/zohoInvoiceStatus";
import { formatCustomerIpDisplay } from "../../lib/buildingIpRules";
import { formatCustomerPackageLabel, formatTitleCase } from "../../lib/formatText";
import { customerDisplayTitle, isShopPremise } from "../../lib/premise";
import { displayCustomerStatus, normalizeSubscriptionStatus } from "../../lib/customerStatus";
import { addCalendarDays, pauseAwayDays, pauseBalanceLabel, pauseCreditLabel, resolvePauseBalance } from "../../lib/pauseCredit";
import {
  parseRetryAfterSeconds,
  SYNC_COOLDOWN_MS,
  useSyncCooldown,
} from "../../hooks/useSyncCooldown";
import { useTableSort } from "../../hooks/useTableSort";
import { sortRows } from "../../lib/tableSort";
import { DataTableLoadingSkeleton, TransactionExpandSkeleton } from "../PageSkeletons";
import { SkeletonBlock } from "../ui/SkeletonBlock";
import { toaster } from "../ui/toaster";
import {
  CustomerActionMenu,
  type CustomerAction,
} from "./CustomerActionMenu";
import { TabStrip } from "../ui/TabStrip";
import { suggestNoteAction } from "../../lib/noteActions";
import {
  CustomerNoteCard,
  CustomerNoteTrail,
  EMPTY_NOTE_ACTION,
  NoteActionFields,
  noteActionError,
  reminderSavedMessage,
  type NoteActionDraft,
} from "./CustomerNoteCard";
import { useAuth } from "../../lib/authContext";
import { canViewDstvSerial, hasPermission, isDstvPartner } from "../../lib/rbac";
import { DataTable, DataTableColumnHeader, DataTableSortHeader, dataTableCellProps } from "../ui/DataTable";
import { TextStatus } from "../ui/TextStatus";
import { DetailCard, DetailGrid } from "../module/EntityExpandShell";
import { DstvSerialMissingBadge } from "./DstvSerialMissingBadge";
import { CatalogPackageMissingBadge } from "./CatalogPackageMissingBadge";
import { AppDialog } from "../ui/AppDialog";
import { InvoiceStkPromptDialog } from "../billing/InvoiceStkPromptDialog";
import { canPromptZohoInvoiceStk } from "../../lib/invoiceStk";
import { SelectField } from "../ui/SelectField";
import { DateField } from "../ui/DateField";
import { todayYmd } from "../../lib/advanceDueDate";
import {
  extraTvCount,
  extraTvFee,
  EXTRA_TV_UNIT_FEE,
  packageIncludesTv,
} from "../../lib/extraTv";
import {
  decoderSerialSlots,
  extraDecoderFee,
  EXTRA_DECODER_UNIT_FEE,
} from "../../lib/extraDecoder";

type Props = {
  customerId: number;
  onAction: (customer: Customer, action: CustomerAction) => void;
  onClose?: () => void;
  onCustomerUpdated?: (customer: Customer) => void;
  readOnly?: boolean;
  allowPermanentDelete?: boolean;
  hidePricing?: boolean;
  hideFinancials?: boolean;
};

const ALL_TABS = [
  { id: "status", label: "Status" },
  { id: "package", label: "Package" },
  { id: "connection", label: "Connection" },
  { id: "contact", label: "Contact info" },
  { id: "notes", label: "Notes" },
  { id: "invoices", label: "Invoices" },
  { id: "payments", label: "Payments" },
  { id: "logs", label: "Logs" },
] as const;

type TabId = (typeof ALL_TABS)[number]["id"];

const NOTES_MAX_LENGTH = 4000;

const SOURCE_LABELS: Record<string, string> = {
  mpesa: "M-Pesa",
  zoho: "Zoho",
  tisp: "TISP",
};

const SOURCE_COLORS: Record<string, string> = {
  mpesa: "brand",
  zoho: "blue",
  tisp: "teal",
};

const expandPanelMotion = {
  animation: "customer-expand-in 0.3s ease-out",
  "@keyframes customer-expand-in": {
    from: { opacity: 0, transform: "translateY(-8px)" },
    to: { opacity: 1, transform: "translateY(0)" },
  },
} as const;

function mobileHeaderOffset() {
  if (typeof window === "undefined") return 0;
  if (!window.matchMedia("(max-width: 1023px)").matches) return 0;
  const header = document.querySelector<HTMLElement>(".mobile-page-header");
  if (!header || getComputedStyle(header).display === "none") return 0;
  return Math.ceil(header.getBoundingClientRect().height) + 8;
}

function scrollPanelIntoView(el: HTMLElement | null) {
  if (!el) return;
  window.requestAnimationFrame(() => {
    const headerOffset = mobileHeaderOffset();
    if (headerOffset > 0) {
      el.style.scrollMarginTop = `${headerOffset}px`;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

function pauseCreditDaysFor(customer: Customer): number {
  if (customer.pauseCreditDays != null && customer.pauseCreditDays > 0) {
    return customer.pauseCreditDays;
  }
  return pauseAwayDays(customer.pauseStartDate, customer.pauseEndDate);
}

function toIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = String(value).trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (iso) return iso[1];
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${parsed.getFullYear()}-${month}-${day}`;
}

function pauseNextDueLabel(customer: Customer, tispDueDate?: string | null): string | null {
  const stored = toIsoDate(customer.pauseCreditedDueDate);
  if (stored) return formatDateOnly(stored);
  const days = pauseCreditDaysFor(customer);
  if (days <= 0) return null;
  const base =
    toIsoDate(customer.pauseOriginalDueDate) ||
    toIsoDate(customer.tispDueDate) ||
    toIsoDate(tispDueDate);
  if (!base) return null;
  return formatDateOnly(addCalendarDays(base, days));
}

function formatPauseCreditDetail(customer: Customer): string | null {
  const balance = resolvePauseBalance(customer);
  const days = pauseCreditDaysFor(customer);
  if (days <= 0 && !customer.pauseStartDate && balance.used <= 0) return null;
  const away =
    customer.pauseStartDate && customer.pauseEndDate
      ? `Last stay ${formatDateOnly(customer.pauseStartDate)} → ${formatDateOnly(customer.pauseEndDate)}`
      : null;
  const remaining =
    balance.used > 0 || balance.exhausted ? pauseBalanceLabel(balance) : null;
  if (days <= 0) return [remaining, away].filter(Boolean).join(" · ") || null;
  const credited = customer.pauseCreditAppliedAt
    ? `${pauseCreditLabel(days)} added to the last subscription`
    : `${pauseCreditLabel(days)} will be added to the next subscription`;
  const nextDue = pauseNextDueLabel(customer);
  const due =
    !customer.pauseCreditAppliedAt && nextDue ? `next due ${nextDue}` : null;
  return [remaining, credited, away, due].filter(Boolean).join(" · ");
}

function formatRelativeTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr} hour${diffHr === 1 ? "" : "s"} ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} day${diffDay === 1 ? "" : "s"} ago`;
}

function buildZohoStatusFromInvoices(
  invoices: ZohoInvoice[],
  linked: boolean,
  zohoContactId: string | null = null,
  billing?: Pick<
    CustomerZohoStatus,
    | "billedViaAgency"
    | "agencyName"
    | "billingNote"
    | "lastSyncedAt"
    | "fromSnapshot"
    | "cacheFresh"
    | "creditBalance"
    | "hasFormerTenantInvoices"
    | "formerTenantInvoiceCount"
  >
): CustomerZohoStatus {
  const { overdueCount, totalOverdueBalance } = summarizeOverdueZohoInvoices(invoices);
  const creditBalance = Number(billing?.creditBalance) || 0;
  return {
    linked,
    zohoContactId,
    invoices,
    invoiceCount: invoices.length,
    unpaidCount: overdueCount,
    totalBalanceDue: totalOverdueBalance,
    creditBalance: creditBalance > 0 ? creditBalance : 0,
    hasFormerTenantInvoices: billing?.hasFormerTenantInvoices === true,
    formerTenantInvoiceCount: Number(billing?.formerTenantInvoiceCount) || 0,
    billedViaAgency: billing?.billedViaAgency,
    agencyName: billing?.agencyName,
    billingNote: billing?.billingNote,
    lastSyncedAt: billing?.lastSyncedAt,
    fromSnapshot: billing?.fromSnapshot,
    cacheFresh: billing?.cacheFresh,
  };
}

type CustomerIntegrationsSummary = Awaited<
  ReturnType<typeof api.getCustomerIntegrations>
>;

type CustomerOltStatus = Awaited<ReturnType<typeof api.getCustomerOltStatus>> & {
  checkedAt?: string;
};

function formatOnuPhaseStatus(phase: string | null | undefined): string | null {
  if (!phase) return null;
  const key = String(phase).trim().toLowerCase();
  const map: Record<string, string> = {
    working: "Online",
    offline: "Offline",
    los: "Signal loss",
    dyinggasp: "Power loss",
    authfail: "Auth failed",
    logging: "Connecting…",
    syncmib: "Syncing…",
  };
  return map[key] || phase;
}

function formatOnuAdminStatus(status: string | null | undefined): string | null {
  if (!status) return null;
  const key = String(status).trim().toUpperCase();
  if (key === "ENABLE") return "Active";
  if (key === "DISABLE") return "Disabled on OLT";
  return status;
}

function formatOnuLabel(description: string | null | undefined): string | null {
  const raw = String(description || "").trim();
  if (!raw) return null;
  // Descriptions often look like "GPON0/1:2--TEJ-CAFE"
  const parts = raw.split(/--+/);
  const label = (parts[parts.length - 1] || raw).replace(/^[-:\s]+/, "").trim();
  return label || raw;
}

function formatOpticalDistance(rtt: number | null | undefined): string | null {
  if (rtt == null || Number.isNaN(Number(rtt))) return null;
  const n = Number(rtt);
  if (n <= 0) return null;
  return `${n} m`;
}

function formatOltSkipReason(reason: string | null | undefined): string {
  switch (reason) {
    case "no_building_olt_host":
    case "no_olts_configured":
      return "No OLT on building";
    case "no_olt_credentials":
      return "OLT login not set";
    case "no_olt_mac":
      return "OLT not configured";
    default:
      return "Not linked";
  }
}

type StatusTone = "ok" | "warn" | "bad" | "neutral";

type StatusNarration = {
  label: string;
  text: string;
  tone: StatusTone;
  detail?: string | null;
  linkTo?: string | null;
  linkLabel?: string | null;
};

function narrationToneColor(tone: StatusTone) {
  if (tone === "ok") return "green.700";
  if (tone === "warn") return "orange.700";
  if (tone === "bad") return "red.700";
  return "fg";
}

const TONE_STYLES: Record<
  StatusTone,
  {
    accent: string;
    iconBg: string;
    iconColor: string;
    badgeBg: string;
    badgeColor: string;
    badgeLabel: string;
    border: string;
  }
> = {
  ok: {
    accent: "green.500",
    iconBg: "green.50",
    iconColor: "green.600",
    badgeBg: "green.50",
    badgeColor: "green.700",
    badgeLabel: "Good",
    border: "green.100",
  },
  warn: {
    accent: "orange.400",
    iconBg: "orange.50",
    iconColor: "orange.600",
    badgeBg: "orange.50",
    badgeColor: "orange.800",
    badgeLabel: "Attention",
    border: "orange.100",
  },
  bad: {
    accent: "red.500",
    iconBg: "red.50",
    iconColor: "red.600",
    badgeBg: "red.50",
    badgeColor: "red.700",
    badgeLabel: "Issue",
    border: "red.100",
  },
  neutral: {
    accent: "gray.400",
    iconBg: "gray.50",
    iconColor: "gray.500",
    badgeBg: "gray.50",
    badgeColor: "gray.600",
    badgeLabel: "Info",
    border: "border.muted",
  },
};

function narrationIcon(label: string): IconType {
  const key = label.trim().toLowerCase();
  if (key === "tisp" || key === "status" || key === "internet status") return FiWifi;
  if (key === "due date") return FiCalendar;
  if (key === "contact") return FiUser;
  if (key === "invoice") return FiFileText;
  if (key === "payment") return FiCreditCard;
  if (key.includes("recurring")) return FiRepeat;
  if (key === "media server" || key === "iptv" || key === "access") return FiMonitor;
  if (key === "package" || key === "iptv package") return FiPackage;
  return FiInfo;
}

function mediaServerAccessLabel(status: string | null | undefined): string {
  const key = String(status || "").trim().toLowerCase();
  if (key === "active") return "Active";
  if (key === "disconnected") return "Disconnected";
  if (key === "expired") return "Expired";
  if (key === "no_subscription") return "No subscription";
  if (!key) return "Unknown";
  return formatTitleCase(key.replace(/_/g, " "));
}

function buildMediaServerNarrations(
  customer: Customer,
  integrations: CustomerIntegrationsSummary | null
): StatusNarration[] {
  const iptv = integrations?.iptv;
  const apartonet = isApartonetCustomer(customer);
  const categoryLabel =
    iptv?.categoryLabel ||
    (String(customer.categoryCode || "").toLowerCase() === "internet_dstv_apartonet"
      ? "Apartonet + DSTV"
      : String(customer.categoryCode || "").toLowerCase() === "internet_apartonet"
        ? "Apartonet"
        : null);

  if (!apartonet && iptv?.applicable === false) {
    return [
      {
        label: "Media server",
        text: "Not required for this package.",
        tone: "neutral",
        detail: "Only Apartonet / Apartonet + DSTV customers are provisioned on Startlyx.",
      },
    ];
  }

  if (!iptv) {
    return [
      {
        label: "Media server",
        text: apartonet
          ? "Media server status unavailable."
          : "Not required for this package.",
        tone: apartonet ? "warn" : "neutral",
      },
    ];
  }

  if (!iptv.configured) {
    return [
      {
        label: "Media server",
        text: "Startlyx is not configured.",
        tone: "warn",
        detail: "Set admin credentials under IPTV → Settings.",
      },
      {
        label: "Package",
        text: categoryLabel || "Apartonet",
        tone: "neutral",
      },
    ];
  }

  if (
    iptv.error &&
    !iptv.onMediaServer &&
    iptv.reason !== "no_iptv_user"
  ) {
    return [
      {
        label: "Media server",
        text: "Could not load media-server status.",
        tone: "warn",
        detail: iptv.error,
      },
      {
        label: "Package",
        text: categoryLabel || "Apartonet",
        tone: "neutral",
      },
    ];
  }

  if (!iptv.onMediaServer || iptv.reason === "no_iptv_user") {
    return [
      {
        label: "Media server",
        text: "Customer not found on media server.",
        tone: "warn",
        detail: customer.customerNumber
          ? `No Startlyx user for ${customer.customerNumber}. Use Create on media server after the default IPTV package is set.`
          : "Use Create on media server after the default IPTV package is set.",
      },
      {
        label: "Package",
        text: categoryLabel || "Apartonet",
        tone: "neutral",
      },
    ];
  }

  const access = String(iptv.accessStatus || "").toLowerCase();
  const accessTone: StatusTone =
    access === "active"
      ? "ok"
      : access === "disconnected" || access === "expired" || access === "no_subscription"
        ? "bad"
        : "warn";

  return [
    {
      label: "Access",
      text:
        access === "active"
          ? "Active on media server."
          : `${mediaServerAccessLabel(iptv.accessStatus)} on media server.`,
      tone: accessTone,
      detail: iptv.username
        ? `Username ${iptv.username}${iptv.iptvUserId ? ` · id ${iptv.iptvUserId}` : ""}`
        : iptv.iptvUserId
          ? `Startlyx id ${iptv.iptvUserId}`
          : null,
    },
    {
      label: "Package",
      text: iptv.packageName
        ? `${iptv.packageName}${categoryLabel ? ` · ${categoryLabel}` : ""}`
        : categoryLabel || "Apartonet",
      tone: access === "active" ? "ok" : "neutral",
      detail: iptv.error || null,
    },
  ];
}

function toneBadgeIcon(tone: StatusTone): IconType {
  if (tone === "ok") return FiCheckCircle;
  if (tone === "warn") return FiAlertTriangle;
  if (tone === "bad") return FiXCircle;
  return FiInfo;
}

function formatInvoiceDateLabel(value: string | null | undefined): string | null {
  const formatted = value ? formatDateOnly(value) : null;
  return formatted && formatted !== "—" ? formatted : null;
}

function formatKnownCurrency(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return formatCurrency(Number(value));
}

function formatInvoiceAmountLabel(invoice: ZohoInvoice | null | undefined): string | null {
  if (!invoice) return null;
  const total = formatKnownCurrency(invoice.total);
  const balance =
    invoice.balanceDue != null && Number.isFinite(Number(invoice.balanceDue))
      ? Number(invoice.balanceDue)
      : null;
  if (!total) {
    return balance != null && balance > 0 ? formatCurrency(balance) : null;
  }
  if (
    balance != null &&
    balance > 0 &&
    invoice.total != null &&
    Math.abs(balance - Number(invoice.total)) >= 1
  ) {
    return `${total} · ${formatCurrency(balance)} outstanding`;
  }
  return total;
}

function formatInvoiceDateDetail(invoice: ZohoInvoice | null | undefined): string | null {
  if (!invoice) return null;
  const sent = formatInvoiceDateLabel(invoice.date);
  const due = formatInvoiceDateLabel(invoice.dueDate);
  const parts: string[] = [];
  if (sent) parts.push(`Sent ${sent}`);
  if (due) parts.push(`Due ${due}`);
  return parts.length ? parts.join(" · ") : null;
}

function formatLastInvoiceDetail(
  dates: string | null,
  amount: string | null
): string | null {
  const parts = [dates, amount].filter(Boolean);
  return parts.length ? `Last invoice: ${parts.join(" · ")}` : null;
}

/** Short status line for the current (latest / overdue) invoice card. */
function formatCurrentInvoiceStatusText(
  invoice: ZohoInvoice | null | undefined
): string {
  if (!invoice) return "No current invoice.";
  const status = String(invoice.status || "").trim().toLowerCase();
  const balance = Number(invoice.balanceDue);
  const hasBalance = Number.isFinite(balance);

  if (status.includes("paid") && !status.includes("partial")) {
    return "Current invoice paid.";
  }
  if (status.includes("partial")) return "Current invoice partially paid.";
  if (status.includes("overdue") || isOverdueZohoInvoice(invoice)) {
    return "Current invoice overdue.";
  }
  if (
    status === "sent" ||
    status === "unpaid" ||
    status === "viewed" ||
    status === "open" ||
    (hasBalance && balance > 0)
  ) {
    return "Current invoice unpaid.";
  }
  if (status === "draft") return "Current invoice is a draft.";
  if (status.includes("void")) return "Current invoice voided.";
  if (hasBalance && balance <= 0) return "Current invoice paid.";
  if (status) return `Current invoice ${status.replace(/_/g, " ")}.`;
  return "Current invoice status unknown.";
}

function currentInvoiceStatusTone(
  invoice: ZohoInvoice | null | undefined
): StatusTone {
  if (!invoice) return "neutral";
  const status = String(invoice.status || "").trim().toLowerCase();
  const balance = Number(invoice.balanceDue);
  const hasBalance = Number.isFinite(balance);
  if (isOverdueZohoInvoice(invoice) || status.includes("overdue")) return "bad";
  if (
    status.includes("partial") ||
    status === "sent" ||
    status === "unpaid" ||
    status === "viewed" ||
    status === "open" ||
    (hasBalance && balance > 0)
  ) {
    return "warn";
  }
  if (status === "draft" || status.includes("void")) return "neutral";
  return "ok";
}

function formatActiveRecurringText(
  nextDate: string | null | undefined,
  amount: number | null | undefined
): string {
  const next = nextDate ? formatDateOnly(nextDate) : null;
  const nextLabel = next && next !== "—" ? next : null;
  const money = formatKnownCurrency(amount);
  if (nextLabel && money) return `Active. Next invoice ${nextLabel} · ${money}.`;
  if (nextLabel) return `Active. Next invoice ${nextLabel}.`;
  if (money) return `Active. ${money}.`;
  return "Recurring invoice is active.";
}

function pickInvoiceForStatus(invoices: ZohoInvoice[]): ZohoInvoice | null {
  if (!invoices.length) return null;
  const overdue = invoices.filter(isOverdueZohoInvoice);
  if (overdue.length) {
    return [...overdue].sort(
      (a, b) =>
        new Date(a.dueDate || a.date || 0).getTime() -
        new Date(b.dueDate || b.date || 0).getTime()
    )[0];
  }
  return [...invoices].sort(
    (a, b) =>
      new Date(b.date || b.dueDate || 0).getTime() -
      new Date(a.date || a.dueDate || 0).getTime()
  )[0];
}

function isTispDueDatePast(value: string | null | undefined): boolean {
  if (!value) return false;
  const s = String(value).trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const due = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(s);
  if (Number.isNaN(due.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);
  return due < today;
}

function buildTispDueNarration(
  dueLabel: string | null,
  expires: boolean,
  tone?: StatusTone,
  booksOverdue = false
): StatusNarration {
  return {
    label: "Due date",
    text: dueLabel
      ? booksOverdue
        ? `TISP due ${dueLabel} must match the Zoho overdue invoice due date — aligning now.`
        : expires
          ? `Internet expires on ${dueLabel}.`
          : `Due date is ${dueLabel}.`
      : "No due date on TISP.",
    tone: tone ?? (dueLabel ? "ok" : "neutral"),
  };
}

function buildTispNarrations(
  customer: Customer,
  integrations: CustomerIntegrationsSummary | null,
  zohoStatus: CustomerZohoStatus | null = null
): StatusNarration[] {
  // DSTV Only has no ISP bandwidth — never expected on TISP.
  if (
    customer.categoryCode === "dstv_only" ||
    customer.tispSyncStatus === "skipped" ||
    String(customer.productName || "")
      .toLowerCase()
      .includes("dstv only")
  ) {
    return [
      {
        label: "Internet status",
        text: "DSTV Only — billed in Zoho, not TISP.",
        tone: "ok",
      },
    ];
  }

  const booksOverdueCount = Number(zohoStatus?.unpaidCount) || 0;
  const booksOverdueBalance = Number(zohoStatus?.totalBalanceDue) || 0;

  // Due date must be driven by the latest TISP-derived due date
  // (integration snapshot / TISP sync), not by any locally-estimated customer field.
  const due = integrations?.tispDueDate
    ? formatDateOnly(integrations.tispDueDate)
    : null;
  const dueLabel = due && due !== "—" ? due : null;
  const service = displayCustomerStatus(customer);

  // Cancelled first — archived numbers (ET-H302-CXL-237) are never on TISP.
  if (customer.status === "cancelled" || service.toLowerCase().includes("cancel")) {
    return [
      {
        label: "TISP",
        text: "Cancelled. Apartment stays on TISP for the next tenant.",
        tone: "bad",
      },
    ];
  }

  if (integrations && !integrations.onTisp) {
    return [
      {
        label: "Internet status",
        text: "Not on TISP yet — still Suspended in Books.",
        tone: "bad",
      },
    ];
  }

  const statusLower = service.toLowerCase();
  if (statusLower.includes("indefinite") || customer.pauseIndefinite) {
    const since = customer.pauseStartDate
      ? `since ${formatDateOnly(customer.pauseStartDate)}`
      : null;
    return [
      {
        label: "Service status",
        text: [
          `Paused indefinitely${since ? ` ${since}` : ""}.`,
          "Internet, ONU, IPTV, and DSTV billing are stopped.",
          "The recurring invoice is stopped until the service is restarted.",
          customer.pauseReason ? `Reason: ${customer.pauseReason}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warn",
      },
      buildTispDueNarration(dueLabel, false),
    ];
  }
  if (statusLower.includes("pause")) {
    const pauseRange =
      customer.pauseStartDate && customer.pauseEndDate
        ? `${customer.pauseStartDate} → ${customer.pauseEndDate}`
        : null;
    const pauseNote = customer.pauseReason
      ? `Reason: ${customer.pauseReason}.`
      : null;
    const creditDays =
      customer.pauseCreditDays != null && customer.pauseCreditDays > 0
        ? customer.pauseCreditDays
        : pauseAwayDays(customer.pauseStartDate, customer.pauseEndDate);
    const pauseBalance = resolvePauseBalance(customer);
    const creditApplied = Boolean(customer.pauseCreditAppliedAt);
    const nextDue = pauseNextDueLabel(customer, integrations?.tispDueDate);
    const creditText =
      creditDays > 0
        ? creditApplied
          ? `${pauseCreditLabel(creditDays)} from this pause were added to the last subscription.`
          : `${pauseCreditLabel(creditDays)} from this pause will be added to the next subscription${
              nextDue ? ` (next due ${nextDue})` : ""
            }. ${pauseBalanceLabel(pauseBalance)}.`
        : pauseBalanceLabel(pauseBalance);
    return [
      {
        label: "Internet status",
        text: [
          pauseRange
            ? `Paused ${pauseRange}. Internet stopped until return.`
            : "Paused. Internet stopped until they return.",
          pauseNote,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warn",
      },
      ...(creditText
        ? [
            {
              label: "Pause credit",
              text: creditText,
              tone: creditApplied ? ("ok" as const) : ("warn" as const),
            },
          ]
        : []),
      buildTispDueNarration(dueLabel, false),
    ];
  }
  if (statusLower.includes("suspend")) {
    const overdue = Boolean(dueLabel) && isTispDueDatePast(integrations?.tispDueDate);
    return [
      {
        label: "Internet status",
        text: "Suspended — not active on TISP.",
        tone: overdue ? "bad" : "warn",
      },
      buildTispDueNarration(dueLabel, false, overdue ? "bad" : undefined),
    ];
  }
  if (statusLower.includes("disconnect") || statusLower.includes("inactive")) {
    return [
      {
        label: "Internet status",
        text: "Disconnected on TISP (shown as Suspended).",
        tone: "warn",
      },
      buildTispDueNarration(dueLabel, false),
    ];
  }
  if (statusLower.includes("active")) {
    const creditDays = pauseCreditDaysFor(customer);
    const pauseBalance = resolvePauseBalance(customer);
    const creditPending = creditDays > 0 && !customer.pauseCreditAppliedAt;
    const creditApplied = creditDays > 0 && Boolean(customer.pauseCreditAppliedAt);
    const showPauseBalance = pauseBalance.used > 0 || pauseBalance.exhausted;
    const nextDue = pauseNextDueLabel(customer, integrations?.tispDueDate);
    const booksOverdue = booksOverdueCount > 0;
    return [
      {
        label: "Internet status",
        text: booksOverdue
          ? `Must not stay Active — Books has ${booksOverdueCount} overdue invoice${
              booksOverdueCount === 1 ? "" : "s"
            }${
              booksOverdueBalance > 0 ? ` (${formatCurrency(booksOverdueBalance)})` : ""
            }. Pushing Zoho due date to TISP to cut service.`
          : "Active on TISP and Books.",
        tone: booksOverdue ? "bad" : "ok",
      },
      ...(creditPending || creditApplied || showPauseBalance
        ? [
            {
              label: "Pause days",
              text: [
                creditApplied
                  ? `${pauseCreditLabel(creditDays)} from the last pause were added to this subscription.`
                  : creditPending
                    ? `${pauseCreditLabel(creditDays)} from the last pause will be added to the next subscription${
                        nextDue ? ` (next due ${nextDue})` : ""
                      }.`
                    : null,
                showPauseBalance ? pauseBalanceLabel(pauseBalance) : null,
              ]
                .filter(Boolean)
                .join(" "),
              tone: pauseBalance.exhausted
                ? ("bad" as const)
                : creditApplied
                  ? ("ok" as const)
                  : ("warn" as const),
            },
          ]
        : []),
      buildTispDueNarration(
        dueLabel,
        true,
        booksOverdue ? "bad" : undefined,
        booksOverdue
      ),
    ];
  }

  return [
    {
      label: "Internet status",
      text: `Status is ${service}.`,
      tone: "neutral",
    },
    buildTispDueNarration(dueLabel, false),
  ];
}

function agencyDisplayName(
  customer: Customer,
  zohoStatus: CustomerZohoStatus | null
): string | null {
  const name = formatTitleCase(zohoStatus?.agencyName || customer.agencyName || "");
  return name || null;
}

function billedThroughAgencyNarration(
  customer: Customer,
  zohoStatus: CustomerZohoStatus | null,
  linked: boolean
): StatusNarration {
  const agencyName = agencyDisplayName(customer, zohoStatus);
  const agencyId = customer.agencyId ?? zohoStatus?.agencyId ?? null;
  if (!linked) {
    return {
      label: "Contact",
      text: agencyName
        ? `${agencyName} has no Zoho contact yet.`
        : "Agency Zoho contact not linked.",
      tone: "bad",
    };
  }
  if (agencyName && agencyId) {
    return {
      label: "Contact",
      text: "Billed through",
      linkTo: `/agencies/${agencyId}`,
      linkLabel: agencyName,
      tone: "ok",
    };
  }
  return {
    label: "Contact",
    text: agencyName
      ? `Billed through ${agencyName}.`
      : "Billed through the linked agency.",
    tone: "ok",
  };
}

function buildB2bZohoNarrations(
  customer: Customer,
  zohoStatus: CustomerZohoStatus | null
): StatusNarration[] {
  const linked = Boolean(zohoStatus?.linked);
  const unpaidCount = zohoStatus?.unpaidCount ?? 0;
  const balanceDue = zohoStatus?.totalBalanceDue ?? 0;
  const invoiceCount = zohoStatus?.invoiceCount ?? 0;
  const statusInvoice = pickInvoiceForStatus(zohoStatus?.invoices || []);
  const invoiceDates = formatInvoiceDateDetail(statusInvoice);
  const invoiceAmount = formatInvoiceAmountLabel(statusInvoice);

  const rows: StatusNarration[] = [
    billedThroughAgencyNarration(customer, zohoStatus, linked),
  ];

  if (!linked) {
    rows.push({
      label: "Invoice",
      text: "Open the agency contact to see invoices.",
      tone: "neutral",
    });
  } else if (invoiceCount === 0) {
    rows.push({
      label: "Invoice",
      text: "No invoices yet.",
      tone: "warn",
    });
  } else if (unpaidCount > 0 || balanceDue > 0) {
    rows.push({
      label: "Invoice",
      text: `${unpaidCount} overdue · ${formatCurrency(balanceDue)}.`,
      tone: "bad",
      detail: [invoiceDates, invoiceAmount].filter(Boolean).join(" · ") || null,
    });
  } else {
    rows.push({
      label: "Invoice",
      text: formatCurrentInvoiceStatusText(statusInvoice),
      tone: currentInvoiceStatusTone(statusInvoice),
      detail: formatLastInvoiceDetail(invoiceDates, invoiceAmount),
    });
  }

  if (!linked) {
    rows.push({
      label: "Payment",
      text: "Open the agency contact to see payments.",
      tone: "neutral",
    });
  } else if (unpaidCount > 0 || balanceDue > 0) {
    rows.push({
      label: "Payment",
      text: `Overdue ${formatCurrency(balanceDue)}.`,
      tone: "bad",
    });
  } else if (customer.lastPaymentDate) {
    rows.push({
      label: "Payment",
      text: `Last payment ${formatDateOnly(customer.lastPaymentDate)}.`,
      tone: "ok",
    });
  } else {
    rows.push({
      label: "Payment",
      text: "No outstanding payments.",
      tone: "ok",
    });
  }

  rows.push({
    label: "Recurring invoice",
    text: linked
      ? "Billed on the agency recurring invoice."
      : "Recurring invoices go to the agency contact.",
    tone: linked ? "ok" : "neutral",
  });

  return rows;
}

function buildZohoNarrations(
  customer: Customer,
  integrations: CustomerIntegrationsSummary | null,
  zohoStatus: CustomerZohoStatus | null
): StatusNarration[] {
  if (customer.customerType === "B2B" || integrations?.isB2B) {
    return buildB2bZohoNarrations(customer, zohoStatus);
  }

  // Cancelled / former tenant — never show the live apartment contact as theirs.
  if (customer.status === "cancelled") {
    const archivedAs =
      integrations?.zohoCompanyName ||
      customer.customerNumber ||
      null;
    if (integrations?.formerTenantArchived || integrations?.zohoInactive) {
      return [
        {
          label: "Zoho",
          text: archivedAs
            ? `Archived as ${archivedAs} (inactive).`
            : "Former tenant contact is inactive.",
          tone: "warn",
        },
      ];
    }
    return [
      {
        label: "Zoho",
        text: archivedAs
          ? `Cancelled as ${archivedAs}. Retry billing from the new tenant.`
          : "Cancelled. Retry billing from the new tenant to archive this contact.",
        tone: "warn",
      },
    ];
  }

  const rows: StatusNarration[] = [];

  if (!integrations?.onZoho && !zohoStatus?.linked) {
    rows.push({
      label: "Contact",
      text: "No Zoho contact found.",
      tone: "bad",
    });
  } else if (integrations?.zohoInactive) {
    rows.push({
      label: "Contact",
      text: "Inactive. Edit and save to reactivate.",
      tone: "warn",
    });
  } else {
    rows.push({
      label: "Contact",
      text: "Active Zoho contact.",
      tone: "ok",
    });
  }

  const unpaidCount = zohoStatus?.unpaidCount ?? 0;
  const balanceDue = zohoStatus?.totalBalanceDue ?? 0;
  const invoiceCount =
    integrations?.invoiceCount ?? zohoStatus?.invoiceCount ?? 0;
  const statusInvoice = pickInvoiceForStatus(zohoStatus?.invoices || []);
  const invoiceDates = formatInvoiceDateDetail(statusInvoice);
  const invoiceAmount = formatInvoiceAmountLabel(statusInvoice);

  if (!integrations?.onZoho && !zohoStatus?.linked) {
    rows.push({
      label: "Invoice",
      text: "Link a contact to see invoices.",
      tone: "neutral",
    });
  } else if (invoiceCount === 0) {
    rows.push({
      label: "Invoice",
      text: "No invoices yet.",
      tone: "warn",
    });
  } else if (unpaidCount > 0 || balanceDue > 0) {
    rows.push({
      label: "Invoice",
      text: `${unpaidCount} overdue · ${formatCurrency(balanceDue)}.`,
      tone: "bad",
      detail: [invoiceDates, invoiceAmount].filter(Boolean).join(" · ") || null,
    });
  } else {
    rows.push({
      label: "Invoice",
      text: formatCurrentInvoiceStatusText(statusInvoice),
      tone: currentInvoiceStatusTone(statusInvoice),
      detail: formatLastInvoiceDetail(invoiceDates, invoiceAmount),
    });
  }

  if (!integrations?.onZoho && !zohoStatus?.linked) {
    rows.push({
      label: "Payment",
      text: "Link a contact to see payments.",
      tone: "neutral",
    });
  } else if (unpaidCount > 0 || balanceDue > 0) {
    rows.push({
      label: "Payment",
      text: `Overdue ${formatCurrency(balanceDue)}.`,
      tone: "bad",
    });
  } else if (integrations && !integrations.paymentsInSync) {
    const zoho = integrations.zohoLastPaymentDate
      ? formatDateOnly(integrations.zohoLastPaymentDate)
      : "none";
    rows.push({
      label: "Payment",
      text: `Aligning last payment to Zoho (${zoho}).`,
      tone: "warn",
    });
  } else if (integrations?.zohoLastPaymentDate || integrations?.lastPaymentDate) {
    const paid = formatDateOnly(
      integrations.zohoLastPaymentDate || integrations.lastPaymentDate
    );
    rows.push({
      label: "Payment",
      text: `Last payment ${paid}.`,
      tone: "ok",
    });
  } else {
    rows.push({
      label: "Payment",
      text: "No outstanding payments.",
      tone: "ok",
    });
  }

  if (!integrations?.onZoho && !zohoStatus?.linked) {
    rows.push({
      label: "Recurring invoice",
      text: "Link a contact to see recurring billing.",
      tone: "neutral",
    });
  } else if (integrations?.hasActiveRecurring) {
    rows.push({
      label: "Recurring invoice",
      text: formatActiveRecurringText(
        integrations.nextRecurringDate,
        integrations.nextRecurringAmount
      ),
      tone: "ok",
    });
  } else if (
    integrations?.recurringStatus &&
    integrations.recurringStatus !== "missing"
  ) {
    const inactiveAmount = formatKnownCurrency(integrations.nextRecurringAmount);
    rows.push({
      label: "Recurring invoice",
      text: inactiveAmount
        ? `Recurring invoice is inactive (${integrations.recurringStatus}) · ${inactiveAmount}.`
        : `Recurring invoice is inactive (${integrations.recurringStatus}).`,
      tone: "warn",
    });
  } else {
    rows.push({
      label: "Recurring invoice",
      text: "Recurring invoice is not set.",
      tone: "bad",
    });
  }

  return rows;
}

function StatusTile({
  item,
  title,
  featured,
}: {
  item: StatusNarration;
  title: string;
  featured?: boolean;
}) {
  const tone = TONE_STYLES[item.tone];
  const Icon = narrationIcon(item.label || title);
  const BadgeIcon = toneBadgeIcon(item.tone);
  const showLabel =
    Boolean(item.label) &&
    item.label.trim().toLowerCase() !== title.trim().toLowerCase();
  const heading = featured && !showLabel ? null : item.label || title;

  return (
    <Box
      bg="bg.panel"
      border="1px solid"
      borderColor={tone.border}
      borderRadius="lg"
      px={featured ? { base: 3, md: 3.5 } : { base: 2.5, md: 3 }}
      py={featured ? { base: 3, md: 3.5 } : { base: 2.5, md: 3 }}
      minW={0}
      h="full"
      position="relative"
      overflow="hidden"
      boxShadow="sm"
      _before={{
        content: '""',
        position: "absolute",
        top: 0,
        left: 0,
        bottom: 0,
        w: "3px",
        bg: tone.accent,
      }}
    >
      <Flex align="flex-start" gap={featured ? 3 : 2.5}>
        <Flex
          boxSize={featured ? "40px" : "32px"}
          borderRadius="lg"
          bg={tone.iconBg}
          color={tone.iconColor}
          align="center"
          justify="center"
          flexShrink={0}
        >
          <Icon size={featured ? 18 : 15} />
        </Flex>
        <Box minW={0} flex="1">
          <Flex align="center" justify="space-between" gap={2} mb={1}>
            {heading ? (
              <Text
                fontSize="xs"
                fontWeight="semibold"
                color="fg.muted"
                textTransform="uppercase"
                letterSpacing="0.04em"
                lineClamp={1}
              >
                {heading}
              </Text>
            ) : (
              <Box />
            )}
            <Flex
              align="center"
              gap={1}
              px={1.5}
              py={0.5}
              borderRadius="full"
              bg={tone.badgeBg}
              flexShrink={0}
            >
              <BadgeIcon size={11} />
              <Text fontSize="2xs" fontWeight="semibold" color={tone.badgeColor}>
                {tone.badgeLabel}
              </Text>
            </Flex>
          </Flex>
          <Text
            fontSize="sm"
            color={narrationToneColor(item.tone)}
            lineHeight="1.45"
          >
            {item.linkTo && item.linkLabel ? (
              <>
                {item.text}{" "}
                <Box
                  asChild
                  color="blue.600"
                  fontWeight="medium"
                  textDecoration="underline"
                  _hover={{ color: "blue.700" }}
                >
                  <RouterLink to={item.linkTo}>{item.linkLabel}</RouterLink>
                </Box>
                .
              </>
            ) : (
              item.text
            )}
          </Text>
          {item.detail ? (
            <Text fontSize="xs" color="fg.muted" mt={0.5} lineHeight="1.4">
              {item.detail}
            </Text>
          ) : null}
        </Box>
      </Flex>
    </Box>
  );
}

function StatusTileSkeleton() {
  return (
    <Box
      bg="bg.panel"
      border="1px solid"
      borderColor="border.muted"
      borderRadius="lg"
      px={{ base: 2.5, md: 3 }}
      py={{ base: 2.5, md: 3 }}
      minW={0}
      h="full"
      position="relative"
      overflow="hidden"
      _before={{
        content: '""',
        position: "absolute",
        top: 0,
        left: 0,
        bottom: 0,
        w: "3px",
        bg: "gray.200",
      }}
    >
      <Flex align="flex-start" gap={2.5}>
        <SkeletonBlock boxSize="32px" borderRadius="lg" />
        <Box minW={0} flex="1">
          <Flex align="center" justify="space-between" gap={2} mb={2}>
            <SkeletonBlock height="11px" width="88px" />
            <SkeletonBlock height="18px" width="52px" borderRadius="full" />
          </Flex>
          <SkeletonBlock height="12px" width="92%" mb={1.5} />
          <SkeletonBlock height="12px" width="68%" />
        </Box>
      </Flex>
    </Box>
  );
}

function StatusNarrationBlock({
  title,
  items,
  loading,
  featured,
  skeletonCount = 2,
}: {
  title: string;
  items: StatusNarration[];
  loading?: boolean;
  featured?: boolean;
  skeletonCount?: number;
}) {
  const useFeatured = Boolean(featured);
  const columns = { base: "1fr", sm: "1fr 1fr" };

  return (
    <Box>
      <Text fontWeight="bold" fontSize="sm" mb={2}>
        {title}
      </Text>
      {loading ? (
        <Box
          display="grid"
          gridTemplateColumns={columns}
          gap={{ base: 2, md: 2.5 }}
          alignItems="stretch"
          w="full"
          minW={0}
        >
          {Array.from({ length: skeletonCount }, (_, index) => (
            <StatusTileSkeleton key={`${title}-skeleton-${index}`} />
          ))}
        </Box>
      ) : (
        <Box
          display="grid"
          gridTemplateColumns={columns}
          gap={{ base: 2, md: 2.5 }}
          alignItems="stretch"
          w="full"
          minW={0}
        >
          {items.map((item, index) => (
            <StatusTile
              key={`${item.label}-${index}`}
              item={item}
              title={title}
              featured={useFeatured}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

export function CustomerExpandPanel({
  customerId,
  onAction,
  onClose,
  onCustomerUpdated,
  readOnly = false,
  allowPermanentDelete = false,
  hidePricing = false,
  hideFinancials = false,
}: Props) {
  const { user } = useAuth();
  const canViewReminders = hasPermission(user, "action_items.view");
  const canPromptInvoiceStk =
    !readOnly &&
    (hasPermission(user, "billing.communicate") || hasPermission(user, "customers.edit"));
  const canCreateAction = hasPermission(user, "action_items.create");
  const allowViewDstvSerial = canViewDstvSerial(user);
  const dstvPartner = isDstvPartner(user);
  const tabs = useMemo(
    () =>
      hideFinancials
        ? ALL_TABS.filter((t) => t.id !== "invoices" && t.id !== "payments")
        : [...ALL_TABS],
    [hideFinancials]
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const hasRevealedRef = useRef(false);
  const paymentsLoadedRef = useRef(false);
  const logsLoadedRef = useRef(false);
  /** Bumps on refresh so in-flight mount fetches cannot overwrite fresh data. */
  const dataGenRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [zohoLoading, setZohoLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retryingBilling, setRetryingBilling] = useState(false);
  const [replaceDialogOpen, setReplaceDialogOpen] = useState(false);
  const [dismissFormerPromptOpen, setDismissFormerPromptOpen] = useState(false);
  const [dismissingFormerPrompt, setDismissingFormerPrompt] = useState(false);
  const [removeExtraTvsOpen, setRemoveExtraTvsOpen] = useState(false);
  const [stkInvoice, setStkInvoice] = useState<ZohoInvoice | null>(null);
  const [removingExtraTvs, setRemovingExtraTvs] = useState(false);
  const [paymentAlreadyMade, setPaymentAlreadyMade] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<"" | "mpesa" | "paystack" | "bank">("");
  const [mpesaCode, setMpesaCode] = useState("");
  const [paystackReference, setPaystackReference] = useState("");
  const [bankReference, setBankReference] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const { inCooldown, remainingSeconds, startCooldown } = useSyncCooldown(customerId);
  const [error, setError] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesFocused, setNotesFocused] = useState(false);
  const [noteItems, setNoteItems] = useState<CustomerNoteItem[]>([]);
  const [actionDraft, setActionDraft] = useState<NoteActionDraft>(EMPTY_NOTE_ACTION);
  const [actionTypeTouched, setActionTypeTouched] = useState(false);
  const [zohoStatus, setZohoStatus] = useState<CustomerZohoStatus | null>(null);
  const [integrations, setIntegrations] = useState<CustomerIntegrationsSummary | null>(null);
  const [integrationsLoading, setIntegrationsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("status");
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState("");
  const [connectionLogs, setConnectionLogs] = useState<CustomerConnectionLogs | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [oltStatus, setOltStatus] = useState<CustomerOltStatus | null>(null);
  const [oltLoading, setOltLoading] = useState(false);
  const oltLoadedRef = useRef(false);
  const {
    sorts: invoiceSorts,
    toggleSort: toggleInvoiceSort,
  } = useTableSort<"invoiceNumber" | "date" | "dueDate" | "status" | "total" | "balanceDue">({
    sortBy: "date",
    sortDir: "desc",
  });
  const {
    sorts: paymentSorts,
    toggleSort: togglePaymentSort,
  } = useTableSort<"source" | "referenceId" | "amount" | "invoiceNumber" | "paidAt">({
    sortBy: "paidAt",
    sortDir: "desc",
  });

  const sortedInvoices = useMemo(
    () =>
      sortRows(zohoStatus?.invoices || [], invoiceSorts, {
        invoiceNumber: (invoice) => invoice.invoiceNumber,
        date: (invoice) => invoice.date,
        dueDate: (invoice) => invoice.dueDate,
        status: (invoice) => invoice.status,
        total: (invoice) => invoice.total,
        balanceDue: (invoice) => invoice.balanceDue,
      }),
    [zohoStatus?.invoices, invoiceSorts]
  );
  const promptableInvoices = useMemo(
    () => sortedInvoices.filter((invoice) => canPromptZohoInvoiceStk(invoice)),
    [sortedInvoices]
  );

  /** Former-tenant history still on the linked Zoho contact (hidden from the table). */
  const hasFormerTenantInvoices = Boolean(zohoStatus?.hasFormerTenantInvoices);

  const sortedPayments = useMemo(
    () =>
      sortRows(payments, paymentSorts, {
        source: (payment) => payment.source,
        referenceId: (payment) => payment.referenceId,
        amount: (payment) => payment.amount,
        invoiceNumber: (payment) => payment.invoiceNumber,
        paidAt: (payment) => payment.paidAt,
      }),
    [payments, paymentSorts]
  );

  useEffect(() => {
    let cancelled = false;
    const gen = dataGenRef.current;
    setLoading(true);
    setZohoLoading(true);
    setError("");
    setActiveTab("status");
    setZohoStatus(null);
    setIntegrations(null);
    setIntegrationsLoading(true);
    setPayments([]);
    setPaymentsError("");
    setPaymentsLoading(false);
    paymentsLoadedRef.current = false;
    setConnectionLogs(null);
    setLogsError("");
    setLogsLoading(false);
    logsLoadedRef.current = false;
    setOltStatus(null);
    setOltLoading(false);
    oltLoadedRef.current = false;
    hasRevealedRef.current = false;

    const isStale = () => cancelled || dataGenRef.current !== gen;

    void api
      .getCustomer(customerId)
      .then((res) => {
        if (isStale()) return;
        setCustomer(res.customer);
        onCustomerUpdated?.(res.customer);
      })
      .catch((e) => {
        if (isStale()) return;
        setError(e instanceof Error ? e.message : "Failed to load");
      })
      .finally(() => {
        if (!isStale()) setLoading(false);
      });

    void api
      .getCustomerInvoices(customerId)
      .then(async (invoiceRes) => {
        if (isStale()) return;
        setZohoStatus(
          buildZohoStatusFromInvoices(
            invoiceRes.invoices,
            invoiceRes.zohoLinked,
            invoiceRes.zohoContactId,
            {
              billedViaAgency: invoiceRes.billedViaAgency,
              agencyName: invoiceRes.agencyName,
              billingNote: invoiceRes.billingNote,
              lastSyncedAt: invoiceRes.lastSyncedAt,
              fromSnapshot: invoiceRes.fromSnapshot,
              cacheFresh: invoiceRes.cacheFresh,
              creditBalance: invoiceRes.creditBalance,
              hasFormerTenantInvoices: invoiceRes.hasFormerTenantInvoices,
              formerTenantInvoiceCount: invoiceRes.formerTenantInvoiceCount,
            }
          )
        );
        // Invoice load awaits overdue align — reload customer so header is not Active.
        const align = invoiceRes.overdueAlign;
        const aligned =
          align &&
          (align.locallySuspended === true ||
            (align.skipped !== true && align.ok != null));
        if (aligned) {
          try {
            const fresh = await api.getCustomer(customerId);
            if (isStale()) return;
            setCustomer(fresh.customer);
            onCustomerUpdated?.(fresh.customer);
            const integ = await api.getCustomerIntegrations(customerId);
            if (isStale()) return;
            setIntegrations(integ);
          } catch {
            /* keep current row */
          }
        }
      })
      .catch(() => {
        if (isStale()) return;
        setZohoStatus({
          linked: false,
          zohoContactId: null,
          invoices: [],
          invoiceCount: 0,
          unpaidCount: 0,
          totalBalanceDue: 0,
        });
      })
      .finally(() => {
        if (!isStale()) setZohoLoading(false);
      });

    void api
      .getCustomerIntegrations(customerId)
      .then((res) => {
        if (isStale()) return;
        setIntegrations(res);
      })
      .catch(() => {
        if (isStale()) return;
        setIntegrations(null);
      })
      .finally(() => {
        if (!isStale()) setIntegrationsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [customerId]);

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true);
    setPaymentsError("");
    try {
      const res = await api.getCustomerPayments(customerId, { limit: "50" });
      setPayments(res.payments);
      paymentsLoadedRef.current = true;
    } catch (e) {
      setPayments([]);
      setPaymentsError(e instanceof Error ? e.message : "Failed to load payments");
    } finally {
      setPaymentsLoading(false);
    }
  }, [customerId]);

  const loadOltStatus = useCallback(async () => {
    setOltLoading(true);
    try {
      const res = await api.getCustomerOltStatus(customerId);
      setOltStatus({ ...res, checkedAt: new Date().toISOString() });
      oltLoadedRef.current = true;
    } catch (e) {
      setOltStatus({
        ok: false,
        error: e instanceof Error ? e.message : "Failed to load OLT status",
        building: {
          host: null,
          port: null,
          mac: null,
          configured: false,
        },
        match: null,
        onu: null,
        linked: { buildingOltId: null, oltMac: null, onuIndexStr: null, onuSn: null },
        checkedAt: new Date().toISOString(),
      });
      oltLoadedRef.current = true;
    } finally {
      setOltLoading(false);
    }
  }, [customerId]);

  const loadConnectionLogs = useCallback(async () => {
    setLogsLoading(true);
    setLogsError("");
    try {
      const res = await api.getCustomerConnectionLogs(customerId);
      setConnectionLogs(res);
      logsLoadedRef.current = true;
    } catch (e) {
      setConnectionLogs(null);
      setLogsError(e instanceof Error ? e.message : "Failed to load connection logs");
    } finally {
      setLogsLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    if (!customer || activeTab !== "payments" || paymentsLoadedRef.current) return;
    void loadPayments();
  }, [customer, activeTab, loadPayments]);

  useEffect(() => {
    if (!customer || activeTab !== "logs" || logsLoadedRef.current) return;
    void loadConnectionLogs();
  }, [customer, activeTab, loadConnectionLogs]);

  useEffect(() => {
    if (!customer || activeTab !== "connection" || oltLoadedRef.current) return;
    void loadOltStatus();
  }, [customer, activeTab, loadOltStatus]);

  useEffect(() => {
    setNotesDraft("");
    setActionDraft(EMPTY_NOTE_ACTION);
    setActionTypeTouched(false);
  }, [customer?.id]);

  useEffect(() => {
    if (!customer?.id) {
      setNoteItems([]);
      return;
    }
    let cancelled = false;
    void api
      .listCustomerNoteItems(customer.id)
      .then((res) => {
        if (!cancelled) setNoteItems(res.notes || []);
      })
      .catch(() => {
        if (!cancelled) setNoteItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [customer?.id]);

  const notesDirty = notesDraft.trim() !== "";
  const reminding = actionDraft.taggedUserIds.length > 0;

  useEffect(() => {
    if (actionTypeTouched) return;
    const typeKey = suggestNoteAction(notesDraft);
    setActionDraft((current) => (current.typeKey === typeKey ? current : { ...current, typeKey }));
  }, [notesDraft, actionTypeTouched]);

  function replaceNote(next: CustomerNoteItem) {
    setNoteItems((current) => current.map((item) => (item.id === next.id ? next : item)));
  }

  async function saveNotes() {
    if (!customer || readOnly) return;
    const noteText = notesDraft.trim();
    if (!noteText) return;
    if (noteText.length > NOTES_MAX_LENGTH) {
      toaster.create({
        title: "Note is too long",
        description: `A note must be ${NOTES_MAX_LENGTH} characters or fewer.`,
        type: "error",
      });
      return;
    }
    const actionError = noteActionError(actionDraft);
    if (actionError) {
      toaster.create({ title: actionError, type: "error" });
      return;
    }
    const toldCustomer = actionDraft.notifyCustomer;
    setSavingNotes(true);
    try {
      const res = await api.createCustomerNote(
        customer.id,
        noteText,
        reminding
          ? {
              typeKey: actionDraft.typeKey,
              dueDate: actionDraft.dueDate || null,
              priority: actionDraft.priority,
              taggedUserIds: actionDraft.taggedUserIds,
              notifyCustomer: actionDraft.notifyCustomer,
            }
          : undefined
      );
      setCustomer(res.customer);
      setNoteItems((current) => [res.note, ...current.filter((item) => item.id !== res.note.id)]);
      setNotesDraft("");
      setActionDraft(EMPTY_NOTE_ACTION);
      setActionTypeTouched(false);
      onCustomerUpdated?.(res.customer);
      if (res.actionError) {
        toaster.create({
          title: "Note saved",
          description: res.actionError,
          type: "error",
        });
      } else if (res.actionItem) {
        toaster.create({
          title: "Note saved",
          description: reminderSavedMessage(
            res.staffEmailed,
            toldCustomer,
            res.actionItem.typeName
          ),
          type: "success",
        });
      } else {
        toaster.create({ title: "Note saved", type: "success" });
      }
    } catch (e) {
      toaster.create({
        title: "Could not save notes",
        description: e instanceof Error ? e.message : "Save failed",
        type: "error",
      });
    } finally {
      setSavingNotes(false);
    }
  }

  async function handleRefresh() {
    if (inCooldown) {
      toaster.create({
        title: "Sync cooldown",
        description: `Try again in ${remainingSeconds} seconds`,
        type: "info",
      });
      return;
    }

    setRefreshing(true);
    const gen = ++dataGenRef.current;
    try {
      const res = await api.refreshCustomer(customerId);
      if (dataGenRef.current !== gen) return;

      setCustomer(res.customer);
      setZohoStatus(res.zoho);
      onCustomerUpdated?.(res.customer);

      try {
        const integ = await api.getCustomerIntegrations(customerId);
        if (dataGenRef.current === gen) {
          setIntegrations(integ);
          setIntegrationsLoading(false);
        }
      } catch {
        /* keep previous integrations summary */
      }

      if (dataGenRef.current !== gen) return;

      paymentsLoadedRef.current = false;
      logsLoadedRef.current = false;
      if (activeTab === "payments") {
        await loadPayments();
      }
      if (activeTab === "logs") {
        await loadConnectionLogs();
      }

      const tispStatus = normalizeSubscriptionStatus(res.customer.subscriptionStatus);
      const zohoSummary = res.zoho.linked
        ? `${res.zoho.invoiceCount} invoice${res.zoho.invoiceCount === 1 ? "" : "s"}${
            res.zoho.unpaidCount > 0
              ? `, ${res.zoho.unpaidCount} overdue (${formatCurrency(res.zoho.totalBalanceDue)})`
              : ""
          }`
        : "No Zoho contact found";

      toaster.create({
        title: "Status refreshed",
        description: `TISP: ${tispStatus} · Zoho: ${zohoSummary}`,
        type: "success",
      });
      startCooldown();
    } catch (e) {
      if (dataGenRef.current !== gen) return;

      const message = e instanceof Error ? e.message : "Please try again";
      const isCooldown =
        (e instanceof ApiError && e.status === 429) ||
        /sync cooldown/i.test(message);
      const retryAfter = parseRetryAfterSeconds(message);

      if (isCooldown) {
        startCooldown(
          retryAfter != null ? retryAfter * 1000 : SYNC_COOLDOWN_MS
        );
        toaster.create({
          title: "Sync cooldown",
          description: message,
          type: "info",
        });
      } else {
        toaster.create({
          title: "Refresh failed",
          description: message,
          type: "error",
        });
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRemoveExtraTvs() {
    if (!customer) return;
    setRemovingExtraTvs(true);
    try {
      const res = await api.updateCustomerTvCount(customer.id, 1);
      setCustomer(res.customer);
      onCustomerUpdated?.(res.customer);
      setRemoveExtraTvsOpen(false);
      if (res.zoho?.ok === false) {
        toaster.create({
          title: "Extra TVs removed locally",
          description: `Zoho recurring update failed: ${res.zoho.error || "unknown error"}`,
          type: "warning",
          duration: 10000,
        });
      } else {
        toaster.create({
          title: "Extra TVs removed",
          description: "Recurring invoice no longer includes the Extra TV charge.",
          type: "success",
        });
      }
    } catch (e) {
      toaster.create({
        title: "Could not remove extra TVs",
        description: e instanceof Error ? e.message : "Please try again",
        type: "error",
      });
    } finally {
      setRemovingExtraTvs(false);
    }
  }

  const canRetryBilling =
    !readOnly &&
    customer?.customerType !== "B2B" &&
    customer?.status === "active" &&
    !zohoLoading &&
    (customer.zohoBillingStatus === "pending" ||
      customer.zohoBillingStatus === "failed" ||
      hasFormerTenantInvoices ||
      // Linked in Zoho but no invoices yet (signup invoice never created/sent)
      (Boolean(zohoStatus?.linked) &&
        (zohoStatus?.invoiceCount ?? 0) === 0 &&
        !customer.trialPeriodEnabled) ||
      // Not linked at all
      (!zohoStatus?.linked && customer.zohoBillingStatus !== "completed"));

  const retryBillingLabel = hasFormerTenantInvoices
    ? "Replace former Zoho contact"
    : "Retry billing setup";

  function openRetryBillingFlow() {
    if (inCooldown) {
      toaster.create({
        title: "Sync cooldown",
        description: `Try again in ${remainingSeconds} seconds`,
        type: "info",
      });
      return;
    }
    if (hasFormerTenantInvoices) {
      setPaymentAlreadyMade(true);
      setPaymentMethod("");
      setMpesaCode("");
      setPaystackReference("");
      setBankReference("");
      setPaymentDate("");
      setReplaceDialogOpen(true);
      return;
    }
    void runRetryBilling();
  }

  async function runRetryBilling(options?: {
    paymentAlreadyMade?: boolean;
    paymentDate?: string;
    paymentMethod?: "mpesa" | "paystack" | "bank";
    mpesaCode?: string;
    paystackReference?: string;
    bankReference?: string;
  }) {
    if (inCooldown) {
      toaster.create({
        title: "Sync cooldown",
        description: `Try again in ${remainingSeconds} seconds`,
        type: "info",
      });
      return;
    }

    setRetryingBilling(true);
    try {
      const res = await api.retryBillingOnboarding(customerId, options);
      setCustomer(res.customer);
      setZohoStatus(res.zoho);
      onCustomerUpdated?.(res.customer);
      setReplaceDialogOpen(false);

      const parts: string[] = [];
      const invoice = res.billing.invoice;
      if (invoice?.created && invoice.invoiceNumber) {
        parts.push(`Invoice ${invoice.invoiceNumber} created`);
      } else if (invoice?.reused && invoice.invoiceNumber) {
        parts.push(`Reused open invoice ${invoice.invoiceNumber}`);
      }
      if (options?.paymentAlreadyMade) {
        const due = res.billing.recurring?.nextCycleDue;
        parts.push(
          due
            ? `marked paid · next due ${formatDateOnly(due)}`
            : "marked paid (payment already made)"
        );
      } else if (invoice?.emailed) {
        parts.push("emailed to customer");
      }
      if (res.billing.recurring?.created) {
        parts.push("recurring profile created");
      } else if (res.billing.recurring?.updated) {
        parts.push("recurring profile updated");
      }

      toaster.create({
        title: "Billing onboarding complete",
        description: parts.length > 0 ? parts.join(" · ") : "Zoho billing updated",
        type: "success",
      });
      startCooldown();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Please try again";
      const isCooldown =
        (e instanceof ApiError && e.status === 429) ||
        /sync cooldown/i.test(message);
      const retryAfter = parseRetryAfterSeconds(message);
      if (isCooldown) {
        startCooldown(
          retryAfter != null ? retryAfter * 1000 : SYNC_COOLDOWN_MS
        );
      }
      toaster.create({
        title: isCooldown ? "Sync cooldown" : "Billing onboarding failed",
        description: message,
        type: isCooldown ? "info" : "error",
      });
    } finally {
      setRetryingBilling(false);
    }
  }

  async function handleDismissFormerTenantPrompt() {
    if (!customer) return;
    setDismissingFormerPrompt(true);
    try {
      const res = await api.dismissFormerTenantPrompt(customer.id);
      setCustomer(res.customer);
      onCustomerUpdated?.(res.customer);
      setZohoStatus((prev) =>
        prev
          ? {
              ...prev,
              hasFormerTenantInvoices: false,
              formerTenantInvoiceCount: 0,
            }
          : prev
      );
      setDismissFormerPromptOpen(false);
      setReplaceDialogOpen(false);
      toaster.create({
        title: "Warning dismissed",
        description:
          "This customer stays as updated in Zoho Books. Invoices from the previous tenant stay hidden.",
        type: "success",
      });
    } catch (e) {
      toaster.create({
        title: "Could not dismiss the warning",
        description: e instanceof Error ? e.message : "Please try again",
        type: "error",
      });
    } finally {
      setDismissingFormerPrompt(false);
    }
  }

  function confirmReplaceDialog() {
    if (paymentAlreadyMade) {
      if (!paymentMethod) {
        toaster.create({
          title: "Payment method required",
          description: "Select M-Pesa, Paystack, or Bank",
          type: "error",
        });
        return;
      }
      if (paymentMethod === "mpesa" && !/^[A-Z0-9]{8,15}$/i.test(mpesaCode.trim())) {
        toaster.create({
          title: "M-Pesa code required",
          description: "Enter a valid M-Pesa receipt code (8–15 letters/numbers)",
          type: "error",
        });
        return;
      }
      if (paymentMethod === "paystack" && !paystackReference.trim()) {
        toaster.create({
          title: "Paystack reference required",
          description: "Enter the Paystack / Zoho payment REFERENCE#",
          type: "error",
        });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || paymentDate > todayYmd()) {
        toaster.create({
          title: "When was the payment made?",
          description: "Enter the payment date. It cannot be in the future.",
          type: "error",
        });
        return;
      }
      void runRetryBilling({
        paymentAlreadyMade: true,
        paymentDate,
        paymentMethod,
        mpesaCode:
          paymentMethod === "mpesa" ? mpesaCode.trim().toUpperCase() : undefined,
        paystackReference:
          paymentMethod === "paystack" ? paystackReference.trim() : undefined,
        bankReference:
          paymentMethod === "bank" ? bankReference.trim() || undefined : undefined,
      });
      return;
    }
    void runRetryBilling({ paymentAlreadyMade: false });
  }

  const revealPanel = useCallback(() => {
    scrollPanelIntoView(panelRef.current);
  }, []);

  useEffect(() => {
    if (loading || hasRevealedRef.current) return;
    hasRevealedRef.current = true;
    const timer = window.setTimeout(revealPanel, 80);
    return () => clearTimeout(timer);
  }, [loading, revealPanel]);

  const shellProps = {
    ref: panelRef,
    scrollMarginTop: "1rem",
    scrollMarginBottom: "2rem",
    maxW: "100%" as const,
    minW: 0,
    overflowX: "hidden" as const,
    css: expandPanelMotion,
  };

  if (loading) {
    return (
      <Box {...shellProps}>
        <TransactionExpandSkeleton />
      </Box>
    );
  }

  if (error) {
    return (
      <Box {...shellProps}>
        <Box bg="red.50" borderRadius="md" px={4} py={3} fontSize="sm" color="red.700">
          {error}
        </Box>
      </Box>
    );
  }

  if (!customer) return null;

  if (customer.partnerSafe) {
    const partnerStatus = displayCustomerStatus(customer);
    return (
      <Box {...shellProps}>
        <Box
          bg="bg.panel"
          borderRadius="lg"
          border="1px solid"
          borderColor="brand.200"
          p={{ base: 3, sm: 4 }}
        >
          <Flex justify="space-between" align="start" gap={3} mb={3}>
            <Text fontSize="lg" fontWeight="bold" fontFamily="mono" textTransform="uppercase">
              {customer.customerNumber}
            </Text>
            {onClose ? (
              <IconButton aria-label="Close" size="sm" variant="ghost" onClick={onClose}>
                <FiX />
              </IconButton>
            ) : null}
          </Flex>
          <DetailGrid columns={{ base: "1fr", md: "1fr 1fr" }}>
            <DetailCard label="Status" value={partnerStatus} />
            {!dstvPartner ? (
              <DetailCard label="Type" value={customer.customerType} />
            ) : null}
            <DetailCard label="POP" value={customer.popName || "—"} />
            <DetailCard label="Building" value={customer.buildingName || "—"} />
            <DetailCard label="Package" value={customer.productName || "—"} />
            {customer.hasDstv && allowViewDstvSerial ? (
              <DetailCard
                label="IUC / Serial"
                value={customer.dstvDecoderSerial || "Missing"}
                mono
                span={{ base: "1", md: "2" }}
              />
            ) : customer.hasDstv ? (
              <DetailCard
                label="IUC / Serial"
                value={
                  customer.dstvSerialMissing
                    ? "Missing"
                    : "On file (hidden)"
                }
                span={{ base: "1", md: "2" }}
              />
            ) : null}
          </DetailGrid>
        </Box>
      </Box>
    );
  }

  const booksOverdueForStatus = Number(zohoStatus?.unpaidCount) > 0;
  const rawStatusLabel = displayCustomerStatus(customer);
  // Never show Active in the header when Books still has an overdue invoice.
  const statusLabel =
    booksOverdueForStatus && rawStatusLabel === "Active"
      ? "Suspended"
      : rawStatusLabel;

  const paymentFrequencyLabel =
    customer.paymentFrequency === "custom" && customer.customPeriodDays
      ? `Custom (${customer.customPeriodDays} days)`
      : formatTitleCase(customer.paymentFrequency);

  const tispNarrations = buildTispNarrations(customer, integrations, zohoStatus);
  const zohoNarrations = buildZohoNarrations(customer, integrations, zohoStatus);
  const mediaServerNarrations = buildMediaServerNarrations(customer, integrations);
  const showMediaServerStatus =
    isApartonetCustomer(customer) || Boolean(integrations?.iptv?.applicable);

  return (
    <>
    <Box {...shellProps} data-draft-scope={`customer:${customerId}`}>
      <Box
        bg="bg.panel"
        borderRadius="lg"
        border="1px solid"
        borderColor="brand.200"
        boxShadow="lg"
        overflow="hidden"
      >
      <Flex
        direction={{ base: "column", sm: "row" }}
        align={{ base: "stretch", sm: "start" }}
        justify="space-between"
        gap={{ base: 2, sm: 3 }}
        px={{ base: 2.5, sm: 4 }}
        py={{ base: 2.5, sm: 4 }}
        borderBottom="1px solid"
        borderColor="border.muted"
        minW={0}
      >
        <Box minW={0} flex="1" overflow="hidden">
          <Flex align="center" gap={2} flexWrap="wrap">
            <Text
              fontSize={{ base: "lg", sm: "xl" }}
              fontWeight="bold"
              color="fg"
              lineHeight="1.2"
              textTransform="none"
              overflowWrap="anywhere"
            >
              {formatTitleCase(customerDisplayTitle(customer) || customer.fullName)}
            </Text>
            <TextStatus status={statusLabel} />
          </Flex>
        </Box>
        <Flex
          align="center"
          gap={2}
          flexShrink={0}
          flexWrap="wrap"
          justify={{ base: "space-between", sm: "flex-end" }}
          onClick={(e) => e.stopPropagation()}
        >
          <Flex align="center" gap={2} minW={0}>
            <Badge
              colorPalette={customer.customerType === "C2B" ? "brand" : "blue"}
              variant="subtle"
            >
              {customer.customerType}
            </Badge>
            {isShopPremise(customer) ? (
              <Badge colorPalette="orange" variant="subtle">
                Shop
              </Badge>
            ) : null}
            {customer.customerType === "B2B" &&
            customer.agencyId &&
            customer.agencyName ? (
              <Box
                asChild
                fontSize="sm"
                color="blue.600"
                fontWeight="medium"
                textDecoration="underline"
                _hover={{ color: "blue.700" }}
                whiteSpace="nowrap"
                maxW={{ base: "140px", sm: "220px" }}
                overflow="hidden"
                textOverflow="ellipsis"
                title={formatTitleCase(customer.agencyName)}
              >
                <RouterLink to={`/agencies/${customer.agencyId}`}>
                  {formatTitleCase(customer.agencyName)}
                </RouterLink>
              </Box>
            ) : null}
            <Text fontWeight="bold" fontSize={{ base: "md", sm: "lg" }} color="fg" whiteSpace="nowrap">
              {hidePricing
                ? `${customer.productMbps + Number(customer.productExtraBandwidth || 0)} Mbps`
                : formatCurrency(customer.packagePrice)}
            </Text>
          </Flex>
          <Flex align="center" gap={1}>
            <IconButton
              aria-label={
                inCooldown
                  ? `Refresh available in ${remainingSeconds} seconds`
                  : "Refresh from Zoho"
              }
              title={
                inCooldown
                  ? `Available in ${remainingSeconds}s`
                  : "Refresh from Zoho (TISP + billing)"
              }
              variant="outline"
              size="sm"
              borderRadius="md"
              disabled={inCooldown}
              loading={refreshing}
              onClick={() => void handleRefresh()}
            >
              <FiRefreshCw />
            </IconButton>
            {!readOnly ? (
              <CustomerActionMenu
                customer={customer}
                onAction={onAction}
                allowPermanentDelete={allowPermanentDelete}
              />
            ) : null}
            {onClose ? (
              <IconButton
                aria-label="Close"
                variant="ghost"
                size="sm"
                onClick={onClose}
              >
                <FiX />
              </IconButton>
            ) : null}
          </Flex>
        </Flex>
      </Flex>

      {customer.catalogPackageMissing ? (
        <Box
          mx={{ base: 2.5, sm: 4 }}
          mb={2}
          px={2.5}
          py={2}
          bg="orange.50"
          border="1px solid"
          borderColor="orange.200"
          borderRadius="md"
        >
          <CatalogPackageMissingBadge />
        </Box>
      ) : null}

      {customer.dstvSerialMissing && (
        <Box
          mx={{ base: 2.5, sm: 4 }}
          mb={2}
          px={2.5}
          py={2}
          bg="orange.50"
          border="1px solid"
          borderColor="orange.200"
          borderRadius="md"
        >
          <DstvSerialMissingBadge />
        </Box>
      )}

      <TabStrip tabs={tabs} active={activeTab} onChange={(id) => setActiveTab(id as TabId)} />

      <Box p={{ base: 2.5, md: 4 }} minH={{ base: "auto", md: "280px" }} minW={0}>
        <Box hidden={activeTab !== "status"}>
          <Stack gap={{ base: 3, md: 4 }}>
            <StatusNarrationBlock
              title="TISP"
              items={tispNarrations}
              loading={integrationsLoading}
              skeletonCount={2}
            />
            <StatusNarrationBlock
              title="Zoho"
              items={zohoNarrations}
              loading={integrationsLoading || zohoLoading}
              skeletonCount={4}
            />
            {canPromptInvoiceStk &&
            !hideFinancials &&
            !zohoStatus?.billedViaAgency &&
            promptableInvoices.length > 0 ? (
              <Stack
                gap={2}
                border="1px solid"
                borderColor="border.muted"
                borderRadius="md"
                px={{ base: 2.5, md: 3 }}
                py={{ base: 2.5, md: 3 }}
              >
                {promptableInvoices.map((invoice) => (
                  <Flex
                    key={invoice.id}
                    align={{ base: "stretch", sm: "center" }}
                    justify="space-between"
                    gap={2}
                    direction={{ base: "column", sm: "row" }}
                  >
                    <Box minW={0}>
                      <Text fontSize="xs" fontWeight="semibold" fontFamily="mono" color="brand.700">
                        {invoice.invoiceNumber || invoice.id}
                      </Text>
                      <Text fontSize="2xs" color="fg.muted">
                        Balance{" "}
                        {invoice.balanceDue != null ? formatCurrency(invoice.balanceDue) : "—"}
                      </Text>
                    </Box>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setStkInvoice(invoice)}
                    >
                      Send Mpesa prompt
                    </Button>
                  </Flex>
                ))}
              </Stack>
            ) : null}
            {showMediaServerStatus ? (
              <StatusNarrationBlock
                title="Media server"
                items={mediaServerNarrations}
                loading={integrationsLoading}
                skeletonCount={2}
              />
            ) : null}
          </Stack>
        </Box>

        <Box hidden={activeTab !== "package"}>
          <DetailGrid>
            <DetailCard
              label="Package"
              value={formatCustomerPackageLabel(
                customer.productName,
                customer.productMbps,
                customer.productExtraBandwidth
              )}
              highlight
              span={{ base: "1 / -1", md: "span 1" }}
            />
            <DetailCard label="Customer number" value={customer.customerNumber} mono />
            <DetailCard
              label="Building"
              value={formatTitleCase(customer.buildingName)}
              span={{ base: "1 / -1", sm: "span 1" }}
            />
            {isShopPremise(customer) ? (
              <>
                <DetailCard
                  label="Business name"
                  value={customer.businessName || "—"}
                />
                <DetailCard
                  label="Shop location"
                  value={customer.shopLocation || "—"}
                />
                {customer.block ? (
                  <DetailCard label="Block" value={customer.block} />
                ) : null}
                <DetailCard
                  label="Unit code"
                  value={customer.apartmentNumber}
                  mono
                />
              </>
            ) : (
              <>
                <DetailCard label="Apartment number" value={customer.apartmentNumber} mono />
                {customer.block ? (
                  <DetailCard label="Block" value={customer.block} />
                ) : null}
              </>
            )}
            <DetailCard label="Payment frequency" value={paymentFrequencyLabel} />
            {displayCustomerStatus(customer) === "Paused Indefinitely" ? (
              <DetailCard
                label="Indefinite pause"
                value={
                  customer.pauseReason
                    ? `${customer.pauseReason}${
                        customer.pauseStartDate
                          ? ` · since ${formatDateOnly(customer.pauseStartDate)}`
                          : ""
                      }`
                    : "Services and recurring invoice stopped"
                }
                highlight
                span={{ base: "1 / -1", md: "span 1" }}
              />
            ) : null}
            {formatPauseCreditDetail(customer) ? (
              <DetailCard
                label="Pause days"
                value={formatPauseCreditDetail(customer)}
                highlight={!customer.pauseCreditAppliedAt}
                span={{ base: "1 / -1", md: "span 1" }}
              />
            ) : null}
            {customer.trialPeriodEnabled && customer.trialEndsAt ? (
              <DetailCard
                label="Trial period"
                value={
                  new Date(customer.trialEndsAt) >= new Date(new Date().toDateString())
                    ? `Active — first invoice ${formatDate(customer.trialEndsAt)}`
                    : `Ended ${formatDate(customer.trialEndsAt)}`
                }
                highlight={
                  new Date(customer.trialEndsAt) >= new Date(new Date().toDateString())
                }
                span={{ base: "1 / -1", lg: "span 1" }}
              />
            ) : null}
            <DetailCard
              label="Agency"
              value={
                customer.customerType === "B2B" ? (
                  customer.agencyId && customer.agencyName ? (
                    <Box
                      asChild
                      color="brand.600"
                      fontWeight="semibold"
                      textDecoration="underline"
                      _hover={{ color: "brand.700" }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <RouterLink to={`/agencies/${customer.agencyId}`}>
                        {formatTitleCase(customer.agencyName)}
                      </RouterLink>
                    </Box>
                  ) : (
                    customer.agencyName || "—"
                  )
                ) : (
                  "— (C2B — billed to customer)"
                )
              }
              span={{ base: "1 / -1", md: "span 1" }}
            />
            {!hidePricing ? (
              <DetailCard label="Package price" value={formatCurrency(customer.packagePrice)} />
            ) : null}
            {packageIncludesTv(customer.categoryCode, customer.hasDstv) ? (
              <DetailCard
                label="Number of TVs"
                value={
                  extraTvCount(customer.tvCount) > 0 ? (
                    <Stack gap={2} align="flex-start">
                      <Text>
                        {customer.tvCount || 1} (
                        {extraTvCount(customer.tvCount)} extra ·{" "}
                        {formatCurrency(extraTvFee(customer.tvCount))})
                      </Text>
                      {!readOnly && customer.status === "active" ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setRemoveExtraTvsOpen(true)}
                        >
                          Remove extra TVs
                        </Button>
                      ) : null}
                    </Stack>
                  ) : (
                    "1 (included)"
                  )
                }
              />
            ) : null}
            {customer.hasDstv && customer.buildingDstvSetup !== "headend_coax" ? (
              <DetailCard
                label="Extra decoders"
                value={
                  Number(customer.extraDecoderCount || 0) > 0
                    ? `${customer.extraDecoderCount} extra · ${formatCurrency(extraDecoderFee(customer.extraDecoderCount))} recurring (${formatCurrency(EXTRA_DECODER_UNIT_FEE)} each)`
                    : "None (1 included)"
                }
              />
            ) : null}
            {customer.hasDstv &&
            customer.buildingDstvSetup !== "headend_coax" &&
            Number(customer.extraDecoderCount || 0) > 0 &&
            allowViewDstvSerial ? (
              <DetailCard
                label="DSTV IUC/Serials"
                value={
                  <Stack gap={1} align="flex-start">
                    {decoderSerialSlots(
                      customer.dstvDecoderSerial,
                      customer.dstvExtraDecoderSerials,
                      customer.extraDecoderCount
                    ).map((serial, index) => (
                      <Text key={index} fontFamily="mono" fontSize="sm">
                        Decoder {index + 1}: {serial || "Not set"}
                      </Text>
                    ))}
                  </Stack>
                }
                highlight={decoderSerialSlots(
                  customer.dstvDecoderSerial,
                  customer.dstvExtraDecoderSerials,
                  customer.extraDecoderCount
                ).some((serial) => !serial)}
                span={{ base: "1 / -1", lg: "span 1" }}
              />
            ) : customer.hasDstv && allowViewDstvSerial ? (
              <DetailCard
                label="DSTV IUC/Serial"
                value={customer.dstvDecoderSerial || "Not set — edit customer to add"}
                mono={Boolean(customer.dstvDecoderSerial)}
                highlight={!customer.dstvDecoderSerial}
                span={{ base: "1 / -1", lg: "span 1" }}
              />
            ) : customer.hasDstv ? (
              <DetailCard
                label="DSTV IUC/Serial"
                value={
                  customer.dstvSerialMissing
                    ? "Missing"
                    : "On file (hidden — needs View DSTV IUC/Serial)"
                }
                span={{ base: "1 / -1", lg: "span 1" }}
              />
            ) : null}
            <DetailCard label="VAT exempt" value={customer.isVatExempt ? "Yes" : "No"} />
            <DetailCard label="Type" value={customer.customerType} />
            <DetailCard
              label="Last payment"
              value={
                integrations?.zohoLastPaymentDate ||
                integrations?.lastPaymentDate ||
                customer.lastPaymentDate
                  ? formatDateOnly(
                      integrations?.zohoLastPaymentDate ||
                        integrations?.lastPaymentDate ||
                        customer.lastPaymentDate
                    )
                  : null
              }
            />
            {!hideFinancials && (zohoStatus?.creditBalance || 0) > 0 ? (
              <DetailCard
                label="Overpayment"
                value={formatCurrency(zohoStatus!.creditBalance!)}
                highlight
              />
            ) : null}
          </DetailGrid>
        </Box>

        <Box hidden={activeTab !== "connection"}>
          <DetailGrid>
            <DetailCard
              label="IP address"
              value={formatCustomerIpDisplay(customer.ipAddress, customer.ipSetup)}
              mono
              highlight={Boolean(
                customer.ipAddress ||
                  String(customer.ipSetup || "").toUpperCase() === "PPOE"
              )}
              span={{ base: "1 / -1", md: "span 1" }}
            />
            <DetailCard
              label="Due date"
              value={
                customer.tispDueDate
                  ? formatDateOnly(customer.tispDueDate)
                  : null
              }
              highlight={Boolean(customer.tispDueDate)}
            />
            <DetailCard
              label="Service status"
              value={statusLabel}
            />
            <DetailCard
              label="Line status"
              value={
                oltLoading
                  ? "Loading…"
                  : formatOnuPhaseStatus(oltStatus?.onu?.phaseStatus) ||
                    (oltStatus?.skipped
                      ? formatOltSkipReason(oltStatus.reason)
                      : oltStatus?.error
                        ? "Unavailable"
                        : oltStatus && !oltStatus.onu
                          ? "Not found on OLT"
                          : null)
              }
              highlight={oltStatus?.onu?.phaseStatus === "Working"}
            />
            <DetailCard
              label="OLT service"
              value={
                oltLoading
                  ? "Loading…"
                  : formatOnuAdminStatus(oltStatus?.onu?.adminStatus)
              }
              highlight={oltStatus?.onu?.adminStatus === "ENABLE"}
            />
            <DetailCard
              label="ONU label"
              value={
                oltLoading
                  ? "Loading…"
                  : formatOnuLabel(oltStatus?.onu?.description) || null
              }
              span={{ base: "1 / -1", md: "span 1" }}
            />
            <DetailCard
              label="Fiber distance"
              value={
                oltLoading
                  ? "Loading…"
                  : formatOpticalDistance(oltStatus?.onu?.onuRttDistance)
              }
            />
            <DetailCard
              label="Last checked"
              value={
                oltLoading
                  ? "Loading…"
                  : oltStatus?.checkedAt
                    ? formatRelativeTime(oltStatus.checkedAt)
                    : null
              }
            />
          </DetailGrid>
          <Flex
            mt={{ base: 2.5, md: 3 }}
            gap={2}
            align="center"
            justify="space-between"
            flexWrap="wrap"
          >
            <Text
              fontSize="2xs"
              color="fg.muted"
              lineHeight="1.4"
              px={{ base: 0.5, md: 0 }}
            >
              {oltStatus?.onu
                ? "Live status from the building OLT."
                : "Live ONU status loads from OLTs configured on this building."}
            </Text>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                oltLoadedRef.current = false;
                void loadOltStatus();
              }}
              loading={oltLoading}
            >
              <FiRefreshCw />
              Refresh status
            </Button>
          </Flex>
        </Box>

        <Box hidden={activeTab !== "contact"}>
          <DetailGrid columns={{ base: "1fr", sm: "1fr 1fr" }}>
            <DetailCard
              label="Phone"
              value={
                customer.phone ||
                (customer.customerType === "B2B" ? customer.agencyPhone : null) ||
                "—"
              }
              highlight
            />
            <DetailCard
              label="Email"
              value={
                customer.email ||
                (customer.customerType === "B2B" ? customer.agencyEmail : null) ||
                "—"
              }
              span={{ base: "1 / -1", sm: "span 1" }}
            />
          </DetailGrid>
        </Box>

        <Stack hidden={activeTab !== "notes"} w="full" gap={3}>
          {noteItems.length > 0 ? (
            <CustomerNoteTrail
              notes={noteItems}
              renderNote={(note) => (
                <CustomerNoteCard
                  note={note}
                  customerId={customerId}
                  readOnly={readOnly}
                  canEdit={!readOnly}
                  canCreateAction={canCreateAction}
                  canViewReminders={canViewReminders}
                  onChanged={replaceNote}
                  onDeleted={(next) => {
                    setNoteItems((current) => current.filter((item) => item.id !== note.id));
                    if (!next) return;
                    setCustomer(next);
                    onCustomerUpdated?.(next);
                  }}
                />
              )}
            />
          ) : readOnly ? (
            <Text fontSize="sm" color="fg.muted">
              No notes
            </Text>
          ) : null}
          {!readOnly ? (
          <Box
            w="full"
            borderWidth="1px"
            borderColor={
              notesFocused ? "brand.500" : notesDirty ? "orange.300" : "border"
            }
            borderRadius="lg"
            bg="bg.panel"
            overflow="hidden"
            transition="border-color 0.15s ease, box-shadow 0.15s ease"
            boxShadow={
              notesFocused
                ? "0 0 0 3px var(--chakra-colors-brand-100)"
                : undefined
            }
          >
            {!readOnly ? (
            <>
            <Flex
              px={{ base: 3, md: 4 }}
              py={2.5}
              align="center"
              justify="space-between"
              gap={3}
              borderBottomWidth="1px"
              borderColor="border"
              bg="bg.subtle"
            >
              <Flex align="center" gap={2} minW={0}>
                <Box color="brand.600" display="flex" aria-hidden>
                  <FiFileText />
                </Box>
                <Text fontSize="sm" fontWeight="semibold">
                  {noteItems.length > 0 ? "Add a note" : "Internal notes"}
                </Text>
                {notesDirty ? (
                  <Badge colorPalette="orange" variant="subtle" size="sm">
                    Unsaved
                  </Badge>
                ) : null}
              </Flex>
            </Flex>
            <Textarea
              aria-label="Customer notes"
              value={notesDraft}
              placeholder="Add a note about this customer"
              onChange={(e) => setNotesDraft(e.target.value)}
              onFocus={() => setNotesFocused(true)}
              onBlur={() => setNotesFocused(false)}
              onKeyDown={(e) => {
                if (savingNotes || !notesDirty) return;
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void saveNotes();
                }
              }}
              maxLength={NOTES_MAX_LENGTH}
              rows={noteItems.length > 0 ? 4 : 8}
              w="full"
              minH={
                noteItems.length > 0
                  ? { base: "110px", md: "130px" }
                  : { base: "180px", md: "240px" }
              }
              resize="vertical"
              borderWidth="0"
              borderRadius="0"
              bg="transparent"
              px={{ base: 3, md: 4 }}
              py={3}
              fontSize="sm"
              lineHeight="1.65"
              _hover={{ borderColor: "transparent" }}
              _focusVisible={{ outline: "none", boxShadow: "none" }}
            />
            </>
            ) : null}
            {canCreateAction ? (
              <Stack
                px={{ base: 3, md: 4 }}
                py={2}
                gap={3}
                borderTopWidth="1px"
                borderColor="border"
              >
                <Text fontSize="sm" fontWeight="medium">
                  Who should action this
                </Text>
                <NoteActionFields
                  active
                  value={actionDraft}
                  onChange={(next) => {
                    if (next.typeKey !== actionDraft.typeKey) setActionTypeTouched(true);
                    setActionDraft(next);
                  }}
                />
              </Stack>
            ) : null}
            {!readOnly ? (
              <Flex
                px={{ base: 3, md: 4 }}
                py={2}
                justify="flex-end"
                gap={2}
                borderTopWidth="1px"
                borderColor="border"
                bg="bg.subtle"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!notesDirty || savingNotes}
                  onClick={() => {
                    setNotesDraft("");
                    setActionDraft(EMPTY_NOTE_ACTION);
                    setActionTypeTouched(false);
                  }}
                >
                  Discard
                </Button>
                <Button
                  size="sm"
                  colorPalette="brand"
                  loading={savingNotes}
                  disabled={!notesDirty}
                  onClick={() => void saveNotes()}
                >
                  {reminding ? "Save note and remind" : noteItems.length > 0 ? "Add note" : "Save note"}
                </Button>
              </Flex>
            ) : null}
          </Box>
          ) : null}
        </Stack>

        <Box hidden={activeTab !== "invoices"} minH="180px">
          <Box>
            {zohoStatus?.lastSyncedAt ? (
              <Text fontSize="xs" color="fg.muted" mb={2}>
                Last updated: {formatRelativeTime(zohoStatus.lastSyncedAt) || "—"}
                {zohoStatus.cacheFresh ? " (cached)" : ""}
              </Text>
            ) : null}
            {hasFormerTenantInvoices && canRetryBilling ? (
              <Box
                mb={2}
                px={2.5}
                py={2}
                bg="orange.50"
                border="1px solid"
                borderColor="orange.100"
                borderRadius="md"
              >
                <Text fontSize="xs" color="orange.900" fontWeight="medium">
                  {(zohoStatus?.formerTenantInvoiceCount || 0) > 0
                    ? `${zohoStatus?.formerTenantInvoiceCount} invoice${
                        (zohoStatus?.formerTenantInvoiceCount || 0) === 1 ? "" : "s"
                      } from the previous tenant are hidden — this apartment’s Zoho contact was reused.`
                    : "This apartment’s Zoho contact still belongs to the previous tenant."}
                </Text>
                <Text fontSize="xs" color="orange.800" mt={0.5}>
                  Archive the former Zoho contact as{" "}
                  {customer.customerNumber?.replace(/-CXL-\d+$/i, "") ||
                    "the apartment number"}
                  -CXL-… and create a fresh contact for this customer. If they
                  already paid, you will enter the payment reference — no new
                  invoice email is sent.
                </Text>
                <Flex mt={2} gap={2} wrap="wrap">
                  <Button
                    size="sm"
                    colorPalette="orange"
                    loading={retryingBilling}
                    disabled={inCooldown}
                    onClick={() => openRetryBillingFlow()}
                  >
                    {retryBillingLabel}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    colorPalette="orange"
                    disabled={dismissingFormerPrompt}
                    onClick={() => setDismissFormerPromptOpen(true)}
                  >
                    Dismiss — already updated in Zoho
                  </Button>
                </Flex>
              </Box>
            ) : null}
            {customer.trialPeriodEnabled && customer.trialEndsAt ? (
              <Box
                mb={2}
                px={2.5}
                py={1.5}
                bg="purple.50"
                border="1px solid"
                borderColor="purple.100"
                borderRadius="md"
              >
                <Text fontSize="xs" color="purple.800" fontWeight="medium">
                  {new Date(customer.trialEndsAt) >= new Date(new Date().toDateString())
                    ? "30-day trial active"
                    : "Trial period ended"}
                </Text>
                <Text fontSize="xs" color="purple.700" mt={0.5}>
                  {new Date(customer.trialEndsAt) >= new Date(new Date().toDateString())
                    ? `No signup invoice — recurring billing starts ${formatDate(customer.trialEndsAt)}.`
                    : `First invoice was scheduled for ${formatDate(customer.trialEndsAt)}.`}
                </Text>
              </Box>
            ) : null}
            {zohoStatus?.billedViaAgency && (
              <Box
                mb={2}
                px={2.5}
                py={1.5}
                bg="blue.50"
                border="1px solid"
                borderColor="blue.100"
                borderRadius="md"
              >
                <Text fontSize="xs" color="blue.800" fontWeight="medium">
                  {zohoStatus.billingNote ||
                    `B2B — invoiced to agency ${zohoStatus.agencyName || "agency"}, not individually`}
                </Text>
              </Box>
            )}
            {zohoLoading ? (
              <DataTableLoadingSkeleton columns={6} rows={4} fill={false} showHeader={false} />
            ) : !zohoStatus?.linked ? (
              <Box textAlign="center">
                <EmptyState>
                  {customer.zohoBillingStatus === "completed"
                    ? "No Zoho contact linked for this customer"
                    : "Billing setup incomplete — Zoho contact not linked"}
                </EmptyState>
                {canRetryBilling && !hasFormerTenantInvoices ? (
                  <Button
                    mt={3}
                    size="sm"
                    colorPalette="brand"
                    loading={retryingBilling}
                    disabled={inCooldown}
                    onClick={() => openRetryBillingFlow()}
                  >
                    {retryBillingLabel}
                  </Button>
                ) : null}
              </Box>
            ) : sortedInvoices.length === 0 ? (
              <Box textAlign="center">
                <EmptyState>
                  {hasFormerTenantInvoices
                    ? "No invoices for this customer yet on a fresh Zoho contact."
                    : customer.trialPeriodEnabled && customer.trialEndsAt
                    ? new Date(customer.trialEndsAt) >= new Date(new Date().toDateString())
                      ? `Trial active — first invoice scheduled ${formatDate(customer.trialEndsAt)}`
                      : "No invoices found for this customer"
                    : customer.zohoBillingStatus === "completed"
                      ? "No invoices found for this customer"
                      : "Billing setup incomplete — no signup invoice yet"}
                </EmptyState>
                {canRetryBilling && !hasFormerTenantInvoices ? (
                  <Button
                    mt={3}
                    size="sm"
                    colorPalette="brand"
                    loading={retryingBilling}
                    disabled={inCooldown}
                    onClick={() => openRetryBillingFlow()}
                  >
                    {retryBillingLabel}
                  </Button>
                ) : null}
              </Box>
            ) : (
              <>
                <Stack
                  gap={0}
                  divideY="1px"
                  divideColor="gray.100"
                  border="1px solid"
                  borderColor="border.muted"
                  borderRadius="md"
                  overflow="hidden"
                  display={{ base: "flex", lg: "none" }}
                  w="full"
                >
                  {sortedInvoices.map((invoice) => (
                    <Box key={invoice.id} px={2.5} py={2.5} minW={0}>
                      <Flex justify="space-between" align="flex-start" gap={2} minW={0}>
                        <Box flex={1} minW={0}>
                          <Text fontSize="xs" fontWeight="semibold" color="brand.700" fontFamily="mono" lineClamp={1}>
                            {invoice.invoiceNumber || invoice.id}
                          </Text>
                          <Text fontSize="2xs" color="fg.muted" mt={0.5}>
                            Sent {invoice.date ? formatDate(invoice.date) : "—"}
                            {" · "}
                            Due {invoice.dueDate ? formatDate(invoice.dueDate) : "—"}
                          </Text>
                        </Box>
                        <Box textAlign="right" flexShrink={0}>
                          <Text fontSize="xs" fontWeight="semibold" whiteSpace="nowrap">
                            {invoice.balanceDue != null ? formatCurrency(invoice.balanceDue) : "—"}
                          </Text>
                          <Box mt={0.5} display="flex" justifyContent="flex-end">
                            <TextStatus status={invoice.status} />
                          </Box>
                        </Box>
                      </Flex>
                      {canPromptInvoiceStk && canPromptZohoInvoiceStk(invoice) ? (
                        <Button
                          mt={2}
                          w="full"
                          size="sm"
                          variant="outline"
                          onClick={() => setStkInvoice(invoice)}
                        >
                          Send Mpesa prompt
                        </Button>
                      ) : null}
                    </Box>
                  ))}
                </Stack>
                <Box display={{ base: "none", lg: "block" }}>
                  <DataTable>
                    <Table.Header>
                      <Table.Row>
                        <DataTableSortHeader label="Invoice" column="invoiceNumber" sorts={invoiceSorts} onSort={toggleInvoiceSort} />
                        <DataTableSortHeader label="Date sent" column="date" sorts={invoiceSorts} onSort={toggleInvoiceSort} defaultDir="desc" />
                        <DataTableSortHeader label="Due date" column="dueDate" sorts={invoiceSorts} onSort={toggleInvoiceSort} defaultDir="desc" />
                        <DataTableSortHeader label="Status" column="status" sorts={invoiceSorts} onSort={toggleInvoiceSort} />
                        <DataTableSortHeader label="Total" column="total" sorts={invoiceSorts} onSort={toggleInvoiceSort} defaultDir="desc" />
                        <DataTableSortHeader label="Balance" column="balanceDue" sorts={invoiceSorts} onSort={toggleInvoiceSort} defaultDir="desc" />
                        {canPromptInvoiceStk ? (
                          <DataTableColumnHeader>Collect</DataTableColumnHeader>
                        ) : null}
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {sortedInvoices.map((invoice) => (
                        <Table.Row key={invoice.id} _hover={{ bg: "bg.subtle" }}>
                          <Table.Cell {...dataTableCellProps} fontFamily="mono" color="brand.700">
                            {invoice.invoiceNumber || invoice.id}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} color="fg.muted">
                            {invoice.date ? formatDate(invoice.date) : "—"}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} color="fg.muted">
                            {invoice.dueDate ? formatDate(invoice.dueDate) : "—"}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps}>
                            <TextStatus status={invoice.status} />
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} fontWeight="semibold">
                            {invoice.total != null ? formatCurrency(invoice.total) : "—"}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} color="fg.muted">
                            {invoice.balanceDue != null ? formatCurrency(invoice.balanceDue) : "—"}
                          </Table.Cell>
                          {canPromptInvoiceStk ? (
                            <Table.Cell {...dataTableCellProps}>
                              {canPromptZohoInvoiceStk(invoice) ? (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => setStkInvoice(invoice)}
                                >
                                  Send Mpesa prompt
                                </Button>
                              ) : (
                                "—"
                              )}
                            </Table.Cell>
                          ) : null}
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </DataTable>
                </Box>
              </>
            )}
          </Box>
        </Box>

        <Box hidden={activeTab !== "payments"} minH="180px">
          <Box>
            {paymentsLoading ? (
              <DataTableLoadingSkeleton columns={5} rows={4} fill={false} showHeader={false} />
            ) : paymentsError ? (
              <EmptyState>{paymentsError}</EmptyState>
            ) : payments.length === 0 ? (
              <EmptyState>No payments received for this customer</EmptyState>
            ) : (
              <>
                <Stack
                  gap={0}
                  divideY="1px"
                  divideColor="gray.100"
                  border="1px solid"
                  borderColor="border.muted"
                  borderRadius="md"
                  overflow="hidden"
                  display={{ base: "flex", lg: "none" }}
                  w="full"
                >
                  {sortedPayments.map((payment) => (
                    <Flex key={payment.id} px={2.5} py={2} justify="space-between" gap={2} minW={0}>
                      <Box flex={1} minW={0}>
                        <Flex align="center" gap={1.5} mb={0.5}>
                          <Badge
                            colorPalette={SOURCE_COLORS[payment.source] || "gray"}
                            variant="subtle"
                            fontSize="2xs"
                          >
                            {SOURCE_LABELS[payment.source] || payment.source}
                          </Badge>
                        </Flex>
                        <Text fontSize="xs" fontFamily="mono" color="brand.700" lineClamp={1}>
                          {payment.referenceId || "—"}
                        </Text>
                        <Text fontSize="2xs" color="fg.muted" mt={0.5}>
                          {[
                            paymentAppliedInvoice(payment) || "No invoice",
                            payment.paidAt ? formatDate(payment.paidAt) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </Box>
                      <Text fontSize="xs" fontWeight="semibold" whiteSpace="nowrap" flexShrink={0}>
                        {payment.amount != null ? formatCurrency(payment.amount) : "—"}
                      </Text>
                    </Flex>
                  ))}
                </Stack>
                <Box display={{ base: "none", lg: "block" }}>
                  <DataTable>
                    <Table.Header>
                      <Table.Row>
                        <DataTableSortHeader label="Source" column="source" sorts={paymentSorts} onSort={togglePaymentSort} />
                        <DataTableSortHeader label="Reference" column="referenceId" sorts={paymentSorts} onSort={togglePaymentSort} />
                        <DataTableSortHeader label="Amount" column="amount" sorts={paymentSorts} onSort={togglePaymentSort} defaultDir="desc" />
                        <DataTableSortHeader label="Invoice" column="invoiceNumber" sorts={paymentSorts} onSort={togglePaymentSort} />
                        <DataTableSortHeader label="Date" column="paidAt" sorts={paymentSorts} onSort={togglePaymentSort} defaultDir="desc" />
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {sortedPayments.map((payment) => (
                        <Table.Row key={payment.id} _hover={{ bg: "bg.subtle" }}>
                          <Table.Cell {...dataTableCellProps}>
                            <Badge
                              colorPalette={SOURCE_COLORS[payment.source] || "gray"}
                              variant="subtle"
                            >
                              {SOURCE_LABELS[payment.source] || payment.source}
                            </Badge>
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} fontFamily="mono" color="brand.700">
                            {payment.referenceId || "—"}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} fontWeight="semibold">
                            {payment.amount != null ? formatCurrency(payment.amount) : "—"}
                          </Table.Cell>
                          <Table.Cell
                            {...dataTableCellProps}
                            fontFamily={paymentAppliedInvoice(payment) ? "mono" : undefined}
                            color={paymentAppliedInvoice(payment) ? "brand.700" : "fg.muted"}
                          >
                            {paymentAppliedInvoice(payment) || "None"}
                          </Table.Cell>
                          <Table.Cell {...dataTableCellProps} color="fg.muted">
                            {payment.paidAt ? formatDate(payment.paidAt) : "—"}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </DataTable>
                </Box>
              </>
            )}
          </Box>
        </Box>

        <Box hidden={activeTab !== "logs"} minH="180px">
          <ConnectionLogsPanel
            logs={connectionLogs}
            loading={logsLoading}
            error={logsError}
            hideFinancials={hideFinancials}
          />
        </Box>
      </Box>
      </Box>
    </Box>

      <InvoiceStkPromptDialog
        target={
          stkInvoice && customer
            ? { kind: "customer", customerId: customer.id, invoice: stkInvoice }
            : null
        }
        onClose={() => setStkInvoice(null)}
        onSent={() => {
          void api.getCustomerInvoices(customerId).then((invoiceRes) => {
            setZohoStatus(
              buildZohoStatusFromInvoices(
                invoiceRes.invoices,
                invoiceRes.zohoLinked,
                invoiceRes.zohoContactId,
                {
                  billedViaAgency: invoiceRes.billedViaAgency,
                  agencyName: invoiceRes.agencyName,
                  billingNote: invoiceRes.billingNote,
                  lastSyncedAt: invoiceRes.lastSyncedAt,
                  fromSnapshot: invoiceRes.fromSnapshot,
                  cacheFresh: invoiceRes.cacheFresh,
                  creditBalance: invoiceRes.creditBalance,
                  hasFormerTenantInvoices: invoiceRes.hasFormerTenantInvoices,
                  formerTenantInvoiceCount: invoiceRes.formerTenantInvoiceCount,
                }
              )
            );
          });
        }}
      />

      <AppDialog
        open={removeExtraTvsOpen}
        onOpenChange={(details) => {
          if (!details.open && !removingExtraTvs) setRemoveExtraTvsOpen(false);
        }}
        maxW="sm"
        showCloseButton
      >
        <Dialog.Header
          borderBottomWidth="1px"
          borderColor="border.muted"
          px={5}
          py={3.5}
          pr={12}
        >
          <Dialog.Title fontSize="lg">Remove extra TVs</Dialog.Title>
        </Dialog.Header>
        <Dialog.Body px={5} py={4}>
          <Text fontSize="sm">
            This sets the account back to 1 TV and removes the Extra TV line
            ({formatCurrency(EXTRA_TV_UNIT_FEE)} each) from the recurring invoice.
            Existing invoices are not changed.
          </Text>
        </Dialog.Body>
        <Dialog.Footer px={5} py={4} borderTopWidth="1px" borderColor="border.muted" gap={2}>
          <Button
            variant="ghost"
            disabled={removingExtraTvs}
            onClick={() => setRemoveExtraTvsOpen(false)}
          >
            Keep extra TVs
          </Button>
          <Button
            colorPalette="brand"
            loading={removingExtraTvs}
            onClick={() => void handleRemoveExtraTvs()}
          >
            Remove extra TVs
          </Button>
        </Dialog.Footer>
      </AppDialog>

      <AppDialog
        open={dismissFormerPromptOpen}
        onOpenChange={(details) => {
          if (!details.open && !dismissingFormerPrompt) setDismissFormerPromptOpen(false);
        }}
        maxW="sm"
        showCloseButton
      >
        <Dialog.Header
          borderBottomWidth="1px"
          borderColor="border.muted"
          px={5}
          py={3.5}
          pr={12}
        >
          <Dialog.Title fontSize="lg">Dismiss former-tenant warning</Dialog.Title>
        </Dialog.Header>
        <Dialog.Body px={5} py={4}>
          <Text fontSize="sm">
            Use this when the Zoho contact was already corrected directly in
            Zoho Books, and the move-customer step was skipped. The warning
            stays hidden for this customer. Invoices from the previous tenant
            stay hidden.
          </Text>
        </Dialog.Body>
        <Dialog.Footer px={5} py={4} borderTopWidth="1px" borderColor="border.muted" gap={2}>
          <Button
            variant="ghost"
            disabled={dismissingFormerPrompt}
            onClick={() => setDismissFormerPromptOpen(false)}
          >
            Keep warning
          </Button>
          <Button
            colorPalette="orange"
            loading={dismissingFormerPrompt}
            onClick={() => void handleDismissFormerTenantPrompt()}
          >
            Dismiss warning
          </Button>
        </Dialog.Footer>
      </AppDialog>

      <AppDialog
        open={replaceDialogOpen}
        onOpenChange={(details) => {
          if (!details.open && !retryingBilling) setReplaceDialogOpen(false);
        }}
        maxW="sm"
        showCloseButton
      >
        <Dialog.Header
          borderBottomWidth="1px"
          borderColor="border.muted"
          px={5}
          py={3.5}
          pr={12}
        >
          <Dialog.Title fontSize="lg">Replace former Zoho contact</Dialog.Title>
        </Dialog.Header>
        <Dialog.Body px={5} py={4}>
          <Stack gap={3}>
            <Field.Root>
              <Field.Label>Has payment already been made?</Field.Label>
              <SelectField
                fieldProps={{
                  value: paymentAlreadyMade ? "yes" : "no",
                  onChange: (e) => {
                    const paid = e.target.value === "yes";
                    setPaymentAlreadyMade(paid);
                    if (!paid) {
                      setPaymentMethod("");
                      setMpesaCode("");
                      setPaystackReference("");
                      setBankReference("");
                      setPaymentDate("");
                    }
                  },
                }}
              >
                <option value="yes">Yes — already paid</option>
                <option value="no">No — create and email signup invoice</option>
              </SelectField>
            </Field.Root>

            {paymentAlreadyMade ? (
              <>
                <Field.Root required>
                  <Field.Label>Payment method</Field.Label>
                  <SelectField
                    fieldProps={{
                      value: paymentMethod,
                      onChange: (e) => {
                        const method = e.target.value as
                          | ""
                          | "mpesa"
                          | "paystack"
                          | "bank";
                        setPaymentMethod(method);
                        if (method !== "mpesa") setMpesaCode("");
                        if (method !== "paystack") setPaystackReference("");
                        if (method !== "bank") setBankReference("");
                      },
                    }}
                  >
                    <option value="">Select payment method…</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="paystack">Paystack</option>
                    <option value="bank">Direct Bank</option>
                  </SelectField>
                </Field.Root>

                {paymentMethod === "mpesa" ? (
                  <Field.Root required>
                    <Field.Label>Payment REFERENCE# (M-Pesa code)</Field.Label>
                    <Input
                      value={mpesaCode}
                      onChange={(e) =>
                        setMpesaCode(
                          e.target.value.toUpperCase().replace(/\s+/g, "")
                        )
                      }
                      placeholder="e.g. UH39A1LI2Y"
                      fontFamily="mono"
                      autoComplete="off"
                    />
                  </Field.Root>
                ) : null}

                {paymentMethod === "paystack" ? (
                  <Field.Root required>
                    <Field.Label>Paystack / Zoho payment REFERENCE#</Field.Label>
                    <Input
                      value={paystackReference}
                      onChange={(e) => setPaystackReference(e.target.value)}
                      placeholder="Paystack transaction or Zoho reference"
                      fontFamily="mono"
                      autoComplete="off"
                    />
                  </Field.Root>
                ) : null}

                {paymentMethod === "bank" ? (
                  <Field.Root>
                    <Field.Label>Bank transfer reference (optional)</Field.Label>
                    <Input
                      value={bankReference}
                      onChange={(e) => setBankReference(e.target.value)}
                      placeholder="Bank slip / transfer reference"
                      autoComplete="off"
                    />
                  </Field.Root>
                ) : null}

                <Field.Root required>
                  <Field.Label>When was the payment made?</Field.Label>
                  <DateField
                    value={paymentDate}
                    max={todayYmd()}
                    onChange={setPaymentDate}
                    placeholder="Payment date"
                  />
                </Field.Root>
              </>
            ) : null}
          </Stack>
        </Dialog.Body>
        <Dialog.Footer
          px={5}
          py={3}
          borderTopWidth="1px"
          borderColor="border.muted"
          gap={2}
        >
          <Button
            variant="ghost"
            disabled={retryingBilling}
            onClick={() => setReplaceDialogOpen(false)}
          >
            Cancel
          </Button>
          <Button
            colorPalette="brand"
            loading={retryingBilling}
            onClick={() => confirmReplaceDialog()}
          >
            {paymentAlreadyMade
              ? "Replace contact & mark paid"
              : "Replace contact & email invoice"}
          </Button>
        </Dialog.Footer>
      </AppDialog>
    </>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Text fontSize="sm" color="fg.subtle" py={6} textAlign="center">
      {children}
    </Text>
  );
}

function disconnectReasonLabel(reason: CustomerConnectionCycle["disconnectReason"]) {
  if (reason === "non_payment") return "Non-payment";
  if (reason === "staff") return "Staff disconnect";
  if (reason === "other") return "Other";
  return "—";
}

function ConnectionLogsPanel({
  logs,
  loading,
  error,
  hideFinancials,
}: {
  logs: CustomerConnectionLogs | null;
  loading: boolean;
  error: string;
  hideFinancials: boolean;
}) {
  if (loading) {
    return <DataTableLoadingSkeleton columns={6} rows={4} fill={false} showHeader={false} />;
  }
  if (error) {
    return <EmptyState>{error}</EmptyState>;
  }
  const cycles = logs?.cycles || [];
  if (!cycles.length) {
    return (
      <EmptyState>
        No disconnect or reconnect logs.
      </EmptyState>
    );
  }

  return (
    <Stack gap={3}>
      <Stack
        gap={0}
        divideY="1px"
        divideColor="gray.100"
        border="1px solid"
        borderColor="border.muted"
        borderRadius="md"
        overflow="hidden"
        display={{ base: "flex", lg: "none" }}
        w="full"
      >
        {cycles.map((cycle, index) => (
          <Box key={`${cycle.disconnectedAt || "none"}-${cycle.reconnectedAt || "open"}-${index}`} px={2.5} py={2.5}>
            <Flex justify="space-between" gap={2} align="flex-start">
              <Badge
                colorPalette={cycle.confirmedNonPaymentThenPayment ? "green" : cycle.stillDisconnected ? "red" : "gray"}
                variant="subtle"
                fontSize="2xs"
              >
                {cycle.confirmedNonPaymentThenPayment
                  ? "Paid restore"
                  : cycle.stillDisconnected
                    ? "Still disconnected"
                    : cycle.reconnectInferred
                      ? "Connected now"
                      : "Logged"}
              </Badge>
              <Text fontSize="2xs" color="fg.muted">
                {disconnectReasonLabel(cycle.disconnectReason)}
              </Text>
            </Flex>
            <Text fontSize="xs" mt={1.5}>
              Disconnected {cycle.disconnectedAt ? formatDate(cycle.disconnectedAt) : "—"}
            </Text>
            <Text fontSize="xs" color="fg.muted">
              Payment{" "}
              {cycle.payment?.paidAt
                ? `${formatDate(cycle.payment.paidAt)}${
                    cycle.payment.reference ? ` · ${cycle.payment.reference}` : ""
                  }${
                    !hideFinancials && cycle.payment.amount != null
                      ? ` · ${formatCurrency(cycle.payment.amount)}`
                      : ""
                  }`
                : "none"}
            </Text>
            <Text fontSize="xs" color="fg.muted">
              Reconnected{" "}
              {cycle.reconnectedAt
                ? formatDate(cycle.reconnectedAt)
                : cycle.reconnectInferred
                  ? "time not recorded"
                  : "not yet"}
            </Text>
          </Box>
        ))}
      </Stack>
      <Box display={{ base: "none", lg: "block" }}>
        <DataTable>
          <Table.Header>
            <Table.Row>
              <DataTableColumnHeader>Disconnected</DataTableColumnHeader>
              <DataTableColumnHeader>Reason</DataTableColumnHeader>
              <DataTableColumnHeader>Invoice</DataTableColumnHeader>
              <DataTableColumnHeader>Payment</DataTableColumnHeader>
              <DataTableColumnHeader>Reconnected</DataTableColumnHeader>
              <DataTableColumnHeader>Finding</DataTableColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {cycles.map((cycle, index) => (
              <Table.Row
                key={`${cycle.disconnectedAt || "none"}-${cycle.reconnectedAt || "open"}-${index}`}
                _hover={{ bg: "bg.subtle" }}
              >
                <Table.Cell {...dataTableCellProps} color="fg.muted">
                  {cycle.disconnectedAt ? formatDate(cycle.disconnectedAt) : "—"}
                </Table.Cell>
                <Table.Cell {...dataTableCellProps}>
                  {disconnectReasonLabel(cycle.disconnectReason)}
                </Table.Cell>
                <Table.Cell
                  {...dataTableCellProps}
                  fontFamily={cycle.invoiceNumber ? "mono" : undefined}
                  color={cycle.invoiceNumber ? "brand.700" : "fg.muted"}
                >
                  {cycle.invoiceNumber || "—"}
                </Table.Cell>
                <Table.Cell {...dataTableCellProps}>
                  {cycle.payment?.paidAt ? (
                    <Stack gap={0}>
                      <Text fontSize="xs">{formatDate(cycle.payment.paidAt)}</Text>
                      <Text fontSize="2xs" color="fg.muted" fontFamily="mono">
                        {[
                          cycle.payment.reference,
                          !hideFinancials && cycle.payment.amount != null
                            ? formatCurrency(cycle.payment.amount)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Payment recorded"}
                      </Text>
                    </Stack>
                  ) : (
                    <Text fontSize="xs" color="fg.muted">
                      None
                    </Text>
                  )}
                </Table.Cell>
                <Table.Cell {...dataTableCellProps} color="fg.muted">
                  {cycle.reconnectedAt
                    ? formatDate(cycle.reconnectedAt)
                    : cycle.reconnectInferred
                      ? "Time not recorded"
                      : "Still disconnected"}
                </Table.Cell>
                <Table.Cell
                  {...dataTableCellProps}
                  whiteSpace="normal"
                  overflow="visible"
                  textOverflow="unset"
                  minW="280px"
                >
                  <Text fontSize="xs">{cycle.finding}</Text>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </DataTable>
      </Box>
    </Stack>
  );
}

function paymentAppliedInvoice(payment: { invoiceNumber?: string | null }) {
  const value = String(payment.invoiceNumber || "").trim();
  return value || null;
}
