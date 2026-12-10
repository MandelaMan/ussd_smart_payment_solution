import { useMemo, useRef, useState } from "react";
import { Box, Flex, IconButton, Text } from "@chakra-ui/react";
import { FiX } from "react-icons/fi";
import { fieldControlStyles } from "../../theme";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Props = {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions: string[];
  /** Addresses that should not be offered (e.g. the To recipient). */
  exclude?: string[];
  disabled?: boolean;
  placeholder?: string;
};

export function CcEmailInput({
  value,
  onChange,
  suggestions,
  exclude = [],
  disabled,
  placeholder = "Add CC email",
}: Props) {
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const taken = useMemo(
    () =>
      new Set(
        [...value, ...exclude].map((e) => e.trim().toLowerCase()).filter(Boolean)
      ),
    [value, exclude]
  );

  const filtered = useMemo(() => {
    const q = draft.trim().toLowerCase();
    return suggestions.filter(
      (s) => !taken.has(s.toLowerCase()) && (!q || s.toLowerCase().includes(q))
    );
  }, [suggestions, taken, draft]);

  function add(raw: string) {
    const parts = raw
      .split(/[,;\s]+/)
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    const seen = new Set(taken);
    for (const p of parts) {
      if (!EMAIL_RE.test(p) || seen.has(p)) continue;
      seen.add(p);
      next.push(p);
    }
    if (next.length !== value.length) onChange(next);
    setDraft("");
    setHighlight(0);
  }

  function remove(email: string) {
    onChange(value.filter((e) => e !== email));
  }

  const showMenu = open && !disabled && filtered.length > 0;

  return (
    <Box position="relative" flex="1" minW={0}>
      <Flex
        align="center"
        flexWrap="wrap"
        gap={1}
        minH="40px"
        px={2}
        py={1}
        borderWidth="1px"
        borderColor="border"
        borderRadius="md"
        bg={fieldControlStyles.bg}
        boxShadow={fieldControlStyles.boxShadow}
        cursor="text"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((email) => (
          <Flex
            key={email}
            align="center"
            gap={0.5}
            bg="brand.50"
            color="brand.800"
            borderRadius="full"
            pl={2.5}
            pr={0.5}
            py={0.5}
            fontSize="xs"
            maxW="100%"
          >
            <Text lineClamp={1}>{email}</Text>
            <IconButton
              aria-label={`Remove ${email}`}
              size="2xs"
              variant="ghost"
              borderRadius="full"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                remove(email);
              }}
            >
              <FiX />
            </IconButton>
          </Flex>
        ))}
        <input
          ref={inputRef}
          value={draft}
          disabled={disabled}
          placeholder={value.length ? "" : placeholder}
          onChange={(e) => {
            setDraft(e.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            if (draft.trim()) add(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && showMenu) {
              e.preventDefault();
              setHighlight((h) => (h + 1) % filtered.length);
            } else if (e.key === "ArrowUp" && showMenu) {
              e.preventDefault();
              setHighlight((h) => (h - 1 + filtered.length) % filtered.length);
            } else if (e.key === "Enter" || e.key === "," || e.key === ";") {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) return;
              if (showMenu && !draft.trim().includes("@") && filtered[highlight]) {
                e.preventDefault();
                add(filtered[highlight]);
              } else if (draft.trim()) {
                e.preventDefault();
                add(draft);
              }
            } else if (e.key === "Tab" && draft.trim()) {
              add(showMenu && filtered[highlight] && !draft.includes("@")
                ? filtered[highlight]
                : draft);
            } else if (e.key === "Backspace" && !draft && value.length) {
              remove(value[value.length - 1]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[,;\s]/.test(text.trim())) {
              e.preventDefault();
              add(text);
            }
          }}
          style={{
            flex: 1,
            minWidth: "140px",
            border: "none",
            outline: "none",
            background: "transparent",
            fontSize: "0.875rem",
            padding: "4px",
          }}
        />
      </Flex>

      {showMenu ? (
        <Box
          position="absolute"
          top="calc(100% + 4px)"
          left={0}
          right={0}
          zIndex={20}
          bg="bg.panel"
          borderWidth="1px"
          borderColor="border"
          borderRadius="md"
          boxShadow="lg"
          maxH="180px"
          overflowY="auto"
          py={1}
        >
          <Text px={3} py={1} fontSize="2xs" color="fg.muted" fontWeight="600">
            From settings
          </Text>
          {filtered.map((email, i) => (
            <Box
              key={email}
              px={3}
              py={1.5}
              fontSize="sm"
              cursor="pointer"
              bg={i === highlight ? "brand.50" : "transparent"}
              _hover={{ bg: "bg.muted" }}
              onMouseDown={(e) => {
                e.preventDefault();
                add(email);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              {email}
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}
