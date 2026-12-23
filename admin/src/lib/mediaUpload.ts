const MAX_EMAIL_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_MEDIA_FILE_BYTES = 8 * 1024 * 1024;

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(blob);
  });
}

/** Shrink large photos before upload. GIFs are kept so animation is not lost. */
export async function prepareEmailImage(file: File): Promise<Blob> {
  const allowed = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Use a PNG, JPEG, GIF, or WebP image.");
  }
  if (file.size > MAX_EMAIL_IMAGE_BYTES && file.type === "image/gif") {
    throw new Error("GIF images must be under 4 MB.");
  }
  if (file.type === "image/gif" || file.size <= 400 * 1024) {
    if (file.size > MAX_EMAIL_IMAGE_BYTES) {
      throw new Error("Image must be under 4 MB.");
    }
    return file;
  }
  const bitmap = await createImageBitmap(file);
  try {
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (scale === 1 && file.size <= MAX_EMAIL_IMAGE_BYTES) return file;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (file.size > MAX_EMAIL_IMAGE_BYTES) {
        throw new Error("Image must be under 4 MB.");
      }
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((next) => resolve(next), type, 0.86);
    });
    if (!blob || blob.size > MAX_EMAIL_IMAGE_BYTES) {
      throw new Error("Image must be under 4 MB.");
    }
    return blob;
  } finally {
    bitmap.close();
  }
}

export async function prepareMediaFile(file: File): Promise<Blob> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (file.size > MAX_MEDIA_FILE_BYTES) {
      throw new Error("PDF must be under 8 MB.");
    }
    return file;
  }
  return prepareEmailImage(file);
}

export function formatMediaSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
