import { useEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Box, Flex, Text } from "@chakra-ui/react";
import type { PlaceholderOption } from "../../lib/emailPlaceholders";
import { FLOATING_MENU_Z_INDEX } from "./floatingMenu";

export type PlaceholderSuggestMenuProps = {
  open: boolean;
  anchor: DOMRect | null;
  query: string;
  options: PlaceholderOption[];
  highlight: number;
  onQueryChange: (query: string) => void;
  onHighlight: (index: number) => void;
  onSelect: (key: string) => void;
  onClose: () => void;
  onSearchFocus: () => void;
  onSearchBlur: (next: EventTarget | null) => void;
  menuRef: RefObject<HTMLDivElement | null>;
};

function menuBox(anchor: DOMRect) {
  const margin = 8;
  const width = Math.min(340, window.innerWidth - margin * 2);
  const desired = 300;
  const spaceBelow = window.innerHeight - anchor.bottom - margin;
  const spaceAbove = anchor.top - margin;
  const placeAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(140, Math.min(desired, placeAbove ? spaceAbove : spaceBelow));
  const left = Math.min(Math.max(margin, anchor.left), window.innerWidth - width - margin);
  const top = placeAbove
    ? Math.max(margin, anchor.top - margin - maxHeight)
    : anchor.bottom + margin;
  return { top, left, width, maxHeight };
}

export function PlaceholderSuggestMenu({
  open,
  anchor,
  query,
  options,
  highlight,
  onQueryChange,
  onHighlight,
  onSelect,
  onClose,
  onSearchFocus,
  onSearchBlur,
  menuRef,
}: PlaceholderSuggestMenuProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const active = options.length ? Math.min(highlight, options.length - 1) : 0;

  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [open, active, options]);

  if (!open || !anchor || typeof document === "undefined") return null;
  const box = menuBox(anchor);

  return createPortal(
    <Box
      ref={menuRef}
      data-placeholder-suggest=""
      role="listbox"
      aria-label="Email variables"
      position="fixed"
      top={`${box.top}px`}
      left={`${box.left}px`}
      w={`${box.width}px`}
      maxH={`${box.maxHeight}px`}
      zIndex={FLOATING_MENU_Z_INDEX}
      bg="bg.panel"
      borderWidth="1px"
      borderColor="border"
      borderRadius="md"
      boxShadow="lg"
      display="flex"
      flexDirection="column"
      overflow="hidden"
      onMouseDown={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("input")) return;
        event.preventDefault();
      }}
    >
      <Box px={2} pt={2} pb={1.5} borderBottomWidth="1px" borderColor="border" flexShrink={0}>
        <input
          aria-label="Search variables"
          value={query}
          placeholder="Search variables"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onQueryChange(event.target.value)}
          onFocus={onSearchFocus}
          onBlur={(event) => onSearchBlur(event.relatedTarget)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
              return;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (!options.length) return;
              onHighlight((active + 1) % options.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (!options.length) return;
              onHighlight((active - 1 + options.length) % options.length);
            } else if (event.key === "Enter" || event.key === "Tab") {
              const option = options[active];
              if (!option) return;
              event.preventDefault();
              onSelect(option.key);
            }
          }}
          style={{
            width: "100%",
            border: "1px solid var(--chakra-colors-border)",
            borderRadius: "6px",
            padding: "6px 8px",
            fontSize: "0.8125rem",
            outline: "none",
            background: "transparent",
          }}
        />
      </Box>
      <Box ref={listRef} overflowY="auto" py={1} flex="1" minH={0}>
        {options.length === 0 ? (
          <Text px={3} py={2} fontSize="sm" color="fg.muted">
            No matching variables
          </Text>
        ) : (
          options.map((option, index) => {
            const selected = index === active;
            return (
              <Flex
                key={option.key}
                data-index={index}
                role="option"
                aria-selected={selected}
                align="baseline"
                justify="space-between"
                gap={3}
                px={3}
                py={1.5}
                cursor="pointer"
                bg={selected ? "brand.50" : "transparent"}
                _hover={{ bg: selected ? "brand.50" : "bg.muted" }}
                onMouseEnter={() => onHighlight(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelect(option.key);
                }}
              >
                <Text fontSize="sm" fontWeight="600" lineClamp={1}>
                  {option.label}
                </Text>
                <Text
                  fontSize="xs"
                  color="fg.muted"
                  fontFamily="mono"
                  flexShrink={0}
                >{`{{${option.key}}}`}</Text>
              </Flex>
            );
          })
        )}
      </Box>
    </Box>,
    document.body
  );
}
