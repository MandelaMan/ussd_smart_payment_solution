import { useRef } from "react";
import { Box, Input } from "@chakra-ui/react";
import type { PlaceholderOption } from "../../lib/emailPlaceholders";
import { fieldControlStyles } from "../../theme";
import { PlaceholderSuggestMenu } from "./PlaceholderSuggestMenu";
import { useTextPlaceholderSuggest } from "./usePlaceholderSuggest";

const CARET_KEYS = new Set(["ArrowDown", "ArrowUp", "Enter", "Escape", "Tab"]);

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: readonly PlaceholderOption[];
  disabled?: boolean;
  placeholder?: string;
  invalid?: boolean;
};

/** Single-line field that offers email variables after `{{`. */
export function PlaceholderInput({
  value,
  onChange,
  options,
  disabled,
  placeholder,
  invalid,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const suggest = useTextPlaceholderSuggest({
    enabled: !disabled && options.length > 0,
    options,
    value,
    onChange,
    getElement: () => boxRef.current?.querySelector("input") ?? null,
  });

  function readCaret(el: HTMLInputElement) {
    suggest.sync(el.value, el.selectionStart ?? el.value.length);
  }

  return (
    <Box ref={boxRef}>
      <Input
        size="sm"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        borderRadius="md"
        px={3}
        h="40px"
        bg={fieldControlStyles.bg}
        boxShadow={fieldControlStyles.boxShadow}
        borderColor={invalid ? "red.500" : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          readCaret(event.target);
        }}
        onKeyDown={(event) => {
          suggest.handleKeyDown(event);
        }}
        onKeyUp={(event) => {
          if (CARET_KEYS.has(event.key)) return;
          readCaret(event.currentTarget);
        }}
        onClick={(event) => readCaret(event.currentTarget)}
        onSelect={(event) => readCaret(event.currentTarget)}
      />
      <PlaceholderSuggestMenu {...suggest.menuProps} />
    </Box>
  );
}
