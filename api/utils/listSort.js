/**
 * Numeric IPv4 ORDER BY fragment for a column expression.
 * Empty/invalid addresses sort last; ASC/DESC applies to the INET_ATON term.
 * @param {string} columnSql
 */
function ipv4OrderSql(columnSql) {
  const trimmed = `NULLIF(TRIM(${columnSql}), '')`;
  // Leading null-check has no direction → always ASC, so blanks stay last.
  return `(${trimmed} IS NULL), INET_ATON(${trimmed})`;
}

/**
 * @param {{ sql?: string, orderSql?: (dir: 'ASC'|'DESC') => string }} entry
 * @param {'ASC'|'DESC'} dir
 */
function orderClauseFor(entry, dir) {
  if (entry && typeof entry.orderSql === "function") return entry.orderSql(dir);
  return `${entry.sql} ${dir}`;
}

/**
 * Resolve safe ORDER BY for paginated list endpoints.
 * Supports comma-separated sortBy / sortDir for multi-column sorting.
 * An allowed entry may set orderSql(dir) when one click has to order several
 * terms (price then speed, blanks last, and so on).
 * @param {object} filters - request query / filter bag
 * @param {{ allowed: Array<{ key: string, sql?: string, orderSql?: (dir: 'ASC'|'DESC') => string }>, defaultSort: { sortBy: string, sortDir?: 'asc'|'desc' }, defaultOrderClause?: string, maxSorts?: number }} config
 */
function resolveListSort(filters, { allowed, defaultSort, defaultOrderClause, maxSorts = 3 }) {
  const allowedMap = new Map(allowed.map((entry) => [entry.key, entry]));
  const fallback =
    allowedMap.get(defaultSort.sortBy) || allowed[0];

  const defaultDir =
    String(defaultSort.sortDir || "desc").toLowerCase() === "asc"
      ? "ASC"
      : "DESC";

  const requestedKeys = String(filters.sortBy || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const requestedDirs = String(filters.sortDir || "")
    .split(",")
    .map((part) => part.trim().toLowerCase());

  const clauses = [];
  for (let index = 0; index < Math.min(requestedKeys.length, maxSorts); index++) {
    const key = requestedKeys[index];
    const entry = allowedMap.get(key);
    if (!entry) continue;
    const dir = requestedDirs[index] === "asc" ? "ASC" : "DESC";
    clauses.push(orderClauseFor(entry, dir));
  }

  if (clauses.length === 0) {
    if (defaultOrderClause) {
      return {
        sortBy: defaultSort.sortBy,
        sortDir: defaultDir === "ASC" ? "asc" : "desc",
        orderClause: defaultOrderClause,
      };
    }
    return {
      sortBy: fallback.key,
      sortDir: defaultDir === "ASC" ? "asc" : "desc",
      orderClause: orderClauseFor(fallback, defaultDir),
    };
  }

  return {
    sortBy: requestedKeys.slice(0, clauses.length).join(","),
    sortDir: clauses
      .map((_, index) => (requestedDirs[index] === "asc" ? "asc" : "desc"))
      .join(","),
    orderClause: clauses.join(", "),
  };
}

module.exports = { resolveListSort, ipv4OrderSql, orderClauseFor };
