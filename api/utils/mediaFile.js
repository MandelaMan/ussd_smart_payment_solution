const { detectEmailImageType, MAX_EMAIL_IMAGE_BYTES } = require("./emailImageFile");

const MAX_MEDIA_FILE_BYTES = 8 * 1024 * 1024;

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function decodeBase64Payload(contentBase64) {
  const raw = String(contentBase64 || "")
    .trim()
    .replace(/^data:[^;]+;base64,/i, "");
  if (!raw) throw httpError("File is required");
  const buffer = Buffer.from(raw, "base64");
  if (!buffer.length) throw httpError("File is invalid");
  return buffer;
}

function detectPdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.toString("ascii", 0, 4) === "%PDF";
}

function safeOriginalName(name, fallbackExt) {
  const base = String(name || "")
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/[^\w.\- ()[\]]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 180)
    .trim();
  if (base) return base;
  return `file.${fallbackExt || "bin"}`;
}

/**
 * Images (PNG, JPEG, GIF, WebP) and PDF files.
 * Images stay small enough to embed in customer email.
 */
function decodeMediaPayload({ contentBase64, fileName } = {}) {
  const buffer = decodeBase64Payload(contentBase64);
  const image = detectEmailImageType(buffer);
  if (image) {
    if (buffer.length > MAX_EMAIL_IMAGE_BYTES) {
      throw httpError("Image must be under 4 MB");
    }
    return {
      buffer,
      mime: image.mime,
      ext: image.ext,
      kind: "image",
      folder: "email-images",
      originalName: safeOriginalName(fileName, image.ext),
    };
  }
  if (detectPdf(buffer)) {
    if (buffer.length > MAX_MEDIA_FILE_BYTES) {
      throw httpError("PDF must be under 8 MB");
    }
    return {
      buffer,
      mime: "application/pdf",
      ext: "pdf",
      kind: "file",
      folder: "media",
      originalName: safeOriginalName(fileName, "pdf"),
    };
  }
  throw httpError("Use a PNG, JPEG, GIF, WebP image, or a PDF file");
}

module.exports = {
  MAX_MEDIA_FILE_BYTES,
  decodeMediaPayload,
  safeOriginalName,
  detectPdf,
};
