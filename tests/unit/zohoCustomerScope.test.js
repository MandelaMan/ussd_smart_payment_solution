const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  preferLiveZohoContacts,
  zohoContactMatchesDashboardCustomer,
  invoicesPredateCustomer,
  zohoContactLooksReusedByFormerTenant,
  scoreExistingZohoContact,
  filterInvoicesForCurrentTenant,
  isZohoContactOlderThanCustomer,
  isZohoDuplicateContactError,
  isZohoContactInaccessibleError,
  uniquifyZohoContactDisplayName,
} = require("../../api/utils/zohoCustomerScope");
const {
  resolveAdvancePaymentCoverage,
} = require("../../api/utils/zohoInvoiceLineItems");

describe("zohoContactMatchesDashboardCustomer after B2B → C2B", () => {
  const c2bCustomer = {
    customerType: "C2B",
    customerNumber: "CL-A10",
  };

  it("rejects a leftover agency contact even when the stored id matches", () => {
    const agencyContact = {
      contact_id: "agency-99",
      company_name: "City Agency",
      contact_name: "City Agency",
    };
    assert.equal(
      zohoContactMatchesDashboardCustomer(
        agencyContact,
        c2bCustomer,
        "agency-99"
      ),
      false
    );
  });

  it("accepts a personal C2B contact whose company_name is the customer number", () => {
    const personal = {
      contact_id: "c2b-1",
      company_name: "CL-A10",
      contact_name: "Jane Tenant",
    };
    assert.equal(
      zohoContactMatchesDashboardCustomer(personal, c2bCustomer, "c2b-1"),
      true
    );
  });

  it("still trusts a stored C2B contact when company_name is empty", () => {
    const legacy = {
      contact_id: "c2b-legacy",
      company_name: "",
      contact_name: "Jane Tenant",
    };
    assert.equal(
      zohoContactMatchesDashboardCustomer(legacy, c2bCustomer, "c2b-legacy"),
      true
    );
  });
});

describe("former-tenant Zoho reuse detection", () => {
  const tz = "Africa/Nairobi";
  const customer = {
    customerNumber: "ET-C303",
    createdAt: "2026-10-01 14:30:00",
  };

  it("does not treat a same-day date-only signup invoice as former-tenant", () => {
    const invoices = [{ date: "2026-10-01", invoice_number: "INV-1" }];
    assert.equal(invoicesPredateCustomer(invoices, customer, tz), false);
    assert.equal(
      zohoContactLooksReusedByFormerTenant(null, customer, invoices, tz),
      false
    );
    const shown = filterInvoicesForCurrentTenant(invoices, customer, {
      isChangeover: true,
      timeZone: tz,
    });
    assert.equal(shown.length, 1);
  });

  it("still hides invoices from an earlier calendar day on a reused contact", () => {
    const invoices = [
      { date: "2026-09-15", invoice_number: "INV-OLD" },
      { date: "2026-10-01", invoice_number: "INV-NEW" },
    ];
    const oldContact = {
      contact_id: "zoho-eva",
      created_time: "2025-01-10T09:00:00+03:00",
    };
    assert.equal(invoicesPredateCustomer(invoices, customer, tz), true);
    assert.equal(
      zohoContactLooksReusedByFormerTenant(oldContact, customer, invoices, tz),
      true
    );
    const shown = filterInvoicesForCurrentTenant(invoices, customer, {
      isChangeover: true,
      timeZone: tz,
    });
    assert.equal(shown.length, 1);
    assert.equal(shown[0].invoice_number, "INV-NEW");
  });

  it("does not flag a fresh Zoho contact even when the apartment had a prior tenant", () => {
    const invoices = [{ date: "2026-10-01", invoice_number: "INV-1" }];
    const freshContact = {
      contact_id: "zoho-carolyne",
      created_time: "2026-10-01T14:31:00+03:00",
    };
    assert.equal(
      isZohoContactOlderThanCustomer(freshContact, customer),
      false
    );
    assert.equal(
      zohoContactLooksReusedByFormerTenant(
        freshContact,
        customer,
        invoices,
        tz
      ),
      false
    );
  });
});

describe("B2B → C2B conversion invoice coverage", () => {
  it("skips the one-time DSTV decoder fee on type conversion", () => {
    const coverage = resolveAdvancePaymentCoverage(
      { hasDstv: true, decoderFeeRequired: true, decoderFeeAmount: 2900 },
      { skipDecoderFee: true }
    );
    assert.equal(coverage.includePackage, true);
    assert.equal(coverage.includeDecoder, false);
  });
});

describe("Zoho duplicate contact recovery", () => {
  it("detects Books duplicate Display Name errors", () => {
    assert.equal(
      isZohoDuplicateContactError({
        code: 3062,
        message: "Customer already exists with this name.",
      }),
      true
    );
    assert.equal(
      isZohoDuplicateContactError({
        response: {
          data: { message: "The contact name already exists" },
        },
      }),
      true
    );
    assert.equal(
      isZohoDuplicateContactError({ message: "Invalid email address" }),
      false
    );
  });

  it("suffixes the customer number when Display Name is taken", () => {
    assert.equal(
      uniquifyZohoContactDisplayName("Tickle Right", "ET-H302"),
      "Tickle Right (ET-H302)"
    );
    assert.equal(
      uniquifyZohoContactDisplayName("Tickle Right (ET-H302)", "ET-H302"),
      "Tickle Right (ET-H302)"
    );
    assert.equal(uniquifyZohoContactDisplayName("", "ET-H302"), "ET-H302");
    assert.equal(
      uniquifyZohoContactDisplayName("ET-H302", "ET-H302"),
      "ET-H302"
    );
  });
});

describe("scoreExistingZohoContact", () => {
  const customer = {
    customerNumber: "ET-H12",
    firstName: "Jane",
    lastName: "Doe",
    email: "jane@example.com",
    phone: "0712345678",
  };

  it("accepts an email match when company name is not another customer number", () => {
    const scored = scoreExistingZohoContact(
      {
        contact_id: "1",
        contact_name: "Someone Else",
        company_name: "Jane Doe",
        email: "jane@example.com",
      },
      customer
    );
    assert.equal(scored.accept, true);
    assert.equal(scored.emailHit, true);
  });

  it("accepts a contact-person email and name", () => {
    const scored = scoreExistingZohoContact(
      {
        contact_id: "2",
        contact_name: "Household",
        company_name: "",
        contact_persons: [
          { first_name: "Jane", last_name: "Doe", email: "jane@example.com" },
        ],
      },
      customer
    );
    assert.equal(scored.accept, true);
    assert.equal(scored.nameHit, true);
  });

  it("rejects a different apartment number unless name and email both match", () => {
    const otherApartment = scoreExistingZohoContact(
      {
        contact_id: "3",
        contact_name: "Jane Doe",
        company_name: "CL-A10",
        email: "other@example.com",
      },
      customer
    );
    assert.equal(otherApartment.accept, false);

    const samePerson = scoreExistingZohoContact(
      {
        contact_id: "4",
        contact_name: "Jane Doe",
        company_name: "CL-A10",
        email: "jane@example.com",
      },
      customer
    );
    assert.equal(samePerson.accept, true);
  });
});

describe("isZohoContactInaccessibleError", () => {
  const zohoMessage =
    "The Contact is not accessible. It may have been deleted, or you may not have permission to access it based on your organization's settings.";

  it("matches Zoho's contact 1002 message", () => {
    const error = { response: { data: { code: 1002, message: zohoMessage } } };
    assert.equal(isZohoContactInaccessibleError(error), true);
    assert.equal(isZohoContactInaccessibleError(new Error(zohoMessage)), true);
  });

  it("does not treat unrelated Zoho failures as a missing contact", () => {
    assert.equal(
      isZohoContactInaccessibleError({
        response: { data: { code: 3062, message: "The contact name already exists." } },
      }),
      false
    );
    assert.equal(
      isZohoContactInaccessibleError(new Error("Zoho contact creation failed")),
      false
    );
  });
});

describe("preferLiveZohoContacts", () => {
  it("keeps the active contact ahead of an inactive former tenant", () => {
    const inactive = { contact_id: "old", company_name: "ET-H302", status: "inactive" };
    const active = { contact_id: "live", company_name: "ET-H302", status: "active" };
    const picked = preferLiveZohoContacts([inactive, active]);
    assert.equal(picked[0].contact_id, "live");
    assert.equal(picked.length, 1);
  });

  it("keeps an inactive contact when it is the only match", () => {
    const inactive = { contact_id: "old", status: "inactive" };
    assert.equal(preferLiveZohoContacts([inactive])[0].contact_id, "old");
  });
});
