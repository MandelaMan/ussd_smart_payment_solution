const FAV_KEY = "sul-report-favorites";
const COLUMN_KEY = "sul-report-columns";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getFavoriteReportIds(): string[] {
  return readJson<string[]>(FAV_KEY, []);
}

export function toggleFavoriteReport(id: string): string[] {
  const set = new Set(getFavoriteReportIds());
  if (set.has(id)) set.delete(id);
  else set.add(id);
  const next = [...set];
  localStorage.setItem(FAV_KEY, JSON.stringify(next));
  return next;
}

/** Saved column keys for a report, or null when the viewer has not customized them. */
export function getReportColumnKeys(reportId: string): string[] | null {
  const map = readJson<Record<string, string[]>>(COLUMN_KEY, {});
  if (!Object.prototype.hasOwnProperty.call(map, reportId)) return null;
  const value = map[reportId];
  return Array.isArray(value) ? value.filter((key) => typeof key === "string") : null;
}

export function setReportColumnKeys(reportId: string, keys: string[]): void {
  const map = readJson<Record<string, string[]>>(COLUMN_KEY, {});
  map[reportId] = keys;
  localStorage.setItem(COLUMN_KEY, JSON.stringify(map));
}

export function clearReportColumnKeys(reportId: string): void {
  const map = readJson<Record<string, string[]>>(COLUMN_KEY, {});
  delete map[reportId];
  localStorage.setItem(COLUMN_KEY, JSON.stringify(map));
}
