const { query } = require("../config/db");

function mapCamCardRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    popId: Number(row.pop_id),
    popName: row.pop_name || null,
    serialNumber: String(row.serial_number || "").trim(),
    label: row.label ? String(row.label).trim() : null,
    notes: row.notes ? String(row.notes).trim() : null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function normalizeSerial(value) {
  return String(value || "").trim().toUpperCase();
}

async function listCamCards({ popId } = {}) {
  const params = [];
  let where = "1=1";
  if (popId != null && Number.isFinite(Number(popId))) {
    where += " AND c.pop_id = ?";
    params.push(Number(popId));
  }
  const rows = await query(
    `SELECT c.*, p.name AS pop_name
     FROM pop_cam_cards c
     JOIN pops p ON p.id = c.pop_id
     WHERE ${where}
     ORDER BY p.name ASC, c.serial_number ASC`,
    params
  );
  return rows.map(mapCamCardRow);
}

async function getCamCardById(id) {
  const rows = await query(
    `SELECT c.*, p.name AS pop_name
     FROM pop_cam_cards c
     JOIN pops p ON p.id = c.pop_id
     WHERE c.id = ?
     LIMIT 1`,
    [Number(id)]
  );
  return mapCamCardRow(rows[0]);
}

async function createCamCard({ popId, serialNumber, label, notes }) {
  const pop = Number(popId);
  const serial = normalizeSerial(serialNumber);
  if (!Number.isFinite(pop) || pop <= 0) throw new Error("POP is required");
  if (!serial) throw new Error("CAM card serial number is required");
  if (serial.length > 64) throw new Error("Serial number is too long");

  const popRows = await query(`SELECT id FROM pops WHERE id = ? LIMIT 1`, [pop]);
  if (!popRows[0]) throw new Error("POP not found");

  const result = await query(
    `INSERT INTO pop_cam_cards (pop_id, serial_number, label, notes)
     VALUES (?, ?, ?, ?)`,
    [
      pop,
      serial,
      label ? String(label).trim().slice(0, 120) : null,
      notes ? String(notes).trim().slice(0, 500) : null,
    ]
  );
  return getCamCardById(result.insertId);
}

async function updateCamCard(id, { serialNumber, label, notes, popId } = {}) {
  const existing = await getCamCardById(id);
  if (!existing) throw new Error("CAM card not found");

  const nextPopId =
    popId != null && Number.isFinite(Number(popId)) ? Number(popId) : existing.popId;
  const nextSerial =
    serialNumber != null ? normalizeSerial(serialNumber) : existing.serialNumber;
  if (!nextSerial) throw new Error("CAM card serial number is required");

  if (nextPopId !== existing.popId) {
    const popRows = await query(`SELECT id FROM pops WHERE id = ? LIMIT 1`, [nextPopId]);
    if (!popRows[0]) throw new Error("POP not found");
  }

  await query(
    `UPDATE pop_cam_cards
     SET pop_id = ?, serial_number = ?, label = ?, notes = ?
     WHERE id = ?`,
    [
      nextPopId,
      nextSerial,
      label !== undefined
        ? label
          ? String(label).trim().slice(0, 120)
          : null
        : existing.label,
      notes !== undefined
        ? notes
          ? String(notes).trim().slice(0, 500)
          : null
        : existing.notes,
      Number(id),
    ]
  );
  return getCamCardById(id);
}

async function deleteCamCard(id) {
  const existing = await getCamCardById(id);
  if (!existing) throw new Error("CAM card not found");
  await query(`DELETE FROM pop_cam_cards WHERE id = ?`, [Number(id)]);
  return true;
}

/** Aggregate for partner / ops dashboards — no customer PII. */
async function summarizeCamCardsByPop() {
  const rows = await query(
    `SELECT
       p.id AS pop_id,
       p.name AS pop_name,
       COUNT(c.id) AS card_count
     FROM pops p
     LEFT JOIN pop_cam_cards c ON c.pop_id = p.id
     GROUP BY p.id, p.name
     HAVING card_count > 0
     ORDER BY p.name ASC`
  );
  const cards = await listCamCards();
  const byPop = new Map();
  for (const row of rows) {
    byPop.set(Number(row.pop_id), {
      popId: Number(row.pop_id),
      popName: row.pop_name,
      cardCount: Number(row.card_count || 0),
      serials: [],
    });
  }
  for (const card of cards) {
    const bucket = byPop.get(card.popId);
    if (bucket) bucket.serials.push(card.serialNumber);
  }
  return {
    totalCards: cards.length,
    pops: [...byPop.values()],
  };
}

module.exports = {
  listCamCards,
  getCamCardById,
  createCamCard,
  updateCamCard,
  deleteCamCard,
  summarizeCamCardsByPop,
  mapCamCardRow,
};
