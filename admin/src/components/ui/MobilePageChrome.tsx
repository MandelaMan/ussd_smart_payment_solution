import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  IconButton,
  InputGroup,
  Text,
} from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { FiArrowLeft, FiFilter, FiSearch } from "react-icons/fi";
import { HiOutlineSortDescending } from "react-icons/hi";
import { Link } from "react-router-dom";
import { useMobileSearchOptional } from "../../lib/mobileSearch";
import { MOBILE_BOTTOM_NAV_OFFSET } from "../../lib/mobileNav";
import { scrollAppToTop } from "../ScrollToTop";
import { NotificationBell } from "../notifications/NotificationBell";
import { MobileFixedHeader } from "./MobileFixedHeader";
import { mobileStickyHeaderProps } from "./pageLayout";
import { DeferredSearchInput } from "./DeferredSearchInput";
import { MobileFilterSheet } from "./MobileFilterSheet";

export type MobileFilterChip = {
  key: string;
  label: string;
  active?: boolean;
  onClick?: () => void;
};

export type MobileSortOption = {
  key: string;
  label: string;
  active?: boolean;
  direction?: "asc" | "desc";
  onClick: () => void;
};

type MobilePageChromeProps = {
  title: string;
  description?: string;
  chips?: MobileFilterChip[];
  chipsTrailing?: ReactNode;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  /** Pause before `onSearchChange`. Default matches list-page search debounce. */
  searchDelayMs?: number;
  searchPlaceholder?: string;
  /** Advanced filters rendered in a bottom sheet on mobile. */
  filterContent?: ReactNode;
  activeFilterCount?: number;
  onClearFilters?: () => void;
  filterTitle?: string;
  /** Sort options shown in a bottom sheet from the chips-row sort control. */
  sortOptions?: MobileSortOption[];
  sortTitle?: string;
  headerActions?: ReactNode;
  desktopActions?: ReactNode;
  /** Desktop only: sits beside the page title (e.g. primary buttons). */
  titleActions?: ReactNode;
  children?: ReactNode;
};

const iconBtnBase = {
  variant: "ghost" as const,
  size: "md" as const,
  minW: "40px",
  h: "40px",
  borderRadius: "full",
  flexShrink: 0,
};

export function MobilePageChrome({
  title,
  description,
  chips,
  chipsTrailing,
  searchValue,
  onSearchChange,
  searchDelayMs = 350,
  searchPlaceholder = "Search…",
  filterContent,
  activeFilterCount = 0,
  onClearFilters,
  filterTitle = "Filters",
  sortOptions,
  sortTitle = "Sort by",
  headerActions,
  desktopActions,
  titleActions,
  children,
}: MobilePageChromeProps) {
  const mobileSearch = useMobileSearchOptional();
  const bindSearchValue = mobileSearch?.bindSearchValue;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const hasSearch = searchValue !== undefined && onSearchChange !== undefined;
  const hasFilters = Boolean(filterContent);
  const hasSort = Boolean(sortOptions && sortOptions.length > 0);
  const hasChipRow =
    (chips && chips.length > 0) || hasFilters || hasSort || Boolean(chipsTrailing);
  const searchOpen = Boolean(hasSearch && mobileSearch?.searchOpen);
  const activeSort = sortOptions?.find((option) => option.active);

  useEffect(() => {
    if (!hasSearch || !bindSearchValue) return;
    bindSearchValue(searchValue ?? "");
  }, [hasSearch, searchValue, bindSearchValue]);

  useEffect(() => {
    if (!searchOpen) return;
    searchInputRef.current?.focus();
    const main = document.querySelector<HTMLElement>("[data-app-scroll-root]");
    if (main) {
      main.scrollTo({ top: 0, left: 0, behavior: "auto" });
      main.scrollTop = 0;
    }
  }, [searchOpen]);

  function openSearch() {
    mobileSearch?.setSearchOpen(true);
  }

  function closeSearch() {
    onSearchChange?.("");
    mobileSearch?.closeSearch();
  }

  return (
    <Box mb={{ base: 0, lg: 0 }} minW={0} maxW="100%">
      <MobileFixedHeader
        headerProps={{
          ...mobileStickyHeaderProps,
          bg: "bg.panel",
          pb: hasChipRow && !searchOpen ? 3 : 2.5,
        }}
      >
        {searchOpen && hasSearch ? (
          <Flex align="center" gap={2} py={1} minW={0}>
            <IconButton
              aria-label="Back"
              {...iconBtnBase}
              onClick={closeSearch}
            >
              <FiArrowLeft size={20} />
            </IconButton>
            <InputGroup flex={1} minW={0} startElement={<FiSearch size={16} />}>
              <DeferredSearchInput
                ref={searchInputRef}
                size="md"
                h="44px"
                placeholder={searchPlaceholder}
                value={searchValue}
                delayMs={searchDelayMs}
                onDraftChange={(next) => mobileSearch?.setSearchValue(next)}
                onChange={onSearchChange}
                borderRadius="full"
                bg="bg.muted"
                border="none"
                boxShadow="none"
                autoComplete="chrome-off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                name="mobile-page-search"
                data-1p-ignore=""
                data-lpignore="true"
                data-form-type="other"
                autoFocus
                _focusVisible={{
                  bg: "bg.panel",
                  border: "1px solid",
                  borderColor: "brand.500",
                  boxShadow: "none",
                  outline: "none",
                }}
              />
            </InputGroup>
            <NotificationBell compact />
          </Flex>
        ) : (
          <>
            <Flex align="center" justify="space-between" gap={3} minH="44px">
              <Heading
                size="2xl"
                fontWeight="bold"
                lineHeight="1.15"
                letterSpacing="-0.03em"
                color="fg"
                truncate
              >
                {title}
              </Heading>
              <Flex align="center" gap={1} flexShrink={0}>
                {headerActions}
                <NotificationBell compact />
                {hasSearch ? (
                  <IconButton
                    aria-label="Search"
                    {...iconBtnBase}
                    bg={searchValue?.trim() ? "brand.50" : "gray.100"}
                    color={searchValue?.trim() ? "brand.700" : "gray.700"}
                    onClick={openSearch}
                    _hover={{ bg: searchValue?.trim() ? "brand.100" : "gray.200" }}
                  >
                    <FiSearch size={18} />
                  </IconButton>
                ) : null}
              </Flex>
            </Flex>

            {hasChipRow ? (
              <Flex align="center" gap={2} mt={3} minW={0}>
                {chips && chips.length > 0 ? (
                  <Flex
                    flex={1}
                    gap={2}
                    overflowX="auto"
                    py={0.5}
                    minW={0}
                    pr={1}
                    css={{
                      scrollbarWidth: "none",
                      "&::-webkit-scrollbar": { display: "none" },
                      WebkitOverflowScrolling: "touch",
                    }}
                  >
                    {chips.map((chip) => (
                      <Button
                        key={chip.key}
                        type="button"
                        flexShrink={0}
                        px={4}
                        py={1.5}
                        h="auto"
                        minH="34px"
                        borderRadius="full"
                        fontSize="sm"
                        fontWeight="semibold"
                        whiteSpace="nowrap"
                        lineHeight="1.25"
                        variant={chip.active ? "solid" : "subtle"}
                        colorPalette={chip.active ? "brand" : "gray"}
                        bg={chip.active ? "brand.600" : "gray.100"}
                        color={chip.active ? "white" : "gray.700"}
                        onClick={() => {
                          chip.onClick?.();
                          scrollAppToTop();
                          requestAnimationFrame(() => scrollAppToTop());
                        }}
                        _hover={{
                          bg: chip.active ? "brand.700" : "gray.200",
                        }}
                      >
                        {chip.label}
                      </Button>
                    ))}
                  </Flex>
                ) : (
                  <Box flex={1} />
                )}

                <Flex align="center" gap={2} flexShrink={0} pl={2} ml={0.5}>
                {hasFilters ? (
                  <Box position="relative" flexShrink={0}>
                    <IconButton
                      aria-label="More filters"
                      {...iconBtnBase}
                      minW="34px"
                      h="34px"
                      bg={activeFilterCount > 0 ? "brand.50" : "gray.100"}
                      color={activeFilterCount > 0 ? "brand.700" : "gray.700"}
                      onClick={() => setFilterOpen(true)}
                      _hover={{ bg: activeFilterCount > 0 ? "brand.100" : "gray.200" }}
                    >
                      <FiFilter size={16} />
                    </IconButton>
                    {activeFilterCount > 0 ? (
                      <Badge
                        position="absolute"
                        top="-2px"
                        right="-2px"
                        colorPalette="brand"
                        borderRadius="full"
                        minW="16px"
                        h="16px"
                        display="flex"
                        alignItems="center"
                        justifyContent="center"
                        fontSize="2xs"
                        px={1}
                      >
                        {activeFilterCount}
                      </Badge>
                    ) : null}
                  </Box>
                ) : null}

                {hasSort ? (
                  <IconButton
                    aria-label={
                      activeSort
                        ? `Sort by ${activeSort.label}${activeSort.direction ? `, ${activeSort.direction}` : ""}`
                        : "Sort"
                    }
                    {...iconBtnBase}
                    minW="34px"
                    h="34px"
                    bg={activeSort ? "brand.50" : "transparent"}
                    color={activeSort ? "brand.700" : "gray.700"}
                    onClick={() => setSortOpen(true)}
                    _hover={{ bg: "bg.muted" }}
                  >
                    <HiOutlineSortDescending size={20} />
                  </IconButton>
                ) : null}

                {chipsTrailing ? <Box flexShrink={0}>{chipsTrailing}</Box> : null}
                </Flex>
              </Flex>
            ) : null}
          </>
        )}
      </MobileFixedHeader>

      {hasFilters && !searchOpen ? (
        <MobileFilterSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title={filterTitle}
          onClear={onClearFilters}
        >
          {filterContent}
        </MobileFilterSheet>
      ) : null}

      {hasSort && !searchOpen ? (
        <MobileFilterSheet
          open={sortOpen}
          onClose={() => setSortOpen(false)}
          title={sortTitle}
          clearLabel="Done"
          onClear={() => setSortOpen(false)}
        >
          <Flex direction="column" gap={2}>
            {sortOptions!.map((option) => (
              <Button
                key={option.key}
                type="button"
                variant={option.active ? "solid" : "outline"}
                colorPalette={option.active ? "brand" : "gray"}
                justifyContent="space-between"
                borderRadius="lg"
                h="48px"
                px={4}
                onClick={() => {
                  option.onClick();
                  setSortOpen(false);
                  scrollAppToTop();
                  requestAnimationFrame(() => scrollAppToTop());
                }}
              >
                <Text fontWeight="semibold">{option.label}</Text>
                {option.active && option.direction ? (
                  <Text fontSize="xs" opacity={0.85} textTransform="uppercase">
                    {option.direction}
                  </Text>
                ) : null}
              </Button>
            ))}
          </Flex>
        </MobileFilterSheet>
      ) : null}

      <Flex
        display={{ base: "none", lg: "flex" }}
        align="center"
        gap={4}
        minW={0}
        w="full"
        py={1}
      >
        <Flex align="center" gap={4} flexShrink={0} minW={0}>
          <Box>
            <Heading size="lg">{title}</Heading>
            {description ? (
              <Text fontSize="sm" color="fg.muted" mt={0.5}>
                {description}
              </Text>
            ) : null}
          </Box>
          {titleActions ? (
            <Flex align="center" gap={2} flexShrink={0}>
              {titleActions}
            </Flex>
          ) : null}
        </Flex>
        <Flex flex="1" minW={0} justify="flex-end" align="center">
          {desktopActions ?? (titleActions ? null : headerActions)}
        </Flex>
      </Flex>

      {children}
    </Box>
  );
}

/** Fixed circular FAB — primary create action on mobile list pages. */
export function MobileFAB({
  children,
  onClick,
  to,
  "aria-label": ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  to?: string;
  "aria-label"?: string;
}) {
  const mobileSearch = useMobileSearchOptional();
  if (mobileSearch?.searchOpen) return null;

  const shared = {
    position: "fixed" as const,
    bottom: `calc(${MOBILE_BOTTOM_NAV_OFFSET} + var(--app-fixed-bottom, 0px))`,
    right: 4,
    zIndex: 25,
    display: { base: "flex", lg: "none" } as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    w: "56px",
    h: "56px",
    minW: "56px",
    minH: "56px",
    borderRadius: "full",
    bg: "brand.600",
    color: "white",
    boxShadow: "0 4px 20px rgba(22, 106, 130, 0.45)",
    fontSize: "xl",
    p: 0,
  };

  if (to) {
    return (
      <IconButton
        asChild
        aria-label={ariaLabel}
        {...shared}
        _hover={{ bg: "brand.700", transform: "scale(1.04)" }}
        _active={{ transform: "scale(0.96)" }}
      >
        <Link to={to}>{children}</Link>
      </IconButton>
    );
  }

  return (
    <IconButton
      aria-label={ariaLabel}
      onClick={onClick}
      {...shared}
      _hover={{ bg: "brand.700", transform: "scale(1.04)" }}
      _active={{ transform: "scale(0.96)" }}
    >
      {children}
    </IconButton>
  );
}
