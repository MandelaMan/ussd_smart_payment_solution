import { Fragment, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeferredSearchInput, useSearchQuery } from "../components/ui/DeferredSearchInput";
import { useVisibilityRefresh } from "../hooks/useVisibilityRefresh";
import { mergeInfinitePage, useMobileViewport } from "../hooks/useMobileViewport";
import { useTableSort } from "../hooks/useTableSort";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Badge,
  Box,
  Button,
  Field,
  Flex,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react";
import {
  FiChevronDown,
  FiChevronRight,
  FiFileText,
  FiUpload,
  FiUserPlus,
} from "react-icons/fi";
import {
  api,
  ApiError,
  isConnectivityError,
  formatCurrency,
  formatDateOnly,
  type Building,
  type Customer,
  type PackageCategory,
  type Pop,
  type Product,
  type UpgradePaymentMethod,
  type UpgradeQuote,
  type PendingUpgrade,
} from "../lib/api";
import { toaster } from "../components/ui/toaster";
import { isShopPremise, customerDisplayTitle, customerUnitLine } from "../lib/premise";
import { startSyncCooldown } from "../hooks/useSyncCooldown";
import {
  cacheKeyFromParams,
} from "../lib/moduleDataCache";
import {
  getCachedBuildings,
  getCachedPackageCatalog,
  getCachedPops,
} from "../lib/sharedLookups";
import {
  beginListLoad,
  endListLoad,
  seedListState,
  storeListState,
} from "../lib/listLoad";
import { AddCustomerChoiceDialog } from "../components/customers/AddCustomerChoiceDialog";
import { CustomerEditDialog } from "../components/customers/CustomerEditDialog";
import { DstvSerialMissingBadge } from "../components/customers/DstvSerialMissingBadge";
import { CatalogPackageMissingBadge } from "../components/customers/CatalogPackageMissingBadge";
import {
  CustomerActionDialog,
} from "../components/customers/CustomerActionDialog";
import type { CustomerAction } from "../components/customers/CustomerActionMenu";
import { CreateActionDialog } from "../components/reminders/CreateActionDialog";
import {
  DEFAULT_INSTALLATION_TIME,
  defaultInstallationDate,
} from "../components/installations/InstallationScheduleFields";
import { CustomerExpandPanel } from "../components/customers/CustomerExpandPanel";
import type { ApartmentHistoryEntry } from "../lib/api";

/** TISP due dates may be ISO or "DD MMM YYYY hh:mm A". */
function formatTispDueDateDisplay(value: string | null | undefined): string {
  if (!value) return "—";
  const only = formatDateOnly(value);
  if (only && only !== "—" && !Number.isNaN(new Date(value).getTime())) {
    return only;
  }
  return String(value).replace(/\s+\d{1,2}:\d{2}\s*[AP]M$/i, "").trim() || String(value);
}
import {
  DataTable,
  DataTableCard,
  DataTableSortHeader,
  type DataTableSkeletonColumnKind,
  DATA_TABLE_LEADING_COL_WIDTH,
  dataTableCellProps,
  dataTableTypeColumnHeaderProps,
  dataTableCustomerColumnHeaderProps,
  dataTableEqualDataColumnHeaderProps,
  dataTableEqualDataCodeColumnHeaderProps,
  dataTableTypeCellProps,
  dataTableCustomerWrapCellProps,
  dataTableWrapCellProps,
  dataTableEqualDataCellProps,
  dataTableColumnHeaderProps,
  dataTableExpandRowProps,
} from "../components/ui/DataTable";
import { TextStatus } from "../components/ui/TextStatus";
import type { CancelCustomerPayload, ListPagination, CustomerImportEvent } from "../lib/api";
import {
  SUBSCRIPTION_STATUS_FILTER_OPTIONS,
  displayCustomerStatus,
  parseStatusFilterParam,
  serializeStatusFilter,
  statusFiltersEqual,
  canCreateCustomerOnTisp,
  canCreateCustomerOnMediaServer,
  canRestartCustomer,
  canResumeCustomer,
  type SubscriptionStatusLabel,
} from "../lib/customerStatus";
import { StatusMultiSelect } from "../components/ui/StatusMultiSelect";
import { CustomerTypeConvertDialog } from "../components/customers/CustomerTypeConvertDialog";
import { CreateOnTispDialog } from "../components/customers/CreateOnTispDialog";
import { CreateOnMediaServerDialog } from "../components/customers/CreateOnMediaServerDialog";
import { CustomerImportProgressDialog } from "../components/customers/CustomerImportProgressDialog";
import { RowCheckbox } from "../components/ui/RowCheckbox";
import { ModalShell } from "../components/ui/ModalShell";
import {
  CUSTOMER_EXPORT_COLUMN_OPTIONS,
  CUSTOMER_EXPORT_SORT_OPTIONS,
} from "../lib/customerExportColumns";
import { ModuleReportsButton } from "../components/module/ModuleReportsButton";
import type { ExportFormat, ExportOptions, ExportScope } from "../lib/tableExport";
import { SelectField } from "../components/ui/SelectField";
import { SearchableSelect } from "../components/ui/SearchableSelect";
import { formatDisplayText } from "../lib/formatText";
import { formatCustomerIpDisplay } from "../lib/buildingIpRules";
import { DisplayText } from "../components/ui/DisplayText";
import { useAuth } from "../lib/authContext";
import { canDeleteCustomer, canMutateCustomers, canSeeCustomerFinancials, canViewDstvSerial, hasPermission, hidePricing, isDstvPartner, isPartner } from "../lib/rbac";
import { TISP_STANDARD_DUE_DATE } from "../lib/tispConstants";
import { FilterToolbar } from "../components/ui/FilterToolbar";
import { FILTER_CONTROL_HEIGHT } from "../theme";
import { MobileDataCard, MobileDataList, ResponsiveListViews } from "../components/ui/MobileDataList";
import { MobileFAB, MobilePageChrome } from "../components/ui/MobilePageChrome";
import { ListPageStickyChrome, ListPageTableSection } from "../components/ui/ListPageStickyChrome";
import { ListPageStack, PageErrorBanner } from "../components/ui/pageLayout";
import { MobileCardListSkeleton, DataTableLoadingSkeleton, TransactionExpandSkeleton } from "../components/PageSkeletons";
import { FilterField } from "../components/module/FilterField";
import { addCalendarDays, exhaustedPauseDaysMessage, pauseAwayDays, pauseBalanceLabel, pauseCreditLabel, resolvePauseBalance } from "../lib/pauseCredit";

const PAGE_SIZE = 30;

function customersListCacheKey(params: Record<string, string>) {
  return cacheKeyFromParams("customers:list", params);
}

function parseShowCancelledParam(value: string | null | undefined): boolean {
  return value === "1" || value === "true";
}

/** Cancelled accounts stay hidden unless the toggle is on or Cancelled is in the status filter. */
function listIncludesCancelled(
  showCancelled: boolean,
  statusFilters: SubscriptionStatusLabel[]
): boolean {
  return showCancelled || statusFilters.includes("Cancelled");
}

function defaultCustomersCacheKey(
  statusFromUrl: string | null,
  showCancelledFromUrl = false
) {
  const params: Record<string, string> = {
    page: "1",
    limit: String(PAGE_SIZE),
    sortBy: "customerName",
    sortDir: "asc",
  };
  if (statusFromUrl) params.subscriptionStatus = statusFromUrl;
  const urlStatuses = parseStatusFilterParam(statusFromUrl);
  if (!listIncludesCancelled(showCancelledFromUrl, urlStatuses)) {
    params.status = "active";
  }
  return customersListCacheKey(params);
}

function todayDateInputValue() {
  return new Date().toISOString().slice(0, 10);
}

type CustomerSortKey =
  | "customerType"
  | "customerName"
  | "ipAddress"
  | "customerNumber"
  | "buildingName"
  | "popName"
  | "apartmentNumber"
  | "productName"
  | "productMbps"
  | "paymentFrequency"
  | "subscriptionStatus"
  | "tispDueDate"
  | "packagePrice";

const TYPE_COLORS: Record<string, string> = {
  C2B: "brand",
  B2B: "blue",
};

const expandedRowMotion = {
  animation: "customer-row-focus 0.3s ease-out",
  "@keyframes customer-row-focus": {
    from: { backgroundColor: "var(--chakra-colors-white)" },
    to: { backgroundColor: "var(--chakra-colors-brand-100)" },
  },
} as const;

const expandPanelRowMotion = {
  animation: "customer-expand-row-in 0.35s ease-out",
  "@keyframes customer-expand-row-in": {
    from: { opacity: 0, transform: "translateY(-8px)" },
    to: { opacity: 1, transform: "translateY(0)" },
  },
} as const;

export function CustomersListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [addChoiceOpen, setAddChoiceOpen] = useState(false);
  const canMutate = canMutateCustomers(user);
  const partnerView = isPartner(user);
  const dstvPartner = isDstvPartner(user);
  const canExportCustomers = hasPermission(user, "customers.export") && !partnerView;
  const isMobile = useMobileViewport();
  const allowPermanentDelete = canDeleteCustomer(user);
  const hidePrices = hidePricing(user);
  const hideFinancials = !canSeeCustomerFinancials(user);
  const allowViewDstvSerial = canViewDstvSerial(user);
  const seededCustomers = useMemo(
    () =>
      seedListState<Customer>(
        defaultCustomersCacheKey(
          searchParams.get("status"),
          parseShowCancelledParam(searchParams.get("showCancelled"))
        )
      ),
    // Seed once from URL status on mount — intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount seed only
    []
  );
  const [customers, setCustomers] = useState<Customer[]>(() => seededCustomers.rows);
  const [pagination, setPagination] = useState<ListPagination>(() => {
    const p = seededCustomers.pagination as ListPagination | null;
    return (
      p || {
        page: 1,
        limit: PAGE_SIZE,
        total: 0,
        pages: 1,
      }
    );
  });
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [pops, setPops] = useState<Pop[]>([]);
  const [categories, setCategories] = useState<PackageCategory[]>([]);
  const [lookupsLoading, setLookupsLoading] = useState(true);
  const [loading, setLoading] = useState(() => !seededCustomers.hasCache);
  const [loadingMore, setLoadingMore] = useState(false);
  const customersRef = useRef(customers);
  customersRef.current = customers;
  const [error, setError] = useState("");
  const { query: searchQuery, commit: commitSearch } = useSearchQuery(
    () => (searchParams.get("q") || "").trim()
  );
  const pendingCustomerRef = useRef<number | null>(
    Number(searchParams.get("customer")) || null
  );
  const loadRequestRef = useRef(0);
  const [buildingId, setBuildingId] = useState("");
  const [popId, setPopId] = useState("");
  const [statusFilters, setStatusFilters] = useState<SubscriptionStatusLabel[]>(() =>
    parseStatusFilterParam(searchParams.get("status"))
  );
  const [showCancelled, setShowCancelled] = useState(() =>
    parseShowCancelledParam(searchParams.get("showCancelled"))
  );
  const [importEvents, setImportEvents] = useState<CustomerImportEvent[]>([]);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [customerType, setCustomerType] = useState("");
  const [premiseType, setPremiseType] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<number | null>(null);
  const applySearch = (next: string) => {
    if (!commitSearch(next)) return;
    setPage(1);
    setExpanded(null);
  };
  // Highlight the row on the click, then mount the heavy panel after paint.
  const [mountedPanelId, setMountedPanelId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [actionCustomer, setActionCustomer] = useState<Customer | null>(null);
  const [reminderCustomer, setReminderCustomer] = useState<Customer | null>(null);
  const [actionType, setActionType] = useState<CustomerAction | null>(null);
  const [actionProductId, setActionProductId] = useState("");
  const [newApartment, setNewApartment] = useState("");
  const [switchIpAddress, setSwitchIpAddress] = useState("");
  const [switchInstallationDate, setSwitchInstallationDate] = useState(defaultInstallationDate);
  const [switchInstallationTime, setSwitchInstallationTime] = useState(DEFAULT_INSTALLATION_TIME);
  const [switchAssignmentMode, setSwitchAssignmentMode] = useState<"auto" | "manual">("auto");
  const [switchTechnicianId, setSwitchTechnicianId] = useState<number | null>(null);
  const [cancelNotes, setCancelNotes] = useState("");
  const [reinstateCreateInvoice, setReinstateCreateInvoice] = useState(false);
  const [pauseStartDate, setPauseStartDate] = useState(todayDateInputValue());
  const [pauseDays, setPauseDays] = useState("");
  const [pauseReason, setPauseReason] = useState("");
  const [pauseMode, setPauseMode] = useState<"away" | "indefinite">("away");
  const [actionPackages, setActionPackages] = useState<Product[]>([]);
  const [apartmentHistory, setApartmentHistory] = useState<ApartmentHistoryEntry[]>([]);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionDataLoading, setActionDataLoading] = useState(false);
  const [upgradeQuote, setUpgradeQuote] = useState<UpgradeQuote | null>(null);
  const [upgradeQuoteLoading, setUpgradeQuoteLoading] = useState(false);
  const upgradeQuoteRequestRef = useRef(0);
  const [pendingUpgrade, setPendingUpgrade] = useState<PendingUpgrade | null>(null);
  const [cancellingPendingUpgrade, setCancellingPendingUpgrade] = useState(false);
  const [upgradePaymentMethod, setUpgradePaymentMethod] =
    useState<UpgradePaymentMethod | "">("");
  const [actionPaymentFrequency, setActionPaymentFrequency] =
    useState<Customer["paymentFrequency"]>("monthly");
  const [actionCustomPeriodDays, setActionCustomPeriodDays] = useState("");
  const [billingPreviewProduct, setBillingPreviewProduct] = useState<Product | null>(null);
  const [panelRefreshKey, setPanelRefreshKey] = useState(0);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false);
  const [bulkCancelStep, setBulkCancelStep] = useState<1 | 2>(1);
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);
  const [createOnTispCustomers, setCreateOnTispCustomers] = useState<Customer[]>([]);
  const [createOnTispDueDate, setCreateOnTispDueDate] = useState(TISP_STANDARD_DUE_DATE);
  const [createOnTispLoading, setCreateOnTispLoading] = useState(false);
  const [createOnMediaServerCustomers, setCreateOnMediaServerCustomers] = useState<
    Customer[]
  >([]);
  const [createOnMediaServerPackageId, setCreateOnMediaServerPackageId] = useState("");
  const [createOnMediaServerLoading, setCreateOnMediaServerLoading] = useState(false);
  const [editCustomer, setEditCustomer] = useState<Customer | null>(null);
  const [convertCustomer, setConvertCustomer] = useState<Customer | null>(null);
  const { sorts, toggleSort, sortQuery } = useTableSort<CustomerSortKey>({
    sortBy: "customerName",
    sortDir: "asc",
  });

  const loadCustomersRef = useRef<
    (opts?: boolean | { refresh?: boolean; silent?: boolean }) => Promise<void>
  >(async () => {});
  const loadAbortRef = useRef<AbortController | null>(null);

  useVisibilityRefresh(() => {
    void loadCustomersRef.current({ silent: true });
  });

  useEffect(() => {
    let cancelled = false;
    const hasLookups = buildings.length > 0 && categories.length > 0;
    if (!hasLookups) setLookupsLoading(true);
    // Load each lookup independently so one failure cannot blank the others.
    void Promise.allSettled([
      getCachedBuildings({ force: true }).then((b) => {
        if (!cancelled) setBuildings(b.buildings || []);
      }),
      getCachedPackageCatalog({ force: true }).then((c) => {
        if (!cancelled) setCategories(c.categories || []);
      }),
      getCachedPops({ force: true }).then((p) => {
        if (!cancelled) setPops(p.pops || []);
      }),
    ]).finally(() => {
      if (!cancelled) setLookupsLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount lookups
  }, []);

  const buildingFilterOptions = useMemo(() => {
    const scoped = popId
      ? buildings.filter((b) => String(b.popId) === popId)
      : buildings;
    return [
      { value: "", label: "All buildings" },
      ...scoped.map((b) => ({
        value: String(b.id),
        label: b.name,
        description: dstvPartner
          ? b.popName || undefined
          : `${b.ipSetup} · C2B ${b.c2bCode}`,
        keywords: dstvPartner
          ? `${b.popName || ""} ${b.name}`
          : `${b.c2bCode} ${b.b2bCode}`,
      })),
    ];
  }, [buildings, popId, dstvPartner]);

  const popFilterOptions = useMemo(
    () => [
      { value: "", label: "All POPs" },
      ...pops.map((p) => ({
        value: String(p.id),
        label: p.name,
      })),
    ],
    [pops]
  );

  const loadCustomers = useCallback(
    async (refreshOrOpts: boolean | { refresh?: boolean; silent?: boolean } = false) => {
      const refresh =
        typeof refreshOrOpts === "boolean"
          ? refreshOrOpts
          : Boolean(refreshOrOpts.refresh);
      const silent =
        typeof refreshOrOpts === "object" && Boolean(refreshOrOpts.silent);

      const buildParams = () => {
        const params: Record<string, string> = {
          page: String(page),
          limit: String(PAGE_SIZE),
        };
        const query = searchQuery.trim();
        if (query.length >= 2) params.search = query;
        if (buildingId) params.buildingId = buildingId;
        if (popId) params.popId = popId;
        if (statusFilters.length) {
          params.subscriptionStatus = serializeStatusFilter(statusFilters);
        }
        if (!listIncludesCancelled(showCancelled, statusFilters)) {
          params.status = "active";
        }
        if (categoryId) params.categoryId = categoryId;
        if (customerType && !dstvPartner) params.customerType = customerType;
        if (premiseType) params.premiseType = premiseType;
        params.sortBy = sortQuery.sortBy;
        params.sortDir = sortQuery.sortDir;
        if (refresh) params.refresh = "true";
        return { params, query };
      };

      // Background realtime refresh must not toggle the page spinner or cancel
      // an in-flight initial load (that left the UI stuck on skeleton).
      if (silent) {
        try {
          const { params } = buildParams();
          const res = await api.listCustomers(params);
          if (!Array.isArray(res?.data)) return;
          const nextRows = mergeInfinitePage(
            customersRef.current,
            res.data,
            page,
            isMobile && page > 1,
            (c) => c.id
          );
          setCustomers(nextRows);
          setPagination(res.pagination);
          storeListState(customersListCacheKey(params), nextRows, res.pagination);
        } catch {
          /* keep current rows */
        }
        return;
      }

      const requestId = ++loadRequestRef.current;
      const controller = new AbortController();
      loadAbortRef.current?.abort();
      loadAbortRef.current = controller;

      const append = isMobile && page > 1 && !refresh;
      beginListLoad({
        hasRows: customersRef.current.length > 0 && !refresh,
        append,
        silent: false,
        setLoading,
        setLoadingMore,
      });
      setError("");
      try {
        const { params, query } = buildParams();
        const res = await api.listCustomers(params, { signal: controller.signal });
        if (requestId !== loadRequestRef.current || controller.signal.aborted) return;
        if (!Array.isArray(res?.data)) {
          setError("Customer list returned an unexpected response");
          return;
        }
        const nextRows = mergeInfinitePage(
          customersRef.current,
          res.data,
          page,
          isMobile && !refresh,
          (c) => c.id
        );
        setCustomers(nextRows);
        setPagination(res.pagination);
        if (!append) {
          storeListState(customersListCacheKey(params), nextRows, res.pagination);
          setSelectedIds(new Set());
          const pendingId = pendingCustomerRef.current;
          if (pendingId && nextRows.some((row) => row.id === pendingId)) {
            pendingCustomerRef.current = null;
            setExpanded(pendingId);
          }
        }

        // After search: show DB rows immediately, then patch with live TISP status/due date.
        if (query.length >= 2 && res.data.length > 0) {
          const activeIds = res.data
            .filter((c) => c.status === "active")
            .map((c) => c.id)
            .slice(0, 10);
          if (activeIds.length > 0) {
            void api
              .refreshCustomersBatch(activeIds, { force: true })
              .then((batch) => {
                if (requestId !== loadRequestRef.current) return;
                if (!batch.customers?.length) return;
                const byId = new Map(batch.customers.map((c) => [c.id, c]));
                setCustomers((prev) =>
                  prev.map((c) => {
                    const next = byId.get(c.id);
                    return next ? { ...c, ...next } : c;
                  })
                );
              })
              .catch(() => {
                /* keep DB snapshot — expand/refresh still available */
              });
          }
        }
      } catch (e) {
        if (requestId !== loadRequestRef.current || controller.signal.aborted) return;
        const message = e instanceof Error ? e.message : "Failed to load customers";
        // Aborted/cancelled loads should not blank the page or toast.
        if (
          e instanceof ApiError &&
          (e.status === 499 || /cancelled/i.test(e.message))
        ) {
          return;
        }
        setError(message);
        if (!isConnectivityError(e)) {
          toaster.create({ title: message, type: "error" });
        }
      } finally {
        if (requestId === loadRequestRef.current) {
          endListLoad({ setLoading, setLoadingMore });
        }
      }
    },
    [searchQuery, buildingId, popId, statusFilters, showCancelled, categoryId, customerType, premiseType, page, sortQuery.sortBy, sortQuery.sortDir, isMobile, dstvPartner]
  );

  loadCustomersRef.current = loadCustomers;

  function handleSort(
    column: CustomerSortKey,
    defaultDir: "asc" | "desc" = "asc",
    additive = false
  ) {
    toggleSort(column, defaultDir, additive);
    setPage(1);
    setExpanded(null);
    setSelectedIds(new Set());
  }

  const pageCustomerIds = useMemo(
    () => customers.map((customer) => customer.id),
    [customers]
  );

  const selectedCustomers = useMemo(
    () => customers.filter((customer) => selectedIds.has(customer.id)),
    [customers, selectedIds]
  );

  const activeSelectedIds = useMemo(
    () =>
      selectedCustomers
        .filter((customer) => customer.status === "active")
        .map((customer) => customer.id),
    [selectedCustomers]
  );

  const tispCreateSelectedCustomers = useMemo(
    () => selectedCustomers.filter((customer) => canCreateCustomerOnTisp(customer)),
    [selectedCustomers]
  );

  const mediaServerCreateSelectedCustomers = useMemo(
    () =>
      selectedCustomers.filter((customer) =>
        canCreateCustomerOnMediaServer(customer)
      ),
    [selectedCustomers]
  );

  const visibleCategories = useMemo(() => {
    if (!dstvPartner) return categories;
    // Strict DSTV catalog only — name/code must be DSTV (drops Internet Only / Apartonet-only).
    return categories.filter((c) => {
      const name = String(c.name || "");
      const code = String(c.code || "");
      return (
        Boolean(c.isDstvOnly) ||
        /dstv/i.test(name) ||
        /dstv/i.test(code)
      );
    });
  }, [categories, dstvPartner]);

  // DSTV partners do not use premise / C2B-B2B / cancelled toggles.
  useEffect(() => {
    if (!dstvPartner) return;
    setCustomerType("");
    setPremiseType("");
    setShowCancelled(false);
    setStatusFilters((prev) => prev.filter((status) => status !== "Cancelled"));
  }, [dstvPartner]);

  useEffect(() => {
    if (!dstvPartner || !categoryId) return;
    if (!visibleCategories.some((c) => String(c.id) === categoryId)) {
      setCategoryId("");
    }
  }, [dstvPartner, categoryId, visibleCategories]);

  const bulkCancelFormValid = bulkNotes.trim().length > 0;

  const allPageSelected =
    pageCustomerIds.length > 0 &&
    pageCustomerIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageCustomerIds.some((id) => selectedIds.has(id));
  const tableColumnCount = partnerView
    ? dstvPartner
      ? 7
      : 7
    : canMutate
      ? selectionMode
        ? 10
        : 9
      : 9;
  /** Partner data columns share width evenly (Account #, POP, Building, Package, [IUC], Status). */
  const partnerDataColW = dstvPartner ? "16%" : "17%";
  const partnerEqualHeaderProps = {
    ...dataTableEqualDataColumnHeaderProps,
    w: partnerDataColW,
  };
  const partnerEqualCellProps = {
    ...dataTableEqualDataCellProps,
    w: partnerDataColW,
  };
  const partnerAccountCellProps = {
    ...dataTableWrapCellProps,
    w: partnerDataColW,
  };
  const customerSkeletonKinds: DataTableSkeletonColumnKind[] = partnerView
    ? ([
        "leading",
        ...(dstvPartner ? [] : (["type"] as const)),
        "customer",
        "data",
        "data",
        "data",
        ...(dstvPartner ? (["code"] as const) : []),
        "data",
      ] as DataTableSkeletonColumnKind[])
    : [
        ...(canMutate && selectionMode
          ? (["leading", "leading"] as const)
          : (["leading"] as const)),
        "type",
        "customer",
        "code",
        "code",
        "data",
        "data",
        "data",
        "data",
      ];

  function toggleSelected(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectionMode() {
    setSelectionMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
      }
      return !prev;
    });
  }

  function selectAllOnPage() {
    setSelectedIds(new Set(pageCustomerIds));
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  function openBulkCancelDialog() {
    setBulkCancelStep(1);
    setBulkCancelOpen(true);
  }

  function closeBulkCancelDialog() {
    if (bulkLoading) return;
    setBulkCancelOpen(false);
    setBulkCancelStep(1);
    setBulkNotes("");
  }

  function buildCancelPayload(reason: string): CancelCustomerPayload {
    return {
      reason: reason.trim(),
      notes: reason.trim(),
    };
  }

  function buildBulkCancelPayload(): CancelCustomerPayload {
    return {
      reason: bulkNotes.trim(),
      notes: bulkNotes.trim(),
    };
  }

  async function submitBulkCancel() {
    if (!activeSelectedIds.length || !bulkCancelFormValid) return;
    setBulkLoading(true);
    try {
      const res = await api.bulkCancelCustomers(
        activeSelectedIds,
        buildBulkCancelPayload()
      );
      const pickupFailed = res.results.filter((row) => row.ok && row.pickup && row.pickup.ok === false).length;
      toaster.create({
        title: `Cancelled ${res.succeeded} of ${res.total} subscription(s)`,
        description:
          res.failed > 0
            ? `${res.failed} could not be cancelled — see console for details`
            : pickupFailed > 0
              ? `${pickupFailed} collection reminder${pickupFailed === 1 ? "" : "s"} could not be created`
              : "Zoho, TISP, and IPTV media-server access are updating. Equipment collection is reminded one month from today.",
        type: res.failed > 0 || pickupFailed > 0 ? "warning" : "success",
      });
      if (res.failed > 0) {
        console.table(res.results.filter((row) => !row.ok));
      }
      setBulkCancelOpen(false);
      setBulkCancelStep(1);
      setBulkNotes("");
      clearSelection();
      setExpanded(null);
      const cancelledIds = new Set(
        res.results.filter((row) => row.ok).map((row) => row.id)
      );
      if (cancelledIds.size) {
        setCustomers((prev) => {
          const patched = prev.map((c) =>
            cancelledIds.has(c.id)
              ? { ...c, status: "cancelled" as const, subscriptionStatus: "Cancelled" }
              : c
          );
          if (!listIncludesCancelled(showCancelled, statusFilters)) {
            return patched.filter((c) => !cancelledIds.has(c.id));
          }
          return patched;
        });
        setPagination((prev) => {
          if (!prev) return prev;
          if (!listIncludesCancelled(showCancelled, statusFilters)) {
            return {
              ...prev,
              total: Math.max(0, Number(prev.total || 0) - cancelledIds.size),
            };
          }
          return prev;
        });
      }
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Bulk cancel failed",
        type: "error",
      });
    } finally {
      setBulkLoading(false);
    }
  }

  function openBulkCreateOnTisp() {
    if (!tispCreateSelectedCustomers.length) return;
    setCreateOnTispDueDate(TISP_STANDARD_DUE_DATE);
    setCreateOnTispCustomers(tispCreateSelectedCustomers);
  }

  function closeCreateOnTispDialog() {
    if (createOnTispLoading) return;
    setCreateOnTispCustomers([]);
    setCreateOnTispDueDate(TISP_STANDARD_DUE_DATE);
  }

  function openBulkCreateOnMediaServer() {
    if (!mediaServerCreateSelectedCustomers.length) return;
    setCreateOnMediaServerPackageId("");
    setCreateOnMediaServerCustomers(mediaServerCreateSelectedCustomers);
  }

  function closeCreateOnMediaServerDialog() {
    if (createOnMediaServerLoading) return;
    setCreateOnMediaServerCustomers([]);
    setCreateOnMediaServerPackageId("");
  }

  function patchCustomersAfterMediaServerCreate(
    updated: Array<{ id: number; customer?: Customer; iptvUserId?: string | null }>
  ) {
    const byId = new Map(updated.map((row) => [row.id, row]));
    setCustomers((prev) =>
      prev.map((c) => {
        const row = byId.get(c.id);
        if (!row) return c;
        if (row.customer) return { ...c, ...row.customer };
        return {
          ...c,
          iptvUserId: row.iptvUserId ?? c.iptvUserId,
        };
      })
    );
    setPanelRefreshKey((key) => key + 1);
  }

  async function submitCreateOnMediaServer() {
    if (
      !createOnMediaServerCustomers.length ||
      !createOnMediaServerPackageId.trim()
    ) {
      return;
    }
    setCreateOnMediaServerLoading(true);
    try {
      if (createOnMediaServerCustomers.length === 1) {
        const target = createOnMediaServerCustomers[0];
        const res = await api.createCustomerOnMediaServer(target.id, {
          packageId: createOnMediaServerPackageId.trim(),
        });
        toaster.create({
          title: res.created
            ? "Created on media server"
            : res.reusedExistingUser
              ? "Linked existing media-server account"
              : "Updated on media server",
          description: res.customer?.customerNumber || target.customerNumber,
          type: "success",
        });
        patchCustomersAfterMediaServerCreate([
          {
            id: target.id,
            customer: res.customer,
            iptvUserId: res.iptvUserId,
          },
        ]);
      } else {
        const res = await api.bulkCreateCustomersOnMediaServer(
          createOnMediaServerCustomers.map((c) => c.id),
          { packageId: createOnMediaServerPackageId.trim() }
        );
        toaster.create({
          title: `Created ${res.succeeded} of ${res.total} on media server`,
          description:
            res.failed > 0
              ? `${res.failed} failed — see console for details`
              : res.reused
                ? `${res.created} created · ${res.reused} already existed`
                : undefined,
          type: res.failed > 0 ? "warning" : "success",
        });
        if (res.failed > 0) {
          const failed = res.results.filter((row) => !row.ok);
          console.table(failed);
          const firstError = failed[0]?.error;
          if (firstError) {
            toaster.create({
              title: "Media server create failed for some customers",
              description: firstError,
              type: "error",
              duration: 10000,
            });
          }
        }
        patchCustomersAfterMediaServerCreate(
          res.results
            .filter((row) => row.ok)
            .map((row) => ({
              id: row.id,
              iptvUserId: row.iptvUserId || null,
            }))
        );
        clearSelection();
      }
      setCreateOnMediaServerCustomers([]);
      setCreateOnMediaServerPackageId("");
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Media server create failed",
        type: "error",
        duration: 10000,
      });
    } finally {
      setCreateOnMediaServerLoading(false);
    }
  }

  function patchCustomersAfterTispCreate(
    updated: Array<{ id: number; customer?: Customer; dueDate?: string }>
  ) {
    const byId = new Map(updated.map((row) => [row.id, row]));
    setCustomers((prev) =>
      prev.map((c) => {
        const row = byId.get(c.id);
        if (!row) return c;
        if (row.customer) return { ...c, ...row.customer };
        return {
          ...c,
          tispDueDate: row.dueDate || createOnTispDueDate,
          tispSyncStatus: "synced" as const,
          tispSyncError: null,
        };
      })
    );
    setPanelRefreshKey((key) => key + 1);
  }

  async function submitCreateOnTisp() {
    if (!createOnTispCustomers.length || !createOnTispDueDate.trim()) return;
    setCreateOnTispLoading(true);
    try {
      if (createOnTispCustomers.length === 1) {
        const target = createOnTispCustomers[0];
        const res = await api.createCustomerOnTisp(target.id, createOnTispDueDate.trim());
        toaster.create({
          title: res.created ? "Created on TISP" : "Updated on TISP",
          description: res.dueDate
            ? `${res.customer?.customerNumber || target.customerNumber} · due ${res.dueDate}`
            : undefined,
          type: "success",
        });
        patchCustomersAfterTispCreate([
          { id: target.id, customer: res.customer, dueDate: res.dueDate },
        ]);
      } else {
        const res = await api.bulkCreateCustomersOnTisp(
          createOnTispCustomers.map((c) => c.id),
          createOnTispDueDate.trim()
        );
        toaster.create({
          title: `Created ${res.succeeded} of ${res.total} on TISP`,
          description:
            res.failed > 0
              ? `${res.failed} failed — check the toast details or retry those rows`
              : res.updated
                ? `${res.created} created · ${res.updated} already on TISP were updated`
                : undefined,
          type: res.failed > 0 ? "warning" : "success",
        });
        if (res.failed > 0) {
          const failed = res.results.filter((row) => !row.ok);
          console.table(failed);
          const firstError = failed[0]?.error;
          if (firstError) {
            toaster.create({
              title: "TISP create failed for some customers",
              description: firstError,
              type: "error",
              duration: 10000,
            });
          }
        }
        patchCustomersAfterTispCreate(
          res.results
            .filter((row) => row.ok)
            .map((row) => ({ id: row.id, dueDate: row.dueDate || res.dueDate }))
        );
        clearSelection();
      }
      setCreateOnTispCustomers([]);
      setCreateOnTispDueDate(TISP_STANDARD_DUE_DATE);
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "TISP create failed",
        type: "error",
        duration: 10000,
      });
    } finally {
      setCreateOnTispLoading(false);
    }
  }

  useEffect(() => {
    const urlStatuses = parseStatusFilterParam(searchParams.get("status"));
    setStatusFilters((prev) => (statusFiltersEqual(prev, urlStatuses) ? prev : urlStatuses));
    const urlShowCancelled = parseShowCancelledParam(searchParams.get("showCancelled"));
    setShowCancelled((prev) => (prev === urlShowCancelled ? prev : urlShowCancelled));
  }, [searchParams]);

  function applyStatusFilters(next: SubscriptionStatusLabel[]) {
    setStatusFilters(next);
    setPage(1);
    setExpanded(null);
    const nextParams = new URLSearchParams(searchParams);
    if (next.length) {
      nextParams.set("status", serializeStatusFilter(next));
    } else {
      nextParams.delete("status");
    }
    setSearchParams(nextParams, { replace: true });
  }

  function applyShowCancelled(next: boolean) {
    setShowCancelled(next);
    setPage(1);
    setExpanded(null);
    const nextParams = new URLSearchParams(searchParams);
    if (next) {
      nextParams.set("showCancelled", "1");
    } else {
      nextParams.delete("showCancelled");
    }
    setSearchParams(nextParams, { replace: true });
  }

  useEffect(() => {
    void loadCustomers();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadCustomers]);

  useEffect(() => {
    if (expanded == null) {
      setMountedPanelId(null);
      return;
    }
    const id = expanded;
    const handle = window.requestAnimationFrame(() => {
      startTransition(() => setMountedPanelId(id));
    });
    return () => window.cancelAnimationFrame(handle);
  }, [expanded]);

  function toggleRow(id: number) {
    setExpanded((prev) => {
      const next = prev === id ? null : id;
      if (next !== null) {
        window.requestAnimationFrame(() => {
          document
            .getElementById(`customer-expand-${next}`)
            ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
      return next;
    });
  }

  async function handleDownloadTemplate() {
    setDownloading(true);
    try {
      await api.downloadCustomerImportTemplate();
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Download failed",
        type: "error",
      });
    } finally {
      setDownloading(false);
    }
  }

  async function handleExport(
    scope: ExportScope,
    format: ExportFormat,
    options?: ExportOptions
  ) {
    setExporting(true);
    try {
      const params: Record<string, string> = {
        sortBy: options?.sortBy || sortQuery.sortBy,
        sortDir: options?.sortBy ? options.sortDir || "asc" : sortQuery.sortDir,
        scope,
      };
      if (scope === "view") {
        params.page = String(page);
        params.limit = String(PAGE_SIZE);
      }
      if (searchQuery.trim().length >= 2) {
        params.search = searchQuery.trim();
      }
      if (buildingId) params.buildingId = buildingId;
      if (popId) params.popId = popId;
      if (statusFilters.length) {
        params.subscriptionStatus = serializeStatusFilter(statusFilters);
      }
      if (!listIncludesCancelled(showCancelled, statusFilters)) {
        params.status = "active";
      }
      if (categoryId) params.categoryId = categoryId;
      if (customerType && !dstvPartner) params.customerType = customerType;
      if (premiseType) params.premiseType = premiseType;
      if (options?.columns && options.columns !== "all") {
        params.columns = options.columns.join(",");
      }
      const filterTags: string[] = [];
      const pop = pops.find((p) => String(p.id) === popId);
      if (pop) filterTags.push(pop.name);
      const bldg = buildings.find((b) => String(b.id) === buildingId);
      if (bldg) filterTags.push(bldg.name);
      if (statusFilters.length) filterTags.push(...statusFilters);
      if (showCancelled) filterTags.push("Show cancelled");
      const cat = categories.find((c) => String(c.id) === categoryId);
      if (cat) filterTags.push(cat.name);
      if (customerType && !dstvPartner) filterTags.push(customerType);
      if (premiseType) filterTags.push(premiseType === "shop" ? "Shops" : "Apartments");
      if (searchQuery.trim().length >= 2) filterTags.push(searchQuery.trim());
      await api.exportCustomers(params, format, filterTags);
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Export failed",
        type: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  async function handleImport(file: File) {
    setImporting(true);
    setImportEvents([]);
    setImportDialogOpen(true);
    try {
      await api.importCustomersStream(file, (event) => {
        setImportEvents((prev) => [...prev, event]);
      });
      setExpanded(null);
      loadCustomers(true);
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Import failed",
        type: "error",
      });
      setImportDialogOpen(false);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function loadActionPackages(
    customer: Customer,
    type: CustomerAction,
    paymentFrequency: Customer["paymentFrequency"],
    customPeriodDays = ""
  ) {
    const freq = paymentFrequency === "custom" ? "monthly" : paymentFrequency;
    const res = await api.listProducts({
      buildingId: String(customer.buildingId),
      paymentFrequency: freq,
      activeOnly: "true",
      unpaginated: "true",
      premiseType: customer.premiseType === "shop" ? "shop" : "apartment",
    });

    const baselinePrice = resolveActionBaselinePrice(
      customer,
      res.products,
      paymentFrequency,
      customPeriodDays
    );

    return res.products
      .filter((p) => {
        if (p.id === customer.productId) return false;
        const price = productPriceAtFrequency(p, paymentFrequency, customPeriodDays);
        if (type === "upgrade") return price > baselinePrice;
        if (type === "downgrade") return price < baselinePrice;
        return false;
      })
      .sort((a, b) => {
        const priceDiff =
          productPriceAtFrequency(a, paymentFrequency, customPeriodDays) -
          productPriceAtFrequency(b, paymentFrequency, customPeriodDays);
        if (priceDiff !== 0) return priceDiff;
        const planDiff = (a.planSortOrder ?? 0) - (b.planSortOrder ?? 0);
        if (planDiff !== 0) return planDiff;
        if (a.mbps !== b.mbps) return a.mbps - b.mbps;
        return Number(a.hasDstv) - Number(b.hasDstv);
      });
  }

  function productPriceAtFrequency(
    product: Product,
    frequency: Customer["paymentFrequency"],
    customPeriodDays: string
  ) {
    if (frequency === "custom") {
      const days = Number(customPeriodDays);
      if (days >= 1) {
        return Math.round((Number(product.monthlyPrice) * days) / 30);
      }
    }
    return Math.round(Number(product.price) || 0);
  }

  function resolveActionBaselinePrice(
    customer: Customer,
    productsAtFreq: Product[],
    frequency: Customer["paymentFrequency"],
    customPeriodDays: string
  ) {
    const sameFrequency = frequency === customer.paymentFrequency;
    const sameCustomPeriod =
      frequency === "custom" &&
      customer.paymentFrequency === "custom" &&
      Number(customPeriodDays) === Number(customer.customPeriodDays ?? 0);

    if (sameFrequency && frequency !== "custom") {
      return Math.round(Number(customer.packagePrice) || 0);
    }
    if (sameCustomPeriod) {
      return Math.round(Number(customer.packagePrice) || 0);
    }

    if (frequency === "custom" && customer.paymentFrequency === "custom") {
      const days = Number(customPeriodDays);
      const currentDays = Number(customer.customPeriodDays) || 30;
      if (days >= 1 && currentDays >= 1) {
        return Math.round((Number(customer.packagePrice) * days) / currentDays);
      }
    }

    const twin =
      productsAtFreq.find(
        (p) =>
          ((customer.planId != null && p.planId === customer.planId) ||
            (!!customer.planName && p.planName === customer.planName)) &&
          Boolean(p.hasDstv) === Boolean(customer.hasDstv)
      ) ??
      productsAtFreq.find(
        (p) =>
          (customer.planId != null && p.planId === customer.planId) ||
          (!!customer.planName && p.planName === customer.planName)
      ) ??
      productsAtFreq.find(
        (p) =>
          p.mbps === customer.productMbps &&
          Boolean(p.hasDstv) === Boolean(customer.hasDstv)
      );

    if (twin) {
      return productPriceAtFrequency(twin, frequency, customPeriodDays);
    }

    return Math.round(Number(customer.packagePrice) || 0);
  }

  function openAction(customer: Customer, type: CustomerAction) {
    if (type === "createReminder") {
      setReminderCustomer(customer);
      return;
    }
    if (type === "deletePermanent") {
      if (!allowPermanentDelete || customer.status !== "cancelled") return;
    }
    if (!canMutate && type !== "history" && type !== "deletePermanent") return;
    if (type === "edit") {
      setEditCustomer(customer);
      return;
    }
    if (type === "convertType") {
      setConvertCustomer(customer);
      return;
    }
    if (type === "createOnTisp") {
      if (!canCreateCustomerOnTisp(customer)) return;
      setCreateOnTispDueDate(TISP_STANDARD_DUE_DATE);
      setCreateOnTispCustomers([customer]);
      return;
    }

    if (type === "pause" && displayCustomerStatus(customer) !== "Active") {
      toaster.create({
        title: "Cannot pause service",
        description: "The customer must have an active subscription",
        type: "error",
      });
      return;
    }
    if (type === "resume" && !canResumeCustomer(customer)) {
      toaster.create({
        title: "Cannot resume service",
        description: "The customer must be paused",
        type: "error",
      });
      return;
    }
    if (type === "restart" && !canRestartCustomer(customer)) {
      toaster.create({
        title: "Cannot restart service",
        description: "The customer must be paused indefinitely",
        type: "error",
      });
      return;
    }
    if (type === "reinstate" && customer.status !== "cancelled") return;

    setActionCustomer(customer);
    setActionType(type);
    setActionProductId("");
    setNewApartment("");
    setSwitchIpAddress("");
    setSwitchInstallationDate(defaultInstallationDate());
    setSwitchInstallationTime(DEFAULT_INSTALLATION_TIME);
    setSwitchAssignmentMode("auto");
    setSwitchTechnicianId(null);
    setCancelNotes("");
    setReinstateCreateInvoice(false);
    const pauseStart = todayDateInputValue();
    setPauseStartDate(pauseStart);
    setPauseDays("");
    setPauseReason("");
    setPauseMode(resolvePauseBalance(customer).exhausted ? "indefinite" : "away");
    setActionPackages([]);
    setApartmentHistory([]);
    setUpgradeQuote(null);
    setPendingUpgrade(null);
    setUpgradePaymentMethod("");
    setBillingPreviewProduct(null);
    setActionPaymentFrequency(customer.paymentFrequency);
    setActionCustomPeriodDays(
      customer.customPeriodDays != null ? String(customer.customPeriodDays) : ""
    );
    setActionDataLoading(
      type === "history" ||
        type === "upgrade" ||
        type === "downgrade" ||
        type === "changePaymentFrequency"
    );

    void (async () => {
      try {
        if (type === "upgrade" || type === "downgrade") {
          setActionPackages(
            await loadActionPackages(
              customer,
              type,
              customer.paymentFrequency,
              customer.customPeriodDays != null
                ? String(customer.customPeriodDays)
                : ""
            )
          );
        }

        if (type === "changePaymentFrequency") {
          await loadBillingPreviewProduct(
            customer,
            customer.paymentFrequency,
            customer.customPeriodDays != null ? String(customer.customPeriodDays) : ""
          );
        }

        if (type === "upgrade" && customer.upgradePaymentStatus === "payment_pending") {
          const res = await api.getCustomer(customer.id);
          setPendingUpgrade(res.pendingUpgrade ?? null);
          if (res.customer) {
            setActionCustomer(res.customer);
          }
        }

        if (type === "history") {
          const res = await api.getApartmentHistory(
            customer.buildingId,
            customer.apartmentNumber
          );
          setApartmentHistory(res.history);
        }
      } catch (e) {
        toaster.create({
          title: "Failed to load action details",
          description: e instanceof Error ? e.message : "Please try again",
          type: "error",
        });
      } finally {
        setActionDataLoading(false);
      }
    })();
  }

  function closeAction() {
    setActionCustomer(null);
    setActionType(null);
    setUpgradeQuote(null);
    setPendingUpgrade(null);
    setUpgradePaymentMethod("");
    setActionPaymentFrequency("monthly");
    setActionCustomPeriodDays("");
    setBillingPreviewProduct(null);
  }

  async function handleCancelPendingUpgrade() {
    if (!actionCustomer) return;
    setCancellingPendingUpgrade(true);
    try {
      const res = await api.cancelPendingUpgrade(actionCustomer.id);
      setPendingUpgrade(null);
      setActionCustomer(res.customer);
      setCustomers((prev) =>
        prev.map((row) => (row.id === res.customer.id ? { ...row, ...res.customer } : row))
      );
      toaster.create({
        title: "Pending upgrade cancelled",
        type: "success",
      });
    } catch (e) {
      toaster.create({
        title: e instanceof Error ? e.message : "Could not cancel pending upgrade",
        type: "error",
      });
    } finally {
      setCancellingPendingUpgrade(false);
    }
  }

  async function loadBillingPreviewProduct(
    customer: Customer,
    frequency: Customer["paymentFrequency"],
    customPeriodDays: string
  ) {
    const unchanged =
      frequency === customer.paymentFrequency &&
      (frequency !== "custom" ||
        Number(customPeriodDays) === (customer.customPeriodDays ?? 0));
    if (unchanged) {
      setBillingPreviewProduct(null);
      return;
    }
    if (frequency === "custom" && (!customPeriodDays || Number(customPeriodDays) < 1)) {
      setBillingPreviewProduct(null);
      return;
    }
    const freq = frequency === "custom" ? "monthly" : frequency;
    setActionDataLoading(true);
    try {
      const res = await api.listProducts({
        buildingId: String(customer.buildingId),
        paymentFrequency: freq,
        activeOnly: "true",
        unpaginated: "true",
        premiseType: customer.premiseType === "shop" ? "shop" : "apartment",
      });
      const currentHasDstv = Boolean(customer.hasDstv);
      const match =
        res.products.find(
          (p) =>
            customer.planId != null &&
            p.planId === customer.planId &&
            Boolean(p.hasDstv) === currentHasDstv
        ) ??
        res.products.find(
          (p) =>
            !!customer.planName &&
            p.planName === customer.planName &&
            Boolean(p.hasDstv) === currentHasDstv
        ) ??
        res.products.find(
          (p) =>
            p.mbps === customer.productMbps &&
            Boolean(p.hasDstv) === currentHasDstv
        ) ??
        res.products.find(
          (p) => customer.planId != null && p.planId === customer.planId
        ) ??
        res.products.find((p) => p.mbps === customer.productMbps) ??
        null;
      setBillingPreviewProduct(match);
    } catch {
      setBillingPreviewProduct(null);
    } finally {
      setActionDataLoading(false);
    }
  }

  function billingOptions() {
    return {
      paymentFrequency: actionPaymentFrequency,
      customPeriodDays:
        actionPaymentFrequency === "custom"
          ? Number(actionCustomPeriodDays) || null
          : null,
    };
  }

  async function loadPackageChangeQuote(
    customerId: number,
    productId: string,
    mode: "upgrade" | "downgrade" = "upgrade",
    billingOverride?: {
      paymentFrequency?: Customer["paymentFrequency"];
      customPeriodDays?: number | null;
    }
  ) {
    const billing = billingOverride ?? billingOptions();
    if (!productId) {
      setUpgradeQuote(null);
      setUpgradePaymentMethod("");
      return;
    }
    if (
      billing.paymentFrequency === "custom" &&
      (!billing.customPeriodDays || billing.customPeriodDays < 1)
    ) {
      setUpgradeQuote(null);
      setUpgradePaymentMethod("");
      return;
    }
    setUpgradeQuoteLoading(true);
    setUpgradeQuote(null);
    setPendingUpgrade(null);
    setUpgradePaymentMethod("");
    const requestId = ++upgradeQuoteRequestRef.current;
    try {
      const res =
        mode === "downgrade"
          ? await api.getDowngradeQuote(customerId, Number(productId), billing)
          : await api.getUpgradeQuote(customerId, Number(productId), billing);
      if (requestId !== upgradeQuoteRequestRef.current) return;
      setUpgradeQuote(res.quote);
      if (res.quote.paymentRequired && res.quote.recommendedPaymentMethod !== "none") {
        setUpgradePaymentMethod(res.quote.recommendedPaymentMethod);
      }
    } catch (e) {
      if (requestId !== upgradeQuoteRequestRef.current) return;
      toaster.create({
        title:
          mode === "downgrade"
            ? "Failed to calculate downgrade credit"
            : "Failed to calculate upgrade top-up",
        description: e instanceof Error ? e.message : "Please try again",
        type: "error",
      });
    } finally {
      if (requestId === upgradeQuoteRequestRef.current) {
        setUpgradeQuoteLoading(false);
      }
    }
  }

  async function handleActionPaymentFrequencyChange(
    frequency: Customer["paymentFrequency"]
  ) {
    setActionPaymentFrequency(frequency);
    setActionProductId("");
    setUpgradeQuote(null);
    setPendingUpgrade(null);
    setUpgradePaymentMethod("");
    if (!actionCustomer || !actionType) return;
    if (frequency !== "custom") {
      setActionCustomPeriodDays("");
    }
    if (actionType === "changePaymentFrequency") {
      void loadBillingPreviewProduct(
        actionCustomer,
        frequency,
        frequency === "custom" ? actionCustomPeriodDays : ""
      );
      return;
    }
    if (actionType === "upgrade" || actionType === "downgrade") {
      setActionDataLoading(true);
      try {
        setActionPackages(
          await loadActionPackages(
            actionCustomer,
            actionType,
            frequency,
            frequency === "custom" ? actionCustomPeriodDays : ""
          )
        );
      } catch (e) {
        toaster.create({
          title: "Failed to load packages",
          description: e instanceof Error ? e.message : "Please try again",
          type: "error",
        });
      } finally {
        setActionDataLoading(false);
      }
    }
  }

  function handleCustomPeriodDaysChange(value: string) {
    setActionCustomPeriodDays(value);
    if (actionType === "changePaymentFrequency" && actionCustomer) {
      void loadBillingPreviewProduct(actionCustomer, actionPaymentFrequency, value);
      return;
    }
    if (
      (actionType === "upgrade" || actionType === "downgrade") &&
      actionCustomer &&
      actionPaymentFrequency === "custom"
    ) {
      setActionProductId("");
      setUpgradeQuote(null);
      setUpgradePaymentMethod("");
      if (Number(value) >= 1) {
        setActionDataLoading(true);
        void loadActionPackages(
          actionCustomer,
          actionType,
          "custom",
          value
        )
          .then(setActionPackages)
          .catch((e) => {
            toaster.create({
              title: "Failed to load packages",
              description: e instanceof Error ? e.message : "Please try again",
              type: "error",
            });
          })
          .finally(() => setActionDataLoading(false));
      } else {
        setActionPackages([]);
      }
      return;
    }
    if (
      (actionType === "upgrade" || actionType === "downgrade") &&
      actionProductId &&
      actionCustomer &&
      Number(value) >= 1
    ) {
      void loadPackageChangeQuote(actionCustomer.id, actionProductId, actionType, {
        paymentFrequency: actionPaymentFrequency,
        customPeriodDays: Number(value),
      });
    } else {
      setUpgradeQuote(null);
      setUpgradePaymentMethod("");
    }
  }

  function handleActionProductChange(productId: string) {
    setActionProductId(productId);
    if (
      (actionType === "upgrade" || actionType === "downgrade") &&
      actionCustomer &&
      productId
    ) {
      void loadPackageChangeQuote(
        actionCustomer.id,
        productId,
        actionType
      );
    } else {
      setUpgradeQuote(null);
      setUpgradePaymentMethod("");
    }
  }

  function closeEdit() {
    setEditCustomer(null);
  }

  function handleEditSaved(updated: Customer, _tisp?: { ok: boolean; error?: string }) {
    setEditCustomer(null);
    setCustomers((prev) =>
      prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row))
    );
    // Mirror server sync cooldown from the update so Refresh is not pressed early.
    startSyncCooldown(updated.id);
    if (expanded === updated.id) {
      setPanelRefreshKey((k) => k + 1);
    }
    // CustomerForm already toasts success / TISP failure for this save.
  }

  function handleTypeConverted(
    updated: Customer,
    meta: {
      previousCustomerNumber: string;
      newCustomerNumber: string;
      tisp?: { ok: boolean; error?: string };
    }
  ) {
    setConvertCustomer(null);
    setCustomers((prev) =>
      prev.map((row) => (row.id === updated.id ? { ...row, ...updated } : row))
    );
    if (expanded === updated.id) {
      setPanelRefreshKey((k) => k + 1);
    }
    if (meta.tisp && !meta.tisp.ok) {
      toaster.create({
        title: `Converted to ${updated.customerType}`,
        description: `Customer number: ${meta.previousCustomerNumber} → ${meta.newCustomerNumber}. TISP sync failed: ${meta.tisp.error}`,
        type: "warning",
        duration: 10000,
      });
    } else {
      toaster.create({
        title: `Converted to ${updated.customerType}`,
        description: `Customer number updated to ${meta.newCustomerNumber}`,
        type: "success",
      });
    }
  }

  async function submitAction() {
    if (!actionCustomer || !actionType) return;
    setActionLoading(true);
    const customerId = actionCustomer.id;
    const wasExpanded = expanded === customerId;
    try {
      if (actionType === "upgrade" || actionType === "downgrade") {
        if (actionType === "upgrade") {
          const res = await api.upgradeCustomer(
            actionCustomer.id,
            Number(actionProductId),
            {
              paymentMethod: upgradePaymentMethod || undefined,
              ...billingOptions(),
            }
          );
          if (res.pending) {
            if (res.payment?.method === "stk") {
              toaster.create({
                title: "Upgrade awaiting payment",
                description: `STK push sent to ${res.payment.phone}. Package will upgrade when payment is confirmed.`,
                type: "success",
                duration: 10000,
              });
            } else {
              toaster.create({
                title: "Upgrade awaiting payment",
                type: "success",
              });
            }
          } else if (res.invoiceUpdateError) {
            toaster.create({
              title: "Package upgraded",
              description: `Customer package updated, but the current invoice could not be rewritten: ${res.invoiceUpdateError}`,
              type: "warning",
              duration: 10000,
            });
          } else if (res.tisp && !res.tisp.ok) {
            toaster.create({
              title: "Package upgraded",
              description: res.invoiceUpdate?.updated && res.invoiceUpdate.invoiceNumber
                ? `Invoice ${res.invoiceUpdate.invoiceNumber} updated to ${formatCurrency(res.invoiceUpdate.total ?? 0)}. TISP sync failed: ${res.tisp.error}`
                : res.payment?.invoiceNumber
                  ? `Invoice ${res.payment.invoiceNumber} created. TISP sync failed: ${res.tisp.error}`
                  : `TISP sync failed: ${res.tisp.error}`,
              type: "warning",
              duration: 10000,
            });
          } else if (res.invoiceUpdate?.updated) {
            toaster.create({
              title: "Package upgraded",
              description: res.invoiceUpdate.invoiceNumber
                ? `Invoice ${res.invoiceUpdate.invoiceNumber} updated to ${formatCurrency(res.invoiceUpdate.total ?? 0)}. Customer package and recurring invoice updated.`
                : `Current invoice updated to ${formatCurrency(res.invoiceUpdate.total ?? 0)}. Customer package and recurring invoice updated.`,
              type: "success",
              duration: 10000,
            });
          } else if (res.payment?.method === "invoice") {
            toaster.create({
              title: "Package upgraded",
              description: res.payment.invoiceNumber
                ? `Invoice ${res.payment.invoiceNumber} created. Customer package and recurring invoice updated.`
                : "Difference invoice created. Customer package and recurring invoice updated.",
              type: "success",
              duration: 10000,
            });
          } else {
            toaster.create({ title: "Package upgraded", type: "success" });
          }
        } else {
          const res = await api.downgradeCustomer(
            actionCustomer.id,
            Number(actionProductId),
            billingOptions()
          );
          const invoiceUpdated =
            res.invoiceUpdate?.updated && res.invoiceUpdate.invoiceNumber
              ? `Invoice ${res.invoiceUpdate.invoiceNumber} updated to ${formatCurrency(res.invoiceUpdate.total ?? 0)}.`
              : res.invoiceUpdate?.updated
                ? `Current invoice updated to ${formatCurrency(res.invoiceUpdate.total ?? 0)}.`
                : null;
          if (res.invoiceUpdateError) {
            toaster.create({
              title: "Package downgraded",
              description: `Customer package updated, but the current invoice could not be rewritten: ${res.invoiceUpdateError}`,
              type: "warning",
              duration: 10000,
            });
          } else if (res.creditNoteError) {
            toaster.create({
              title: "Package downgraded",
              description: `Customer package and recurring invoice updated, but Zoho credit note failed: ${res.creditNoteError}`,
              type: "warning",
              duration: 10000,
            });
          } else if (res.tisp && !res.tisp.ok) {
            toaster.create({
              title: "Package downgraded",
              description: invoiceUpdated
                ? `${invoiceUpdated} TISP sync failed: ${res.tisp.error}`
                : res.creditNote?.creditNoteNumber
                  ? `Credit note ${res.creditNote.creditNoteNumber} raised. TISP sync failed: ${res.tisp.error}`
                  : `TISP sync failed: ${res.tisp.error}`,
              type: "warning",
              duration: 10000,
            });
          } else if (invoiceUpdated) {
            toaster.create({
              title: "Package downgraded",
              description: `${invoiceUpdated} Customer package and recurring invoice updated.`,
              type: "success",
              duration: 10000,
            });
          } else if (res.creditNote?.creditNoteNumber) {
            toaster.create({
              title: "Package downgraded",
              description: `Credit note ${res.creditNote.creditNoteNumber} raised for ${formatCurrency(res.quote?.creditAmount ?? res.creditNote.total ?? 0)}. Customer package and recurring invoice updated.`,
              type: "success",
              duration: 10000,
            });
          } else {
            toaster.create({
              title: "Package downgraded",
              description: "Customer package and recurring invoice updated.",
              type: "success",
            });
          }
        }
      } else if (actionType === "changePaymentFrequency") {
        const res = await api.changeCustomerPaymentFrequency(actionCustomer.id, {
          paymentFrequency: actionPaymentFrequency,
          customPeriodDays:
            actionPaymentFrequency === "custom"
              ? Number(actionCustomPeriodDays) || null
              : null,
        });
        if (res.tisp && !res.tisp.ok) {
          toaster.create({
            title: "Payment frequency updated",
            description: `TISP sync failed: ${res.tisp.error}`,
            type: "warning",
            duration: 10000,
          });
        } else {
          toaster.create({ title: "Payment frequency updated", type: "success" });
        }
      } else if (actionType === "switch") {
        const res = await api.switchCustomerApartment(
          actionCustomer.id,
          newApartment.trim(),
          {
            ipAddress: switchIpAddress.trim() || undefined,
            installationDate: switchInstallationDate,
            installationTime: switchInstallationTime,
            installationAssignmentMode: switchAssignmentMode,
            installationTechnicianId: switchTechnicianId || undefined,
          }
        );
        if (res.tisp && !res.tisp.ok) {
          toaster.create({
            title: "Apartment moved",
            description: `TISP sync failed: ${res.tisp.error}`,
            type: "warning",
            duration: 10000,
          });
        } else if (res.zoho && res.zoho.ok === false) {
          toaster.create({
            title: "Apartment moved",
            description: `Zoho sync failed: ${res.zoho.error || "update failed"}`,
            type: "warning",
            duration: 10000,
          });
        } else {
          toaster.create({
            title: "Apartment switched",
            description: res.customer?.customerNumber
              ? `Updated to ${res.customer.customerNumber}${
                  res.customer.ipAddress ? ` · IP ${res.customer.ipAddress}` : ""
                }`
              : undefined,
            type: "success",
          });
        }
      } else if (actionType === "disconnect") {
        const res = await api.disconnectCustomer(actionCustomer.id);
        if (res.tisp && res.tisp.ok === false) {
          toaster.create({
            title: "Suspended locally with TISP issues",
            description: res.tisp.error || "TISP update failed",
            type: "warning",
            duration: 10000,
          });
        } else {
          toaster.create({
            title: "Customer suspended on TISP",
            description: res.tisp?.dueDate
              ? `TISP due date set to ${res.tisp.dueDate}`
              : undefined,
            type: "success",
          });
        }
      } else if (actionType === "pause" && pauseMode === "indefinite") {
        const res = await api.pauseCustomerIndefinitely(actionCustomer.id, {
          reason: pauseReason.trim(),
        });
        if (res.customer) {
          setCustomers((prev) =>
            prev.map((c) => (c.id === res.customer.id ? { ...c, ...res.customer } : c))
          );
        }
        const emailSkipped = res.email && res.email.ok !== true;
        const issues = [
          res.tisp && res.tisp.ok === false ? res.tisp.error || "TISP update failed" : null,
          res.zoho && res.zoho.ok === false ? res.zoho.error || "Recurring invoice was not stopped" : null,
          res.iptv && res.iptv.ok === false ? res.iptv.error || "IPTV was not suspended" : null,
        ].filter(Boolean);
        toaster.create({
          title: issues.length ? "Paused indefinitely with sync issues" : "Paused indefinitely",
          description: [
            pauseReason.trim(),
            res.zoho?.b2b
              ? "Removed from the agency recurring invoice"
              : res.zoho?.stopped
                ? `Recurring invoice stopped (${res.zoho.stopped})`
                : null,
            emailSkipped ? "Pause email was not sent" : "Customer notified by email",
            ...issues,
          ]
            .filter(Boolean)
            .join(" · "),
          type: issues.length || emailSkipped ? "warning" : "success",
          duration: issues.length ? 10000 : undefined,
        });
      } else if (actionType === "pause") {
        const days = Math.max(0, Math.floor(Number(pauseDays) || 0));
        const pauseEndDate = addCalendarDays(pauseStartDate, days);
        if (!pauseEndDate || days < 1) {
          toaster.create({
            title: "Enter the number of pause days",
            type: "error",
          });
          return;
        }
        const res = await api.pauseCustomer(actionCustomer.id, {
          reason: pauseReason.trim(),
          pauseStartDate,
          pauseEndDate,
        });
        if (res.customer) {
          setCustomers((prev) =>
            prev.map((c) => (c.id === res.customer.id ? { ...c, ...res.customer } : c))
          );
        }
        const creditDays = res.pause?.creditDays ?? 0;
        const zohoDeferred = res.zoho?.recurring?.deferred ?? 0;
        const zohoCredit = res.zoho?.creditNote?.amount ?? res.pause?.creditAmount ?? 0;
        const remainingAfter = res.pause?.daysRemaining;
        const remainingLabel =
          remainingAfter == null
            ? null
            : remainingAfter > 0
              ? `${pauseCreditLabel(remainingAfter)} remaining`
              : "pause days exhausted";
        const emailSkipped = res.email && res.email.ok !== true;
        if (res.tisp && res.tisp.ok === false) {
          toaster.create({
            title: "Paused with TISP issues",
            description: res.tisp.error || "TISP update failed",
            type: "warning",
            duration: 10000,
          });
        } else if (res.zoho && res.zoho.ok === false) {
          toaster.create({
            title: "Paused with billing sync issues",
            description: res.zoho.error || "Zoho credit or recurring update failed",
            type: "warning",
            duration: 10000,
          });
        } else {
          toaster.create({
            title: "Service paused",
            description: [
              res.pause?.endDate ? `Away until ${res.pause.endDate}` : null,
              creditDays > 0
                ? `${pauseCreditLabel(creditDays)} credited in Zoho`
                : null,
              remainingLabel,
              zohoCredit > 0 ? `KES ${zohoCredit}` : null,
              zohoDeferred > 0
                ? `${zohoDeferred} recurring profile${zohoDeferred === 1 ? "" : "s"} updated`
                : null,
              emailSkipped
                ? "Pause email was not sent"
                : "Customer notified by email",
            ]
              .filter(Boolean)
              .join(" · "),
            type: emailSkipped ? "warning" : "success",
          });
        }
      } else if (actionType === "restart") {
        const res = await api.restartCustomer(actionCustomer.id);
        if (res.customer) {
          setCustomers((prev) =>
            prev.map((c) => (c.id === res.customer.id ? { ...c, ...res.customer } : c))
          );
        }
        const issues = [
          res.tisp && res.tisp.ok === false ? res.tisp.error || "TISP update failed" : null,
          res.zoho && res.zoho.ok === false ? res.zoho.error || "Recurring invoice was not resumed" : null,
          res.iptv && res.iptv.ok === false ? res.iptv.error || "IPTV was not reconnected" : null,
        ].filter(Boolean);
        toaster.create({
          title: issues.length ? "Restarted with sync issues" : "Service restarted",
          description: [
            res.pause?.dueDate ? `Due ${res.pause.dueDate}` : null,
            res.zoho?.b2b
              ? "Added back to the agency recurring invoice"
              : res.zoho?.resumed
                ? `Recurring invoice resumed (${res.zoho.resumed})`
                : null,
            ...issues,
          ]
            .filter(Boolean)
            .join(" · ") || undefined,
          type: issues.length ? "warning" : "success",
          duration: issues.length ? 10000 : undefined,
        });
      } else if (actionType === "resume") {
        const res = await api.resumeCustomer(actionCustomer.id);
        if (res.customer) {
          setCustomers((prev) =>
            prev.map((c) => (c.id === res.customer.id ? { ...c, ...res.customer } : c))
          );
        }
        const remaining = res.pause?.daysRemaining;
        const zohoIssue = res.zoho && res.zoho.ok === false;
        if ((res.tisp && res.tisp.ok === false) || zohoIssue) {
          toaster.create({
            title: "Resumed with sync issues",
            description: [
              res.tisp?.ok === false ? res.tisp.error || "TISP update failed" : null,
              zohoIssue ? res.zoho?.error || "Recurring invoice was not updated" : null,
            ]
              .filter(Boolean)
              .join(" · "),
            type: "warning",
            duration: 10000,
          });
        } else {
          toaster.create({
            title: "Service resumed",
            description: [
              res.tisp?.dueDate ? `TISP due ${res.tisp.dueDate}` : null,
              res.zoho?.updated
                ? `Recurring invoice updated (${res.zoho.updated})`
                : null,
              remaining == null
                ? null
                : remaining > 0
                  ? `${pauseCreditLabel(remaining)} remaining this billing period`
                  : exhaustedPauseDaysMessage({
                      allowance: res.pause?.allowanceDays ?? 0,
                      used: res.pause?.daysUsed ?? 0,
                      remaining: 0,
                      exhausted: true,
                    }),
            ]
              .filter(Boolean)
              .join(" · ") || undefined,
            type: "success",
          });
        }
      } else if (actionType === "cancel") {
        const res = await api.cancelCustomer(
          actionCustomer.id,
          buildCancelPayload(cancelNotes)
        );
        const pickupDue = res.pickup?.dueDate ? formatDateOnly(res.pickup.dueDate) : "";
        toaster.create({
          title: "Subscription cancelled — apartment released",
          description: res.pickup?.ok === false
            ? `Zoho and TISP are updating. Collection reminder was not created: ${res.pickup.error || "unknown error"}`
            : pickupDue
              ? `Zoho and TISP are updating. Collect equipment on ${pickupDue}.`
              : "Zoho and TISP are updating. This package has no ONU or decoder to collect.",
          type: res.pickup?.ok === false ? "warning" : "success",
        });
        if (res.customer) {
          setCustomers((prev) => {
            const patched = prev.map((c) =>
              c.id === res.customer.id ? { ...c, ...res.customer } : c
            );
            // Hide from current view when Cancelled is not in the status filter.
            if (!listIncludesCancelled(showCancelled, statusFilters)) {
              return patched.filter((c) => c.status !== "cancelled");
            }
            return patched;
          });
          setPagination((prev) => {
            if (!prev) return prev;
            if (!listIncludesCancelled(showCancelled, statusFilters)) {
              return {
                ...prev,
                total: Math.max(0, Number(prev.total || 0) - 1),
              };
            }
            return prev;
          });
        }
      } else if (actionType === "reinstate") {
        const res = await api.reinstateCustomer(actionCustomer.id, {
          createInvoice: reinstateCreateInvoice,
        });
        const due = formatDateOnly(res.dueDate);
        const staysOnList =
          statusFilters.length === 0 || statusFilters.includes("Active");
        toaster.create({
          title: "Customer reinstated",
          description: [
            reinstateCreateInvoice
              ? "The invoice will be created and sent."
              : res.billing?.note || null,
            due ? `Service due ${due}.` : null,
            "Zoho and TISP are updating.",
            res.pickup?.released ? "The collection reminder was closed." : null,
            res.dstvSerialsSkipped
              ? "DSTV serials were already in use and were not restored."
              : null,
          ]
            .filter(Boolean)
            .join(" "),
          type: res.dstvSerialsSkipped ? "warning" : "success",
        });
        if (res.customer) {
          setCustomers((prev) => {
            const patched = prev.map((c) =>
              c.id === res.customer.id ? { ...c, ...res.customer } : c
            );
            if (!staysOnList) return patched.filter((c) => c.id !== res.customer.id);
            return patched;
          });
          setPagination((prev) => {
            if (!prev || staysOnList) return prev;
            return { ...prev, total: Math.max(0, Number(prev.total || 0) - 1) };
          });
        }
      } else if (actionType === "deletePermanent") {
        await api.deleteCustomerPermanently(actionCustomer.id);
        toaster.create({ title: "Local records wiped", type: "success" });
        setExpanded(null);
      }
      closeAction();
      // Cancel already patched local rows — skip slow live refresh.
      // Pause already wrote TISP and Zoho for this customer; a live refresh
      // re-syncs the whole page and leaves the list spinning.
      if (
        actionType === "deletePermanent" ||
        actionType === "pause" ||
        actionType === "resume" ||
        actionType === "restart"
      ) {
        void loadCustomers(false);
      } else if (actionType !== "cancel" && actionType !== "reinstate") {
        await loadCustomers(true);
      }
      if (wasExpanded && actionType !== "deletePermanent" && actionType !== "cancel" && actionType !== "reinstate") {
        setExpanded(customerId);
        setPanelRefreshKey((k) => k + 1);
      } else if (wasExpanded && actionType === "cancel") {
        // Keep panel open only when Cancelled is still visible in the list.
        if (listIncludesCancelled(showCancelled, statusFilters)) {
          setExpanded(customerId);
          setPanelRefreshKey((k) => k + 1);
        } else {
          setExpanded(null);
        }
      } else if (wasExpanded && actionType === "reinstate") {
        const staysOnList =
          statusFilters.length === 0 || statusFilters.includes("Active");
        if (staysOnList) {
          setExpanded(customerId);
          setPanelRefreshKey((k) => k + 1);
        } else {
          setExpanded(null);
        }
      }
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Action failed",
        type: "error",
      });
    } finally {
      setActionLoading(false);
    }
  }

  const advancedFilters = (
    <>
      {dstvPartner || pops.length > 0 ? (
        <FilterField label="POP" flex={{ lg: "1 1 0%" }} minW={0}>
          <SearchableSelect
            size="sm"
            value={popId}
            onChange={(nextPopId) => {
              setPopId(nextPopId);
              if (
                nextPopId &&
                buildingId &&
                !buildings.some(
                  (b) => String(b.id) === buildingId && String(b.popId) === nextPopId
                )
              ) {
                setBuildingId("");
              }
              setPage(1);
              setExpanded(null);
            }}
            options={popFilterOptions}
            isLoading={lookupsLoading}
            placeholder="All POPs"
            searchPlaceholder="Search POPs…"
            emptyLabel="No POPs match"
          />
        </FilterField>
      ) : null}

      <FilterField label="Building" flex={{ lg: "1 1 0%" }} minW={0}>
        <SearchableSelect
          size="sm"
          value={buildingId}
          onChange={(nextBuildingId) => {
            setBuildingId(nextBuildingId);
            if (nextBuildingId && !popId) {
              const building = buildings.find((b) => String(b.id) === nextBuildingId);
              if (building?.popId != null) setPopId(String(building.popId));
            }
            setPage(1);
            setExpanded(null);
          }}
          options={buildingFilterOptions}
          isLoading={lookupsLoading}
          placeholder="All buildings"
          searchPlaceholder="Search buildings…"
          emptyLabel="No buildings match"
        />
      </FilterField>

      <FilterField label="Package category" flex={{ lg: "1 1 0%" }} minW={0}>
        <SelectField
          size="sm"
          isLoading={lookupsLoading}
          fieldProps={{
            value: categoryId,
            onChange: (e) => {
              setCategoryId(e.target.value);
              setPage(1);
              setExpanded(null);
            },
            borderRadius: "md",
          }}
        >
          <option value="">
            {lookupsLoading
              ? "Loading…"
              : dstvPartner
                ? "All DSTV categories"
                : "All categories"}
          </option>
          {visibleCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
      </FilterField>
    </>
  );

  return (
    <ListPageStack>
      <ListPageTableSection
        chrome={
          <ListPageStickyChrome>
            <MobilePageChrome
        title={
          dstvPartner
            ? "DSTV accounts"
            : partnerView
              ? "Customer accounts"
              : "Customers"
        }
        searchValue={searchQuery}
        onSearchChange={applySearch}
        searchDelayMs={450}
        searchPlaceholder={
          dstvPartner
            ? "Account #, building…"
            : "Name, shop, apt, customer no."
        }
        chips={[
          {
            key: "all",
            label: "All",
            active:
              statusFilters.length === 0 &&
              (dstvPartner || !customerType) &&
              (dstvPartner || !premiseType) &&
              (dstvPartner || !showCancelled),
            onClick: () => {
              setStatusFilters([]);
              setShowCancelled(false);
              setCustomerType("");
              setPremiseType("");
              setPage(1);
              setExpanded(null);
              const nextParams = new URLSearchParams(searchParams);
              nextParams.delete("status");
              nextParams.delete("showCancelled");
              setSearchParams(nextParams, { replace: true });
            },
          },
          ...SUBSCRIPTION_STATUS_FILTER_OPTIONS.filter(
            (option) => !dstvPartner || option.value !== "Cancelled"
          ).map((option) => ({
            key: option.value.toLowerCase(),
            label: option.label,
            active: statusFilters.includes(option.value),
            onClick: () => {
              const next = statusFilters.includes(option.value)
                ? statusFilters.filter((status) => status !== option.value)
                : [...statusFilters, option.value];
              applyStatusFilters(next);
            },
          })),
          ...(dstvPartner
            ? []
            : [
                {
                  key: "c2b",
                  label: "C2B",
                  active: customerType === "C2B",
                  onClick: () => {
                    setCustomerType(customerType === "C2B" ? "" : "C2B");
                    setPage(1);
                    setExpanded(null);
                  },
                },
                {
                  key: "b2b",
                  label: "B2B",
                  active: customerType === "B2B",
                  onClick: () => {
                    setCustomerType(customerType === "B2B" ? "" : "B2B");
                    setPage(1);
                    setExpanded(null);
                  },
                },
                {
                  key: "apartments",
                  label: "Apartments",
                  active: premiseType === "apartment",
                  onClick: () => {
                    setPremiseType(premiseType === "apartment" ? "" : "apartment");
                    setPage(1);
                    setExpanded(null);
                  },
                },
                {
                  key: "shops",
                  label: "Shops",
                  active: premiseType === "shop",
                  onClick: () => {
                    setPremiseType(premiseType === "shop" ? "" : "shop");
                    setPage(1);
                    setExpanded(null);
                  },
                },
                {
                  key: "show-cancelled",
                  label: "Show cancelled",
                  active: showCancelled,
                  onClick: () => applyShowCancelled(!showCancelled),
                },
              ]),
        ]}
        filterTitle="Filters"
        activeFilterCount={(popId ? 1 : 0) + (buildingId ? 1 : 0) + (categoryId ? 1 : 0)}
        onClearFilters={() => {
          setPopId("");
          setBuildingId("");
          setCategoryId("");
          setPage(1);
          setExpanded(null);
        }}
        filterContent={advancedFilters}
        sortOptions={[
          {
            key: "customerName",
            label: "Customer name",
            active: sorts[0]?.sortBy === "customerName",
            direction: sorts[0]?.sortBy === "customerName" ? sorts[0].sortDir : undefined,
            onClick: () => handleSort("customerName"),
          },
          {
            key: "ipAddress",
            label: "IP",
            active: sorts[0]?.sortBy === "ipAddress",
            direction: sorts[0]?.sortBy === "ipAddress" ? sorts[0].sortDir : undefined,
            onClick: () => handleSort("ipAddress"),
          },
          {
            key: "customerNumber",
            label: "Customer number",
            active: sorts[0]?.sortBy === "customerNumber",
            direction: sorts[0]?.sortBy === "customerNumber" ? sorts[0].sortDir : undefined,
            onClick: () => handleSort("customerNumber"),
          },
          {
            key: "subscriptionStatus",
            label: "Status",
            active: sorts[0]?.sortBy === "subscriptionStatus",
            direction: sorts[0]?.sortBy === "subscriptionStatus" ? sorts[0].sortDir : undefined,
            onClick: () => handleSort("subscriptionStatus"),
          },
          {
            key: "tispDueDate",
            label: "Due date",
            active: sorts[0]?.sortBy === "tispDueDate",
            direction: sorts[0]?.sortBy === "tispDueDate" ? sorts[0].sortDir : undefined,
            onClick: () => handleSort("tispDueDate", "desc"),
          },
          {
            key: "packagePrice",
            label: "Package",
            active: sorts[0]?.sortBy === "packagePrice" || sorts[0]?.sortBy === "productMbps",
            direction:
              sorts[0]?.sortBy === "packagePrice" || sorts[0]?.sortBy === "productMbps"
                ? sorts[0].sortDir
                : undefined,
            onClick: () => handleSort(hidePrices ? "productMbps" : "packagePrice", "desc"),
          },
        ]}
        desktopActions={
          <Flex gap={2} align="center" flexShrink={0}>
            <ModuleReportsButton
              moduleKey="customers"
              tableExport={
                canExportCustomers
                  ? {
                      entityLabel: "customers",
                      viewCount: customers.length,
                      totalCount: pagination.total,
                      columnOptions: allowViewDstvSerial
                        ? CUSTOMER_EXPORT_COLUMN_OPTIONS
                        : CUSTOMER_EXPORT_COLUMN_OPTIONS.filter(
                            (col) => col.key !== "dstvDecoderSerial"
                          ),
                      sortOptions: hidePrices
                        ? CUSTOMER_EXPORT_SORT_OPTIONS.filter(
                            (option) => option.key !== "packagePrice"
                          )
                        : CUSTOMER_EXPORT_SORT_OPTIONS,
                      defaultSort: {
                        sortBy: sorts[0]?.sortBy ?? "customerName",
                        sortDir: sorts[0]?.sortDir ?? "asc",
                      },
                      loading: exporting,
                      onExport: handleExport,
                    }
                  : null
              }
              extraItems={
                canMutate
                  ? [
                      {
                        value: "template",
                        label: "Download template",
                        hint: "Blank CSV for import",
                        icon: <FiFileText size={15} aria-hidden />,
                        disabled: downloading,
                        onClick: () => void handleDownloadTemplate(),
                      },
                      {
                        value: "import",
                        label: "Import customers",
                        hint: "Upload a filled CSV",
                        icon: <FiUpload size={15} aria-hidden />,
                        disabled: importing,
                        onClick: () => fileInputRef.current?.click(),
                      },
                    ]
                  : null
              }
            />
            {canMutate ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImport(file);
                    e.target.value = "";
                  }}
                />
                <Button
                  size="sm"
                  colorPalette="brand"
                  onClick={() => setAddChoiceOpen(true)}
                >
                  <FiUserPlus />
                  Add customer
                </Button>
              </>
            ) : null}
          </Flex>
        }
            />

            <FilterToolbar embedded>
          <FilterField
            label="Search"
            flex={{ lg: "1 1 0%" }}
            minW={0}
            hideOnMobile
          >
            <DeferredSearchInput
              size="sm"
              h={FILTER_CONTROL_HEIGHT}
              placeholder={
                dstvPartner
                  ? "Account #, building…"
                  : "Name, shop, apartment, customer number…"
              }
              value={searchQuery}
              onChange={applySearch}
              delayMs={450}
              borderRadius="md"
            />
          </FilterField>

          {advancedFilters}

          {!dstvPartner ? (
            <FilterField label="Premise" flex={{ lg: "1 1 0%" }} minW={0} hideOnMobile>
              <SelectField
                size="sm"
                fieldProps={{
                  value: premiseType,
                  onChange: (e) => {
                    setPremiseType(e.target.value);
                    setPage(1);
                    setExpanded(null);
                  },
                  borderRadius: "md",
                }}
              >
                <option value="">All premises</option>
                <option value="apartment">Apartments</option>
                <option value="shop">Shops</option>
              </SelectField>
            </FilterField>
          ) : null}

          {!dstvPartner ? (
            <FilterField label="Type" flex={{ lg: "1 1 0%" }} minW={0} hideOnMobile>
              <SelectField
                size="sm"
                fieldProps={{
                  value: customerType,
                  onChange: (e) => {
                    setCustomerType(e.target.value);
                    setPage(1);
                    setExpanded(null);
                  },
                  borderRadius: "md",
                }}
              >
                <option value="">All types</option>
                <option value="C2B">C2B</option>
                <option value="B2B">B2B</option>
              </SelectField>
            </FilterField>
          ) : null}

          <FilterField
            label="Status"
            flex={{ lg: "1 1 0%" }}
            minW={0}
            hideOnMobile
          >
            <StatusMultiSelect
              size="sm"
              value={statusFilters}
              onChange={applyStatusFilters}
              excludeValues={dstvPartner ? ["Cancelled"] : undefined}
            />
          </FilterField>

          {!dstvPartner ? (
            <Box
              flexShrink={{ lg: 0 }}
              minW={0}
              w={{ base: "full", lg: "auto" }}
              alignSelf={{ base: "stretch", lg: "flex-end" }}
            >
              <Flex h={FILTER_CONTROL_HEIGHT} align="center" gap={2}>
                <Text
                  fontSize={{ base: "sm", lg: "xs" }}
                  fontWeight="medium"
                  color="fg.muted"
                  whiteSpace="nowrap"
                >
                  Show cancelled
                </Text>
                <Switch.Root
                  size="sm"
                  checked={showCancelled}
                  onCheckedChange={(details) => applyShowCancelled(Boolean(details.checked))}
                  colorPalette="orange"
                >
                  <Switch.HiddenInput />
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                </Switch.Root>
              </Flex>
            </Box>
          ) : null}
            </FilterToolbar>
          </ListPageStickyChrome>
        }
      >
      {canMutate && expanded == null ? (
        <MobileFAB onClick={() => setAddChoiceOpen(true)} aria-label="Add customer">
          <FiUserPlus size={24} />
        </MobileFAB>
      ) : null}

      {error ? <PageErrorBanner>{error}</PageErrorBanner> : null}

      {canMutate && selectionMode && (
        <Flex
          align={{ base: "stretch", md: "center" }}
          justify="space-between"
          direction={{ base: "column", md: "row" }}
          gap={3}
          bg="bg.panel"
          border="1px solid"
          borderColor="border.emphasized"
          borderRadius="xl"
          boxShadow="sm"
          px={{ base: 3, md: 4 }}
          py={3}
        >
          <Flex align="center" gap={3} minW={0}>
            <Box
              w="2px"
              alignSelf="stretch"
              minH="28px"
              borderRadius="full"
              bg="brand.500"
              flexShrink={0}
            />
            <Box minW={0}>
              <Text fontSize="sm" fontWeight="semibold" color="fg" lineHeight="short">
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected`
                  : "Bulk actions"}
              </Text>
              <Text fontSize="xs" color="fg.muted" lineHeight="short" mt={0.5}>
                {selectedIds.size > 0
                  ? [
                      activeSelectedIds.length !== selectedIds.size
                        ? `${activeSelectedIds.length} active`
                        : null,
                      tispCreateSelectedCustomers.length
                        ? `${tispCreateSelectedCustomers.length} ready for TISP`
                        : null,
                      mediaServerCreateSelectedCustomers.length
                        ? `${mediaServerCreateSelectedCustomers.length} Apartonet for IPTV`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Choose an action for the selection"
                  : "Select customers using the checkboxes below"}
              </Text>
            </Box>
          </Flex>

          <Flex gap={2} wrap="wrap" align="center" justify={{ base: "flex-start", md: "flex-end" }}>
            {!allPageSelected && pageCustomerIds.length > 0 && (
              <Button size="sm" variant="outline" borderRadius="md" onClick={selectAllOnPage}>
                Select page
              </Button>
            )}
            <Button size="sm" variant="ghost" borderRadius="md" onClick={toggleSelectionMode}>
              Done
            </Button>

            {selectedIds.size > 0 && (
              <>
                <Box
                  display={{ base: "none", sm: "block" }}
                  w="1px"
                  h="22px"
                  bg="border.emphasized"
                  mx={1}
                />
                <Button
                  size="sm"
                  colorPalette="brand"
                  variant="solid"
                  borderRadius="md"
                  disabled={tispCreateSelectedCustomers.length === 0}
                  onClick={openBulkCreateOnTisp}
                >
                  Create on TISP
                  {tispCreateSelectedCustomers.length > 0
                    ? ` (${tispCreateSelectedCustomers.length})`
                    : ""}
                </Button>
                <Button
                  size="sm"
                  colorPalette="teal"
                  variant="solid"
                  borderRadius="md"
                  disabled={mediaServerCreateSelectedCustomers.length === 0}
                  onClick={openBulkCreateOnMediaServer}
                  title={
                    mediaServerCreateSelectedCustomers.length === 0
                      ? "Select active Apartonet or Apartonet + DSTV customers with an email"
                      : "Create real IPTV accounts on the media server"
                  }
                >
                  Create on media server
                  {mediaServerCreateSelectedCustomers.length > 0
                    ? ` (${mediaServerCreateSelectedCustomers.length})`
                    : ""}
                </Button>
                <Button
                  size="sm"
                  colorPalette="red"
                  variant="outline"
                  borderRadius="md"
                  disabled={activeSelectedIds.length === 0}
                  onClick={openBulkCancelDialog}
                >
                  Cancel subscriptions
                </Button>
                <Button size="sm" variant="ghost" borderRadius="md" onClick={clearSelection}>
                  Clear
                </Button>
              </>
            )}
          </Flex>
        </Flex>
      )}

      <DataTableCard
        loading={loading}
        loadingMore={loadingMore}
        loadedCount={customers.length}
        pagination={pagination}
        onPageChange={(nextPage) => {
          setPage(nextPage);
          setExpanded(null);
        }}
        itemLabel="customers"
      >
        {loading ? (
          <ResponsiveListViews
            fill
            mobile={<MobileCardListSkeleton rows={10} fill variant="row" />}
            desktop={
              <DataTableLoadingSkeleton
                columns={tableColumnCount}
                narrowLeading={canMutate ? (selectionMode ? 2 : 1) : 1}
                columnKinds={customerSkeletonKinds}
                fill
              />
            }
          />
        ) : customers.length === 0 ? (
          <Stack gap={2} align="center" py={4}>
            <Text textAlign="center" color="fg.subtle" fontSize="sm">
              {!listIncludesCancelled(showCancelled, statusFilters)
                ? "No active customers"
                : "No customers found"}
            </Text>
            {!listIncludesCancelled(showCancelled, statusFilters) && !dstvPartner ? (
              <Button
                size="sm"
                colorPalette="brand"
                variant="outline"
                onClick={() => applyShowCancelled(true)}
              >
                Show cancelled accounts
              </Button>
            ) : canMutate ? (
              <Button
                size="sm"
                colorPalette="brand"
                variant="outline"
                onClick={() => setAddChoiceOpen(true)}
              >
                Add your first customer
              </Button>
            ) : null}
          </Stack>
        ) : (
          <ResponsiveListViews
            mobile={
              <MobileDataList
                items={customers}
                getKey={(c) => c.id}
                expandedId={expanded}
                renderCard={(c, isOpen) => {
                  const isDimmed = expanded !== null && !isOpen;
                  const ipDisplay = formatCustomerIpDisplay(c.ipAddress, c.ipSetup);
                  return (
                    <MobileDataCard
                      variant="row"
                      title={
                        partnerView
                          ? c.customerNumber
                          : customerDisplayTitle(c) || c.fullName || c.customerNumber
                      }
                      subtitle={
                        partnerView
                          ? `${formatDisplayText(c.popName) || "—"}${
                              c.buildingName ? ` · ${formatDisplayText(c.buildingName)}` : ""
                            }${
                              dstvPartner && c.dstvDecoderSerial
                                ? ` · IUC ${c.dstvDecoderSerial}`
                                : ""
                            } · ${c.productName || "Package"}`
                          : `${formatDisplayText(c.buildingName)} · ${customerUnitLine(c)} • ${c.customerNumber}${
                              ipDisplay ? ` • ${ipDisplay}` : ""
                            }`
                      }
                      leading={
                        canMutate && selectionMode ? (
                          <Box onClick={(e) => e.stopPropagation()}>
                            <RowCheckbox
                              checked={selectedIds.has(c.id)}
                              disabled={c.status === "cancelled"}
                              onChange={() => toggleSelected(c.id)}
                              aria-label={`Select ${c.customerNumber}`}
                            />
                          </Box>
                        ) : undefined
                      }
                      statusLine={<CustomerStatusText customer={c} />}
                      trailing={
                        hidePrices ? undefined : (
                          <Text fontWeight="bold" fontSize="md" whiteSpace="nowrap">
                            {formatCurrency(c.packagePrice)}
                          </Text>
                        )
                      }
                      isOpen={isOpen}
                      dimmed={isDimmed}
                      opacity={c.status === "cancelled" ? 0.75 : undefined}
                      onClick={() => toggleRow(c.id)}
                      footer={
                        c.catalogPackageMissing || c.dstvSerialMissing ? (
                          <Stack gap={1}>
                            {c.catalogPackageMissing ? (
                              <CatalogPackageMissingBadge compact />
                            ) : null}
                            {c.dstvSerialMissing ? (
                              <DstvSerialMissingBadge compact />
                            ) : null}
                          </Stack>
                        ) : undefined
                      }
                    />
                  );
                }}
                renderExpanded={(c) =>
                  mountedPanelId === c.id ? (
                  <CustomerExpandPanel
                    key={`${c.id}-${panelRefreshKey}`}
                    customerId={c.id}
                    onAction={openAction}
                    onClose={() => setExpanded(null)}
                    readOnly={!canMutate}
                    allowPermanentDelete={allowPermanentDelete}
                    hidePricing={hidePrices}
                    hideFinancials={hideFinancials}
                    onCustomerUpdated={(updated) => {
                      setCustomers((prev) =>
                        prev.map((row) =>
                          row.id === updated.id ? { ...row, ...updated } : row
                        )
                      );
                    }}
                  />
                  ) : (
                    <TransactionExpandSkeleton />
                  )
                }
              />
            }
            desktop={
          <DataTable fixedLayout scrollMinW={partnerView ? (dstvPartner ? "1080px" : "960px") : "1140px"}>
            <Table.Header>
              <Table.Row>
                {canMutate ? (
                  <>
                    <Table.ColumnHeader {...dataTableColumnHeaderProps} w={DATA_TABLE_LEADING_COL_WIDTH}>
                      <RowCheckbox
                        checked={selectionMode}
                        indeterminate={selectionMode && somePageSelected && !allPageSelected}
                        onChange={toggleSelectionMode}
                        aria-label="Enable customer selection"
                      />
                    </Table.ColumnHeader>
                    {selectionMode ? (
                      <Table.ColumnHeader {...dataTableColumnHeaderProps} w={DATA_TABLE_LEADING_COL_WIDTH} />
                    ) : null}
                  </>
                ) : (
                  <Table.ColumnHeader {...dataTableColumnHeaderProps} w={DATA_TABLE_LEADING_COL_WIDTH} />
                )}
                {!dstvPartner ? (
                  <DataTableSortHeader label="Type" column="customerType" sorts={sorts} onSort={handleSort} headerProps={dataTableTypeColumnHeaderProps} />
                ) : null}
                {partnerView ? (
                  <DataTableSortHeader label="Account #" column="customerNumber" sorts={sorts} onSort={handleSort} headerProps={partnerEqualHeaderProps} />
                ) : (
                  <DataTableSortHeader label="Customer" column="customerName" sorts={sorts} onSort={handleSort} headerProps={dataTableCustomerColumnHeaderProps} />
                )}
                {!partnerView ? (
                  <DataTableSortHeader label="IP" column="ipAddress" sorts={sorts} onSort={handleSort} headerProps={dataTableEqualDataCodeColumnHeaderProps} />
                ) : null}
                {!partnerView ? (
                  <DataTableSortHeader label="Customer #" column="customerNumber" sorts={sorts} onSort={handleSort} headerProps={dataTableEqualDataCodeColumnHeaderProps} />
                ) : (
                  <>
                    <DataTableSortHeader label="POP" column="popName" sorts={sorts} onSort={handleSort} headerProps={partnerEqualHeaderProps} />
                    <DataTableSortHeader label="Building" column="buildingName" sorts={sorts} onSort={handleSort} headerProps={partnerEqualHeaderProps} />
                  </>
                )}
                <DataTableSortHeader
                  label="Package"
                  column={
                    partnerView ? "productName" : hidePrices ? "productMbps" : "packagePrice"
                  }
                  sorts={sorts}
                  onSort={handleSort}
                  defaultDir={partnerView ? "asc" : "desc"}
                  headerProps={partnerView ? partnerEqualHeaderProps : dataTableEqualDataColumnHeaderProps}
                />
                {dstvPartner ? (
                  <Table.ColumnHeader {...partnerEqualHeaderProps}>IUC / Serial</Table.ColumnHeader>
                ) : null}
                {!partnerView ? (
                  <DataTableSortHeader label="Frequency" column="paymentFrequency" sorts={sorts} onSort={handleSort} headerProps={dataTableEqualDataColumnHeaderProps} />
                ) : null}
                <DataTableSortHeader
                  label="Status"
                  column="subscriptionStatus"
                  sorts={sorts}
                  onSort={handleSort}
                  headerProps={partnerView ? partnerEqualHeaderProps : dataTableEqualDataColumnHeaderProps}
                />
                {!partnerView ? (
                  <DataTableSortHeader label="Due date" column="tispDueDate" sorts={sorts} onSort={handleSort} defaultDir="desc" headerProps={dataTableEqualDataColumnHeaderProps} />
                ) : null}
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {customers.map((c) => {
                const isOpen = expanded === c.id;
                const isDimmed = expanded !== null && !isOpen;

                return (
                  <Fragment key={c.id}>
                    <Table.Row
                      bg={isOpen ? "brand.100" : undefined}
                      cursor="pointer"
                      opacity={isDimmed ? 0.45 : c.status === "cancelled" ? 0.75 : 1}
                      css={isOpen ? expandedRowMotion : undefined}
                      transition="opacity 0.25s ease"
                      onClick={() => toggleRow(c.id)}
                      _hover={{ bg: isOpen ? "brand.100" : "gray.50" }}
                    >
                      <Table.Cell {...dataTableCellProps} w={DATA_TABLE_LEADING_COL_WIDTH}>
                        {canMutate && selectionMode ? (
                          <RowCheckbox
                            checked={selectedIds.has(c.id)}
                            disabled={c.status === "cancelled"}
                            onChange={() => toggleSelected(c.id)}
                            aria-label={`Select ${c.fullName}`}
                          />
                        ) : isOpen ? (
                          <Box color="brand.600">
                            <FiChevronDown size={16} />
                          </Box>
                        ) : (
                          <FiChevronRight size={16} />
                        )}
                      </Table.Cell>
                      {canMutate && selectionMode ? (
                        <Table.Cell {...dataTableCellProps} w={DATA_TABLE_LEADING_COL_WIDTH}>
                          {isOpen ? (
                            <Box color="brand.600">
                              <FiChevronDown size={16} />
                            </Box>
                          ) : (
                            <FiChevronRight size={16} />
                          )}
                        </Table.Cell>
                      ) : null}
                      {!dstvPartner ? (
                        <Table.Cell {...dataTableTypeCellProps}>
                          <Flex gap={1} wrap="wrap">
                            <Badge
                              colorPalette={TYPE_COLORS[c.customerType] || "gray"}
                              variant="subtle"
                            >
                              {c.customerType}
                            </Badge>
                            {isShopPremise(c) ? (
                              <Badge colorPalette="orange" variant="subtle">
                                Shop
                              </Badge>
                            ) : null}
                          </Flex>
                        </Table.Cell>
                      ) : null}
                      <Table.Cell {...(partnerView ? partnerAccountCellProps : dataTableCustomerWrapCellProps)}>
                        {partnerView ? (
                          <>
                            <DisplayText
                              value={c.customerNumber}
                              maxLength={null}
                              fontWeight={isOpen ? "bold" : "semibold"}
                              color={isOpen ? "brand.800" : "gray.900"}
                              fontFamily="mono"
                              textTransform="uppercase"
                            />
                            {!dstvPartner ? (
                              <Text fontSize="xs" color="fg.muted" mt={0.5}>
                                {c.customerType}
                                {c.hasDstv ? " · DSTV" : ""}
                              </Text>
                            ) : null}
                          </>
                        ) : (
                          <>
                            <DisplayText
                              value={customerDisplayTitle(c) || c.fullName}
                              maxLength={null}
                              fontWeight={isOpen ? "bold" : "semibold"}
                              color={isOpen ? "brand.800" : "gray.900"}
                              whiteSpace="normal"
                              wordBreak="break-word"
                            />
                            <Text
                              fontSize="xs"
                              color="fg.muted"
                              mt={0.5}
                              textTransform="none"
                              whiteSpace="normal"
                              wordBreak="break-word"
                            >
                              {`${formatDisplayText(c.buildingName)} · ${customerUnitLine(c)}`}
                            </Text>
                            {isShopPremise(c) && c.fullName ? (
                              <Text
                                fontSize="xs"
                                color="fg.muted"
                                textTransform="none"
                              >
                                {c.fullName}
                              </Text>
                            ) : null}
                            {(c.catalogPackageMissing || c.dstvSerialMissing) && (
                              <Stack gap={1} mt={1.5}>
                                {c.catalogPackageMissing ? (
                                  <CatalogPackageMissingBadge compact />
                                ) : null}
                                {c.dstvSerialMissing ? (
                                  <DstvSerialMissingBadge compact />
                                ) : null}
                              </Stack>
                            )}
                          </>
                        )}
                      </Table.Cell>
                      {!partnerView ? (
                        <Table.Cell {...dataTableEqualDataCellProps}>
                          <DisplayText
                            value={formatCustomerIpDisplay(c.ipAddress, c.ipSetup)}
                            fontFamily="mono"
                            fontSize="sm"
                          />
                        </Table.Cell>
                      ) : null}
                      {partnerView ? (
                        <Table.Cell {...partnerEqualCellProps}>
                          <DisplayText value={c.popName || "—"} maxLength={null} />
                        </Table.Cell>
                      ) : null}
                      <Table.Cell
                        {...(partnerView ? partnerEqualCellProps : dataTableEqualDataCellProps)}
                        fontFamily={partnerView ? undefined : "mono"}
                        color={partnerView ? undefined : "brand.700"}
                        fontWeight={partnerView ? undefined : "medium"}
                        textTransform={partnerView ? undefined : "uppercase"}
                      >
                        {partnerView ? (
                          <DisplayText value={c.buildingName} maxLength={null} />
                        ) : (
                          c.customerNumber
                        )}
                      </Table.Cell>
                      <Table.Cell {...(partnerView ? partnerEqualCellProps : dataTableEqualDataCellProps)}>
                        {partnerView ? (
                          <Text fontWeight="semibold" fontSize="sm" lineClamp={2} title={c.productName || undefined}>
                            {c.productName || "—"}
                          </Text>
                        ) : hidePrices ? (
                          <Text fontWeight="semibold">{c.productMbps} Mbps</Text>
                        ) : (
                          <>
                            <Text fontWeight="semibold">{formatCurrency(c.packagePrice)}</Text>
                            <Text fontSize="xs" color="fg.muted" mt={0.5}>
                              {c.productMbps} Mbps
                            </Text>
                          </>
                        )}
                      </Table.Cell>
                      {dstvPartner ? (
                        <Table.Cell {...partnerEqualCellProps} fontFamily="mono" fontSize="sm">
                          {c.dstvDecoderSerial || (
                            <Text color="fg.muted" fontFamily="body">Missing</Text>
                          )}
                        </Table.Cell>
                      ) : null}
                      {!partnerView ? (
                        <Table.Cell {...dataTableEqualDataCellProps} color="fg.muted" textTransform="capitalize">
                          <PaymentFrequencyText customer={c} />
                        </Table.Cell>
                      ) : null}
                      <Table.Cell {...(partnerView ? partnerEqualCellProps : dataTableEqualDataCellProps)}>
                        <CustomerStatusText customer={c} />
                      </Table.Cell>
                      {!partnerView ? (
                        <Table.Cell {...dataTableEqualDataCellProps} color="fg.muted">
                          {formatTispDueDateDisplay(c.tispDueDate)}
                        </Table.Cell>
                      ) : null}
                    </Table.Row>
                    {isOpen && (
                      <Table.Row
                        id={`customer-expand-${c.id}`}
                        {...dataTableExpandRowProps}
                        css={expandPanelRowMotion}
                      >
                        <Table.Cell
                          colSpan={tableColumnCount}
                          p={4}
                          bg="brand.50"
                          borderBottom="2px solid"
                          borderColor="brand.200"
                        >
                          {mountedPanelId === c.id ? (
                          <CustomerExpandPanel
                            key={`${c.id}-${panelRefreshKey}`}
                            customerId={c.id}
                            onAction={openAction}
                            onClose={() => setExpanded(null)}
                            readOnly={!canMutate}
                            allowPermanentDelete={allowPermanentDelete}
                            hidePricing={hidePrices}
                            hideFinancials={hideFinancials}
                            onCustomerUpdated={(updated) => {
                              setCustomers((prev) =>
                                prev.map((row) =>
                                  row.id === updated.id ? { ...row, ...updated } : row
                                )
                              );
                            }}
                          />
                          ) : (
                            <TransactionExpandSkeleton />
                          )}
                        </Table.Cell>
                      </Table.Row>
                    )}
                  </Fragment>
                );
              })}
            </Table.Body>
          </DataTable>
            }
          />
        )}
      </DataTableCard>
      </ListPageTableSection>

      {canMutate ? (
        <>
      <AddCustomerChoiceDialog
        open={addChoiceOpen}
        onClose={() => setAddChoiceOpen(false)}
        onContinue={(intake) => {
          setAddChoiceOpen(false);
          navigate(
            intake === "existing" ? "/customers/new?intake=existing" : "/customers/new"
          );
        }}
      />
      <CustomerEditDialog
        customer={editCustomer}
        onClose={closeEdit}
        onSaved={handleEditSaved}
      />
      <CustomerTypeConvertDialog
        customer={convertCustomer}
        onClose={() => setConvertCustomer(null)}
        onConverted={handleTypeConverted}
      />
      <CreateOnTispDialog
        customers={createOnTispCustomers}
        dueDate={createOnTispDueDate}
        loading={createOnTispLoading}
        onDueDateChange={setCreateOnTispDueDate}
        onClose={closeCreateOnTispDialog}
        onSubmit={() => void submitCreateOnTisp()}
      />
      <CreateOnMediaServerDialog
        customers={createOnMediaServerCustomers}
        packageId={createOnMediaServerPackageId}
        loading={createOnMediaServerLoading}
        onPackageIdChange={setCreateOnMediaServerPackageId}
        onClose={closeCreateOnMediaServerDialog}
        onSubmit={() => void submitCreateOnMediaServer()}
      />
      <CustomerActionDialog
        customer={actionCustomer}
        buildings={buildings}
        actionType={actionType}
        actionProductId={actionProductId}
        newApartment={newApartment}
        switchIpAddress={switchIpAddress}
        switchInstallationDate={switchInstallationDate}
        switchInstallationTime={switchInstallationTime}
        switchAssignmentMode={switchAssignmentMode}
        switchTechnicianId={switchTechnicianId}
        cancelNotes={cancelNotes}
        pauseStartDate={pauseStartDate}
        pauseDays={pauseDays}
        pauseReason={pauseReason}
        pauseMode={pauseMode}
        actionPackages={actionPackages}
        apartmentHistory={apartmentHistory}
        upgradeQuote={upgradeQuote}
        upgradeQuoteLoading={upgradeQuoteLoading}
        pendingUpgrade={pendingUpgrade}
        cancellingPendingUpgrade={cancellingPendingUpgrade}
        upgradePaymentMethod={upgradePaymentMethod}
        actionPaymentFrequency={actionPaymentFrequency}
        actionCustomPeriodDays={actionCustomPeriodDays}
        billingPreviewProduct={billingPreviewProduct}
        loading={actionLoading}
        dataLoading={actionDataLoading}
        onClose={closeAction}
        onSubmit={submitAction}
        onProductChange={handleActionProductChange}
        onPaymentFrequencyChange={handleActionPaymentFrequencyChange}
        onCustomPeriodDaysChange={handleCustomPeriodDaysChange}
        onPaymentMethodChange={setUpgradePaymentMethod}
        onCancelPendingUpgrade={handleCancelPendingUpgrade}
        onApartmentChange={setNewApartment}
        onSwitchIpChange={setSwitchIpAddress}
        onSwitchInstallationDateChange={setSwitchInstallationDate}
        onSwitchInstallationTimeChange={setSwitchInstallationTime}
        onSwitchAssignmentModeChange={setSwitchAssignmentMode}
        onSwitchTechnicianIdChange={setSwitchTechnicianId}
        onNotesChange={setCancelNotes}
        onPrepareReinstate={setReinstateCreateInvoice}
        onPauseStartDateChange={setPauseStartDate}
        onPauseDaysChange={setPauseDays}
        onPauseReasonChange={setPauseReason}
        onPauseModeChange={setPauseMode}
      />
      <CustomerImportProgressDialog
        open={importDialogOpen}
        events={importEvents}
        running={importing}
        onClose={() => setImportDialogOpen(false)}
      />

      <ModalShell
        open={bulkCancelOpen}
        onClose={closeBulkCancelDialog}
        maxW="28rem"
      >
        {bulkCancelStep === 1 ? (
          <>
            <Box px={5} pt={5} pb={4} pr={12} borderBottomWidth="1px" borderColor="border.muted">
              <Text fontSize="lg" fontWeight="semibold">
                Cancel subscriptions
              </Text>
              <Text fontSize="sm" color="fg.muted" mt={1}>
                You are about to cancel {activeSelectedIds.length} active subscription
                {activeSelectedIds.length === 1 ? "" : "s"}.
                {selectedIds.size > activeSelectedIds.length
                  ? ` ${selectedIds.size - activeSelectedIds.length} already cancelled will be skipped.`
                  : ""}
              </Text>
            </Box>
            <Stack gap={4} px={5} py={4}>
              <Field.Root required>
                <Field.Label>Reason for cancellation</Field.Label>
                <Textarea
                  value={bulkNotes}
                  onChange={(e) => setBulkNotes(e.target.value)}
                  placeholder="Reason applies to all selected customers…"
                  rows={3}
                />
              </Field.Root>
              <Text fontSize="sm" color="fg.muted">
                Each customer is marked inactive in Zoho Books, the recurring invoice is
                deleted, and TISP service stops now. The ONU and any decoders stay in the
                unit for one month. A reminder is created for that day, listing the equipment
                that customer&apos;s package uses.
              </Text>
              <Flex justify="flex-end" gap={2}>
                <Button variant="ghost" onClick={closeBulkCancelDialog}>
                  Keep subscriptions
                </Button>
                <Button
                  colorPalette="red"
                  disabled={!bulkCancelFormValid}
                  onClick={() => setBulkCancelStep(2)}
                >
                  Continue
                </Button>
              </Flex>
            </Stack>
          </>
        ) : (
          <>
            <Box px={5} pt={5} pb={4} pr={12} borderBottomWidth="1px" borderColor="border.muted">
              <Text fontSize="lg" fontWeight="semibold">
                Confirm cancellation
              </Text>
              <Text fontSize="sm" color="fg.muted" mt={1}>
                Please confirm you want to cancel {activeSelectedIds.length} subscription
                {activeSelectedIds.length === 1 ? "" : "s"}.
              </Text>
            </Box>
            <Stack gap={4} px={5} py={4}>
              <Box bg="red.50" borderRadius="md" px={3} py={3} fontSize="sm" color="red.800">
                This cannot be undone from here. Service stops now. Equipment stays in the
                unit for one month, then a reminder asks the team to collect it.
              </Box>
              <Flex justify="flex-end" gap={2}>
                <Button
                  variant="ghost"
                  disabled={bulkLoading}
                  onClick={() => setBulkCancelStep(1)}
                >
                  Go back
                </Button>
                <Button
                  colorPalette="red"
                  loading={bulkLoading}
                  disabled={!bulkCancelFormValid}
                  onClick={() => void submitBulkCancel()}
                >
                  Yes, cancel subscriptions
                </Button>
              </Flex>
            </Stack>
          </>
        )}
      </ModalShell>
        </>
      ) : null}
      <CreateActionDialog
        open={Boolean(reminderCustomer)}
        customer={reminderCustomer}
        onClose={() => setReminderCustomer(null)}
      />
      {canMutate && expanded == null ? (
        <Box display={{ base: "block", lg: "none" }} h="4.5rem" aria-hidden flexShrink={0} />
      ) : null}
    </ListPageStack>
  );
}

function CustomerStatusText({ customer }: { customer: Customer }) {
  if (displayCustomerStatus(customer) === "Paused Indefinitely") {
    return (
      <Stack gap={0.5}>
        <TextStatus status="Paused indefinitely" />
        <Text fontSize="xs" color="purple.700" textTransform="none">
          {customer.pauseReason ? customer.pauseReason : "Services and billing stopped"}
        </Text>
      </Stack>
    );
  }
  const pauseBalance = resolvePauseBalance(customer);
  const creditDays =
    customer.pauseCreditDays != null && customer.pauseCreditDays > 0
      ? customer.pauseCreditDays
      : pauseAwayDays(customer.pauseStartDate, customer.pauseEndDate);
  const showCredit =
    creditDays > 0 &&
    (displayCustomerStatus(customer) === "Paused" || !customer.pauseCreditAppliedAt);
  const showBalance =
    displayCustomerStatus(customer) === "Paused" ||
    pauseBalance.used > 0 ||
    pauseBalance.exhausted;
  return (
    <Stack gap={0.5}>
      <TextStatus status={displayCustomerStatus(customer)} />
      {showBalance ? (
        <Text fontSize="xs" color={pauseBalance.exhausted ? "red.700" : "blue.700"} textTransform="none">
          {pauseBalanceLabel(pauseBalance)}
        </Text>
      ) : showCredit ? (
        <Text fontSize="xs" color="blue.700" textTransform="none">
          {pauseCreditLabel(creditDays)}{" "}
          {customer.pauseCreditAppliedAt ? "credited" : "credit on next sub"}
        </Text>
      ) : null}
    </Stack>
  );
}

function PaymentFrequencyText({ customer }: { customer: Customer }) {
  if (customer.paymentFrequency === "custom" && customer.customPeriodDays) {
    return <>Custom ({customer.customPeriodDays} days)</>;
  }
  return <>{customer.paymentFrequency}</>;
}
