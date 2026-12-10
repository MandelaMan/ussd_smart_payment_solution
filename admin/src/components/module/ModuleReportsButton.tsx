import { useState, type ReactNode } from "react";
import { Box, Button, Dialog, Flex, Menu, Portal, Text } from "@chakra-ui/react";
import { FiBarChart2, FiChevronDown, FiChevronRight, FiDownload } from "react-icons/fi";
import { useAuth } from "../../lib/authContext";
import { canViewModuleReports } from "../../lib/rbac";
import {
  MODULE_REPORT_LABELS,
  type ModuleReportKey,
} from "../../lib/moduleReports";
import { ReportLibrary } from "../../pages/ReportsPage";
import { AppDialog } from "../ui/AppDialog";
import { FLOATING_MENU_Z_INDEX } from "../ui/floatingMenu";
import {
  DEFAULT_EXPORT_FORMATS,
  type ExportColumnOption,
  type ExportFormat,
  type ExportOptions,
  type ExportScope,
  type ExportSortDir,
  type ExportSortOption,
} from "../../lib/tableExport";
import { ExportScopeDialog } from "../ui/ExportScopeDialog";

export type ModuleTableExportProps = {
  entityLabel?: string;
  viewCount: number;
  totalCount: number;
  formats?: ExportFormat[];
  columnOptions?: ExportColumnOption[];
  sortOptions?: ExportSortOption[];
  defaultSort?: { sortBy: string; sortDir: ExportSortDir };
  loading?: boolean;
  onExport: (
    scope: ExportScope,
    format: ExportFormat,
    options?: ExportOptions
  ) => Promise<void>;
};

/** Extra row in the shared Reports menu. An icon is required so every module lines up. */
export type ModuleReportMenuAction = {
  value: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
};

type Props = {
  moduleKey: ModuleReportKey;
  /** Table/list export with scope dialog — shown as the first item under Reports. */
  tableExport?: ModuleTableExportProps | null;
  /** One-click export (no scope dialog), e.g. billing CSV. */
  quickExport?: { label?: string; loading?: boolean; onClick: () => void } | null;
  size?: "sm" | "md";
  /** Extra actions after Export and before the report library. */
  extraItems?: ModuleReportMenuAction[] | null;
};

const MENU_ICON_PROPS = { size: 15, "aria-hidden": true } as const;

function ReportsMenuItem({
  value,
  label,
  hint,
  icon,
  disabled,
  onClick,
  trailing,
}: {
  value: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  trailing?: ReactNode;
}) {
  return (
    <Menu.Item
      value={value}
      disabled={disabled}
      onClick={onClick}
      borderRadius="md"
      px={2.5}
      py={hint ? 2 : 1.5}
      gap={2.5}
      alignItems="center"
      fontSize="sm"
      fontWeight="medium"
      color="fg"
      _highlighted={{ bg: "brand.50" }}
      _disabled={{ opacity: 0.5, cursor: "not-allowed" }}
    >
      <Box
        as="span"
        display="inline-flex"
        alignItems="center"
        justifyContent="center"
        boxSize="16px"
        flexShrink={0}
        color="brand.700"
      >
        {icon}
      </Box>
      <Box flex="1" minW={0}>
        <Text fontSize="sm" fontWeight="medium" lineHeight="1.25" color="inherit">
          {label}
        </Text>
        {hint ? (
          <Text fontSize="xs" fontWeight="normal" color="fg.muted" lineHeight="1.3" mt={0.5}>
            {hint}
          </Text>
        ) : null}
      </Box>
      {trailing ? (
        <Box as="span" display="inline-flex" color="fg.subtle" flexShrink={0}>
          {trailing}
        </Box>
      ) : null}
    </Menu.Item>
  );
}

function ReportsMenuLabel({ children }: { children: ReactNode }) {
  return (
    <Text
      px={2.5}
      pt={1.5}
      pb={1}
      fontSize="2xs"
      fontWeight="semibold"
      letterSpacing="0.06em"
      textTransform="uppercase"
      color="fg.subtle"
    >
      {children}
    </Text>
  );
}

/**
 * Header control: Reports menu with optional table Export + module report library.
 */
export function ModuleReportsButton({
  moduleKey,
  tableExport = null,
  quickExport = null,
  size = "sm",
  extraItems,
}: Props) {
  const { user } = useAuth();
  const canBrowse = canViewModuleReports(user, moduleKey);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const hasExport = Boolean(tableExport || quickExport);
  const extraActions = extraItems ?? [];
  const hasExtra = extraActions.length > 0;
  const hasDataActions = hasExport || hasExtra;
  const dataActionCount = (hasExport ? 1 : 0) + extraActions.length;
  const moduleLabel = MODULE_REPORT_LABELS[moduleKey];

  if (!canBrowse && !hasExport && !hasExtra) return null;

  async function handleExportConfirm(
    scope: ExportScope,
    format: ExportFormat,
    options?: ExportOptions
  ) {
    if (!tableExport) return;
    setConfirming(true);
    try {
      await tableExport.onExport(scope, format, options);
      setExportOpen(false);
    } finally {
      setConfirming(false);
    }
  }

  return (
    <>
      <Menu.Root positioning={{ placement: "bottom-end", gutter: 6 }}>
        <Menu.Trigger asChild>
          <Button
            size={size}
            variant="outline"
            colorPalette="brand"
            gap={1.5}
            loading={Boolean(tableExport?.loading || quickExport?.loading)}
          >
            <FiBarChart2 {...MENU_ICON_PROPS} />
            Reports
            <Box as="span" display="inline-flex" opacity={0.75}>
              <FiChevronDown size={14} aria-hidden />
            </Box>
          </Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner zIndex={FLOATING_MENU_Z_INDEX}>
            <Menu.Content
              zIndex={FLOATING_MENU_Z_INDEX}
              minW="248px"
              py={1.5}
              px={1.5}
              borderRadius="xl"
              boxShadow="lg"
              bg="bg.panel"
              borderWidth="1px"
              borderColor="border"
            >
              {hasDataActions ? (
                <>
                  {canBrowse || dataActionCount > 1 ? (
                    <ReportsMenuLabel>Data</ReportsMenuLabel>
                  ) : null}
                  {tableExport ? (
                    <ReportsMenuItem
                      value="export"
                      label="Export"
                      hint="Download the current table"
                      icon={<FiDownload {...MENU_ICON_PROPS} />}
                      onClick={() => setExportOpen(true)}
                    />
                  ) : null}
                  {quickExport && !tableExport ? (
                    <ReportsMenuItem
                      value="export"
                      label={quickExport.label || "Export"}
                      hint="Download this view"
                      icon={<FiDownload {...MENU_ICON_PROPS} />}
                      onClick={() => quickExport.onClick()}
                    />
                  ) : null}
                  {extraActions.map((action) => (
                    <ReportsMenuItem
                      key={action.value}
                      value={action.value}
                      label={action.label}
                      hint={action.hint}
                      icon={action.icon}
                      disabled={action.disabled}
                      onClick={action.onClick}
                    />
                  ))}
                </>
              ) : null}
              {hasDataActions && canBrowse ? <Menu.Separator my={1.5} mx={1} /> : null}
              {canBrowse ? (
                <>
                  {hasDataActions ? <ReportsMenuLabel>Library</ReportsMenuLabel> : null}
                  <ReportsMenuItem
                    value="library"
                    label="Report library"
                    hint={`${moduleLabel} reports`}
                    icon={<FiBarChart2 {...MENU_ICON_PROPS} />}
                    trailing={<FiChevronRight size={14} aria-hidden />}
                    onClick={() => setLibraryOpen(true)}
                  />
                </>
              ) : null}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>

      {tableExport ? (
        <ExportScopeDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          entityLabel={tableExport.entityLabel || "records"}
          viewCount={tableExport.viewCount}
          totalCount={tableExport.totalCount}
          formats={tableExport.formats || DEFAULT_EXPORT_FORMATS}
          columnOptions={tableExport.columnOptions}
          sortOptions={tableExport.sortOptions}
          defaultSort={tableExport.defaultSort}
          confirming={confirming || Boolean(tableExport.loading)}
          onConfirm={(scope, format, options) =>
            void handleExportConfirm(scope, format, options)
          }
        />
      ) : null}

      <AppDialog
        open={libraryOpen}
        onOpenChange={(d) => setLibraryOpen(d.open)}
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
          <Flex align="center" justify="space-between" gap={3}>
            <Text fontSize="lg" fontWeight="semibold" lineHeight="1.25">
              {MODULE_REPORT_LABELS[moduleKey]} reports
            </Text>
          </Flex>
        </Box>
        <Dialog.Body px={5} py={4} flex="1" minH={0} overflowY="auto">
          <ReportLibrary moduleKey={moduleKey} embedded />
        </Dialog.Body>
        <Dialog.Footer
          px={5}
          py={3}
          borderTopWidth="1px"
          borderColor="border.muted"
          flexShrink={0}
        >
          <Button size="sm" variant="ghost" onClick={() => setLibraryOpen(false)}>
            Close
          </Button>
        </Dialog.Footer>
      </AppDialog>
    </>
  );
}
