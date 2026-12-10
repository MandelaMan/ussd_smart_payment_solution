function escapeLike(term) {
  return String(term).replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** "shop" / "shops" — the search is for shop accounts, not a name fragment. */
function isShopSearchTerm(term) {
  const compact = String(term || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
  return compact === "SHOP" || compact === "SHOPS";
}

/**
 * Shop rows, including numbers that use the SHP unit segment
 * (ET-SHP-S18) even if premise_type was not set.
 */
function shopIdentityMatchSql(alias = "c") {
  return `(${alias}.premise_type = 'shop' OR UPPER(${alias}.customer_number) LIKE '%-SHP-%')`;
}

/**
 * @param {string} term
 * @param {{ mode?: "fuzzy" | "exact" }} [options]
 * - fuzzy: substring match (default customers list). Shop business name and
 *   location match anywhere in the text, and "shop"/"shops" matches shop accounts.
 * - exact: billing gaps — exact CN/apt/name, or CN ending with the token
 *   (e.g. t506 → ET-T506). No starts-with prefixes (t50 must not hit T501–T506).
 *   Shop name and location still match as substrings.
 */
function buildCustomerSearchFilter(term, options = {}) {
  const raw = String(term || "").trim();
  if (!raw || raw === "undefined") return null;

  const mode = options.mode === "exact" ? "exact" : "fuzzy";
  const upper = raw.toUpperCase();
  const compact = upper.replace(/[\s\-_/]+/g, "");
  const likeUpper = `%${escapeLike(upper)}%`;
  const shopClause = isShopSearchTerm(raw) ? `OR ${shopIdentityMatchSql("c")}` : "";

  if (mode === "exact") {
    // Hyphen boundary: ET-T506 matches t506 / T506; ET-T501 does not match t50.
    const hyphenSuffix = `%-${escapeLike(upper)}`;
    return {
      sql: `(
        UPPER(REPLACE(REPLACE(REPLACE(c.customer_number, '-', ''), ' ', ''), '_', '')) = ?
        OR UPPER(TRIM(c.customer_number)) = ?
        OR UPPER(TRIM(c.apartment_number)) = ?
        OR UPPER(TRIM(c.business_name)) = ?
        OR UPPER(c.business_name) LIKE ?
        OR UPPER(TRIM(c.shop_location)) = ?
        OR UPPER(c.shop_location) LIKE ?
        OR UPPER(TRIM(c.block)) = ?
        OR UPPER(TRIM(CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name))) = ?
        OR UPPER(TRIM(CONCAT_WS(' ', c.first_name, c.last_name))) = ?
        OR UPPER(TRIM(c.customer_number)) LIKE ?
        OR RIGHT(
          UPPER(REPLACE(REPLACE(REPLACE(c.customer_number, '-', ''), ' ', ''), '_', '')),
          ?
        ) = ?
        ${shopClause}
      )`,
      params: [
        compact,
        upper,
        upper,
        upper,
        likeUpper,
        upper,
        likeUpper,
        upper,
        upper,
        upper,
        hyphenSuffix,
        compact.length,
        compact,
      ],
    };
  }

  const escaped = escapeLike(raw);
  const like = `%${escaped}%`;
  const normalized = raw.toUpperCase().replace(/\s+/g, "");
  const likeNormalized = `%${escapeLike(normalized)}%`;
  const likeCompact = compact ? `%${escapeLike(compact)}%` : null;
  const prefix = `${escapeLike(upper)}%`;

  const sqlParts = [
    "UPPER(TRIM(c.apartment_number)) = ?",
    "UPPER(TRIM(c.customer_number)) = ?",
    "UPPER(REPLACE(REPLACE(REPLACE(c.customer_number, '-', ''), ' ', ''), '_', '')) = ?",
    "UPPER(c.customer_number) LIKE ?",
    "UPPER(c.apartment_number) LIKE ?",
    "UPPER(c.business_name) LIKE ?",
    "UPPER(c.shop_location) LIKE ?",
  ];
  const params = [
    upper,
    upper,
    compact,
    prefix,
    prefix,
    likeUpper,
    likeUpper,
  ];

  if (likeCompact) {
    sqlParts.push(
      "UPPER(REPLACE(REPLACE(REPLACE(c.business_name, '-', ''), ' ', ''), '_', '')) LIKE ?",
      "UPPER(REPLACE(REPLACE(REPLACE(c.shop_location, '-', ''), ' ', ''), '_', '')) LIKE ?"
    );
    params.push(likeCompact, likeCompact);
  }

  sqlParts.push(
    "UPPER(c.block) LIKE ?",
    "UPPER(REPLACE(c.customer_number, '-', '')) LIKE ?",
    `RIGHT(
        UPPER(REPLACE(REPLACE(REPLACE(c.customer_number, '-', ''), ' ', ''), '_', '')),
        ?
      ) = ?`,
    "c.first_name LIKE ?",
    "c.middle_name LIKE ?",
    "c.last_name LIKE ?",
    "CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name) LIKE ?"
  );
  params.push(
    prefix,
    likeNormalized,
    compact.length,
    compact,
    like,
    like,
    like,
    like
  );

  return {
    sql: `(${sqlParts.join("\n      OR ")}\n      ${shopClause})`,
    params,
  };
}

module.exports = {
  escapeLike,
  isShopSearchTerm,
  shopIdentityMatchSql,
  buildCustomerSearchFilter,
};
