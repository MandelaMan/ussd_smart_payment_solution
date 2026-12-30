import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Dialog,
  Flex,
  Grid,
  Input,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import {
  FiDownload,
  FiEye,
  FiFile,
  FiFileText,
  FiSearch,
  FiStar,
} from "react-icons/fi";
import { Link as RouterLink } from "react-router-dom";
import {
  api,
  type ReportColumnOption,
  type ReportDefinition,
  type ReportFamily,
} from "../lib/api";
import { ReportsPageSkeleton } from "../components/PageSkeletons";
import { FilterField } from "../components/module/FilterField";
import { FILTER_FLEX, FilterToolbar } from "../components/ui/FilterToolbar";
import { DateField } from "../components/ui/DateField";
import { PAGE_STACK_GAP, PageErrorBanner, PageHeader } from "../components/ui/pageLayout";
import { toaster } from "../components/ui/toaster";
import { AppDialog } from "../components/ui/AppDialog";
import { useAuth } from "../lib/authContext";
import {
  canAccessAnalytics,
  canExportModuleReports,
  getPartnerType,
  hasPermission,
  isPartner,
} from "../lib/rbac";
import {
  clearReportColumnKeys,
  getFavoriteReportIds,
  getReportColumnKeys,
  setReportColumnKeys,
  toggleFavoriteReport,
} from "../lib/reportLibraryPrefs";
import { RowCheckbox } from "../components/ui/RowCheckbox";
import { ReportSchedulesPanel } from "../components/ReportSchedulesPanel";
import { ReportAutoSend } from "../components/ReportAutoSend";
import { SelectField } from "../components/ui/SelectField";
import {
  MODULE_REPORT_LABELS,
  type ModuleReportKey,
} from "../lib/moduleReports";

const FAMILIES: ReportFamily[] = [
  "Executive",
  "Financial",
  "Billing",
  "Forecasting",
  "Customer",
  "Network",
  "Audit",
];

const MONTH_OPTIONS = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

const FAMILY_COLORS: Record<string, string> = {
  Executive: "purple",
  Financial: "green",
  Billing: "teal",
  Forecasting: "orange",
  Customer: "blue",
  Network: "cyan",
  Audit: "gray",
};

type ReportFilterValues = {
  from: string;
  to: string;
  month: string;
  year: string;
  monthFrom: string;
  monthTo: string;
  periodMode: "range" | "month";
  b2b: "include" | "exclude";
  search: string;
};

type PreviewState = {
  id: string;
  title: string;
  period: { from: string; to: string } | null;
  summary: Record<string, unknown> | null;
  matrix?: {
    rowHeaderKey?: string;
    rowHeaderLabel?: string;
    groups: Array<{
      label: string;
      columns: Array<{ key: string; label: string }>;
    }>;
  } | null;
  columnOptions?: ReportColumnOption[] | null;
  sections: Array<{
    title: string | null;
    headers: Array<{ key: string; label: string }>;
    rows: Array<Record<string, unknown>>;
    totalRows: number;
  }>;
  truncated: boolean;
};

function defaultFromDate() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}

function defaultToDate() {
  return new Date().toISOString().slice(0, 10);
}

function defaultMonth() {
  return new Date().toISOString().slice(0, 7);
}

function defaultYear() {
  return String(new Date().getFullYear());
}

function createDefaultFilters(): ReportFilterValues {
  return {
    from: defaultFromDate(),
    to: defaultToDate(),
    month: defaultMonth(),
    year: defaultYear(),
    monthFrom: "1",
    monthTo: "12",
    periodMode: "range",
    b2b: "include",
    search: "",
  };
}

function localIso(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addLocalDays(iso: string, days: number) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localIso(d);
}

function monthBounds(monthOffset: number) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + monthOffset + 1, 0);
  return { from: localIso(start), to: localIso(end) };
}

function createForecastFilters(horizonDays = 30): ReportFilterValues {
  const from = localIso();
  return {
    ...createDefaultFilters(),
    from,
    to: addLocalDays(from, horizonDays),
  };
}

function createAllDatesFilters(): ReportFilterValues {
  return {
    ...createDefaultFilters(),
    from: "2000-01-01",
    to: "2099-12-31",
  };
}

function createMonthFilters(monthOffset = 0): ReportFilterValues {
  return {
    ...createDefaultFilters(),
    ...monthBounds(monthOffset),
  };
}

/** Tomorrow through today+7 — unpaid invoices that will go overdue this week. */
function createDueSoonFilters(horizonDays = 7): ReportFilterValues {
  const today = localIso();
  return {
    ...createDefaultFilters(),
    from: addLocalDays(today, 1),
    to: addLocalDays(today, horizonDays),
  };
}

function defaultFiltersFor(
  report?: Pick<
    ReportDefinition,
    "forecastWindow" | "defaultHorizonDays" | "defaultDateSpan" | "dateFilter"
  > | null
) {
  if (report?.forecastWindow) return createForecastFilters(report.defaultHorizonDays ?? 30);
  if (report?.dateFilter && report.defaultDateSpan === "all") return createAllDatesFilters();
  if (report?.dateFilter && report.defaultDateSpan === "month") return createMonthFilters(0);
  if (report?.dateFilter && report.defaultDateSpan === "dueSoon") return createDueSoonFilters(7);
  return createDefaultFilters();
}

function defaultReportColumnKeys(columns: ReportColumnOption[]) {
  return columns.filter((col) => col.required || col.defaultOn).map((col) => col.key);
}

function normalizeReportColumnKeys(
  columns: ReportColumnOption[],
  stored: string[] | null
) {
  if (!stored) return defaultReportColumnKeys(columns);
  const allowed = new Set(columns.map((col) => col.key));
  const picked = new Set(stored.filter((key) => allowed.has(key)));
  for (const col of columns) {
    if (col.required) picked.add(col.key);
  }
  return columns.filter((col) => picked.has(col.key)).map((col) => col.key);
}

function reportColumnsQuery(
  report: ReportDefinition,
  catalog: ReportColumnOption[],
  saved: string[] | null
) {
  if (report.columns?.length) {
    return normalizeReportColumnKeys(report.columns, saved).join(",");
  }
  if (!saved) return "";
  if (catalog.length) return normalizeReportColumnKeys(catalog, saved).join(",");
  return saved.join(",");
}

function reportNeedsFilters(report: ReportDefinition) {
  return Boolean(
    report.dateFilter ||
      report.forecastWindow ||
      report.b2bChoice ||
      report.monthFilter ||
      report.yearFilter ||
      report.monthRangeFilter ||
      report.periodChoice ||
      report.searchFilter
  );
}

function buildFilterParams(report: ReportDefinition, values: ReportFilterValues) {
  const params: Record<string, string> = {};
  if (report.periodChoice) {
    if (values.periodMode === "month") {
      params.periodMode = "month";
      params.month = values.month;
    } else {
      params.periodMode = "range";
      params.from = values.from;
      params.to = values.to;
    }
  }
  if (report.forecastWindow || report.dateFilter) {
    params.from = values.from;
    params.to = values.to;
  }
  if (report.b2bChoice) {
    params.b2b = values.b2b === "exclude" ? "exclude" : "include";
  }
  if (report.monthFilter) params.month = values.month;
  if (report.yearFilter) params.year = values.year;
  if (report.monthRangeFilter) {
    params.monthFrom = values.monthFrom;
    params.monthTo = values.monthTo;
  }
  if (report.searchFilter && values.search.trim()) {
    params.search = values.search.trim();
  }
  return params;
}

function ReportFiltersForm({
  report,
  filters,
  onChange,
  suppressEmptyNote = false,
}: {
  report: ReportDefinition;
  filters: ReportFilterValues;
  onChange: (patch: Partial<ReportFilterValues>) => void;
  suppressEmptyNote?: boolean;
}) {
  if (!reportNeedsFilters(report)) {
    if (suppressEmptyNote) return null;
    return (
      <Text fontSize="sm" color="fg.muted">
        No period filters for this report.
      </Text>
    );
  }

  return (
    <Stack gap={2}>
      <Flex gap={3} flexWrap="wrap" align="flex-end">
        {report.searchFilter ? (
          <Box flex="1" minW="220px">
            <Text fontSize="xs" color="fg.muted" mb={1}>
              {report.searchLabel || "Apartment or customer number"}
            </Text>
            <Input
              size="sm"
              value={filters.search}
              placeholder={report.searchPlaceholder || "Apartment or customer number"}
              onChange={(e) => onChange({ search: e.target.value })}
            />
          </Box>
        ) : null}
        {report.b2bChoice ? (
          <Box minW="160px" maxW="220px">
            <Text fontSize="xs" color="fg.muted" mb={1}>
              B2B customers
            </Text>
            <SelectField
              size="sm"
              persistDraft={false}
              fieldProps={{
                name: "b2b",
                "aria-label": "B2B customers",
                value: filters.b2b === "exclude" ? "exclude" : "include",
                onChange: (e) =>
                  onChange({ b2b: e.target.value === "exclude" ? "exclude" : "include" }),
              }}
            >
              <option value="include">Include</option>
              <option value="exclude">Exclude</option>
            </SelectField>
          </Box>
        ) : null}
        {report.periodChoice ? (
          <>
            <Box minW="160px" maxW="220px">
              <Text fontSize="xs" color="fg.muted" mb={1}>
                Find by
              </Text>
              <SelectField
                size="sm"
                fieldProps={{
                  value: filters.periodMode,
                  onChange: (e) =>
                    onChange({
                      periodMode: e.target.value === "month" ? "month" : "range",
                    }),
                }}
              >
                <option value="range">Date range</option>
                <option value="month">Month</option>
              </SelectField>
            </Box>
            {filters.periodMode === "month" ? (
              <Box minW="160px" maxW="220px">
                <Text fontSize="xs" color="fg.muted" mb={1}>
                  Month
                </Text>
                <Input
                  size="sm"
                  type="month"
                  value={filters.month}
                  onChange={(e) => onChange({ month: e.target.value })}
                />
              </Box>
            ) : (
              <>
                <Box flex="1" minW="140px">
                  <Text fontSize="xs" color="fg.muted" mb={1}>
                    From
                  </Text>
                  <DateField value={filters.from} onChange={(v) => onChange({ from: v })} />
                </Box>
                <Box flex="1" minW="140px">
                  <Text fontSize="xs" color="fg.muted" mb={1}>
                    To
                  </Text>
                  <DateField value={filters.to} onChange={(v) => onChange({ to: v })} />
                </Box>
              </>
            )}
          </>
        ) : null}

        {report.forecastWindow || report.dateFilter ? (
          <>
            <Box flex="1" minW="140px">
              <Text fontSize="xs" color="fg.muted" mb={1}>
                From
              </Text>
              <DateField value={filters.from} onChange={(v) => onChange({ from: v })} />
            </Box>
            <Box flex="1" minW="140px">
              <Text fontSize="xs" color="fg.muted" mb={1}>
                To
              </Text>
              <DateField value={filters.to} onChange={(v) => onChange({ to: v })} />
            </Box>
          </>
        ) : null}

        {report.monthFilter ? (
          <Box minW="160px" maxW="220px">
            <Text fontSize="xs" color="fg.muted" mb={1}>
              Month
            </Text>
            <Input
              size="sm"
              type="month"
              value={filters.month}
              onChange={(e) => onChange({ month: e.target.value })}
            />
          </Box>
        ) : null}

        {report.yearFilter ? (
          <Box minW="100px" maxW="120px" flexShrink={0}>
            <Text fontSize="xs" color="fg.muted" mb={1}>
              Year
            </Text>
            <Input
              size="sm"
              type="number"
              min={2000}
              max={2100}
              value={filters.year}
              onChange={(e) => onChange({ year: e.target.value })}
            />
          </Box>
        ) : null}

        {report.monthRangeFilter ? (
          <>
            <Box flex="1" minW="140px">
              <Text fontSize="xs" color="fg.muted" mb={1}>
                From month
              </Text>
              <SelectField
                size="sm"
                fieldProps={{
                  value: filters.monthFrom,
                  onChange: (e) => onChange({ monthFrom: e.target.value }),
                }}
              >
                {MONTH_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </SelectField>
            </Box>
            <Box flex="1" minW="140px">
              <Text fontSize="xs" color="fg.muted" mb={1}>
                To month
              </Text>
              <SelectField
                size="sm"
                fieldProps={{
                  value: filters.monthTo,
                  onChange: (e) => onChange({ monthTo: e.target.value }),
                }}
              >
                {MONTH_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </SelectField>
            </Box>
          </>
        ) : null}
      </Flex>

      {report.searchFilter ? (
        <Text fontSize="xs" color="fg.muted">
          Apartment or customer number. Leave blank for all cycles.
        </Text>
      ) : null}

      {report.b2bChoice ? (
        <Text fontSize="xs" color="fg.muted">
          Exclude leaves out agency-billed houses. Include counts them in the totals.
        </Text>
      ) : null}

      {report.forecastWindow ? (
        <>
          <Flex gap={1} flexWrap="wrap">
            {(
              [
                ["Next 7 days", 7],
                ["Next 30 days", 30],
                ["Next 60 days", 60],
                ["Next 90 days", 90],
              ] as const
            ).map(([label, days]) => (
              <Button
                key={label}
                size="xs"
                variant="outline"
                onClick={() => {
                  const from = localIso();
                  onChange({ from, to: addLocalDays(from, days) });
                }}
              >
                {label}
              </Button>
            ))}
            <Button size="xs" variant="outline" onClick={() => onChange(monthBounds(0))}>
              This month
            </Button>
            <Button size="xs" variant="outline" onClick={() => onChange(monthBounds(1))}>
              Next month
            </Button>
          </Flex>
          <Text fontSize="xs" color="fg.muted">
            {report.id === "revenue-forecast"
              ? "Collections use this window. MRR and receivables stay the current figures."
              : "Includes invoices whose scheduled date falls in this range."}
          </Text>
        </>
      ) : null}

      {report.datePresets === "collection" || report.datePresets === "open" ? (
        <>
          <Flex gap={1} flexWrap="wrap">
            <Button size="xs" variant="outline" onClick={() => onChange(monthBounds(-1))}>
              Last month
            </Button>
            <Button size="xs" variant="outline" onClick={() => onChange(monthBounds(0))}>
              This month
            </Button>
            <Button size="xs" variant="outline" onClick={() => onChange(monthBounds(1))}>
              Next month
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                onChange({
                  from: addLocalDays(localIso(), -29),
                  to: localIso(),
                })
              }
            >
              Last 30 days
            </Button>
            {report.datePresets === "open" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => onChange({ from: "2000-01-01", to: "2099-12-31" })}
              >
                All open
              </Button>
            ) : null}
          </Flex>
          <Text fontSize="xs" color="fg.muted">
            {report.datePresets === "open"
              ? "Past dates show what you failed to collect. Future dates show what you still hope to collect."
              : "Past dates show how many invoices were paid and what you failed to collect. Future dates show what is already paid and what you still hope to collect."}
          </Text>
        </>
      ) : null}

      {report.datePresets === "dueSoon" ? (
        <>
          <Flex gap={1} flexWrap="wrap">
            {(
              [
                ["Next 3 days", 3],
                ["Next 7 days", 7],
                ["Next 14 days", 14],
              ] as const
            ).map(([label, days]) => (
              <Button
                key={label}
                size="xs"
                variant="outline"
                onClick={() => {
                  const today = localIso();
                  onChange({ from: addLocalDays(today, 1), to: addLocalDays(today, days) });
                }}
              >
                {label}
              </Button>
            ))}
          </Flex>
          <Text fontSize="xs" color="fg.muted">
            Lists active customers whose unpaid invoice is due in this window. Already-overdue
            invoices are left out — use Overdue Customers for those.
          </Text>
        </>
      ) : null}

      {report.periodChoice ? (
        <Text fontSize="xs" color="fg.muted">
          Lists customers with an unpaid invoice due in this period whose due date has already
          passed. The due date check compares that invoice with the service due date.
        </Text>
      ) : null}

      {report.monthRangeFilter ? (
        <Flex gap={1} flexWrap="wrap">
          {(
            [
              ["All months", 1, 12],
              ["This month", new Date().getMonth() + 1, new Date().getMonth() + 1],
              ["Q1", 1, 3],
              ["Q2", 4, 6],
              ["Q3", 7, 9],
              ["Q4", 10, 12],
            ] as const
          ).map(([label, fromM, toM]) => (
            <Button
              key={label}
              size="xs"
              variant="outline"
              onClick={() => onChange({ monthFrom: String(fromM), monthTo: String(toM) })}
            >
              {label}
            </Button>
          ))}
        </Flex>
      ) : null}
    </Stack>
  );
}

function ReportColumnPicker({
  columns,
  selectedKeys,
  onToggle,
  onReset,
}: {
  columns: ReportColumnOption[];
  selectedKeys: string[];
  onToggle: (key: string) => void;
  onReset: () => void;
}) {
  const selected = new Set(selectedKeys);
  const defaults = defaultReportColumnKeys(columns).join(",");
  const changed = selectedKeys.join(",") !== defaults;

  return (
    <Box borderWidth="1px" borderColor="border" borderRadius="md" p={3} bg="bg.subtle">
      <Flex align="center" justify="space-between" gap={2} mb={2}>
        <Text fontSize="sm" fontWeight="medium">
          Columns
        </Text>
        {changed ? (
          <Button size="xs" variant="ghost" onClick={onReset}>
            Reset columns
          </Button>
        ) : (
          <Text fontSize="xs" color="fg.muted">
            {selectedKeys.length} of {columns.length} selected
          </Text>
        )}
      </Flex>
      <Grid
        templateColumns={{ base: "1fr", sm: "1fr 1fr", lg: "1fr 1fr 1fr 1fr" }}
        gap={2}
        maxH="168px"
        overflowY="auto"
      >
        {columns.map((col) => {
          const checked = Boolean(col.required) || selected.has(col.key);
          return (
            <Flex
              key={col.key}
              align="center"
              gap={2}
              minW={0}
              cursor={col.required ? "default" : "pointer"}
              onClick={() => {
                if (!col.required) onToggle(col.key);
              }}
            >
              <RowCheckbox
                checked={checked}
                disabled={Boolean(col.required)}
                onChange={() => onToggle(col.key)}
                aria-label={col.label}
              />
              <Text fontSize="sm" truncate>
                {col.label}
                {col.required ? (
                  <Text as="span" fontSize="xs" color="fg.muted" ml={1}>
                    (required)
                  </Text>
                ) : null}
              </Text>
            </Flex>
          );
        })}
      </Grid>
    </Box>
  );
}

function ReportPreviewTable({ preview }: { preview: PreviewState }) {
  return (
    <Stack gap={3}>
      {preview.summary ? (
        <Stack gap={1}>
          {typeof preview.summary.headline === "string" && preview.summary.headline ? (
            <Text fontSize="sm" fontWeight="medium">
              {preview.summary.headline}
            </Text>
          ) : (
            <Text fontSize="sm" color="fg.muted">
              {typeof preview.summary.total === "number"
                ? `${preview.summary.total} ${
                    typeof preview.summary.totalLabel === "string"
                      ? String(preview.summary.totalLabel).toLowerCase()
                      : "records"
                  }`
                : "Summary ready"}
              {typeof preview.summary.totalOutstanding === "number"
                ? ` · still owed ${preview.summary.totalOutstanding}`
                : ""}
              {typeof preview.summary.totalAmount === "number"
                ? ` · total ${preview.summary.totalAmount}`
                : ""}
            </Text>
          )}
          {Array.isArray(preview.summary.lines) && preview.summary.lines.length ? (
            <Text fontSize="xs" color="fg.muted">
              {(preview.summary.lines as Array<{ label?: string; value?: unknown }>)
                .map((line) => `${line.label || ""}: ${line.value ?? ""}`.trim())
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
        </Stack>
      ) : null}

      {preview.sections.map((section, idx) => {
        const matrix = preview.matrix;
        const useMatrixHeaders = Boolean(matrix?.groups?.length) && !section.title;
        const flatColumns = useMatrixHeaders
          ? matrix!.groups.flatMap((g) => g.columns)
          : section.headers;
        const rowHeaderKey = matrix?.rowHeaderKey || "customer";
        const rowHeaderLabel = matrix?.rowHeaderLabel || "Customer";

        return (
          <Box key={idx} overflowX="auto">
            {section.title ? (
              <Text fontSize="sm" fontWeight="medium" mb={2}>
                {section.title}
              </Text>
            ) : null}
            <Table.Root size="sm" variant="outline">
              <Table.Header>
                {useMatrixHeaders ? (
                  <>
                    <Table.Row>
                      <Table.ColumnHeader rowSpan={2}>{rowHeaderLabel}</Table.ColumnHeader>
                      {matrix!.groups.map((group) => (
                        <Table.ColumnHeader
                          key={group.label}
                          colSpan={group.columns.length}
                          textAlign="center"
                        >
                          {group.label}
                        </Table.ColumnHeader>
                      ))}
                    </Table.Row>
                    <Table.Row>
                      {flatColumns.map((h) => (
                        <Table.ColumnHeader key={h.key}>{h.label}</Table.ColumnHeader>
                      ))}
                    </Table.Row>
                  </>
                ) : (
                  <Table.Row>
                    {section.headers.map((h) => (
                      <Table.ColumnHeader key={h.key}>{h.label}</Table.ColumnHeader>
                    ))}
                  </Table.Row>
                )}
              </Table.Header>
              <Table.Body>
                {section.rows.slice(0, 50).map((row, rIdx) => (
                  <Table.Row key={rIdx}>
                    {useMatrixHeaders ? (
                      <>
                        <Table.Cell>
                          {row[rowHeaderKey] == null ? "" : String(row[rowHeaderKey])}
                        </Table.Cell>
                        {flatColumns.map((h) => (
                          <Table.Cell key={h.key}>
                            {row[h.key] == null ? "" : String(row[h.key])}
                          </Table.Cell>
                        ))}
                      </>
                    ) : (
                      section.headers.map((h) => (
                        <Table.Cell key={h.key}>
                          {row[h.key] == null ? "" : String(row[h.key])}
                        </Table.Cell>
                      ))
                    )}
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
            <Text fontSize="xs" color="fg.subtle" mt={1}>
              Showing {Math.min(50, section.rows.length)} of {section.totalRows}
              {preview.truncated ? " · truncated preview" : ""}
            </Text>
          </Box>
        );
      })}
    </Stack>
  );
}

function ReportRunnerDialog({
  report,
  open,
  filters,
  onFiltersChange,
  preview,
  previewing,
  downloading,
  onClose,
  onDownload,
  canExport = true,
  selectedColumnKeys,
  onToggleColumn,
  onResetColumns,
  columns,
  canSchedule = false,
}: {
  report: ReportDefinition | null;
  open: boolean;
  filters: ReportFilterValues;
  onFiltersChange: (patch: Partial<ReportFilterValues>) => void;
  preview: PreviewState | null;
  previewing: boolean;
  downloading: string | null;
  onClose: () => void;
  onDownload?: (format: "xlsx" | "pdf" | "csv") => void;
  canExport?: boolean;
  selectedColumnKeys: string[];
  onToggleColumn: (key: string) => void;
  onResetColumns: () => void;
  columns: ReportColumnOption[];
  canSchedule?: boolean;
}) {
  if (!report) return null;

  const downloadBusy = downloading?.startsWith(`${report.id}:`);
  const allowPull = Boolean(canExport && onDownload);

  return (
    <AppDialog
      open={open}
      onOpenChange={(d) => !d.open && onClose()}
      nearFullScreen
    >
      <Box
        px={5}
        py={3.5}
        pr={12}
        borderBottomWidth="1px"
        borderColor="border.muted"
        flexShrink={0}
      >
        <Text fontSize="lg" fontWeight="semibold" lineHeight="1.25">
          {preview?.title || report.title}
        </Text>
      </Box>

      {/* Keep filters outside the scrollable preview so dropdowns are never clipped/covered. */}
      <Box
        px={5}
        py={3}
        borderBottomWidth="1px"
        borderColor="border.muted"
        flexShrink={0}
        bg="bg.panel"
        position="relative"
        zIndex={2}
      >
        <Stack gap={3}>
          <ReportFiltersForm
            report={report}
            filters={filters}
            onChange={onFiltersChange}
            suppressEmptyNote={columns.some((column) => !column.required)}
          />
          {columns.some((column) => !column.required) ? (
            <ReportColumnPicker
              columns={columns}
              selectedKeys={selectedColumnKeys}
              onToggle={onToggleColumn}
              onReset={onResetColumns}
            />
          ) : null}
        </Stack>
      </Box>

      <Dialog.Body px={5} py={4} flex="1" minH={0} overflowY="auto">
        <Box>
          <Flex align="center" justify="space-between" gap={2} mb={2} flexWrap="wrap">
            <Text fontSize="sm" fontWeight="medium">
              Preview
            </Text>
            {previewing ? (
              <Text fontSize="xs" color="fg.muted">
                Loading…
              </Text>
            ) : null}
          </Flex>
          {previewing && !(preview && preview.id === report.id) ? (
            <Text fontSize="sm" color="fg.muted">
              Loading preview…
            </Text>
          ) : preview && preview.id === report.id ? (
            <Stack gap={2} opacity={previewing ? 0.6 : 1}>
              {preview.period ? (
                <Text fontSize="xs" color="fg.muted">
                  {preview.period.from} → {preview.period.to}
                </Text>
              ) : null}
              <ReportPreviewTable preview={preview} />
            </Stack>
          ) : (
            <Text fontSize="sm" color="fg.muted">
              Preview will appear here once data loads.
            </Text>
          )}
          {canSchedule ? (
            <ReportAutoSend
              report={report}
              columnKeys={selectedColumnKeys}
              b2b={report.b2bChoice ? filters.b2b : undefined}
            />
          ) : null}
        </Box>
      </Dialog.Body>

      <Dialog.Footer
        px={5}
        py={3}
        borderTopWidth="1px"
        borderColor="border.muted"
        gap={2}
        flexWrap="wrap"
        justifyContent="space-between"
        flexShrink={0}
      >
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
        {allowPull ? (
          <Flex gap={2} flexWrap="wrap">
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(downloadBusy)}
              loading={downloading === `${report.id}:xlsx`}
              onClick={() => onDownload?.("xlsx")}
            >
              <FiFile /> Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(downloadBusy)}
              loading={downloading === `${report.id}:csv`}
              onClick={() => onDownload?.("csv")}
            >
              <FiDownload /> CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(downloadBusy)}
              loading={downloading === `${report.id}:pdf`}
              onClick={() => onDownload?.("pdf")}
            >
              <FiFileText /> PDF
            </Button>
          </Flex>
        ) : (
          <Text fontSize="sm" color="fg.muted">
            Pull / download requires a report export grant.
          </Text>
        )}
      </Dialog.Footer>
    </AppDialog>
  );
}

export type ReportLibraryProps = {
  /** When set, only this module’s reports are listed (in-module tab). */
  moduleKey?: ModuleReportKey;
  /** Hide page chrome / schedules when embedded in a module workspace. */
  embedded?: boolean;
};

export function ReportLibrary({ moduleKey, embedded = false }: ReportLibraryProps) {
  const { user } = useAuth();
  const partnerView = isPartner(user);
  const partnerType = getPartnerType(user);
  const showAnalyticsLink = !embedded && !moduleKey && canAccessAnalytics(user);
  const canExport = moduleKey
    ? canExportModuleReports(user, moduleKey)
    : hasPermission(user, "reports.export");
  const canSchedule = !partnerView && hasPermission(user, "reports.schedule");
  const showSchedules = canSchedule && !embedded && !moduleKey;

  const [reports, setReports] = useState<ReportDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState<string>("All");
  const [filtersByReport, setFiltersByReport] = useState<Record<string, ReportFilterValues>>({});
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => getFavoriteReportIds());
  /** Module libraries often start with catalogued reports — show them by default. */
  const [showUnavailable, setShowUnavailable] = useState(Boolean(moduleKey || embedded));
  const [columnSelection, setColumnSelection] = useState<Record<string, string[]>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const res = await api.listReports(moduleKey ? { module: moduleKey } : {});
        if (!cancelled) setReports(res.reports);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load reports");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [moduleKey]);

  const activeReport = useMemo(
    () => reports.find((r) => r.id === activeReportId) || null,
    [reports, activeReportId]
  );

  const getReportFilters = useCallback(
    (report: ReportDefinition) => filtersByReport[report.id] || defaultFiltersFor(report),
    [filtersByReport]
  );

  const patchReportFilters = useCallback(
    (report: ReportDefinition, patch: Partial<ReportFilterValues>) => {
      setFiltersByReport((prev) => ({
        ...prev,
        [report.id]: { ...(prev[report.id] || defaultFiltersFor(report)), ...patch },
      }));
    },
    []
  );

  const activeFilters = activeReport
    ? getReportFilters(activeReport)
    : createDefaultFilters();
  const savedColumnKeys = activeReport
    ? (columnSelection[activeReport.id] ?? getReportColumnKeys(activeReport.id))
    : null;
  const columnCatalog = useMemo(() => {
    if (!activeReport) return [];
    if (activeReport.columns?.length) return activeReport.columns;
    if (preview?.id === activeReport.id && preview.columnOptions?.length) {
      return preview.columnOptions;
    }
    return [];
  }, [activeReport, preview]);
  const activeColumnKeys = useMemo(
    () => (columnCatalog.length ? normalizeReportColumnKeys(columnCatalog, savedColumnKeys) : []),
    [columnCatalog, savedColumnKeys]
  );
  const columnsQuery = activeReport
    ? reportColumnsQuery(activeReport, columnCatalog, savedColumnKeys)
    : "";
  const activeFiltersKey = activeReport
    ? [
        activeReport.id,
        activeFilters.from,
        activeFilters.to,
        activeFilters.month,
        activeFilters.year,
        activeFilters.monthFrom,
        activeFilters.monthTo,
        activeFilters.periodMode,
        activeFilters.b2b,
        activeFilters.search,
        columnsQuery,
      ].join("|")
    : "";

  useEffect(() => {
    if (!activeReport) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setPreviewing(true);
      try {
        const params = buildFilterParams(
          activeReport,
          getReportFilters(activeReport)
        );
        if (columnsQuery) params.columns = columnsQuery;
        const data = await api.previewReport(activeReport.id, params);
        if (cancelled) return;
        setPreview(data);
      } catch (e) {
        if (cancelled) return;
        setPreview(null);
        toaster.create({
          title: e instanceof Error ? e.message : "Preview failed",
          type: "error",
        });
      } finally {
        if (!cancelled) setPreviewing(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeReport, activeFiltersKey, columnsQuery, getReportFilters]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (!showUnavailable && r.available === false) return false;
      if (family !== "All" && (r.family || r.category) !== family) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.id.includes(q) ||
        (r.family || r.category).toLowerCase().includes(q)
      );
    });
  }, [reports, search, family, showUnavailable]);

  const grouped = useMemo(() => {
    const map = new Map<string, ReportDefinition[]>();
    for (const fam of FAMILIES) map.set(fam, []);
    for (const r of filtered) {
      const key = (r.family || r.category) as ReportFamily;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return [...map.entries()].filter(([, list]) => list.length > 0);
  }, [filtered]);

  const favoriteReports = useMemo(
    () => reports.filter((r) => favorites.includes(r.id)),
    [reports, favorites]
  );

  function openReport(report: ReportDefinition) {
    if (report.available === false) {
      toaster.create({ title: "Report not available yet", type: "warning" });
      return;
    }
    setPreview(null);
    setPreviewing(true);
    setActiveReportId(report.id);
  }

  function closeReport() {
    setActiveReportId(null);
    setPreview(null);
    setPreviewing(false);
  }

  async function handleDownload(format: "xlsx" | "pdf" | "csv") {
    if (!activeReport) return;
    if (!canExport) {
      toaster.create({
        title: "You do not have permission to pull this report",
        type: "error",
      });
      return;
    }
    const key = `${activeReport.id}:${format}`;
    setDownloading(key);
    try {
      const params = buildFilterParams(activeReport, getReportFilters(activeReport));
      if (columnsQuery) params.columns = columnsQuery;
      await api.downloadReport(activeReport.id, {
        ...params,
        format,
      });
      toaster.create({ title: `${activeReport.title} downloaded`, type: "success" });
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Download failed",
        type: "error",
      });
    } finally {
      setDownloading(null);
    }
  }

  function handleFavorite(id: string) {
    setFavorites(toggleFavoriteReport(id));
  }

  function toggleReportColumn(key: string) {
    if (!activeReport || !columnCatalog.length) return;
    const column = columnCatalog.find((col) => col.key === key);
    if (!column || column.required) return;
    const current = new Set(activeColumnKeys);
    if (current.has(key)) current.delete(key);
    else current.add(key);
    const next = columnCatalog.filter((col) => current.has(col.key)).map((col) => col.key);
    setColumnSelection((prev) => ({ ...prev, [activeReport.id]: next }));
    setReportColumnKeys(activeReport.id, next);
  }

  function resetReportColumns() {
    if (!activeReport || !columnCatalog.length) return;
    clearReportColumnKeys(activeReport.id);
    setColumnSelection((prev) => {
      const next = { ...prev };
      delete next[activeReport.id];
      return next;
    });
  }

  if (loading) return <ReportsPageSkeleton />;

  const libraryTitle = moduleKey
    ? `${MODULE_REPORT_LABELS[moduleKey] || moduleKey} reports`
    : partnerType === "dstv"
      ? "DSTV reports"
      : partnerType === "internet"
        ? "Internet partner reports"
        : "Reports";

  return (
    <Stack gap={PAGE_STACK_GAP}>
      {!embedded ? (
        <PageHeader
          title={libraryTitle}
          actions={
            showAnalyticsLink ? (
              <Button asChild size="sm" variant="outline">
                <RouterLink to="/analytics">Open Analytics</RouterLink>
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}

      <FilterToolbar>
        <FilterField label="Search" flex={FILTER_FLEX.search}>
          <Flex align="center" gap={2}>
            <Box color="fg.muted">
              <FiSearch />
            </Box>
            <Input
              size="sm"
              placeholder="Search reports…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Flex>
        </FilterField>
      </FilterToolbar>

      <Flex gap={2} flexWrap="wrap" align="center">
        <Button
          size="xs"
          variant={family === "All" ? "solid" : "outline"}
          colorPalette="brand"
          onClick={() => setFamily("All")}
        >
          All
        </Button>
        {FAMILIES.map((f) => (
          <Button
            key={f}
            size="xs"
            variant={family === f ? "solid" : "outline"}
            colorPalette="brand"
            onClick={() => setFamily(f)}
          >
            {f}
          </Button>
        ))}
        <Button
          size="xs"
          variant="ghost"
          ml="auto"
          onClick={() => setShowUnavailable((v) => !v)}
        >
          {showUnavailable ? "Hide upcoming" : "Show upcoming"}
        </Button>
      </Flex>

      {favoriteReports.length > 0 && family === "All" && !search && (
        <Box borderWidth="1px" borderColor="border" borderRadius="lg" p={3} maxW="md">
          <Text fontSize="sm" fontWeight="semibold" mb={2}>
            Favorites
          </Text>
          <Stack gap={1}>
            {favoriteReports.slice(0, 6).map((r) => (
              <Text key={r.id} fontSize="sm" color="fg.muted">
                {r.title}
              </Text>
            ))}
          </Stack>
        </Box>
      )}

      <Text fontSize="sm" color="fg.muted">
        {filtered.length} report{filtered.length === 1 ? "" : "s"}
        {partnerView
          ? ` · ${
              partnerType === "dstv"
                ? "DSTV-only catalog (IUC, CAM cards, DSTV status)"
                : partnerType === "investor"
                  ? "investor catalog"
                  : "Internet partner catalog"
            }`
          : ""}
      </Text>

      <Stack gap={6}>
        {grouped.map(([fam, list]) => (
          <Stack key={fam} gap={3}>
            <Flex align="center" gap={2}>
              <Text fontSize="md" fontWeight="semibold">
                {fam}
              </Text>
              <Badge colorPalette={FAMILY_COLORS[fam] || "gray"}>{list.length}</Badge>
            </Flex>
            <SimpleGrid columns={{ base: 1, md: 2, xl: 3 }} gap={3}>
              {list.map((report) => {
                const unavailable = report.available === false;
                const isFav = favorites.includes(report.id);
                return (
                  <Box
                    key={report.id}
                    borderWidth="1px"
                    borderColor="border"
                    borderRadius="lg"
                    p={4}
                    opacity={unavailable ? 0.65 : 1}
                    bg="bg"
                  >
                    <Flex justify="space-between" align="flex-start" gap={2} mb={3}>
                      <Stack gap={1} flex="1" minW={0}>
                        <Text fontWeight="semibold" fontSize="sm">
                          {report.title}
                        </Text>
                        <Text fontSize="xs" color="fg.muted" lineClamp={2}>
                          {report.description}
                        </Text>
                      </Stack>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label="Favorite"
                        onClick={() => handleFavorite(report.id)}
                        color={isFav ? "orange.500" : undefined}
                      >
                        <FiStar />
                      </Button>
                    </Flex>
                    {unavailable ? (
                      <Badge size="sm" colorPalette="orange">
                        Coming soon
                      </Badge>
                    ) : (
                      <Button
                        size="sm"
                        colorPalette="brand"
                        variant="outline"
                        onClick={() => openReport(report)}
                      >
                        <FiEye /> Open report
                      </Button>
                    )}
                  </Box>
                );
              })}
            </SimpleGrid>
          </Stack>
        ))}
      </Stack>

      <ReportRunnerDialog
        report={activeReport}
        open={Boolean(activeReport)}
        filters={activeFilters}
        onFiltersChange={(patch) => {
          if (activeReport) patchReportFilters(activeReport, patch);
        }}
        preview={preview}
        previewing={previewing}
        downloading={downloading}
        onClose={closeReport}
        onDownload={canExport ? (format) => void handleDownload(format) : undefined}
        canExport={canExport}
        selectedColumnKeys={activeColumnKeys}
        onToggleColumn={toggleReportColumn}
        onResetColumns={resetReportColumns}
        columns={columnCatalog}
        canSchedule={canSchedule}
      />

      {showSchedules && reports.length > 0 ? (
        <ReportSchedulesPanel reports={reports} />
      ) : null}
    </Stack>
  );
}

export function ReportsPage() {
  return <ReportLibrary />;
}
