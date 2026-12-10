import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  filterPlaceholderOptions,
  findOpenPlaceholder,
  type PlaceholderOption,
} from "../../lib/emailPlaceholders";
import type { PlaceholderSuggestMenuProps } from "./PlaceholderSuggestMenu";

type KeyEvent = { key: string; preventDefault: () => void };

function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return ((index % count) + count) % count;
}

function useSuggestState(options: readonly PlaceholderOption[]) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const openRef = useRef(false);
  const queryRef = useRef("");
  const highlightRef = useRef(0);
  const sessionRef = useRef<{ start: number; query: string } | null>(null);
  const searchFocusRef = useRef(false);
  const interactingRef = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const filtered = filterPlaceholderOptions(options, query);
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;
  const active = clampIndex(highlight, filtered.length);
  highlightRef.current = active;

  const close = useCallback(() => {
    openRef.current = false;
    sessionRef.current = null;
    queryRef.current = "";
    searchFocusRef.current = false;
    interactingRef.current = false;
    setOpen(false);
    setQuery("");
    setAnchor(null);
  }, []);

  function rememberQuery(next: string) {
    queryRef.current = next;
    setQuery(next);
    highlightRef.current = 0;
    setHighlight(0);
  }

  return {
    open,
    setOpen,
    query,
    anchor,
    setAnchor,
    active,
    setHighlight,
    openRef,
    queryRef,
    highlightRef,
    sessionRef,
    searchFocusRef,
    interactingRef,
    menuRef,
    filtered,
    filteredRef,
    close,
    rememberQuery,
  };
}

function menuProps(state: ReturnType<typeof useSuggestState>, extra: {
  onQueryChange: (query: string) => void;
  onSelect: (key: string) => void;
  onClose: () => void;
  onSearchBlur: (next: EventTarget | null) => void;
}): PlaceholderSuggestMenuProps {
  return {
    open: state.open,
    anchor: state.anchor,
    query: state.query,
    options: state.filtered,
    highlight: state.active,
    onQueryChange: extra.onQueryChange,
    onHighlight: (index) => {
      state.highlightRef.current = index;
      state.setHighlight(index);
    },
    onSelect: extra.onSelect,
    onClose: extra.onClose,
    onSearchFocus: () => {
      state.searchFocusRef.current = true;
      state.interactingRef.current = true;
    },
    onSearchBlur: extra.onSearchBlur,
    menuRef: state.menuRef,
  };
}

function moveHighlight(state: ReturnType<typeof useSuggestState>, delta: number) {
  const count = state.filteredRef.current.length;
  if (!count) return;
  const next = clampIndex(state.highlightRef.current + delta, count);
  state.highlightRef.current = next;
  state.setHighlight(next);
}

export function useTextPlaceholderSuggest({
  enabled,
  options,
  value,
  onChange,
  getElement,
}: {
  enabled: boolean;
  options: readonly PlaceholderOption[];
  value: string;
  onChange: (next: string) => void;
  getElement: () => HTMLInputElement | HTMLTextAreaElement | null;
}) {
  const state = useSuggestState(options);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const getElementRef = useRef(getElement);
  getElementRef.current = getElement;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const measure = useCallback((el: HTMLInputElement | HTMLTextAreaElement) => {
    if (el.tagName === "TEXTAREA") return textareaCaretRect(el as HTMLTextAreaElement);
    return el.getBoundingClientRect();
  }, []);

  const sync = useCallback(
    (text: string, caret: number) => {
      valueRef.current = text;
      if (!enabledRef.current) {
        if (state.openRef.current) state.close();
        return;
      }
      if (state.searchFocusRef.current || state.interactingRef.current) return;
      const found = findOpenPlaceholder(text, caret);
      const el = getElementRef.current();
      if (!found) {
        if (state.openRef.current) state.close();
        return;
      }
      state.sessionRef.current = found;
      if (state.queryRef.current !== found.query) state.rememberQuery(found.query);
      if (!state.openRef.current) {
        state.openRef.current = true;
        state.setOpen(true);
      }
      if (el) state.setAnchor(measure(el));
    },
    [measure, state]
  );

  const replaceToken = useCallback(
    (nextQuery: string, closeAfter: boolean) => {
      const session = state.sessionRef.current;
      if (!session) return;
      const current = valueRef.current;
      const token = `{{${session.query}`;
      if (current.slice(session.start, session.start + token.length) !== token) {
        state.close();
        return;
      }
      const inserted = closeAfter ? `{{${nextQuery}}}` : `{{${nextQuery}`;
      const next =
        current.slice(0, session.start) +
        inserted +
        current.slice(session.start + token.length);
      if (closeAfter) {
        state.close();
      } else {
        state.sessionRef.current = { start: session.start, query: nextQuery };
        state.rememberQuery(nextQuery);
      }
      valueRef.current = next;
      onChangeRef.current(next);
      const pos = session.start + inserted.length;
      requestAnimationFrame(() => {
        const el = getElementRef.current();
        if (!el || document.activeElement !== el) return;
        el.setSelectionRange(pos, pos);
      });
    },
    [state]
  );

  const handleKeyDown = useCallback(
    (event: KeyEvent) => {
      if (!state.openRef.current) return false;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveHighlight(state, 1);
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveHighlight(state, -1);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const option = state.filteredRef.current[state.highlightRef.current];
        if (!option) return false;
        event.preventDefault();
        replaceToken(option.key, true);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        state.close();
        return true;
      }
      return false;
    },
    [replaceToken, state]
  );

  const apiRef = useRef(state);
  apiRef.current = state;

  useEffect(() => {
    if (!enabled && apiRef.current.openRef.current) apiRef.current.close();
  }, [enabled]);

  useEffect(() => {
    if (!state.open) return;
    function onPointerDown(event: PointerEvent) {
      const api = apiRef.current;
      const target = event.target as Node | null;
      if (!target) return;
      if (api.menuRef.current?.contains(target)) {
        api.interactingRef.current = true;
        return;
      }
      const el = getElementRef.current();
      if (el && (target === el || el.contains(target))) return;
      api.close();
    }
    function onPointerUp() {
      apiRef.current.interactingRef.current = false;
    }
    function onMove() {
      const api = apiRef.current;
      const el = getElementRef.current();
      if (el && api.openRef.current && !api.searchFocusRef.current) api.setAnchor(measure(el));
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [measure, state.open]);

  const bindings: PlaceholderSuggestMenuProps = menuProps(state, {
    onQueryChange: (raw) => {
      state.searchFocusRef.current = true;
      state.rememberQuery(raw.replace(/[^A-Za-z0-9_]/g, ""));
    },
    onSelect: (key) => {
      replaceToken(key, true);
      requestAnimationFrame(() => getElementRef.current()?.focus());
    },
    onClose: () => {
      state.close();
      getElementRef.current()?.focus();
    },
    onSearchBlur: (next) => {
      state.searchFocusRef.current = false;
      state.interactingRef.current = false;
      const el = getElementRef.current();
      if (next && el && (next === el || el.contains(next as Node))) return;
      if (next && state.menuRef.current?.contains(next as Node)) return;
      state.close();
    },
  });

  return { sync, handleKeyDown, menuProps: bindings };
}

function findEditorOpenToken(editor: Editor): { from: number; query: string } | null {
  const { from, empty } = editor.state.selection;
  if (!empty) return null;
  const $pos = editor.state.doc.resolve(from);
  if (!$pos.parent.isTextblock) return null;
  const offset = $pos.parentOffset;
  const text = $pos.parent.textBetween(0, offset, "\n", "\uFFFC");
  if (text.length !== offset) return null;
  const match = text.match(/\{\{([A-Za-z0-9_]*)$/);
  if (!match) return null;
  return { from: $pos.start() + offset - match[0].length, query: match[1] };
}

function editorHasFocus(editor: Editor): boolean {
  try {
    return editor.view.hasFocus();
  } catch {
    return false;
  }
}

function editorDom(editor: Editor | null): HTMLElement | null {
  if (!editor || editor.isDestroyed) return null;
  try {
    return editor.view.dom;
  } catch {
    return null;
  }
}

function caretRect(editor: Editor): DOMRect | null {
  try {
    const dom = editorDom(editor);
    if (!dom?.isConnected) return null;
    const coords = editor.view.coordsAtPos(editor.state.selection.from);
    return new DOMRect(
      coords.left,
      coords.top,
      2,
      Math.max(16, coords.bottom - coords.top)
    );
  } catch {
    return null;
  }
}

export function useEditorPlaceholderSuggest({
  editor,
  options,
  enabled,
}: {
  editor: Editor | null;
  options: readonly PlaceholderOption[];
  enabled: boolean;
}) {
  const state = useSuggestState(options);
  const editorRef = useRef<Editor | null>(editor);
  editorRef.current = editor;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const tokenMatches = useCallback((ed: Editor, session: { start: number; query: string }) => {
    const to = session.start + session.query.length + 2;
    if (to > ed.state.doc.content.size) return false;
    return ed.state.doc.textBetween(session.start, to, "", "\uFFFC") === `{{${session.query}`;
  }, []);

  const sync = useCallback(
    (ed: Editor) => {
      if (!enabledRef.current) {
        if (state.openRef.current) state.close();
        return;
      }
      if (state.searchFocusRef.current || state.interactingRef.current) return;
      // TipTap's isFocused flag lags behind the DOM. The view checks the
      // focused element, which is what matters while the user is typing.
      if (!editorHasFocus(ed)) {
        if (state.openRef.current) state.close();
        return;
      }
      const found = findEditorOpenToken(ed);
      if (!found) {
        if (state.openRef.current) state.close();
        return;
      }
      state.sessionRef.current = { start: found.from, query: found.query };
      if (state.queryRef.current !== found.query) state.rememberQuery(found.query);
      if (!state.openRef.current) {
        state.openRef.current = true;
        state.setOpen(true);
      }
      const rect = caretRect(ed);
      if (rect) {
        state.setAnchor((prev) => {
          if (
            prev &&
            Math.abs(prev.left - rect.left) < 1 &&
            Math.abs(prev.top - rect.top) < 1 &&
            Math.abs(prev.height - rect.height) < 1
          ) {
            return prev;
          }
          return rect;
        });
      }
    },
    [state]
  );

  const replaceToken = useCallback(
    (nextQuery: string, closeAfter: boolean) => {
      const ed = editorRef.current;
      const session = state.sessionRef.current;
      if (!ed || !session || !tokenMatches(ed, session)) {
        state.close();
        return;
      }
      const to = session.start + session.query.length + 2;
      const inserted = closeAfter ? `{{${nextQuery}}}` : `{{${nextQuery}`;
      if (closeAfter) state.close();
      else {
        state.sessionRef.current = { start: session.start, query: nextQuery };
        state.rememberQuery(nextQuery);
      }
      ed.chain().insertContentAt({ from: session.start, to }, inserted).run();
      if (closeAfter) ed.commands.focus();
    },
    [state, tokenMatches]
  );

  const handleKeyDown = useCallback(
    (event: KeyEvent) => {
      if (!state.openRef.current) return false;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveHighlight(state, 1);
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveHighlight(state, -1);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const option = state.filteredRef.current[state.highlightRef.current];
        if (!option) return false;
        event.preventDefault();
        replaceToken(option.key, true);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        state.close();
        return true;
      }
      return false;
    },
    [replaceToken, state]
  );

  const apiRef = useRef(state);
  apiRef.current = state;

  useEffect(() => {
    if (!enabled && apiRef.current.openRef.current) apiRef.current.close();
  }, [enabled]);

  useEffect(() => {
    if (!state.open) return;
    function onPointerDown(event: PointerEvent) {
      const api = apiRef.current;
      const target = event.target as Node | null;
      if (!target) return;
      if (api.menuRef.current?.contains(target)) {
        api.interactingRef.current = true;
        return;
      }
      const dom = editorDom(editorRef.current);
      if (dom && (target === dom || dom.contains(target))) return;
      api.close();
    }
    function onPointerUp() {
      apiRef.current.interactingRef.current = false;
    }
    function onMove() {
      const api = apiRef.current;
      const ed = editorRef.current;
      if (!ed || !api.openRef.current || api.searchFocusRef.current) return;
      const rect = caretRect(ed);
      if (rect) api.setAnchor(rect);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [state.open]);

  const bindings: PlaceholderSuggestMenuProps = menuProps(state, {
    onQueryChange: (raw) => {
      state.searchFocusRef.current = true;
      state.rememberQuery(raw.replace(/[^A-Za-z0-9_]/g, ""));
    },
    onSelect: (key) => replaceToken(key, true),
    onClose: () => {
      state.close();
      editorRef.current?.commands.focus();
    },
    onSearchBlur: (next) => {
      state.searchFocusRef.current = false;
      state.interactingRef.current = false;
      const dom = editorDom(editorRef.current);
      if (next && dom && (next === dom || dom.contains(next as Node))) return;
      if (next && state.menuRef.current?.contains(next as Node)) return;
      if (editorRef.current && !editorHasFocus(editorRef.current)) state.close();
    },
  });

  return { sync, handleKeyDown, menuProps: bindings };
}

function textareaCaretRect(el: HTMLTextAreaElement): DOMRect {
  const style = window.getComputedStyle(el);
  const div = document.createElement("div");
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.whiteSpace = "pre-wrap";
  div.style.wordWrap = "break-word";
  div.style.overflow = "hidden";
  const copy = [
    "boxSizing",
    "width",
    "height",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "fontStyle",
    "fontWeight",
    "fontSize",
    "fontFamily",
    "lineHeight",
    "letterSpacing",
    "textTransform",
    "textIndent",
  ] as const;
  for (const prop of copy) div.style[prop] = style[prop];
  div.textContent = el.value.slice(0, el.selectionStart ?? 0);
  const span = document.createElement("span");
  span.textContent = "\u200b";
  div.appendChild(span);
  document.body.appendChild(div);
  const elRect = el.getBoundingClientRect();
  const spanRect = span.getBoundingClientRect();
  const divRect = div.getBoundingClientRect();
  const top = elRect.top + (spanRect.top - divRect.top) - el.scrollTop + el.clientTop;
  const left = elRect.left + (spanRect.left - divRect.left) - el.scrollLeft + el.clientLeft;
  const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2 || 18;
  document.body.removeChild(div);
  return new DOMRect(left, top, 2, line);
}
