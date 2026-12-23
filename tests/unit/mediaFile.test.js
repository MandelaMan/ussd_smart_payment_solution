const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decodeMediaPayload, safeOriginalName } = require("../../api/utils/mediaFile");
const { rewriteEmailAssetUrls } = require("../../api/utils/emailAssetUrls");
const { wrapEmailDocument } = require("../../api/utils/emailLayout");
const { previewEmailTemplateTest } = require("../../api/services/emailTemplateTest");

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

describe("media library files", () => {
  it("accepts a PNG and a PDF, and keeps a readable original name", () => {
    const image = decodeMediaPayload({
      contentBase64: PNG.toString("base64"),
      fileName: "Promo Banner.png",
    });
    assert.equal(image.kind, "image");
    assert.equal(image.folder, "email-images");
    assert.equal(image.originalName, "Promo Banner.png");

    const pdf = decodeMediaPayload({
      contentBase64: Buffer.from("%PDF-1.4 test").toString("base64"),
      fileName: "../../notice.pdf",
    });
    assert.equal(pdf.kind, "file");
    assert.equal(pdf.folder, "media");
    assert.equal(pdf.originalName, "notice.pdf");
    assert.equal(safeOriginalName("a/b/c.png", "png"), "c.png");
  });

  it("rejects files that are not images or PDFs", () => {
    assert.throws(
      () =>
        decodeMediaPayload({
          contentBase64: Buffer.from("hello").toString("base64"),
          fileName: "notes.txt",
        }),
      /PNG, JPEG, GIF, WebP image, or a PDF/
    );
  });
});

describe("email media URLs", () => {
  it("rewrites local image links to the public site for customer mail", () => {
    const html = rewriteEmailAssetUrls(
      '<p><img src="http://localhost:5173/email-images/banner.png" alt="Banner"></p>',
      "https://app.sulsolutions.biz"
    );
    assert.match(html, /src="https:\/\/app\.sulsolutions\.biz\/email-images\/banner\.png"/);
    assert.doesNotMatch(html, /localhost/);
  });

  it("keeps preview image links on the current site", () => {
    const html = wrapEmailDocument({
      bodyHtml: '<p><img src="/email-images/banner.png" alt="Banner"></p>',
      assetOrigin: "",
    });
    assert.match(html, /src="\/email-images\/banner\.png"/);
    assert.match(html, /src="\/email-images\/starlynx-logo\.png"/);
  });

  it("previews a template with a stored image", () => {
    const preview = previewEmailTemplateTest({
      kind: "reusable",
      subject: "Hello {{firstName}}",
      bodyHtml: '<p>Hi</p><p><img src="/email-images/banner.png" alt="Banner"></p>',
    });
    assert.equal(preview.subject, "Hello Amina");
    assert.match(preview.html, /src="\/email-images\/banner\.png"/);
  });
});
