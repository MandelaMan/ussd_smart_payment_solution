const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  wrapEmailDocument,
  emailFacts,
} = require("../../api/utils/emailLayout");
const {
  CHRISTMAS_MESSAGE_TEMPLATE,
} = require("../../api/utils/christmasMessageTemplate");
const { ensureEmailFooter } = require("../../api/utils/emailFooter");
const { wrapLifecycleHtml } = require("../../api/services/customerWelcomeEmail");
const {
  CUSTOMER_EMAIL_TEMPLATE_DEFS,
} = require("../../api/services/appSettingsStore");
const {
  isUneditedLegacyBody,
  LEGACY_DEFAULT_BODY_HTML,
} = require("../../api/utils/legacyLifecycleEmailBodies");
const { buildEmail } = require("../../api/utils/billingCommunicationTemplates");

function assertLight(html, label) {
  assert.equal(html.startsWith("<!DOCTYPE html>"), true, label);
  assert.equal((html.match(/<img\b/gi) || []).length, 1, label);
  assert.match(html, /starlynx-logo\.png/, label);
  assert.match(html, /text-align:left/, label);
  assert.doesNotMatch(html, /text-align:center/, label);
  assert.doesNotMatch(html, /<link\b/i, label);
  assert.doesNotMatch(html, /@import/i, label);
  assert.doesNotMatch(html, /url\s*\(/i, label);
  assert.ok(Buffer.byteLength(html) < 14000, `${label} is ${Buffer.byteLength(html)} bytes`);
}

describe("lightweight email layout", () => {
  it("keeps the logo above left-aligned copy", () => {
    const html = wrapEmailDocument({
      eyebrow: "Starlynx",
      title: "Welcome",
      bodyHtml: "<p>Hello</p>",
      preheader: "Your service is ready.",
    });
    assertLight(html, "shell");
    assert.match(html, /alt="Starlynx Utility"/);
    assert.match(html, /width="560"/);
    assert.match(html, /font-size:28px/);
    assert.match(html, /Hello/);
  });

  it("wraps every lifecycle default with the logo", () => {
    for (const [key, def] of Object.entries(CUSTOMER_EMAIL_TEMPLATE_DEFS)) {
      const html = wrapLifecycleHtml(def.defaultBodyHtml, { templateKey: key });
      assertLight(html, key);
      assert.match(def.defaultBodyHtml, /data-slx=/);
      assert.match(html, /Thank you,<br\/>Starlynx Customer Support/);
    }
  });

  it("upgrades an unedited saved body and keeps a custom one", () => {
    const legacy = LEGACY_DEFAULT_BODY_HTML.welcome;
    assert.equal(isUneditedLegacyBody("welcome", legacy), true);
    assert.equal(
      isUneditedLegacyBody("welcome", legacy.replace("Welcome to", "Hello from")),
      false
    );
    assert.equal(
      isUneditedLegacyBody("welcome", CUSTOMER_EMAIL_TEMPLATE_DEFS.welcome.defaultBodyHtml),
      false
    );
  });

  it("keeps billing mail small and escapes the customer name", () => {
    const mail = buildEmail(
      {
        customerId: 1,
        customerNumber: "SL-10001",
        customerName: "<script>Amina",
        productName: "Home 20 Mbps",
        primaryStatus: "overdue",
        statuses: ["overdue"],
        metrics: { outstandingBalance: 2500, expectedAmount: 2500, billingFrequency: "monthly" },
      },
      {},
      "payment_overdue"
    );
    assert.ok(mail);
    assertLight(mail.html, "payment_overdue");
    assert.match(mail.html, /&lt;script&gt;Amina/);
    assert.equal(mail.html.includes("<script>"), false);
    assert.match(mail.html, /KES/);
  });

  it("bolds dates and amounts so they stand out from the sentence", () => {
    const html = wrapEmailDocument({
      title: "Service paused",
      bodyHtml:
        "<p>Internet is switched off on 15 Mar 2026 and back on 22 Mar 2026. Visit 18 Mar 2026 at 10:00.</p>" +
        emailFacts([
          ["Service switched off", "15 Mar 2026"],
          ["Reason", "Travel"],
          ["Outstanding", "KES 2,500"],
        ]),
    });
    assert.match(html, /switched off on <strong>15 Mar 2026<\/strong>/);
    assert.match(html, /back on <strong>22 Mar 2026<\/strong>/);
    assert.match(html, /<strong>18 Mar 2026 at 10:00<\/strong>/);
    assert.match(html, /<strong>KES 2,500<\/strong>/);
    assert.equal(html.includes("<strong>Travel</strong>"), false);
  });

  it("renders a detail table from label and value pairs", () => {
    const html = emailFacts([
      ["Account", "SL-10001"],
      ["Package", "Home 20 Mbps"],
    ]);
    assert.match(html, /data-slx="1"/);
    assert.match(html, /SL-10001/);
    assert.doesNotMatch(html, /<img\b/i);
  });

  it("keeps the Christmas card layout instead of the letter frame", () => {
    const html = wrapEmailDocument({
      bodyHtml: ensureEmailFooter(CHRISTMAS_MESSAGE_TEMPLATE.bodyHtml),
      assetOrigin: "https://app.sulsolutions.biz",
    });
    assert.match(html, /Dear Valued Customers/);
    assert.match(html, /The Starlynx Utility Limited Team/);
    assert.match(html, /Merry Christmas/);
    assert.match(html, /christmas-lockup\.png/);
    assert.doesNotMatch(html, /christmas-heading\.png/);
    assert.doesNotMatch(html, /christmas-logos\.png/);
    assert.doesNotMatch(html, /christmas-tree\.jpg/);
    assert.match(html, /Thank you,<br\/>Starlynx Customer Support/);
    assert.match(html, /text-align:center/);
    assert.doesNotMatch(html, /text-align:left/);
    assert.doesNotMatch(html, /width="560"/);
    assert.doesNotMatch(html, /starlynx-logo\.png/);
    assert.match(html, /max-width:640px/);
    assert.match(html, /background:#eef1f3/);
  });
});
