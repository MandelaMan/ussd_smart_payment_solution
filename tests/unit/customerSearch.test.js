const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  buildCustomerSearchFilter,
  isShopSearchTerm,
} = require("../../api/utils/customerSearch");

function paramFor(sql, params, snippet) {
  const at = sql.indexOf(snippet);
  assert.notEqual(at, -1, `missing ${snippet}`);
  const head = sql.slice(0, at);
  const index = (head.match(/\?/g) || []).length;
  return params[index];
}

describe("customer search", () => {
  it("matches a shop name or location anywhere, not only at the start", () => {
    const filter = buildCustomerSearchFilter("njeri");
    assert.equal(filter.params.length, (filter.sql.match(/\?/g) || []).length);
    assert.equal(
      paramFor(filter.sql, filter.params, "UPPER(c.business_name) LIKE ?"),
      "%NJERI%"
    );
    assert.equal(
      paramFor(filter.sql, filter.params, "UPPER(c.shop_location) LIKE ?"),
      "%NJERI%"
    );
    assert.doesNotMatch(filter.sql, /premise_type = 'shop'/);
  });

  it("matches shop accounts when the search is shop or shops", () => {
    for (const term of ["shop", "shops", "Shops"]) {
      const filter = buildCustomerSearchFilter(term);
      assert.equal(isShopSearchTerm(term), true);
      assert.match(filter.sql, /c\.premise_type = 'shop'/);
      assert.match(filter.sql, /%-SHP-%/);
      assert.equal(filter.params.length, (filter.sql.match(/\?/g) || []).length);
    }
  });

  it("still finds a shop location when spaces or punctuation differ", () => {
    const filter = buildCustomerSearchFilter("s 18");
    assert.equal(
      paramFor(
        filter.sql,
        filter.params,
        "UPPER(REPLACE(REPLACE(REPLACE(c.shop_location, '-', ''), ' ', ''), '_', '')) LIKE ?"
      ),
      "%S18%"
    );
  });

  it("keeps billing search exact on customer numbers and still finds shop names", () => {
    const filter = buildCustomerSearchFilter("t50", { mode: "exact" });
    assert.equal(filter.params.length, (filter.sql.match(/\?/g) || []).length);
    assert.equal(filter.params.includes("%-T50"), true);
    assert.equal(filter.params.includes("T50%"), false);
    assert.equal(
      paramFor(filter.sql, filter.params, "UPPER(c.business_name) LIKE ?"),
      "%T50%"
    );
    assert.equal(buildCustomerSearchFilter("  "), null);
  });
});
