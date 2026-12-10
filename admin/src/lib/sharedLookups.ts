import { api, type Building, type PackageCategory, type Pop, type User } from "./api";
import {
  LOOKUP_CACHE_TTL_MS,
  cachedFetch,
  cacheInvalidate,
} from "./moduleDataCache";
import { hasPermission } from "./rbac";

const BUILDINGS_KEY = "lookups:buildings";
const CATALOG_KEY = "lookups:catalog";
const POPS_KEY = "lookups:pops";

export type BuildingsLookup = {
  buildings: Building[];
};

export type CatalogLookup = {
  categories: PackageCategory[];
};

export type PopsLookup = {
  pops: Pop[];
};

export function getCachedBuildings(options?: { force?: boolean }) {
  return cachedFetch(
    BUILDINGS_KEY,
    async () => {
      const pageSize = 100;
      let page = 1;
      let pages = 1;
      const buildings: Building[] = [];
      do {
        const res = await api.listBuildings({
          limit: String(pageSize),
          page: String(page),
        });
        const chunk = res.buildings || res.data || [];
        buildings.push(...chunk);
        pages = Math.max(1, Number(res.pagination?.pages) || 1);
        page += 1;
      } while (page <= pages && page <= 50);
      return { buildings } satisfies BuildingsLookup;
    },
    { ttlMs: LOOKUP_CACHE_TTL_MS, force: options?.force }
  );
}

export function getCachedPackageCatalog(options?: { force?: boolean }) {
  return cachedFetch(
    CATALOG_KEY,
    async () => {
      const res = await api.getPackageCatalog();
      return { categories: res.categories || [] } satisfies CatalogLookup;
    },
    { ttlMs: LOOKUP_CACHE_TTL_MS, force: options?.force }
  );
}

export function getCachedPops(options?: { force?: boolean }) {
  return cachedFetch(
    POPS_KEY,
    async () => {
      const res = await api.listPops();
      return { pops: res.pops || res.data || [] } satisfies PopsLookup;
    },
    { ttlMs: LOOKUP_CACHE_TTL_MS, force: options?.force }
  );
}

/**
 * Warm only lookups the user is allowed to fetch — avoids 403 toaster spam
 * when someone has buildings.view but not pops.view / packages.view.
 */
export function warmSharedLookups(user?: User | null) {
  if (!user) return;
  // customers.view can load these for account filters (see admin routes).
  if (hasPermission(user, "buildings.view") || hasPermission(user, "customers.view")) {
    void getCachedBuildings().catch(() => {});
  }
  if (hasPermission(user, "packages.view") || hasPermission(user, "customers.view")) {
    void getCachedPackageCatalog().catch(() => {});
  }
  if (hasPermission(user, "pops.view") || hasPermission(user, "customers.view")) {
    void getCachedPops().catch(() => {});
  }
}

export function invalidateSharedLookups() {
  cacheInvalidate("lookups:");
}
