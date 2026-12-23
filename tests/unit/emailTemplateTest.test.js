const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  EMAIL_TEMPLATE_TEST_TO,
  EMAIL_TEMPLATE_TEST_CC,
  renderEmailTemplateTest,
} = require("../../api/services/emailTemplateTest");

describe("email template layout test", () => {
  it("addresses IT and copies digital marketing", () => {
    assert.equal(EMAIL_TEMPLATE_TEST_TO, "it@sulsolutions.biz");
    assert.equal(EMAIL_TEMPLATE_TEST_CC, "digitalmarketing@sulsolutions.biz");
  });

  it("fills a reusable template the way a customer send would", () => {
    const rendered = renderEmailTemplateTest({
      kind: "reusable",
      subject: "Hello {{firstName}}",
      bodyHtml: "<p>Account {{customerNumber}} at {{buildingName}}</p>",
    });
    assert.equal(rendered.to, "it@sulsolutions.biz");
    assert.equal(rendered.cc, "digitalmarketing@sulsolutions.biz");
    assert.equal(rendered.subject, "[Test] Hello Amina");
    assert.match(rendered.html, /Account SL-10001 at Lavington Green/);
    assert.match(rendered.html, /This is a no-reply email/);
    assert.match(rendered.html, /Starlynx Customer Support/);
    assert.doesNotMatch(rendered.html, /\{\{customerNumber\}\}/);
    assert.match(rendered.html, /<!DOCTYPE html>/i);
    assert.match(rendered.html, /starlynx-logo\.png/);
  });

  it("wraps an automatic email and adds the installation line when the template omits it", () => {
    const rendered = renderEmailTemplateTest({
      kind: "lifecycle",
      templateKey: "welcome",
      subject: "Welcome {{customerNumber}}",
      bodyHtml: "<p>Hi {{fullName}}, your {{productName}} plan is ready.</p>",
    });
    assert.equal(rendered.subject, "[Test] Welcome SL-10001");
    assert.match(rendered.html, /^<!DOCTYPE html>/);
    assert.match(rendered.html, /Hi Amina Otieno, your Home 20 Mbps plan is ready/);
    assert.match(rendered.html, /Installation:/);
    assert.match(rendered.html, /18 Mar 2026 at 10:00/);
    assert.match(rendered.html, /James Kariuki/);
    assert.match(rendered.html, /Thank you,<br\/>Starlynx Customer Support/);
  });

  it("leaves an upgrade email without an extra installation block", () => {
    const rendered = renderEmailTemplateTest({
      kind: "lifecycle",
      templateKey: "upgrade",
      subject: "Plan change",
      bodyHtml: "<p>You are now on {{productName}}.</p>",
    });
    assert.match(rendered.html, /You are now on Home 20 Mbps/);
    assert.doesNotMatch(rendered.html, /Installation:/);
  });

  it("rejects an empty message and an unknown placeholder", () => {
    assert.throws(
      () =>
        renderEmailTemplateTest({
          kind: "reusable",
          subject: "Hi",
          bodyHtml: "<p></p>",
        }),
      (err) => err.statusCode === 400 && /Message body is required/.test(err.message)
    );
    assert.throws(
      () =>
        renderEmailTemplateTest({
          kind: "lifecycle",
          templateKey: "pause",
          subject: "Pause",
          bodyHtml: "<p>Hello {{notAField}}</p>",
        }),
      (err) => err.statusCode === 400 && /Unknown or incorrect placeholder/.test(err.message)
    );
  });
});
