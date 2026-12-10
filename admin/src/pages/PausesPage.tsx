import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Flex,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { FiExternalLink, FiPause, FiPlay, FiRefreshCw } from "react-icons/fi";
import { Link as RouterLink } from "react-router-dom";
import {
  api,
  type ActivityItem,
  type Building,
  type PauseListItem,
} from "../lib/api";
import { useAuth } from "../lib/authContext";
import { hasPermission } from "../lib/rbac";
import { customerDisplayTitle, customerUnitLine } from "../lib/premise";
import { formatTitleCase } from "../lib/formatText";
import { getCachedBuildings } from "../lib/sharedLookups";
import { beginListLoad, endListLoad } from "../lib/listLoad";
import { DeferredSearchInput, useSearchQuery } from "../components/ui/DeferredSearchInput";
import { SelectField } from "../components/ui/SelectField";
import { DateField } from "../components/ui/DateField";
import { PaginationBar } from "../components/ui/PaginationBar";
import { PAGE_STACK_GAP, PageErrorBanner, PageHeader } from "../components/ui/pageLayout";
import { FilterField } from "../components/module/FilterField";
import { FILTER_FLEX, FilterToolbar } from "../components/ui/FilterToolbar";
import { MobilePageChrome } from "../components/ui/MobilePageChrome";
import { SettingsPanelSkeleton } from "../components/PageSkeletons";
import { TextStatus } from "../components/ui/TextStatus";
import { toaster } from "../components/ui/toaster";

type TabKey = "current" | "history";

function fullName(row: PauseListItem) {
  return [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ").trim();
}

function pauseTitle(row: PauseListItem) {
  return customerDisplayTitle({
    fullName: fullName(row),
    businessName: row.businessName,
    premiseType: row.customerType === "b2b" ? "shop" : "apartment",
  });
}

function formatWhen(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function historyActionLabel(eventType: string) {
  if (eventType === "customer_paused") return "Paused";
  if (eventType === "customer_resumed") return "Resumed";
  return eventType;
}

export function PausesPage() {
  const { user } = useAuth();
  const canManagePause = hasPermission(user, "customers.pause");
  const [tab, setTab] = useState<TabKey>("current");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actingId, setActingId] = useState<number | null>(null);

  const [currentRows, setCurrentRows] = useState<PauseListItem[]>([]);
  const currentRef = useRef(currentRows);
  currentRef.current = currentRows;
  const [historyRows, setHistoryRows] = useState<ActivityItem[]>([]);
  const historyRef = useRef(historyRows);
  historyRef.current = historyRows;

  const [pagination, setPagination] = useState({
    page: 1,
    limit: 40,
    total: 0,
    pages: 1,
  });

  const { query: q, commit: commitSearch } = useSearchQuery();
  const [buildingId, setBuildingId] = useState("");
  const [kind, setKind] = useState("");
  const [overdueReturn, setOverdueReturn] = useState(false);
  const [historyAction, setHistoryAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [buildings, setBuildings] = useState<Building[]>([]);

  const loadCurrent = useCallback(
    async (page = 1) => {
      beginListLoad({
        hasRows: currentRef.current.length > 0,
        setLoading,
      });
      setError("");
      try {
        const res = await api.listCurrentPauses({
          search: q.trim() || undefined,
          buildingId: buildingId || undefined,
          kind: kind || undefined,
          overdueReturn: overdueReturn ? "1" : undefined,
          page: String(page),
          limit: String(pagination.limit),
        });
        setCurrentRows(res.data || []);
        setPagination(res.pagination);
      } catch (e) {
        setCurrentRows([]);
        setError(e instanceof Error ? e.message : "Failed to load pauses");
      } finally {
        endListLoad({ setLoading });
      }
    },
    [q, buildingId, kind, overdueReturn, pagination.limit]
  );

  const loadHistory = useCallback(
    async (page = 1) => {
      beginListLoad({
        hasRows: historyRef.current.length > 0,
        setLoading,
      });
      setError("");
      try {
        const res = await api.listPauseHistory({
          search: q.trim() || undefined,
          action: historyAction || undefined,
          from: from || undefined,
          to: to || undefined,
          page: String(page),
          limit: String(pagination.limit),
        });
        setHistoryRows(res.data || []);
        setPagination(res.pagination);
      } catch (e) {
        setHistoryRows([]);
        setError(e instanceof Error ? e.message : "Failed to load pause history");
      } finally {
        endListLoad({ setLoading });
      }
    },
    [q, historyAction, from, to, pagination.limit]
  );

  const load = useCallback(
    (page = 1) => (tab === "current" ? loadCurrent(page) : loadHistory(page)),
    [tab, loadCurrent, loadHistory]
  );

  useEffect(() => {
    setPagination((prev) => ({ ...prev, page: 1 }));
    void load(1);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void getCachedBuildings()
      .then((res) => {
        if (!cancelled) setBuildings(res.buildings || []);
      })
      .catch(() => {
        if (!cancelled) setBuildings([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleResume(row: PauseListItem) {
    if (!canManagePause || actingId != null) return;
    setActingId(row.id);
    try {
      if (row.pauseIndefinite) {
        await api.restartCustomer(row.id);
        toaster.create({
          type: "success",
          title: "Service restarted",
          description: row.customerNumber,
        });
      } else {
        await api.resumeCustomer(row.id);
        toaster.create({
          type: "success",
          title: "Service resumed",
          description: row.customerNumber,
        });
      }
      // Drop the resumed row immediately, then refresh (fall back a page if needed).
      const remaining = currentRef.current.filter((item) => item.id !== row.id);
      setCurrentRows(remaining);
      const nextPage =
        remaining.length === 0 && pagination.page > 1
          ? pagination.page - 1
          : pagination.page;
      await loadCurrent(nextPage);
    } catch (e) {
      toaster.create({
        type: "error",
        title: row.pauseIndefinite ? "Restart failed" : "Resume failed",
        description: e instanceof Error ? e.message : "Could not update service",
      });
    } finally {
      setActingId(null);
    }
  }

  const activeFilterCount =
    tab === "current"
      ? Number(Boolean(buildingId)) +
        Number(Boolean(kind)) +
        Number(overdueReturn)
      : Number(Boolean(historyAction)) + Number(Boolean(from)) + Number(Boolean(to));

  const filterFields =
    tab === "current" ? (
      <>
        <FilterField label="Type" flex={FILTER_FLEX.compact} minW={0}>
          <SelectField
            size="sm"
            fieldProps={{
              value: kind,
              onChange: (e) => setKind(e.target.value),
            }}
          >
            <option value="">All pauses</option>
            <option value="dated">Dated</option>
            <option value="indefinite">Indefinite</option>
          </SelectField>
        </FilterField>
        <FilterField label="Building" flex={FILTER_FLEX.wide} minW={0}>
          <SelectField
            size="sm"
            fieldProps={{
              value: buildingId,
              onChange: (e) => setBuildingId(e.target.value),
            }}
          >
            <option value="">All buildings</option>
            {buildings.map((building) => (
              <option key={building.id} value={String(building.id)}>
                {building.name}
              </option>
            ))}
          </SelectField>
        </FilterField>
        <FilterField label="Return" flex={FILTER_FLEX.compact} minW={0}>
          <SelectField
            size="sm"
            fieldProps={{
              value: overdueReturn ? "overdue" : "",
              onChange: (e) => setOverdueReturn(e.target.value === "overdue"),
            }}
          >
            <option value="">Any return date</option>
            <option value="overdue">Past return date</option>
          </SelectField>
        </FilterField>
      </>
    ) : (
      <>
        <FilterField label="Action" flex={FILTER_FLEX.compact} minW={0}>
          <SelectField
            size="sm"
            fieldProps={{
              value: historyAction,
              onChange: (e) => setHistoryAction(e.target.value),
            }}
          >
            <option value="">Pause & resume</option>
            <option value="paused">Paused only</option>
            <option value="resumed">Resumed only</option>
          </SelectField>
        </FilterField>
        <FilterField label="From" flex={FILTER_FLEX.compact} minW={0}>
          <DateField size="sm" value={from} onChange={setFrom} onClear={() => setFrom("")} />
        </FilterField>
        <FilterField label="To" flex={FILTER_FLEX.compact} minW={0}>
          <DateField size="sm" value={to} onChange={setTo} onClear={() => setTo("")} />
        </FilterField>
      </>
    );

  const tabButtons = (
    <Flex gap={1} wrap="wrap">
      <Button
        size="sm"
        variant={tab === "current" ? "solid" : "outline"}
        colorPalette={tab === "current" ? "brand" : undefined}
        onClick={() => setTab("current")}
      >
        Current
      </Button>
      <Button
        size="sm"
        variant={tab === "history" ? "solid" : "outline"}
        colorPalette={tab === "history" ? "brand" : undefined}
        onClick={() => setTab("history")}
      >
        History
      </Button>
    </Flex>
  );

  return (
    <Stack gap={PAGE_STACK_GAP} minW={0}>
      <Box display={{ base: "block", lg: "none" }}>
        <MobilePageChrome
          title="Pauses"
          searchValue={q}
          onSearchChange={commitSearch}
          searchDelayMs={300}
          searchPlaceholder="Customer, number, or reason"
          activeFilterCount={activeFilterCount}
          filterContent={<Stack gap={3}>{filterFields}</Stack>}
        />
        <Box px={1} pt={2}>
          {tabButtons}
        </Box>
      </Box>

      <Box display={{ base: "none", lg: "block" }}>
        <PageHeader
          title="Pauses"
          description="Current service pauses and pause / resume history across customers."
          actions={
            <Flex gap={2} wrap="wrap" align="center">
              {tabButtons}
              <Button size="sm" variant="outline" onClick={() => void load(pagination.page)}>
                <FiRefreshCw />
                Refresh
              </Button>
            </Flex>
          }
        />
        <FilterToolbar>
          <FilterField label="Search" flex={FILTER_FLEX.search} minW={0}>
            <DeferredSearchInput
              size="sm"
              value={q}
              onChange={commitSearch}
              delayMs={300}
              placeholder="Customer, number, or reason"
            />
          </FilterField>
          {filterFields}
        </FilterToolbar>
      </Box>

      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}

      {loading &&
      ((tab === "current" && !currentRows.length) ||
        (tab === "history" && !historyRows.length)) ? (
        <SettingsPanelSkeleton />
      ) : error ? null : tab === "current" ? (
        currentRows.length === 0 ? (
          <Box borderWidth="1px" borderRadius="lg" p={8} textAlign="center">
            <Text color="fg.muted">No paused customers match these filters.</Text>
          </Box>
        ) : (
          <Box borderWidth="1px" borderRadius="lg" overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Customer</Table.ColumnHeader>
                  <Table.ColumnHeader>Pause</Table.ColumnHeader>
                  <Table.ColumnHeader>Credit</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {currentRows.map((row) => (
                  <Table.Row key={row.id}>
                    <Table.Cell>
                      <Text fontWeight="medium">{pauseTitle(row)}</Text>
                      <Text fontSize="xs" color="fg.muted">
                        {row.customerNumber}
                        {row.buildingName
                          ? ` · ${formatTitleCase(row.buildingName)}`
                          : ""}
                        {customerUnitLine(row) ? ` · ${customerUnitLine(row)}` : ""}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      {row.pauseIndefinite ? (
                        <Text fontSize="sm">
                          Indefinite
                          {row.pauseStartDate ? ` since ${row.pauseStartDate}` : ""}
                        </Text>
                      ) : (
                        <Text fontSize="sm">
                          {row.pauseStartDate || "?"} → {row.pauseEndDate || "?"}
                        </Text>
                      )}
                      {row.pauseReason ? (
                        <Text fontSize="xs" color="fg.muted" lineClamp={2}>
                          {row.pauseReason}
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>
                      {row.pauseIndefinite ? (
                        <Text fontSize="sm" color="fg.muted">
                          Not used
                        </Text>
                      ) : (
                        <>
                          <Text fontSize="sm">
                            {row.pauseCreditDays != null && row.pauseCreditDays > 0
                              ? `${row.pauseCreditDays}d credit`
                              : "—"}
                            {row.pauseCreditAppliedAt ? " · applied" : ""}
                          </Text>
                          <Text fontSize="xs" color="fg.muted">
                            {row.pauseDaysRemaining != null &&
                            row.pauseAllowanceDays != null
                              ? `${row.pauseDaysRemaining} of ${row.pauseAllowanceDays} remaining`
                              : null}
                          </Text>
                        </>
                      )}
                    </Table.Cell>
                    <Table.Cell>
                      <Stack gap={1} align="flex-start">
                        <TextStatus
                          status={
                            row.pauseIndefinite ? "Paused indefinitely" : "Paused"
                          }
                        />
                        {row.overdueReturn ? (
                          <Badge colorPalette="orange">Past return</Badge>
                        ) : null}
                      </Stack>
                    </Table.Cell>
                    <Table.Cell>
                      <Flex justify="flex-end" gap={2} wrap="wrap">
                        <Button asChild size="xs" variant="outline">
                          <RouterLink
                            to={`/customers?q=${encodeURIComponent(row.customerNumber)}&customer=${row.id}`}
                          >
                            <FiExternalLink />
                            Open
                          </RouterLink>
                        </Button>
                        {canManagePause ? (
                          <Button
                            size="xs"
                            colorPalette="brand"
                            loading={actingId === row.id}
                            disabled={actingId != null}
                            onClick={() => void handleResume(row)}
                          >
                            {row.pauseIndefinite ? <FiPlay /> : <FiRefreshCw />}
                            {row.pauseIndefinite ? "Restart" : "Resume"}
                          </Button>
                        ) : null}
                      </Flex>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
            <Box px={3} py={2}>
              <PaginationBar
                pagination={pagination}
                onPageChange={(page) => void loadCurrent(page)}
                itemLabel="pauses"
              />
            </Box>
          </Box>
        )
      ) : historyRows.length === 0 ? (
        <Box borderWidth="1px" borderRadius="lg" p={8} textAlign="center">
          <Text color="fg.muted">No pause history matches these filters.</Text>
        </Box>
      ) : (
        <Box borderWidth="1px" borderRadius="lg" overflowX="auto">
          <Table.Root size="sm">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>When</Table.ColumnHeader>
                <Table.ColumnHeader>Action</Table.ColumnHeader>
                <Table.ColumnHeader>Customer</Table.ColumnHeader>
                <Table.ColumnHeader>Detail</Table.ColumnHeader>
                <Table.ColumnHeader>By</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {historyRows.map((row) => (
                <Table.Row key={row.id}>
                  <Table.Cell>
                    <Text fontSize="sm">{formatWhen(row.createdAt)}</Text>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge
                      colorPalette={
                        row.eventType === "customer_resumed" ? "green" : "orange"
                      }
                    >
                      {row.eventType === "customer_paused" ? (
                        <FiPause />
                      ) : (
                        <FiPlay />
                      )}{" "}
                      {historyActionLabel(row.eventType)}
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>
                    {row.customerRef ? (
                      <Button asChild size="xs" variant="plain" px={0}>
                        <RouterLink
                          to={`/customers?q=${encodeURIComponent(row.customerRef)}`}
                        >
                          {row.customerRef}
                        </RouterLink>
                      </Button>
                    ) : (
                      "—"
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <Text fontSize="sm" lineClamp={2}>
                      {row.message || row.title || "—"}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>
                    <Text fontSize="sm">
                      {row.actorName || (row.source === "system" ? "System" : "—")}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          <Box px={3} py={2}>
            <PaginationBar
              pagination={pagination}
              onPageChange={(page) => void loadHistory(page)}
              itemLabel="events"
            />
          </Box>
        </Box>
      )}
    </Stack>
  );
}
