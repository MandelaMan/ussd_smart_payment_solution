const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const { resolveListSort, ipv4OrderSql } = require("../../api/utils/listSort");

describe("ipv4OrderSql", () => {
  it("orders by INET_ATON with blanks last", () => {
    assert.equal(
      ipv4OrderSql("c.ip_address"),
      "(NULLIF(TRIM(c.ip_address), '') IS NULL), INET_ATON(NULLIF(TRIM(c.ip_address), ''))"
    );
  });
});

describe("resolveListSort ipAddress", () => {
  const allowed = [
    { key: "customerName", sql: "c.last_name" },
    { key: "ipAddress", sql: ipv4OrderSql("c.ip_address") },
  ];

  it("applies ASC/DESC to the numeric IP term while keeping blanks last", () => {
    const asc = resolveListSort(
      { sortBy: "ipAddress", sortDir: "asc" },
      { allowed, defaultSort: { sortBy: "customerName", sortDir: "asc" } }
    );
    assert.equal(
      asc.orderClause,
      "(NULLIF(TRIM(c.ip_address), '') IS NULL), INET_ATON(NULLIF(TRIM(c.ip_address), '')) ASC"
    );

    const desc = resolveListSort(
      { sortBy: "ipAddress", sortDir: "desc" },
      { allowed, defaultSort: { sortBy: "customerName", sortDir: "asc" } }
    );
    assert.equal(
      desc.orderClause,
      "(NULLIF(TRIM(c.ip_address), '') IS NULL), INET_ATON(NULLIF(TRIM(c.ip_address), '')) DESC"
    );
  });

  it("uses orderSql so one click can order several terms", () => {
    const sorted = resolveListSort(
      { sortBy: "packagePrice", sortDir: "desc" },
      {
        allowed: [
          { key: "customerName", sql: "c.last_name" },
          {
            key: "packagePrice",
            orderSql: (dir) => `(c.package_price IS NULL) ASC, c.package_price ${dir}`,
          },
        ],
        defaultSort: { sortBy: "customerName", sortDir: "asc" },
      }
    );
    assert.equal(
      sorted.orderClause,
      "(c.package_price IS NULL) ASC, c.package_price DESC"
    );
  });
});
