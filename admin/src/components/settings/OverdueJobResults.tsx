import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Box, Button, Flex, Input, NativeSelect, Stack, Table, Text } from "@chakra-ui/react";
import type { JobRunDetail, OverdueJobOutcome } from "../../lib/api";
import {
  customerHref,
  matchesOutcomeFilter,
  outcomeCounts,
  outcomesForRun,
  resultColor,
  resultLabel,
  type OutcomeFilter,
} from "../../lib/overdueJobResults";
import { exportTableData, type ExportColumn, type ExportFormat, type ExportScope } from "../../lib/tableExport";
import { DataTableColumnHeader } from "../ui/DataTable";
import { DataTableExportButton } from "../ui/DataTableExportButton";
import { toaster } from "../ui/toaster";

const PAGE_SIZE = 40;

const FILTERS: Array<{ id: OutcomeFilter; label: string; color: "red" | "green" | "orange" | "teal" | "blue" | "purple" | "gray" }> = [
  { id: "failed", label: "Needs action", color: "red" },
  { id: "b2b", label: "B2B noted", color: "purple" },
  { id: "already_aligned", label: "Already aligned", color: "green" },
  { id: "disconnected", label: "Disconnected", color: "orange" },
  { id: "extended", label: "Due date extended", color: "teal" },
  { id: "updated", label: "Due date set", color: "blue" },
  { id: "unchanged", label: "No change", color: "gray" },
  { id: "all", label: "All", color: "gray" },
];

const EXPORT_COLUMNS: ExportColumn<OverdueJobOutcome>[] = [
  { header: "Customer", value: (row) => row.customerNumber || "" },
  { header: "Invoice", value: (row) => row.invoiceNumber || "" },
  { header: "Invoice due date", value: (row) => row.invoiceDueDate || "" },
  { header: "Result", value: (row) => resultLabel(row.kind) },
  { header: "Detail", value: (row) => row.detail || "" },
  { header: "Needs action", value: (row) => (row.needsAction ? "yes" : "no") },
];

function formatWhen(value: string | null | undefined) {
  if (!value) return "Not yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not yet";
  return date.toLocaleString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function runLabel(run: JobRunDetail) {
  return `${formatWhen(run.completedAt || run.startedAt)} · ${run.status}`;
}

export function OverdueJobResults({ runs }: { runs: JobRunDetail[] }) {
  const withResults = useMemo(
    () => runs.filter((run) => outcomesForRun(run).length > 0),
    [runs]
  );
  const newestResultId = withResults[0]?.id ?? null;
  const fallbackId = runs[0]?.id ?? null;
  const [selectedId, setSelectedId] = useState<number | null>(newestResultId ?? fallbackId);
  const selected = runs.find((run) => run.id === selectedId) || withResults[0] || runs[0] || null;
  const rows = selected ? outcomesForRun(selected) : [];
  const counts = outcomeCounts(rows);
  const [filter, setFilter] = useState<OutcomeFilter>(counts.failed > 0 ? "failed" : "all");
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setSelectedId(newestResultId ?? fallbackId);
  }, [newestResultId, fallbackId]);

  useEffect(() => {
    if (!selected) return;
    const next = outcomesForRun(selected);
    setFilter(next.some((row) => row.kind === "failed") ? "failed" : "all");
    setQuery("");
    setVisible(PAGE_SIZE);
  }, [selected]);

  const filtered = useMemo(
    () => rows.filter((row) => matchesOutcomeFilter(row, filter, query)),
    [rows, filter, query]
  );
  const shown = filtered.slice(0, visible);
  const inProgress = runs.find(
    (run) =>
      run.id !== selected?.id &&
      (run.rawStatus === "running" || run.rawStatus === "queued" || run.rawStatus === "retrying")
  );
  const omitted = selected?.outcomes?.length
    ? selected.outcomesOmitted || 0
    : selected?.linesOmitted || 0;

  async function handleExport(scope: ExportScope, format: ExportFormat) {
    setExporting(true);
    try {
      const active = FILTERS.find((item) => item.id === filter);
      await exportTableData({
        scope,
        format,
        filenameBase: "overdue-tisp",
        filterTags: [selected?.runDate || "", scope === "view" ? active?.label || filter : ""].filter(Boolean),
        title: "Paid and overdue invoices on TISP",
        columns: EXPORT_COLUMNS,
        viewRows: filtered,
        fetchAllRows: async () => rows,
      });
    } catch (err) {
      toaster.error({
        title: "Export failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setExporting(false);
    }
  }

  if (!selected) return null;

  return (
    <Stack gap={3}>
      {inProgress ? (
        <Text fontSize="sm">
          A run started {formatWhen(inProgress.startedAt)} is still going. The table is the last
          finished result.
        </Text>
      ) : null}

      <Flex gap={3} align={{ base: "stretch", md: "end" }} flexWrap="wrap">
        {runs.length > 1 ? (
          <Box minW="240px">
            <Text fontSize="xs" color="fg.muted" mb={1}>
              Run
            </Text>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={String(selected.id)}
                onChange={(event) => setSelectedId(Number(event.target.value))}
              >
                {runs.map((run) => (
                  <option key={run.id} value={run.id}>
                    {runLabel(run)}
                  </option>
                ))}
              </NativeSelect.Field>
            </NativeSelect.Root>
          </Box>
        ) : (
          <Text fontSize="sm" color="fg.muted">
            {runLabel(selected)}
          </Text>
        )}
        <Box flex="1" minW="200px">
          <Text fontSize="xs" color="fg.muted" mb={1}>
            Search customer, invoice, or error
          </Text>
          <Input
            size="sm"
            value={query}
            placeholder="SKY-710 or INV000836"
            onChange={(event) => {
              setQuery(event.target.value);
              setVisible(PAGE_SIZE);
            }}
          />
        </Box>
        <DataTableExportButton
          entityLabel="customers"
          viewCount={filtered.length}
          totalCount={rows.length}
          loading={exporting}
          onExport={handleExport}
        />
      </Flex>

      {rows.length ? (
        <Flex gap={2} flexWrap="wrap">
          {FILTERS.map((item) => {
            const count = counts[item.id];
            const active = filter === item.id;
            return (
              <Button
                key={item.id}
                size="sm"
                variant={active ? "solid" : "outline"}
                colorPalette={item.color}
                onClick={() => {
                  setFilter(item.id);
                  setVisible(PAGE_SIZE);
                }}
              >
                {item.label}
                <Badge
                  ml={1}
                  size="sm"
                  variant="subtle"
                  colorPalette={active ? "gray" : item.color}
                >
                  {count}
                </Badge>
              </Button>
            );
          })}
        </Flex>
      ) : (
        <Text fontSize="sm" color="fg.muted">
          {selected.lines[0] || "This run has no customer results yet."}
        </Text>
      )}

      {omitted > 0 ? (
        <Text fontSize="xs" color="fg.muted">
          {omitted} more customers were not stored with this run. The table and export include the
          rows that were saved.
        </Text>
      ) : null}

      {rows.length ? (
        <Stack gap={2}>
          <Text fontSize="xs" color="fg.muted">
            Showing {shown.length} of {filtered.length}
            {filter === "failed" ? ". These customers were not updated on TISP." : ""}
          </Text>
          {filtered.length === 0 ? (
            <Text fontSize="sm" color="fg.muted">
              No customers match this filter.
            </Text>
          ) : (
            <Box border="1px solid" borderColor="border.muted" borderRadius="md" overflowX="auto" maxH="460px" overflowY="auto">
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <DataTableColumnHeader>Customer</DataTableColumnHeader>
                    <DataTableColumnHeader>Invoice</DataTableColumnHeader>
                    <DataTableColumnHeader>Due date</DataTableColumnHeader>
                    <DataTableColumnHeader>Result</DataTableColumnHeader>
                    <DataTableColumnHeader>Detail</DataTableColumnHeader>
                    <DataTableColumnHeader />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {shown.map((row, index) => {
                    const href = customerHref(row);
                    return (
                      <Table.Row key={`${row.customerNumber}-${row.invoiceNumber}-${index}`}>
                        <Table.Cell fontWeight="medium" whiteSpace="nowrap">
                          {row.customerNumber || "—"}
                        </Table.Cell>
                        <Table.Cell whiteSpace="nowrap">{row.invoiceNumber || "—"}</Table.Cell>
                        <Table.Cell whiteSpace="nowrap">{row.invoiceDueDate || "—"}</Table.Cell>
                        <Table.Cell>
                          <Badge size="sm" colorPalette={resultColor(row.kind)} variant="subtle">
                            {resultLabel(row.kind)}
                          </Badge>
                        </Table.Cell>
                        <Table.Cell fontSize="sm" maxW="360px">
                          {row.detail}
                        </Table.Cell>
                        <Table.Cell>
                          {href ? (
                            <Button asChild size="xs" variant="outline">
                              <Link to={href}>Open</Link>
                            </Button>
                          ) : null}
                        </Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            </Box>
          )}
          {visible < filtered.length ? (
            <Button size="sm" variant="ghost" alignSelf="flex-start" onClick={() => setVisible((value) => value + PAGE_SIZE)}>
              Show more
            </Button>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
