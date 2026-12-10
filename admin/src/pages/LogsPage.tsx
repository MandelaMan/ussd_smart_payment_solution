import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { DeferredSearchInput, useSearchQuery } from "../components/ui/DeferredSearchInput";
import { mergeInfinitePage, useMobileViewport } from "../hooks/useMobileViewport";
import { useTableSort } from "../hooks/useTableSort";
import {
  Badge,
  Button,
  Flex,
  Table,
  Text,
} from "@chakra-ui/react";
import {
  FiChevronDown,
  FiChevronRight,
  FiRefreshCw,
} from "react-icons/fi";
import { api, ApiError, formatDateTime, type ApiCallLog } from "../lib/api";
import { LogExpandPanel } from "../components/LogExpandPanel";
import { DataTableLoadingSkeleton, MobileCardListSkeleton } from "../components/PageSkeletons";
import { FilterField } from "../components/module/FilterField";
import { FILTER_FLEX, FilterToolbar } from "../components/ui/FilterToolbar";
import { EmptyState, ListPageStack } from "../components/ui/pageLayout";
import { MobileDataCard, MobileDataList, ResponsiveListViews } from "../components/ui/MobileDataList";
import { MobilePageChrome } from "../components/ui/MobilePageChrome";
import { ListPageStickyChrome, ListPageTableSection } from "../components/ui/ListPageStickyChrome";
import { SelectField } from "../components/ui/SelectField";
import {
  DataTable,
  DataTableCard,
  DataTableSortHeader,
  DATA_TABLE_LEADING_COL_WIDTH,
  dataTableCellProps,
  dataTableTitleColumnHeaderProps,
  dataTableExpandRowProps,
} from "../components/ui/DataTable";
import { TextStatus } from "../components/ui/TextStatus";
import { toaster } from "../components/ui/toaster";
import { DataTableExportButton } from "../components/ui/DataTableExportButton";
import { logExportColumns } from "../lib/dataTableExportColumns";
import {
  exportTableData,
  fetchAllPaginatedRows,
  type ExportFormat,
  type ExportScope,
} from "../lib/tableExport";

const SERVICE_LABELS: Record<string, string> = {
  tisp: "TISP",
  zoho: "Zoho",
  mpesa: "M-Pesa",
  other: "Other",
};

const SERVICE_COLORS: Record<string, string> = {
  tisp: "teal",
  zoho: "blue",
  mpesa: "brand",
  other: "gray",
};

const PAGE_SIZE = 30;

type LogSortKey = "endpoint" | "service" | "createdAt" | "customerNumber" | "status";

export function LogsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const isMobile = useMobileViewport();
  const [service, setService] = useState("");
  const [status, setStatus] = useState("");
  const { query: search, commit: commitSearch } = useSearchQuery();
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<ApiCallLog[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    pages: 1,
  });
  const [expanded, setExpanded] = useState<number | null>(null);
  const applySearch = (next: string) => {
    if (!commitSearch(next)) return;
    setPage(1);
    setExpanded(null);
  };
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const loadRequestRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const { sorts, toggleSort, sortQuery } = useTableSort<LogSortKey>({
    sortBy: "createdAt",
    sortDir: "desc",
  });

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    const append = isMobile && page > 1;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const params: Record<string, string> = {
        page: String(page),
        limit: String(PAGE_SIZE),
      };
      if (service) params.service = service;
      if (status) params.status = status;
      if (search) params.search = search;
      params.sortBy = sortQuery.sortBy;
      params.sortDir = sortQuery.sortDir;
      const res = await api.listLogs(params, { signal: controller.signal });
      if (requestId !== loadRequestRef.current) return;
      setRows((prev) => mergeInfinitePage(prev, res.data, page, isMobile, (row) => row.id));
      setPagination(res.pagination);
    } catch (e) {
      if (requestId !== loadRequestRef.current) return;
      if (e instanceof ApiError && (e.status === 499 || /cancelled/i.test(e.message))) return;
      setError(e instanceof Error ? e.message : "Failed to load logs");
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [page, search, status, service, sortQuery.sortBy, sortQuery.sortDir, isMobile]);

  function handleSort(
    column: LogSortKey,
    defaultDir: "asc" | "desc" = "asc",
    additive = false
  ) {
    toggleSort(column, defaultDir, additive);
    setPage(1);
    setExpanded(null);
  }

  useEffect(() => {
    load();
  }, [load]);

  async function handleRetry(log: ApiCallLog) {
    setRetryingId(log.id);
    try {
      const res = await api.retryLog(log.id);
      if (res.ok) {
        toaster.create({
          title: "Retry succeeded",
          description: res.message || "API call completed",
          type: "success",
        });
      } else {
        toaster.create({
          title: "Retry failed",
          description: res.error || "The API call failed again",
          type: "error",
          duration: 10000,
        });
      }
      await load();
    } catch (e) {
      toaster.create({
        title: "Retry failed",
        description: e instanceof Error ? e.message : "Could not retry",
        type: "error",
      });
    } finally {
      setRetryingId(null);
    }
  }

  async function handleExport(scope: ExportScope, format: ExportFormat) {
    setExporting(true);
    try {
      const filterTags: string[] = [];
      if (service) filterTags.push(service);
      if (status) filterTags.push(status);
      if (search) filterTags.push(search);
      await exportTableData({
        scope,
        format,
        filenameBase: "api-logs",
        filterTags,
        columns: logExportColumns,
        viewRows: rows,
        fetchAllRows: () =>
          fetchAllPaginatedRows((pageNum, limit) =>
            api.listLogs({
              page: String(pageNum),
              limit: String(limit),
              ...(service ? { service } : {}),
              ...(status ? { status } : {}),
              ...(search ? { search } : {}),
              sortBy: sortQuery.sortBy,
              sortDir: sortQuery.sortDir,
            }).then((res) => ({
              data: res.data,
              pagination: res.pagination,
            }))
          ),
      });
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Export failed",
        type: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  function endpointLabel(url: string) {
    try {
      const path = new URL(url).pathname;
      const parts = path.split("/").filter(Boolean);
      return parts[parts.length - 1] || url;
    } catch {
      return url;
    }
  }

  return (
    <ListPageStack>
      <ListPageTableSection
        chrome={
          embedded ? (
            <ListPageStickyChrome>
              <Flex justify="flex-end" gap={2} flexWrap="wrap">
                <DataTableExportButton
                  entityLabel="logs"
                  viewCount={rows.length}
                  totalCount={pagination.total}
                  loading={exporting}
                  onExport={handleExport}
                />
                <Button size="sm" variant="outline" onClick={() => load()} loading={loading}>
                  <FiRefreshCw style={{ marginRight: 6 }} />
                  Refresh
                </Button>
              </Flex>
              <FilterToolbar embedded>
                <FilterField
                  label="Search"
                  flex={FILTER_FLEX.search}
                  minW={0}
                >
                  <DeferredSearchInput
                    size="sm"
                    placeholder="Endpoint, customer, error…"
                    value={search}
                    onChange={applySearch}
                  />
                </FilterField>
                <FilterField label="Service" flex={FILTER_FLEX.standard} minW={0}>
                  <SelectField
                    size="sm"
                    persistDraft={false}
                    fieldProps={{
                      value: service,
                      onChange: (e) => {
                        setService(e.target.value);
                        setPage(1);
                        setExpanded(null);
                      },
                    }}
                  >
                    <option value="">All services</option>
                    <option value="tisp">TISP</option>
                    <option value="zoho">Zoho</option>
                    <option value="mpesa">M-Pesa</option>
                  </SelectField>
                </FilterField>
                <FilterField label="Status" flex={FILTER_FLEX.standard} minW={0}>
                  <SelectField
                    size="sm"
                    persistDraft={false}
                    fieldProps={{
                      value: status,
                      onChange: (e) => {
                        setStatus(e.target.value);
                        setPage(1);
                        setExpanded(null);
                      },
                    }}
                  >
                    <option value="">All</option>
                    <option value="success">Success</option>
                    <option value="failure">Failure</option>
                  </SelectField>
                </FilterField>
              </FilterToolbar>
            </ListPageStickyChrome>
          ) : (
            <ListPageStickyChrome>
              <MobilePageChrome
          title="Logs"
          searchValue={search}
          onSearchChange={applySearch}
          searchPlaceholder="Endpoint, customer, error…"
          sortOptions={[
            {
              key: "createdAt",
              label: "Called",
              active: sorts[0]?.sortBy === "createdAt",
              direction: sorts[0]?.sortBy === "createdAt" ? sorts[0].sortDir : undefined,
              onClick: () => handleSort("createdAt", "desc"),
            },
            {
              key: "service",
              label: "Service",
              active: sorts[0]?.sortBy === "service",
              direction: sorts[0]?.sortBy === "service" ? sorts[0].sortDir : undefined,
              onClick: () => handleSort("service"),
            },
            {
              key: "status",
              label: "Status",
              active: sorts[0]?.sortBy === "status",
              direction: sorts[0]?.sortBy === "status" ? sorts[0].sortDir : undefined,
              onClick: () => handleSort("status"),
            },
            {
              key: "endpoint",
              label: "Endpoint",
              active: sorts[0]?.sortBy === "endpoint",
              direction: sorts[0]?.sortBy === "endpoint" ? sorts[0].sortDir : undefined,
              onClick: () => handleSort("endpoint"),
            },
          ]}
          desktopActions={
            <Flex gap={2} align="center" flexWrap="wrap">
              <DataTableExportButton
                entityLabel="logs"
                viewCount={rows.length}
                totalCount={pagination.total}
                loading={exporting}
                onExport={handleExport}
              />
              <Button size="sm" variant="outline" onClick={() => load()} loading={loading}>
                <FiRefreshCw style={{ marginRight: 6 }} />
                Refresh
              </Button>
            </Flex>
          }
              />
              <FilterToolbar embedded>
          <FilterField
            label="Search"
            flex={FILTER_FLEX.search}
            minW={0}
            hideOnMobile
          >
            <DeferredSearchInput
              size="sm"
              placeholder="Endpoint, customer, error…"
              value={search}
              onChange={applySearch}
            />
          </FilterField>
          <FilterField
            label="Service"
            flex={FILTER_FLEX.standard}
            minW={0}
            hideOnMobile
          >
            <SelectField
              size="sm"
              persistDraft={false}
              fieldProps={{
                value: service,
                onChange: (e) => {
                  setService(e.target.value);
                  setPage(1);
                  setExpanded(null);
                },
              }}
            >
              <option value="">All services</option>
              <option value="tisp">TISP</option>
              <option value="zoho">Zoho</option>
              <option value="mpesa">M-Pesa</option>
            </SelectField>
          </FilterField>
          <FilterField
            label="Status"
            flex={FILTER_FLEX.standard}
            minW={0}
            hideOnMobile
          >
            <SelectField
              size="sm"
              persistDraft={false}
              fieldProps={{
                value: status,
                onChange: (e) => {
                  setStatus(e.target.value);
                  setPage(1);
                  setExpanded(null);
                },
              }}
            >
              <option value="">All</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
            </SelectField>
          </FilterField>
              </FilterToolbar>
            </ListPageStickyChrome>
          )
        }
      >

      {error ? (
        <Text color="red.600" fontSize="sm">
          {error}
        </Text>
      ) : null}

      <DataTableCard
        loading={loading && !loadingMore}
        loadingMore={loadingMore}
        loadedCount={rows.length}
        pagination={pagination}
        onPageChange={setPage}
        itemLabel="logs"
      >
        {loading && !loadingMore ? (
          <ResponsiveListViews
            fill
            mobile={<MobileCardListSkeleton fill variant="card" fieldCount={2} />}
            desktop={<DataTableLoadingSkeleton columns={7} fill />}
          />
        ) : (
          <ResponsiveListViews
            mobile={
              rows.length === 0 ? (
                <EmptyState>No API logs yet</EmptyState>
              ) : (
                <MobileDataList
                  items={rows}
                  getKey={(row) => row.id}
                  expandedId={expanded}
                  renderCard={(row, isOpen) => (
                    <MobileDataCard
                      title={endpointLabel(row.endpoint)}
                      subtitle={row.operation}
                      leading={
                        <Badge
                          colorPalette={SERVICE_COLORS[row.service] || "gray"}
                          variant="subtle"
                          size="sm"
                        >
                          {SERVICE_LABELS[row.service] || row.service}
                        </Badge>
                      }
                      trailing={<TextStatus status={row.status === "success" ? "Success" : "Failed"} />}
                      isOpen={isOpen}
                      onClick={() => setExpanded((prev) => (prev === row.id ? null : row.id))}
                      fields={[
                        { label: "Called", value: formatDateTime(row.createdAt) },
                        { label: "Customer #", value: row.customerNumber ?? "—" },
                      ]}
                      footer={
                        row.status === "failure" && row.retryable ? (
                          <Button
                            size="xs"
                            variant="outline"
                            loading={retryingId === row.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRetry(row);
                            }}
                          >
                            Retry
                          </Button>
                        ) : undefined
                      }
                    />
                  )}
                  renderExpanded={(row) => <LogExpandPanel log={row} />}
                />
              )
            }
            desktop={
          <DataTable fixedLayout>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader {...dataTableTitleColumnHeaderProps} w={DATA_TABLE_LEADING_COL_WIDTH} />
                <DataTableSortHeader label="Endpoint" column="endpoint" sorts={sorts} onSort={handleSort} />
                <DataTableSortHeader label="Service" column="service" sorts={sorts} onSort={handleSort} />
                <DataTableSortHeader label="Called" column="createdAt" sorts={sorts} onSort={handleSort} defaultDir="desc" />
                <DataTableSortHeader label="Customer #" column="customerNumber" sorts={sorts} onSort={handleSort} />
                <DataTableSortHeader label="Status" column="status" sorts={sorts} onSort={handleSort} />
                <Table.ColumnHeader {...dataTableTitleColumnHeaderProps} />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.length === 0 ? (
                <Table.Row>
                  <Table.Cell colSpan={7} {...dataTableCellProps} borderBottom="none">
                    <Text py={6} textAlign="center" color="fg.muted" fontSize="sm">
                      No API logs yet
                    </Text>
                  </Table.Cell>
                </Table.Row>
              ) : (
                rows.map((row) => (
                  <Fragment key={row.id}>
                    <Table.Row
                      _hover={{ bg: "bg.subtle" }}
                      cursor="pointer"
                      onClick={() =>
                        setExpanded((prev) => (prev === row.id ? null : row.id))
                      }
                    >
                      <Table.Cell {...dataTableCellProps} w={DATA_TABLE_LEADING_COL_WIDTH}>
                        {expanded === row.id ? (
                          <FiChevronDown size={14} />
                        ) : (
                          <FiChevronRight size={14} />
                        )}
                      </Table.Cell>
                      <Table.Cell {...dataTableCellProps}>
                        <Text fontWeight="semibold" fontSize="sm">
                          {endpointLabel(row.endpoint)}
                        </Text>
                        <Text fontSize="xs" color="fg.muted" mt={0.5}>
                          {row.operation}
                        </Text>
                      </Table.Cell>
                      <Table.Cell {...dataTableCellProps}>
                        <Badge
                          colorPalette={SERVICE_COLORS[row.service] || "gray"}
                          variant="subtle"
                          size="sm"
                        >
                          {SERVICE_LABELS[row.service] || row.service}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell {...dataTableCellProps} color="fg.muted">{formatDateTime(row.createdAt)}</Table.Cell>
                      <Table.Cell {...dataTableCellProps} fontFamily="mono" textTransform="uppercase">
                        {row.customerNumber ?? "—"}
                      </Table.Cell>
                      <Table.Cell {...dataTableCellProps}>
                        <TextStatus status={row.status === "success" ? "Success" : "Failed"} />
                      </Table.Cell>
                      <Table.Cell {...dataTableCellProps}>
                        {row.status === "failure" && row.retryable ? (
                          <Button
                            size="xs"
                            variant="outline"
                            loading={retryingId === row.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRetry(row);
                            }}
                          >
                            Retry
                          </Button>
                        ) : null}
                      </Table.Cell>
                    </Table.Row>
                    {expanded === row.id ? (
                      <Table.Row {...dataTableExpandRowProps}>
                        <Table.Cell colSpan={7} p={3} bg="bg.panel" borderBottom="none">
                          <LogExpandPanel log={row} />
                        </Table.Cell>
                      </Table.Row>
                    ) : null}
                  </Fragment>
                ))
              )}
            </Table.Body>
          </DataTable>
            }
          />
        )}
      </DataTableCard>
      </ListPageTableSection>
    </ListPageStack>
  );
}
