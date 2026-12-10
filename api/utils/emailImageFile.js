const MAX_EMAIL_IMAGE_BYTES = 4 * 1024 * 1024;

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/** PNG, JPEG, GIF, or WebP, identified from the file bytes. */
function detectEmailImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { mime: "image/png", ext: "png" };
  }
  const gif = buffer.toString("ascii", 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") {
    return { mime: "image/gif", ext: "gif" };
  }
  if (
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function decodeEmailImagePayload(contentBase64) {
  const raw = String(contentBase64 || "")
    .trim()
    .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
  if (!raw) throw httpError("Image file is required");
  const buffer = Buffer.from(raw, "base64");
  if (!buffer.length) throw httpError("Image file is invalid");
  if (buffer.length > MAX_EMAIL_IMAGE_BYTES) {
    throw httpError("Image must be under 4 MB");
  }
  const kind = detectEmailImageType(buffer);
  if (!kind) throw httpError("Use a PNG, JPEG, GIF, or WebP image");
  return { buffer, ...kind };
}

module.exports = {
  MAX_EMAIL_IMAGE_BYTES,
  detectEmailImageType,
  decodeEmailImagePayload,
};
