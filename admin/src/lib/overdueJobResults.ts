import type { JobRunDetail, OverdueJobOutcome } from "./api";

export type OutcomeFilter =
  | "all"
  | "failed"
  | "already_aligned"
  | "disconnected"
  | "extended"
  | "updated"
  | "b2b"
  | "unchanged";

const UNCHANGED = new Set(["not_on_tisp", "paused", "cancelled", "skipped"]);

export function resultLabel(kind: string) {
  switch (kind) {
    case "failed":
      return "Not updated";
    case "already_aligned":
      return "Already aligned";
    case "b2b":
      return "B2B noted";
    case "disconnected":
      return "Disconnected";
    case "extended":
      return "Due date extended";
    case "updated":
      return "Due date set";
    case "not_on_tisp":
      return "Not on TISP";
    case "paused":
      return "Paused";
    case "cancelled":
      return "Cancelled";
    default:
      return "No change";
  }
}

export function resultColor(kind: string) {
  if (kind === "failed") return "red" as const;
  if (kind === "already_aligned") return "green" as const;
  if (kind === "b2b") return "purple" as const;
  if (kind === "disconnected") return "orange" as const;
  if (kind === "extended") return "teal" as const;
  if (kind === "updated") return "blue" as const;
  return "gray" as const;
}

/** Older runs stored one sentence per customer. Split it into columns. */
export function parseOverdueTispLine(line: string): OverdueJobOutcome {
  const text = String(line || "").trim();
  const splitAt = text.indexOf(": ");
  if (splitAt <= 0) {
    return {
      customerId: null,
      customerNumber: null,
      invoiceNumber: null,
      invoiceDueDate: null,
      kind: "note",
      needsAction: false,
      detail: text,
    };
  }

  const customerNumber = text.slice(0, splitAt).trim();
  const rest = text.slice(splitAt + 2).trim();
  const invoice = rest.match(/invoice\s+(\S+?)\s+due\s+(\d{4}-\d{2}-\d{2})/i);
  const dueOnly = rest.match(/due date set to\s+(\d{4}-\d{2}-\d{2})/i);
  const extendedDue = rest.match(/due date extended to\s+(\d{4}-\d{2}-\d{2})/i);
  const fromInvoice = rest.match(/from invoice\s+(\S+)/i);
  let kind = "skipped";
  if (/TISP was not updated/i.test(rest)) kind = "failed";
  else if (/due date extended to/i.test(rest)) kind = "extended";
  else if (/already the TISP due date/i.test(rest)) kind = "already_aligned";
  else if (/B2B, noted only/i.test(rest)) kind = "b2b";
  else if (/^disconnected\./i.test(rest)) kind = "disconnected";
  else if (/TISP due date set to/i.test(rest)) kind = "updated";
  else if (/not on TISP/i.test(rest)) kind = "not_on_tisp";
  else if (/paused and already disconnected/i.test(rest)) kind = "paused";
  else if (/cancelled, left unchanged/i.test(rest)) kind = "cancelled";

  const error = rest.match(/\(([^)]+)\)\s*$/);
  return {
    customerId: null,
    customerNumber: customerNumber || null,
    invoiceNumber: invoice
      ? invoice[1]
      : fromInvoice
        ? fromInvoice[1].replace(/[.,]$/, "")
        : null,
    invoiceDueDate: invoice ? invoice[2] : extendedDue ? extendedDue[1] : dueOnly ? dueOnly[1] : null,
    kind,
    needsAction: kind === "failed",
    detail: kind === "failed" ? (error ? error[1] : rest) : rest,
  };
}

export function outcomesForRun(run: JobRunDetail): OverdueJobOutcome[] {
  const stored = (run.outcomes || []).filter((row) => row.customerNumber);
  if (stored.length) return stored;
  return (run.lines || []).map(parseOverdueTispLine).filter((row) => row.customerNumber);
}

export function customerHref(row: OverdueJobOutcome) {
  if (!row.customerNumber && !row.customerId) return null;
  const params = new URLSearchParams();
  if (row.customerNumber) params.set("q", row.customerNumber);
  if (row.customerId) params.set("customer", String(row.customerId));
  return `/customers?${params.toString()}`;
}

export function outcomeCounts(rows: OverdueJobOutcome[]) {
  return {
    all: rows.length,
    failed: rows.filter((row) => row.kind === "failed").length,
    already_aligned: rows.filter((row) => row.kind === "already_aligned").length,
    b2b: rows.filter((row) => row.kind === "b2b").length,
    disconnected: rows.filter((row) => row.kind === "disconnected").length,
    extended: rows.filter((row) => row.kind === "extended").length,
    updated: rows.filter((row) => row.kind === "updated").length,
    unchanged: rows.filter((row) => UNCHANGED.has(row.kind)).length,
  };
}

export function matchesOutcomeFilter(row: OverdueJobOutcome, filter: OutcomeFilter, query: string) {
  if (filter === "failed" && row.kind !== "failed") return false;
  if (filter === "already_aligned" && row.kind !== "already_aligned") return false;
  if (filter === "b2b" && row.kind !== "b2b") return false;
  if (filter === "disconnected" && row.kind !== "disconnected") return false;
  if (filter === "extended" && row.kind !== "extended") return false;
  if (filter === "updated" && row.kind !== "updated") return false;
  if (filter === "unchanged" && !UNCHANGED.has(row.kind)) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [row.customerNumber, row.invoiceNumber, row.invoiceDueDate, row.detail, resultLabel(row.kind)]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(q));
}
