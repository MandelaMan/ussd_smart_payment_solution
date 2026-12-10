const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  detectEmailImageType,
  decodeEmailImagePayload,
} = require("../../api/utils/emailImageFile");

describe("email template images", () => {
  it("recognises png, jpeg, gif, and webp bytes", () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const gif = Buffer.from("GIF89a......", "ascii");
    const webp = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.alloc(4),
      Buffer.from("WEBP", "ascii"),
    ]);
    assert.equal(detectEmailImageType(png).ext, "png");
    assert.equal(detectEmailImageType(jpeg).ext, "jpg");
    assert.equal(detectEmailImageType(gif).ext, "gif");
    assert.equal(detectEmailImageType(webp).ext, "webp");
    assert.equal(detectEmailImageType(Buffer.from("not-an-image!!")), null);
  });

  it("decodes a data URL and rejects other files", () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ]);
    const decoded = decodeEmailImagePayload(
      `data:image/png;base64,${png.toString("base64")}`
    );
    assert.equal(decoded.ext, "png");
    assert.throws(() => decodeEmailImagePayload(Buffer.from("hello").toString("base64")), /PNG, JPEG/);
    assert.throws(() => decodeEmailImagePayload(""), /required/);
  });
});