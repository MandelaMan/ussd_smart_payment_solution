/**
 * Remembers unsaved form values in this tab so a reload can put them back.
 * A successful save drops that draft. Passwords and file inputs are never stored.
 */

const STORAGE_KEY = "sul.formDrafts.v1";
const MAX_ENTRIES = 500;
const MAX_VALUE_LENGTH = 200_000;
const RESTORE_WINDOW_MS = 60_000;
const MAX_APPLIES = 12;

type DraftEntry = { v: string; t: number };
type DraftMap = Record<string, DraftEntry>;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const takenOver = new WeakSet<HTMLElement>();
const seenAt = new WeakMap<HTMLElement, { at: number; applies: number }>();

let restoring = false;
let queued = 0;
let retryTimer = 0;

/** Set when the user starts a save, cleared when that save succeeds. */
let pendingSave: { region: HTMLElement; blank: boolean; at: number } | null = null;

export const draftProxyStyle = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

function readMap(): DraftMap {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as DraftMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeMap(map: DraftMap) {
  const entries = Object.entries(map);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => a[1].t - b[1].t);
    const trimmed = entries.slice(entries.length - MAX_ENTRIES);
    map = Object.fromEntries(trimmed);
  }
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    const entries = Object.entries(map).sort((a, b) => a[1].t - b[1].t);
    const halved = Object.fromEntries(entries.slice(Math.floor(entries.length / 2)));
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(halved));
    } catch {
      /* sessionStorage full or blocked */
    }
  }
}

function normalize(value: string | null | undefined): string {
  return (value || "")
    .replace(/\s+/g, " ")
    .replace(/\*+/g, "")
    .replace(/\brequired\b/gi, "")
    .trim()
    .slice(0, 140);
}

function pageOf(el: HTMLElement): string {
  return (
    el.closest("[data-draft-page]")?.getAttribute("data-draft-page") ||
    window.location.pathname
  );
}

function dialogTitle(dialog: Element): string {
  const title = dialog.querySelector("h1, h2, h3, [data-part='title']");
  return normalize(title?.textContent);
}

function scopeOf(el: HTMLElement): string {
  const page = pageOf(el);
  const explicit = el.closest("[data-draft-scope]")?.getAttribute("data-draft-scope");
  if (explicit) return `${page}::${explicit}`;

  const dialog = el.closest("[role='dialog']");
  if (dialog) return `${page}::dialog:${dialogTitle(dialog) || "dialog"}`;

  const form = el.closest("form");
  if (form) {
    const root = el.closest("[data-draft-page]") || document.body;
    const forms = [...root.querySelectorAll("form")].filter(
      (candidate) => !candidate.closest("[role='dialog']")
    );
    const index = Math.max(0, forms.indexOf(form));
    const name = form.getAttribute("aria-label") || form.id || "form";
    return `${page}::form:${name}:${index}`;
  }

  return `${page}::page`;
}

function labelText(el: HTMLElement): string {
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || "")
      .join(" ");
    const normalized = normalize(text);
    if (normalized) return normalized;
  }

  if (el.id) {
    const bound = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    const normalized = normalize(bound?.textContent);
    if (normalized) return normalized;
  }

  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body) {
    if (node.matches("label, [data-part='label']")) {
      const normalized = normalize(node.textContent);
      if (normalized) return normalized;
    }
    const label = [...node.children].find(
      (child) => child instanceof HTMLElement && child.matches("label, [data-part='label']")
    );
    if (label && !label.contains(el)) {
      const normalized = normalize(label.textContent);
      if (normalized) return normalized;
    }
    if (node.matches("form, [role='dialog'], [data-draft-page]")) break;
    node = node.parentElement;
  }

  return (
    normalize(el.getAttribute("aria-label")) ||
    normalize(el.getAttribute("placeholder")) ||
    normalize(el.getAttribute("name")) ||
    normalize(el.id) ||
    "field"
  );
}

export function shouldPersist(el: EventTarget | null): el is Field {
  if (
    !(el instanceof HTMLInputElement) &&
    !(el instanceof HTMLTextAreaElement) &&
    !(el instanceof HTMLSelectElement)
  ) {
    return false;
  }
  if (el.closest("[data-no-draft]")) return false;
  if (el.hasAttribute("data-no-draft")) return false;
  if (el.parentElement?.closest("[aria-hidden='true']")) return false;
  if ("readOnly" in el && el.readOnly && !el.hasAttribute("data-draft-proxy")) return false;

  const type = (el.getAttribute("type") || "").toLowerCase();
  if (
    type === "password" ||
    type === "file" ||
    type === "hidden" ||
    type === "button" ||
    type === "submit" ||
    type === "reset" ||
    type === "image"
  ) {
    return false;
  }

  if ((el.getAttribute("name") || "") === "companyWebsite") return false;

  const autoComplete = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (autoComplete.includes("password") || autoComplete.includes("one-time-code")) {
    return false;
  }

  return true;
}

function draftRoot(el: HTMLElement): ParentNode {
  return (
    el.closest("[data-draft-scope], [role='dialog'], form, [data-draft-page]") ||
    document.body
  );
}

/**
 * One pass over the fields in a region.
 * The old key builder scanned every field once per field, so opening a select
 * on a page that still has other sections mounted locked the main thread.
 */
function buildKeyMap(root: ParentNode): Map<Field, string> {
  const fields = listPersistable(root);
  const groups = new Map<string, Field[]>();
  const meta = new Map<Field, { scope: string; label: string; radio: boolean }>();

  for (const el of fields) {
    const scope = scopeOf(el);
    const radio = el instanceof HTMLInputElement && el.type === "radio";
    const label = radio
      ? el.name && !el.name.includes(":")
        ? el.name
        : labelText(el)
      : labelText(el);
    meta.set(el, { scope, label, radio });
    if (radio) continue;
    const groupKey = `${scope}\0${label}`;
    const list = groups.get(groupKey);
    if (list) list.push(el);
    else groups.set(groupKey, [el]);
  }

  const keys = new Map<Field, string>();
  for (const el of fields) {
    const info = meta.get(el);
    if (!info) continue;
    if (info.radio) {
      keys.set(el, `${info.scope}::radio::${info.label}`);
      continue;
    }
    const peers = groups.get(`${info.scope}\0${info.label}`) ?? [el];
    keys.set(el, `${info.scope}::${info.label}::${Math.max(0, peers.indexOf(el))}`);
  }
  return keys;
}

function storageKey(el: Field): string | null {
  if (!shouldPersist(el)) return null;
  return buildKeyMap(draftRoot(el)).get(el) ?? null;
}

function readControlValue(el: Field): string {
  if (el instanceof HTMLInputElement && el.type === "checkbox") return el.checked ? "1" : "0";
  if (el instanceof HTMLInputElement && el.type === "radio") return el.checked ? el.value : "";
  return el.value ?? "";
}

function listPersistable(root: ParentNode): Field[] {
  return [...root.querySelectorAll("input, textarea, select")].filter(shouldPersist);
}

function setNativeValue(el: Field, value: string) {
  const prototype =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function applyValue(el: Field, value: string) {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    if (el.type === "radio" && el.value !== value) return;
    const want = el.type === "checkbox" ? value === "1" : true;
    if (el.checked === want) return;
    const flag = want ? "1" : "0";
    const pendingAt = Number(el.dataset.draftPendingAt || 0);
    if (el.dataset.draftPending === flag && Date.now() - pendingAt < 300) return;
    el.dataset.draftPending = flag;
    el.dataset.draftPendingAt = String(Date.now());
    restoring = true;
    el.click();
    restoring = false;
    return;
  }

  if (el.value === value) return;
  restoring = true;
  setNativeValue(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  restoring = false;
}

function commitControl(el: Field, value: string, knownKey?: string | null) {
  const key = knownKey === undefined ? storageKey(el) : knownKey;
  if (!key) return;
  if (value.length > MAX_VALUE_LENGTH) return;
  if (el instanceof HTMLInputElement && el.type === "radio" && !el.checked) return;

  const map = readMap();
  const stored = el instanceof HTMLInputElement && el.type === "radio" ? el.value : value;
  map[key] = { v: stored, t: Date.now() };
  writeMap(map);
}

/** Remember a custom control's value (selects, rich text) that has no native field event. */
export function commitDraft(el: HTMLElement | null, value: string) {
  if (!el || restoring || !shouldPersist(el)) return;
  takenOver.add(el);
  commitControl(el, value);
}

function onFieldEvent(event: Event) {
  if (restoring || !event.isTrusted) return;
  if (!shouldPersist(event.target)) return;
  takenOver.add(event.target);
  commitControl(event.target, readControlValue(event.target));
}

function controlName(el: Element): string {
  return (el.getAttribute("aria-label") || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isClearControl(el: Element): boolean {
  const name = controlName(el);
  if (!name || name.includes("style")) return false;
  return /^(clear|reset|remove|discard)\b/.test(name);
}

function isSaveControl(el: Element): boolean {
  if (el instanceof HTMLButtonElement && el.type === "submit") return true;
  const name = controlName(el);
  if (!name || name.includes("style") || isClearControl(el)) return false;
  return /^(save|create|add|update|submit|send|confirm|review)\b/.test(name);
}

function shouldBlankSavedForm(scope: string, region: HTMLElement, buttonName: string): boolean {
  // An existing record stays on screen after save. A new entry is emptied.
  if (/^(customer|agency|building|package|campaign|user|building-lead):\d/.test(scope)) return false;
  if (/^edit\b/i.test(dialogTitle(region))) return false;
  if (scope.startsWith("new") || scope === "existing-customer" || scope.startsWith("lead:")) return true;
  if (/\b(create|add|send|submit)\b/.test(buttonName) && !/\b(update|changes)\b/.test(buttonName)) return true;
  if (/^(new|add|create|compose|send)\b/i.test(dialogTitle(region))) return true;
  return false;
}

function armSave(target: Element, buttonName: string) {
  const region = (target.closest("form") || target.closest("[role='dialog']")) as HTMLElement | null;
  if (!region || listPersistable(region).length === 0) return;
  if (pendingSave && Date.now() - pendingSave.at < 120_000) {
    const pendingCount = pendingSave.region.isConnected ? listPersistable(pendingSave.region).length : 0;
    if (listPersistable(region).length < pendingCount) return;
  }
  const scope =
    region.getAttribute("data-draft-scope") ||
    region.querySelector("[data-draft-scope]")?.getAttribute("data-draft-scope") ||
    "";
  pendingSave = {
    region,
    blank: shouldBlankSavedForm(scope, region, buttonName),
    at: Date.now(),
  };
}

function blankField(el: Field) {
  takenOver.add(el);
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    if (el.type === "checkbox" && el.checked) applyValue(el, "0");
    return;
  }
  if ((el.value || "") !== "") applyValue(el, "");
}

function releaseSavedDrafts(region: HTMLElement, blank: boolean) {
  const fields = listPersistable(region);
  const map = readMap();
  let changed = false;
  for (const el of fields) {
    const key = storageKey(el);
    takenOver.add(el);
    if (key && key in map) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) writeMap(map);
  if (!blank) return;
  for (const el of fields) {
    if (el.isConnected) blankField(el);
  }
}

/** A create/update request finished. Drop the unsaved draft for the form that was just saved. */
export function noteDraftMutationSuccess() {
  const pending = pendingSave;
  if (!pending) return;
  if (Date.now() - pending.at > 120_000) {
    pendingSave = null;
    return;
  }
  pendingSave = null;
  releaseSavedDrafts(pending.region, pending.blank);
}

function onClick(event: Event) {
  if (!event.isTrusted) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  const element = target instanceof Element ? target : target.parentElement;
  const button = element?.closest("button, [role='button']");
  if (!button) return;
  const name = controlName(button);
  if (/^(cancel|close|delete|back)\b/.test(name)) pendingSave = null;
  if (isSaveControl(button)) armSave(button, name);
  // Menu buttons and icon controls can change a field without an input event.
  if ((button.getAttribute("aria-label") || "").toLowerCase().includes("style")) return;
  // Select menus commit their own value. Scanning every field on the page
  // here froze the section that owned the menu (logs service filter).
  if (button.getAttribute("aria-haspopup") === "listbox") return;

  const clear = isClearControl(button);
  const region = button.closest("form, [role='dialog'], [data-draft-page]") ?? document.body;
  const fields = listPersistable(region);
  const keys = buildKeyMap(region);
  const before = new Map(fields.map((el) => [el, readControlValue(el)]));

  const settle = () => {
    for (const el of fields) {
      if (!el.isConnected) continue;
      const now = readControlValue(el);
      if (now === before.get(el)) continue;
      const emptied =
        now === "" ||
        (el instanceof HTMLInputElement && el.type === "checkbox" && now === "0");
      // Save, close, and other buttons can blank a field on the way out.
      // Keep the stored value for the next reload unless this control is a clear.
      if (emptied && !clear) {
        takenOver.add(el);
        continue;
      }
      takenOver.add(el);
      commitControl(el, now, keys.get(el) ?? null);
    }
  };

  window.setTimeout(settle, 40);
  window.setTimeout(settle, 280);
}

function onSubmit(event: Event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const submitter = event instanceof SubmitEvent ? event.submitter : null;
  armSave(submitter || form, submitter ? controlName(submitter) : "submit");
}

function onReset(event: Event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const map = readMap();
  let changed = false;
  for (const el of listPersistable(form)) {
    const key = storageKey(el);
    takenOver.add(el);
    if (key && key in map) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) writeMap(map);
}

function reconcile(): boolean {
  const map = readMap();
  const now = Date.now();
  let again = false;

  const keys = buildKeyMap(document);
  for (const [el, key] of keys) {
    if (takenOver.has(el)) continue;
    if (!(key in map)) continue;
    const draft = map[key];
    if (!draft || draft.v == null) continue;
    if (el instanceof HTMLInputElement && el.type === "radio" && el.value !== draft.v) continue;

    const current = readControlValue(el);
    if (current === draft.v) continue;

    let meta = seenAt.get(el);
    if (!meta) {
      meta = { at: now, applies: 0 };
      seenAt.set(el, meta);
    }
    if (now - meta.at > RESTORE_WINDOW_MS || meta.applies >= MAX_APPLIES) continue;
    if (document.activeElement === el) {
      again = true;
      continue;
    }

    const before = readControlValue(el);
    applyValue(el, draft.v);
    const after = readControlValue(el);
    // Options that are not in the DOM yet leave the control unchanged.
    // Don't spend the retry budget until a write actually takes.
    if (after !== before || after === draft.v) meta.applies += 1;
    again = true;
  }

  return again;
}

function scheduleReconcile() {
  if (queued) return;
  queued = window.setTimeout(() => {
    queued = 0;
    if (!reconcile()) return;
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => scheduleReconcile(), 400);
  }, 30);
}

export function installFormDraftKeeper(): () => void {
  document.addEventListener("input", onFieldEvent, true);
  document.addEventListener("change", onFieldEvent, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("submit", onSubmit, true);
  document.addEventListener("reset", onReset, true);

  const observer = new MutationObserver(() => scheduleReconcile());
  observer.observe(document.body, { childList: true, subtree: true });
  scheduleReconcile();

  return () => {
    document.removeEventListener("input", onFieldEvent, true);
    document.removeEventListener("change", onFieldEvent, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("reset", onReset, true);
    pendingSave = null;
    observer.disconnect();
    window.clearTimeout(queued);
    window.clearTimeout(retryTimer);
    queued = 0;
  };
}
