const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { query } = require("../config/db");
const { emailPublicOrigin } = require("../utils/emailLayout");
const { decodeMediaPayload } = require("../utils/mediaFile");
const { detectEmailImageType } = require("../utils/emailImageFile");

const ROOT = path.join(__dirname, "../..");
const FOLDERS = {
  "email-images": path.join(ROOT, "public", "email-images"),
  media: path.join(ROOT, "public", "media"),
};

const SYSTEM_FILES = [
  {
    id: "system:starlynx-logo",
    storedName: "starlynx-logo.png",
    originalName: "starlynx-logo.png",
    mime: "image/png",
    kind: "image",
    folder: "email-images",
    system: true,
  },
];

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function folderDir(folder) {
  const dir = FOLDERS[folder];
  if (!dir) throw httpError("Unknown media folder");
  return dir;
}

function publicPath(folder, storedName) {
  return `/${folder}/${storedName}`;
}

function present(row) {
  const folder = row.folder;
  const storedName = row.storedName || row.stored_name;
  const pathName = publicPath(folder, storedName);
  return {
    id: row.id,
    storedName,
    originalName: row.originalName || row.original_name,
    mime: row.mime,
    kind: row.kind,
    folder,
    sizeBytes: Number(row.sizeBytes ?? row.size_bytes ?? 0),
    system: Boolean(row.system),
    path: pathName,
    previewUrl: pathName,
    url: `${emailPublicOrigin()}${pathName}`,
    createdAt: row.createdAt || row.created_at || null,
  };
}

async function ensureDirs() {
  await Promise.all(
    Object.values(FOLDERS).map((dir) => fs.promises.mkdir(dir, { recursive: true }))
  );
}

function safeStoredName(name) {
  const stored = String(name || "");
  if (!/^[A-Za-z0-9._-]+$/.test(stored)) return null;
  return stored;
}

async function fileStat(folder, storedName) {
  const safe = safeStoredName(storedName);
  if (!safe) return null;
  try {
    const stat = await fs.promises.stat(path.join(folderDir(folder), safe));
    if (!stat.isFile()) return null;
    return stat;
  } catch {
    return null;
  }
}

async function registerDiskFile({ folder, storedName, originalName, mime, kind, sizeBytes }) {
  await query(
    `INSERT INTO media_files
      (stored_name, original_name, mime, kind, folder, size_bytes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE size_bytes = VALUES(size_bytes)`,
    [storedName, originalName, mime, kind, folder, sizeBytes]
  );
}

async function syncDiskIntoLibrary() {
  await ensureDirs();
  for (const [folder, dir] of Object.entries(FOLDERS)) {
    let names = [];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name === ".gitkeep" || name === "starlynx-logo.png") continue;
      const storedName = safeStoredName(name);
      if (!storedName) continue;
      const full = path.join(dir, storedName);
      let buffer;
      try {
        buffer = await fs.promises.readFile(full);
      } catch {
        continue;
      }
      const image = detectEmailImageType(buffer);
      const pdf = buffer.toString("ascii", 0, 4) === "%PDF";
      if (!image && !pdf) continue;
      await registerDiskFile({
        folder,
        storedName,
        originalName: storedName,
        mime: image ? image.mime : "application/pdf",
        kind: image ? "image" : "file",
        sizeBytes: buffer.length,
      });
    }
  }
}

async function listMedia({ kind } = {}) {
  await syncDiskIntoLibrary();
  const rows = await query(
    `SELECT id, stored_name, original_name, mime, kind, folder, size_bytes, created_at
     FROM media_files
     ORDER BY created_at DESC, id DESC`
  );
  const items = [];
  for (const sys of SYSTEM_FILES) {
    const stat = await fileStat(sys.folder, sys.storedName);
    if (!stat) continue;
    items.push(
      present({
        ...sys,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      })
    );
  }
  for (const row of rows) {
    const stat = await fileStat(row.folder, row.stored_name);
    if (!stat) continue;
    items.push(present({ ...row, sizeBytes: stat.size }));
  }
  if (kind === "image" || kind === "file") {
    return items.filter((item) => item.kind === kind);
  }
  return items;
}

async function saveMedia({ contentBase64, fileName, uploadedBy } = {}) {
  const decoded = decodeMediaPayload({ contentBase64, fileName });
  await ensureDirs();
  const storedName = `${crypto.randomBytes(16).toString("hex")}.${decoded.ext}`;
  const dest = path.join(folderDir(decoded.folder), storedName);
  await fs.promises.writeFile(dest, decoded.buffer);
  const result = await query(
    `INSERT INTO media_files
      (stored_name, original_name, mime, kind, folder, size_bytes, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      storedName,
      decoded.originalName,
      decoded.mime,
      decoded.kind,
      decoded.folder,
      decoded.buffer.length,
      uploadedBy || null,
    ]
  );
  return present({
    id: result.insertId,
    storedName,
    originalName: decoded.originalName,
    mime: decoded.mime,
    kind: decoded.kind,
    folder: decoded.folder,
    sizeBytes: decoded.buffer.length,
    createdAt: new Date().toISOString(),
  });
}

async function deleteMedia(id) {
  const mediaId = Number(id);
  if (!Number.isFinite(mediaId) || mediaId <= 0) {
    throw httpError("System files cannot be deleted", 400);
  }
  const rows = await query(
    `SELECT id, stored_name, folder FROM media_files WHERE id = ? LIMIT 1`,
    [mediaId]
  );
  const row = rows[0];
  if (!row) throw httpError("File not found", 404);
  const storedName = safeStoredName(row.stored_name);
  if (storedName) {
    const full = path.join(folderDir(row.folder), storedName);
    await fs.promises.unlink(full).catch(() => {});
  }
  await query(`DELETE FROM media_files WHERE id = ?`, [mediaId]);
  return { id: mediaId };
}

module.exports = {
  listMedia,
  saveMedia,
  deleteMedia,
  publicPath,
};
