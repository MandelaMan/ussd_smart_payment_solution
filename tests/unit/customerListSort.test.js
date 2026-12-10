const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const sort = require("../../api/utils/customerListSort");

describe("customer list sort SQL", () => {
  it("sorts package by price then speed and keeps blanks last", () => {
    const sql = sort.packagePrice("ASC");
    assert.match(sql, /\(c\.package_price IS NULL\) ASC, c\.package_price ASC/);
    assert.match(sql, /p\.mbps ASC/);
    assert.match(sort.packagePrice("DESC"), /c\.package_price DESC, \(p\.mbps IS NULL\) ASC, p\.mbps DESC/);
  });

  it("sorts due dates as calendar dates with blanks last", () => {
    const sql = sort.tispDueDate("ASC");
    assert.match(sql, /STR_TO_DATE/);
    assert.match(sql, /IS NULL\) ASC/);
    assert.match(sql, /ASC, c\.id ASC$/);
    assert.match(sort.tispDueDate("DESC"), /DESC, c\.id ASC$/);
  });

  it("sorts the name shown in the customer cell", () => {
    const sql = sort.customerName("ASC");
    assert.match(sql, /business_name/);
    assert.match(sql, /first_name/);
    assert.doesNotMatch(sql, /ORDER BY c\.last_name/);
  });

  it("sorts customer numbers by prefix then number", () => {
    const sql = sort.customerNumber("ASC");
    assert.match(sql, /REGEXP_SUBSTR/);
    assert.match(sql, /AS UNSIGNED\) ASC/);
  });

  it("sorts status by the label on screen", () => {
    const sql = sort.subscriptionStatus("ASC");
    assert.match(sql, /'suspended'/);
    assert.match(sql, /'paused indefinitely'/);
    assert.doesNotMatch(sql, /c\.subscription_status ASC/);
  });
});
