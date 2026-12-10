const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  EMAIL_FOOTER_HTML,
  NO_REPLY_LINE,
  ensureEmailFooter,
  stripEmailFooter,
} = require("../../api/utils/emailFooter");
const { CUSTOMER_EMAIL_TEMPLATE_DEFS } = require("../../api/services/appSettingsStore");

describe("email template footer", () => {
  it("appends the standard no-reply closing", () => {
    const next = ensureEmailFooter("<p>Dear {{firstName}},</p>");
    assert.match(next, /Dear \{\{firstName\}\}/);
    assert.match(next, new RegExp(NO_REPLY_LINE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(next, /Thank you,<br\/>Starlynx Customer Support/);
    assert.equal(ensureEmailFooter(next), next);
  });

  it("replaces older closings so the line is not duplicated", () => {
    const legacy = `<p>Dear {{firstName}},</p>
<p>If this was unexpected or you wish to reconnect, please email wecare@sulsolutions.biz or support@sulsolutions.biz. This is a no-reply email.</p>
<p>Thank you,<br/>Starlynx Customer Support</p>`;
    const next = ensureEmailFooter(legacy);
    assert.equal(next.match(/no-reply email/gi).length, 1);
    assert.match(next, /Dear \{\{firstName\}\}/);
    assert.equal(next.endsWith(EMAIL_FOOTER_HTML), true);
  });

  it("keeps the closing out of the editable message", () => {
    const stored = ensureEmailFooter("<p>Your service is ready.</p>");
    assert.equal(stripEmailFooter(stored), "<p>Your service is ready.</p>");
    assert.doesNotMatch(stripEmailFooter(stored), /no-reply email/i);
  });

  it("is present on every lifecycle template", () => {
    for (const [key, def] of Object.entries(CUSTOMER_EMAIL_TEMPLATE_DEFS)) {
      const body = ensureEmailFooter(def.defaultBodyHtml);
      assert.ok(body.includes(NO_REPLY_LINE), key);
      assert.match(body, /Starlynx Customer Support/, key);
      assert.equal(body.match(/no-reply email/gi).length, 1, key);
    }
  });
});
