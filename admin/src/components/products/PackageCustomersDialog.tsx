import { useEffect, useState } from "react";
import { Box, Dialog, Flex, Table, Text } from "@chakra-ui/react";
import {
  api,
  formatCurrency,
  type Customer,
  type ListPagination,
  type Product,
} from "../../lib/api";
import {
  CUSTOMER_EXPORT_COLUMN_OPTIONS,
  CUSTOMER_EXPORT_SORT_OPTIONS,
} from "../../lib/customerExportColumns";
import { displayCustomerStatus } from "../../lib/customerStatus";
import { customerDisplayTitle, customerUnitLine } from "../../lib/premise";
import type { ExportFormat, ExportOptions, ExportScope } from "../../lib/tableExport";
import { useTableSort } from "../../hooks/useTableSort";
import { AppDialog } from "../ui/AppDialog";
import { DataTableExportButton } from "../ui/DataTableExportButton";
import { DataTableSortHeader, dataTableCellProps } from "../ui/DataTable";
import { DisplayText } from "../ui/DisplayText";
import { PaginationBar } from "../ui/PaginationBar";
import { TextStatus } from "../ui/TextStatus";
import { toaster } from "../ui/toaster";
import { formatTitleCase } from "../../lib/formatText";

const PAGE_SIZE = 20;

type SortKey = "customerName" | "customerNumber" | "apartmentNumber" | "subscriptionStatus";

type Props = {
  product: Product | null;
  onClose: () => void;
  canExport: boolean;
  hidePrices: boolean;
  allowDstvSerial: boolean;
};

function packageTitle(product: Product) {
  if (product.categoryCode === "dstv_only") return "DSTV Only";
  return formatTitleCase(product.planName || product.name);
}

function PackageFact({ label, value }: { label: string; value: string }) {
  return (
    <Box minW={0}>
      <Text
        fontSize="2xs"
        fontWeight="semibold"
        color="fg.muted"
        textTransform="uppercase"
        letterSpacing="0.04em"
        lineHeight="1.2"
      >
        {label}
      </Text>
      <Text fontSize="sm" fontWeight="medium" color="fg" mt={0.5} lineHeight="1.3">
        {value}
      </Text>
    </Box>
  );
}

function packageFacts(product: Product, hidePrices: boolean) {
  const extra = Number(product.extraBandwidth || 0);
  const totalBandwidth = Number(product.mbps || 0) + extra;
  const isDstvOnly = product.categoryCode === "dstv_only";
  const facts: Array<{ label: string; value: string }> = [
    { label: "Building", value: formatTitleCase(product.buildingName) || "—" },
    {
      label: "Premise",
      value: product.premiseType === "shop" ? "Shop" : "Apartment",
    },
  ];
  if (product.categoryName) {
    facts.push({ label: "Category", value: formatTitleCase(product.categoryName) });
  }
  facts.push({
    label: "Speed",
    value: isDstvOnly ? "—" : `${totalBandwidth} Mbps`,
  });
  if (!hidePrices) {
    facts.push({ label: "Price", value: formatCurrency(product.price) });
  }
  facts.push({
    label: "Billing",
    value: formatTitleCase(product.paymentFrequency) || "—",
  });
  return facts;
}

export function PackageCustomersDialog({
  product,
  onClose,
  canExport,
  hidePrices,
  allowDstvSerial,
}: Props) {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Customer[]>([]);
  const [pagination, setPagination] = useState<ListPagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    pages: 1,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const { sorts, toggleSort, sortQuery } = useTableSort<SortKey>([
    { sortBy: "customerName", sortDir: "asc" },
  ]);

  useEffect(() => {
    setPage(1);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .listCustomers({
        productId: String(product.id),
        page: String(page),
        limit: String(PAGE_SIZE),
        sortBy: sortQuery.sortBy,
        sortDir: sortQuery.sortDir,
      })
      .then((res) => {
        if (cancelled) return;
        setRows(res.data);
        setPagination(res.pagination);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRows([]);
        setError(err instanceof Error ? err.message : "Failed to load customers");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product, page, sortQuery.sortBy, sortQuery.sortDir]);

  async function handleExport(
    scope: ExportScope,
    format: ExportFormat,
    options?: ExportOptions
  ) {
    if (!product) return;
    setExporting(true);
    try {
      const params: Record<string, string> = {
        productId: String(product.id),
        sortBy: options?.sortBy || sortQuery.sortBy,
        sortDir: options?.sortBy ? options.sortDir || "asc" : sortQuery.sortDir,
        scope,
      };
      if (scope === "view") {
        params.page = String(page);
        params.limit = String(PAGE_SIZE);
      }
      if (options?.columns && options.columns !== "all") {
        params.columns = options.columns.join(",");
      }
      const tags = [packageTitle(product), product.buildingName].filter(Boolean);
      await api.exportCustomers(params, format, tags);
    } catch (err) {
      toaster.create({
        title: err instanceof Error ? err.message : "Export failed",
        type: "error",
      });
    } finally {
      setExporting(false);
    }
  }

  const columnOptions = CUSTOMER_EXPORT_COLUMN_OPTIONS.filter((col) => {
    if (!allowDstvSerial && col.key === "dstvDecoderSerial") return false;
    if (hidePrices && col.key === "packagePrice") return false;
    return true;
  });
  const sortOptions = CUSTOMER_EXPORT_SORT_OPTIONS.filter(
    (option) => !hidePrices || option.key !== "packagePrice"
  );

  return (
    <AppDialog open={product != null} onOpenChange={(details) => !details.open && onClose()} maxW="5xl">
      <Dialog.Header
        display="block"
        borderBottomWidth="1px"
        borderColor="border.muted"
        w="full"
        px={{ base: 4, sm: 5 }}
        py={4}
        pr={{ base: 14, sm: 16 }}
      >
        <Box flex="1" w="full" minW={0}>
          <Flex w="full" align="center" justify="space-between" gap={3} minW={0}>
            <Dialog.Title lineHeight="short" minW={0}>
              {product ? packageTitle(product) : "Customers"}
            </Dialog.Title>
            {canExport && product ? (
              <Box flexShrink={0}>
                <DataTableExportButton
                  entityLabel="customers"
                  viewCount={rows.length}
                  totalCount={pagination.total}
                  columnOptions={columnOptions}
                  sortOptions={sortOptions}
                  defaultSort={{
                    sortBy: sorts[0]?.sortBy ?? "customerName",
                    sortDir: sorts[0]?.sortDir ?? "asc",
                  }}
                  loading={exporting}
                  onExport={handleExport}
                />
              </Box>
            ) : null}
          </Flex>
          {product ? (
            <Flex mt={3} columnGap={6} rowGap={3} wrap="wrap" align="flex-start">
              {packageFacts(product, hidePrices).map((fact) => (
                <PackageFact key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </Flex>
          ) : null}
        </Box>
      </Dialog.Header>
      <Dialog.Body py={4}>
        {error ? (
          <Text color="fg.muted" fontSize="sm">
            {error}
          </Text>
        ) : loading && rows.length === 0 ? (
          <Text color="fg.muted" fontSize="sm">
            Loading customers…
          </Text>
        ) : rows.length === 0 ? (
          <Text color="fg.muted" fontSize="sm">
            No customers are assigned to this package.
          </Text>
        ) : (
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <DataTableSortHeader
                    label="Customer #"
                    column="customerNumber"
                    sorts={sorts}
                    onSort={(column, defaultDir, additive) => {
                      toggleSort(column, defaultDir, additive);
                      setPage(1);
                    }}
                  />
                  <DataTableSortHeader
                    label="Customer"
                    column="customerName"
                    sorts={sorts}
                    onSort={(column, defaultDir, additive) => {
                      toggleSort(column, defaultDir, additive);
                      setPage(1);
                    }}
                  />
                  <DataTableSortHeader
                    label="Unit"
                    column="apartmentNumber"
                    sorts={sorts}
                    onSort={(column, defaultDir, additive) => {
                      toggleSort(column, defaultDir, additive);
                      setPage(1);
                    }}
                  />
                  <DataTableSortHeader
                    label="Status"
                    column="subscriptionStatus"
                    sorts={sorts}
                    onSort={(column, defaultDir, additive) => {
                      toggleSort(column, defaultDir, additive);
                      setPage(1);
                    }}
                  />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((customer) => (
                  <Table.Row key={customer.id} opacity={loading ? 0.6 : 1}>
                    <Table.Cell {...dataTableCellProps} fontFamily="mono" color="brand.700">
                      {customer.customerNumber}
                    </Table.Cell>
                    <Table.Cell {...dataTableCellProps}>
                      <DisplayText
                        value={customerDisplayTitle(customer) || customer.fullName}
                        maxLength={null}
                        fontWeight="semibold"
                      />
                    </Table.Cell>
                    <Table.Cell {...dataTableCellProps}>
                      {customerUnitLine(customer) || "—"}
                    </Table.Cell>
                    <Table.Cell {...dataTableCellProps}>
                      <TextStatus status={displayCustomerStatus(customer)} />
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>
        )}
        <PaginationBar
          pagination={pagination}
          onPageChange={setPage}
          itemLabel="customers"
        />
      </Dialog.Body>
    </AppDialog>
  );
}
