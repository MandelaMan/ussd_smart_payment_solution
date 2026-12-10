import { Input, type InputProps } from "@chakra-ui/react";
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";

type Props = Omit<InputProps, "value" | "onChange" | "defaultValue"> & {
  value: string;
  /** Called with the trimmed text after typing pauses. */
  onChange: (value: string) => void;
  /** How long to wait after the last keystroke. Matches the old list-page debounce. */
  delayMs?: number;
  /** Live text, for chrome that must react before the list reloads. */
  onDraftChange?: (value: string) => void;
};

/**
 * Search box that keeps keystrokes local.
 * List pages stay mounted and quiet until the committed query actually changes.
 */
export const DeferredSearchInput = forwardRef<HTMLInputElement, Props>(
  function DeferredSearchInput(
    { value, onChange, delayMs = 350, onDraftChange, ...rest },
    ref
  ) {
    const [draft, setDraft] = useState(value);
    const draftRef = useRef(draft);
    const timerRef = useRef<number | undefined>(undefined);
    const onChangeRef = useRef(onChange);
    const onDraftRef = useRef(onDraftChange);
    onChangeRef.current = onChange;
    onDraftRef.current = onDraftChange;

    useEffect(() => {
      const current = draftRef.current;
      if (value === current || value === current.trim()) return;
      window.clearTimeout(timerRef.current);
      draftRef.current = value;
      setDraft(value);
    }, [value]);

    useEffect(() => () => window.clearTimeout(timerRef.current), []);

    return (
      <Input
        ref={ref}
        {...rest}
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          draftRef.current = next;
          setDraft(next);
          onDraftRef.current?.(next);
          window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => {
            onChangeRef.current(next.trim());
          }, delayMs);
        }}
      />
    );
  }
);

/** Committed search text. `commit` is a no-op when the trimmed query did not change. */
export function useSearchQuery(initial: string | (() => string) = "") {
  const [query, setQuery] = useState(initial);
  const queryRef = useRef(typeof initial === "function" ? initial() : initial);
  const commit = useCallback((next: string) => {
    if (queryRef.current === next) return false;
    queryRef.current = next;
    setQuery(next);
    return true;
  }, []);
  return { query, commit };
}
