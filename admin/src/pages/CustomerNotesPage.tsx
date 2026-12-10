import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Flex, Stack, Text } from "@chakra-ui/react";
import { Link as RouterLink } from "react-router-dom";
import {
  api,
  type Building,
  type CustomerNoteItem,
  type CustomerNoteTrail as CustomerNoteGroup,
} from "../lib/api";
import { useAuth } from "../lib/authContext";
import { hasPermission } from "../lib/rbac";
import {
  displayCustomerStatus,
  SUBSCRIPTION_STATUS_FILTER_OPTIONS,
} from "../lib/customerStatus";
import { customerDisplayTitle, customerUnitLine } from "../lib/premise";
import { formatTitleCase } from "../lib/formatText";
import { getCachedBuildings } from "../lib/sharedLookups";
import { beginListLoad, endListLoad } from "../lib/listLoad";
import { DeferredSearchInput, useSearchQuery } from "../components/ui/DeferredSearchInput";
import { SelectField } from "../components/ui/SelectField";
import { PaginationBar } from "../components/ui/PaginationBar";
import { PageErrorBanner } from "../components/ui/pageLayout";
import { FilterField } from "../components/module/FilterField";
import { FILTER_FLEX, FilterToolbar } from "../components/ui/FilterToolbar";
import { FILTER_CONTROL_HEIGHT } from "../theme";
import { MobilePageChrome } from "../components/ui/MobilePageChrome";
import { TextStatus } from "../components/ui/TextStatus";
import { SettingsPanelSkeleton } from "../components/PageSkeletons";
import { CustomerNoteCard, CustomerNoteTrail } from "../components/customers/CustomerNoteCard";

const NOTE_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "actioned", label: "Actioned" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All notes" },
];

export function CustomerNotesPage() {
  const { user } = useAuth();
  const canEdit = hasPermission(user, "customers.edit");
  const canViewReminders = hasPermission(user, "action_items.view");
  const canCreateAction = hasPermission(user, "action_items.create");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<CustomerNoteGroup[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 25,
    total: 0,
    pages: 1,
  });
  const { query: q, commit: commitSearch } = useSearchQuery();
  const [buildingId, setBuildingId] = useState("");
  const [status, setStatus] = useState("");
  const [noteStatus, setNoteStatus] = useState("open");
  const [buildings, setBuildings] = useState<Building[]>([]);
  const load = useCallback(
    async (page = 1) => {
      beginListLoad({
        hasRows: rowsRef.current.length > 0,
        setLoading,
      });
      setError("");
      try {
        const res = await api.listCustomerNotes({
          search: q.trim() || undefined,
          buildingId: buildingId || undefined,
          subscriptionStatus: status || undefined,
          noteStatus: noteStatus || undefined,
          page: String(page),
          limit: String(pagination.limit),
        });
        setRows(res.data || []);
        setPagination(res.pagination);
      } catch (e) {
        setRows([]);
        setError(e instanceof Error ? e.message : "Failed to load notes");
      } finally {
        endListLoad({ setLoading });
      }
    },
    [q, buildingId, status, noteStatus, pagination.limit]
  );

  useEffect(() => {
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

  function applyNoteChange(next: CustomerNoteItem) {
    setRows((current) =>
      current.flatMap((row) => {
        if (row.customerId !== next.customerId) return [row];
        const notes = row.notes
          .map((note) => (note.id === next.id ? { ...note, ...next } : note))
          .filter((note) => noteStatus === "all" || note.status === noteStatus);
        if (!notes.length) return [];
        return [{ ...row, notes }];
      })
    );
  }

  const activeFilterCount =
    Number(Boolean(buildingId)) + Number(Boolean(status)) + Number(noteStatus !== "open");

  const noteStatusField = (size: "sm") => (
    <SelectField
      size={size}
      fieldProps={{
        value: noteStatus,
        onChange: (e) => setNoteStatus(e.target.value),
      }}
    >
      {NOTE_STATUS_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </SelectField>
  );

  const filterFields = (
    <>
      <FilterField label="Handling" flex={FILTER_FLEX.compact} minW={0}>
        {noteStatusField("sm")}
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
      <FilterField label="Status" flex={FILTER_FLEX.compact} minW={0}>
        <SelectField
          size="sm"
          fieldProps={{
            value: status,
            onChange: (e) => setStatus(e.target.value),
          }}
        >
          <option value="">All statuses</option>
          {SUBSCRIPTION_STATUS_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      </FilterField>
    </>
  );

  const emptyLabel =
    noteStatus === "open"
      ? "No open notes match this search."
      : noteStatus === "actioned"
        ? "No actioned notes match this search."
        : noteStatus === "resolved"
          ? "No resolved notes match this search."
          : "No notes match this search.";

  return (
    <Stack gap={3} minW={0}>
      <MobilePageChrome
        title="Notes"
        searchValue={q}
        onSearchChange={commitSearch}
        searchDelayMs={300}
        searchPlaceholder="Customer, number, or note"
        filterContent={
          <Stack gap={3}>
            <FilterField label="Handling">{noteStatusField("sm")}</FilterField>
            <FilterField label="Building">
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
            <FilterField label="Status">
              <SelectField
                size="sm"
                fieldProps={{
                  value: status,
                  onChange: (e) => setStatus(e.target.value),
                }}
              >
                <option value="">All statuses</option>
                {SUBSCRIPTION_STATUS_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectField>
            </FilterField>
          </Stack>
        }
        activeFilterCount={activeFilterCount}
        onClearFilters={() => {
          setBuildingId("");
          setStatus("");
          setNoteStatus("open");
        }}
        filterTitle="Filter notes"
      />

      <FilterToolbar>
        <FilterField label="Search" flex={FILTER_FLEX.search} minW={0}>
          <DeferredSearchInput
            size="sm"
            h={FILTER_CONTROL_HEIGHT}
            value={q}
            delayMs={300}
            placeholder="Customer, number, or note"
            onChange={commitSearch}
          />
        </FilterField>
        {filterFields}
      </FilterToolbar>

      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}

      {loading && !rows.length ? (
        <SettingsPanelSkeleton />
      ) : rows.length === 0 ? (
        <Box borderWidth="1px" borderRadius="lg" px={4} py={8} textAlign="center">
          <Text color="fg.muted" fontSize="sm">
            {emptyLabel}
          </Text>
        </Box>
      ) : (
        <Stack gap={2}>
          {rows.map((row) => {
            const title = customerDisplayTitle(row) || row.fullName || "Customer";
            const place = [formatTitleCase(row.buildingName), customerUnitLine(row)]
              .filter(Boolean)
              .join(" · ");
            const customerStatus = row.customerStatus === "cancelled" ? "cancelled" : "active";
            return (
              <Box
                key={row.customerId}
                borderWidth="1px"
                borderColor="border"
                borderRadius="lg"
                bg="bg.panel"
                overflow="hidden"
              >
                <Flex
                  px={{ base: 3, md: 4 }}
                  pt={3}
                  pb={2}
                  align="start"
                  justify="space-between"
                  gap={3}
                >
                  <Box minW={0}>
                    <Text fontWeight="semibold" fontSize="sm" truncate>
                      {title}
                    </Text>
                    <Text fontSize="xs" color="fg.muted" truncate>
                      {place}
                      {row.customerNumber ? ` · ${row.customerNumber}` : ""}
                    </Text>
                    {row.notes.length > 1 ? (
                      <Text fontSize="xs" color="fg.muted">
                        {row.notes.length} notes
                      </Text>
                    ) : null}
                  </Box>
                  <TextStatus
                    status={displayCustomerStatus({
                      status: customerStatus,
                      subscriptionStatus: row.subscriptionStatus,
                    })}
                  />
                </Flex>
                <Box px={{ base: 3, md: 4 }} pb={3}>
                  <CustomerNoteTrail
                    notes={row.notes}
                    renderNote={(note) => (
                      <CustomerNoteCard
                        note={note}
                        customerId={row.customerId}
                        canEdit={canEdit}
                        canCreateAction={canCreateAction}
                        canViewReminders={canViewReminders}
                        flush
                        onChanged={applyNoteChange}
                        onDeleted={() => {
                          setRows((current) =>
                            current.flatMap((item) => {
                              if (item.customerId !== row.customerId) return [item];
                              const notes = item.notes.filter((entry) => entry.id !== note.id);
                              if (!notes.length) return [];
                              return [{ ...item, notes }];
                            })
                          );
                        }}
                      />
                    )}
                  />
                </Box>
                <Flex
                  px={{ base: 3, md: 4 }}
                  py={2}
                  gap={4}
                  borderTopWidth="1px"
                  borderColor="border"
                  bg="bg.subtle"
                >
                  <RouterLink
                    to={`/customers?q=${encodeURIComponent(row.customerNumber || title)}&customer=${row.customerId}${
                      customerStatus === "cancelled" ? "&showCancelled=1" : ""
                    }`}
                  >
                    <Text fontSize="sm" color="brand.700" fontWeight="medium">
                      Open customer
                    </Text>
                  </RouterLink>
                </Flex>
              </Box>
            );
          })}
          <PaginationBar
            pagination={pagination}
            onPageChange={(page) => void load(page)}
            itemLabel="customers"
          />
        </Stack>
      )}
    </Stack>
  );
}
