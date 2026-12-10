const { query } = require("../config/db");
const { isShopSearchTerm, shopIdentityMatchSql } = require("../utils/customerSearch");
const { subscriptionStatusFilterClause } = require("../utils/subscriptionStatus");
const {
  NOTE_STATUSES,
  MAX_NOTE_LENGTH,
  splitNoteText,
  joinNoteText,
  diffNoteBodies,
} = require("./customerNoteText");

function escapeLike(term) {
  return String(term).replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function actorIdOrNull(actorId) {
  const id = Number(actorId);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function isoDateTime(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value));
  return match ? match[1] : null;
}

function httpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const NOTE_FROM = `
  FROM customer_note_items n
  LEFT JOIN action_items ai ON ai.id = n.action_item_id
  LEFT JOIN action_types t ON t.id = ai.action_type_id
  LEFT JOIN admin_users creator ON creator.id = n.created_by
`;

function mapNote(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    customerId: Number(row.customer_id),
    body: row.body,
    status: row.status,
    actionItemId: row.action_item_id != null ? Number(row.action_item_id) : null,
    actionTypeKey: row.action_type_key || null,
    actionTypeName: row.action_type_name || null,
    actionStatus: row.action_status || null,
    actionDueDate: dateOnly(row.action_due_date),
    actionTitle: row.action_title || null,
    createdAt: isoDateTime(row.created_at),
    updatedAt: isoDateTime(row.updated_at),
    actionedAt: isoDateTime(row.actioned_at),
    resolvedAt: isoDateTime(row.resolved_at),
    createdByName: row.created_by_name || null,
    actionAssigneeNames: row.action_assignee_names || null,
  };
}

function mapNoteListItem(row) {
  const note = mapNote(row);
  return {
    ...note,
    customerNumber: row.customer_number || null,
    fullName: [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(" "),
    businessName: row.business_name || null,
    premiseType: row.premise_type || "apartment",
    apartmentNumber: row.apartment_number || null,
    shopLocation: row.shop_location || null,
    block: row.block || null,
    buildingName: row.building_name || null,
    customerStatus: row.customer_status || null,
    subscriptionStatus: row.subscription_status || null,
  };
}

function customerTrailFromNote(item) {
  return {
    customerId: item.customerId,
    customerNumber: item.customerNumber || null,
    fullName: item.fullName || "",
    businessName: item.businessName || null,
    premiseType: item.premiseType || "apartment",
    apartmentNumber: item.apartmentNumber || null,
    shopLocation: item.shopLocation || null,
    block: item.block || null,
    buildingName: item.buildingName || null,
    customerStatus: item.customerStatus || null,
    subscriptionStatus: item.subscriptionStatus || null,
    notes: [],
  };
}

function noteWithoutCustomer(item) {
  const note = { ...item };
  delete note.customerNumber;
  delete note.fullName;
  delete note.businessName;
  delete note.premiseType;
  delete note.apartmentNumber;
  delete note.shopLocation;
  delete note.block;
  delete note.buildingName;
  delete note.customerStatus;
  delete note.subscriptionStatus;
  return note;
}

/** One trail per customer. Notes stay in the order they are given. */
function groupNotesIntoTrails(items) {
  const order = [];
  const byCustomer = new Map();
  for (const item of items || []) {
    const customerId = Number(item.customerId);
    if (!Number.isFinite(customerId)) continue;
    let trail = byCustomer.get(customerId);
    if (!trail) {
      trail = customerTrailFromNote(item);
      byCustomer.set(customerId, trail);
      order.push(customerId);
    }
    trail.notes.push(noteWithoutCustomer(item));
  }
  return order.map((customerId) => byCustomer.get(customerId));
}

async function getForCustomer(customerId, noteId) {
  const rows = await query(
    `SELECT n.id, n.customer_id, n.body, n.status, n.action_item_id,
            n.created_at, n.updated_at, n.actioned_at, n.resolved_at,
            t.type_key AS action_type_key,
            t.name AS action_type_name,
            ai.status AS action_status,
            ai.due_date AS action_due_date,
            ai.title AS action_title,
            creator.name AS created_by_name,
            (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ')
               FROM action_item_assignees aia
               JOIN admin_users u ON u.id = aia.user_id
              WHERE aia.action_item_id = n.action_item_id) AS action_assignee_names
     ${NOTE_FROM}
     WHERE n.id = ? AND n.customer_id = ?
     LIMIT 1`,
    [Number(noteId), Number(customerId)]
  );
  return mapNote(rows[0]);
}

async function listForCustomer(customerId) {
  const rows = await query(
    `SELECT n.id, n.customer_id, n.body, n.status, n.action_item_id,
            n.created_at, n.updated_at, n.actioned_at, n.resolved_at,
            t.type_key AS action_type_key,
            t.name AS action_type_name,
            ai.status AS action_status,
            ai.due_date AS action_due_date,
            ai.title AS action_title,
            creator.name AS created_by_name,
            (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ')
               FROM action_item_assignees aia
               JOIN admin_users u ON u.id = aia.user_id
              WHERE aia.action_item_id = n.action_item_id) AS action_assignee_names
     ${NOTE_FROM}
     WHERE n.customer_id = ?
     ORDER BY n.id DESC`,
    [Number(customerId)]
  );
  return rows.map(mapNote);
}

async function syncStaffNotes(customerId) {
  const rows = await query(
    `SELECT body FROM customer_note_items WHERE customer_id = ? ORDER BY id ASC`,
    [Number(customerId)]
  );
  const joined = joinNoteText(rows.map((row) => row.body));
  const stored = joined ? joined.slice(0, 60000) : null;
  await query(
    `UPDATE customers
     SET staff_notes = ?,
         staff_notes_updated_at = CASE WHEN ? IS NULL THEN NULL ELSE NOW() END
     WHERE id = ?`,
    [stored, stored, Number(customerId)]
  );
}

function assertNoteBody(body) {
  const text = String(body || "").trim();
  if (!text) throw httpError("Write a note first", 400);
  if (text.length > MAX_NOTE_LENGTH) {
    throw httpError(`A note must be ${MAX_NOTE_LENGTH} characters or fewer`, 400);
  }
  return text;
}

async function insertNote(customerId, body, actorId) {
  const text = assertNoteBody(body);
  const result = await query(
    `INSERT INTO customer_note_items (customer_id, body, status, created_by)
     VALUES (?, ?, 'open', ?)`,
    [Number(customerId), text, actorIdOrNull(actorId)]
  );
  return Number(result.insertId);
}

async function createNote(customerId, { body, actorId } = {}) {
  const id = await insertNote(customerId, body, actorId);
  await syncStaffNotes(customerId);
  return getForCustomer(customerId, id);
}

async function deleteNote(customerId, noteId) {
  const note = await getForCustomer(customerId, noteId);
  if (!note) throw httpError("Note not found", 404);
  await query(`DELETE FROM customer_note_items WHERE id = ? AND customer_id = ?`, [
    note.id,
    note.customerId,
  ]);
  await syncStaffNotes(customerId);
  return note;
}

async function setStatus(customerId, noteId, status, actorId) {
  const next = String(status || "").trim();
  if (!NOTE_STATUSES.has(next)) throw httpError("Unknown note status", 400);
  const note = await getForCustomer(customerId, noteId);
  if (!note) throw httpError("Note not found", 404);
  const actor = actorIdOrNull(actorId);
  if (next === "actioned") {
    await query(
      `UPDATE customer_note_items
       SET status = 'actioned',
           actioned_at = COALESCE(actioned_at, NOW()),
           actioned_by = COALESCE(actioned_by, ?),
           resolved_at = NULL,
           resolved_by = NULL
       WHERE id = ? AND customer_id = ?`,
      [actor, note.id, note.customerId]
    );
  } else if (next === "resolved") {
    await query(
      `UPDATE customer_note_items
       SET status = 'resolved',
           resolved_at = COALESCE(resolved_at, NOW()),
           resolved_by = COALESCE(resolved_by, ?)
       WHERE id = ? AND customer_id = ?`,
      [actor, note.id, note.customerId]
    );
  } else {
    await query(
      `UPDATE customer_note_items
       SET status = 'open',
           actioned_at = NULL,
           actioned_by = NULL,
           resolved_at = NULL,
           resolved_by = NULL
       WHERE id = ? AND customer_id = ?`,
      [note.id, note.customerId]
    );
  }
  return getForCustomer(customerId, note.id);
}

async function linkAction(customerId, noteId, actionItemId, { markActioned = false, actorId = null } = {}) {
  const note = await getForCustomer(customerId, noteId);
  if (!note) throw httpError("Note not found", 404);
  const actionId = Number(actionItemId);
  if (!Number.isFinite(actionId) || actionId <= 0) {
    throw httpError("Action not found", 400);
  }
  const actor = actorIdOrNull(actorId);
  const flag = markActioned ? 1 : 0;
  await query(
    `UPDATE customer_note_items
     SET action_item_id = ?,
         status = CASE WHEN ? = 1 THEN 'actioned' ELSE status END,
         actioned_at = CASE WHEN ? = 1 THEN COALESCE(actioned_at, NOW()) ELSE actioned_at END,
         actioned_by = CASE WHEN ? = 1 THEN COALESCE(actioned_by, ?) ELSE actioned_by END,
         resolved_at = CASE WHEN ? = 1 THEN NULL ELSE resolved_at END,
         resolved_by = CASE WHEN ? = 1 THEN NULL ELSE resolved_by END
     WHERE id = ? AND customer_id = ?`,
    [actionId, flag, flag, flag, actor, flag, flag, note.id, note.customerId]
  );
  return getForCustomer(customerId, note.id);
}

function actionStillOpen(note) {
  if (!note?.actionItemId || !note.actionStatus) return false;
  return note.actionStatus !== "completed" && note.actionStatus !== "cancelled";
}

async function attachActionToNewestWithoutOne(customerId, actionItemId) {
  const rows = await query(
    `SELECT id FROM customer_note_items
     WHERE customer_id = ? AND action_item_id IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [Number(customerId)]
  );
  if (!rows[0]) return null;
  return linkAction(customerId, rows[0].id, actionItemId, { markActioned: false });
}

async function reconcileFromText(customerId, notesText, actorId) {
  const chronological = (await listForCustomer(customerId)).slice().reverse();
  const incoming = splitNoteText(notesText);
  const diff = diffNoteBodies(
    chronological.map((note) => note.body),
    incoming
  );
  if (diff.type === "same") return listForCustomer(customerId);
  if (diff.type === "append") {
    await createNote(customerId, { body: diff.body, actorId });
    return listForCustomer(customerId);
  }
  if (diff.type === "remove") {
    const target = chronological[diff.index];
    if (!target) throw httpError("Note not found", 404);
    await deleteNote(customerId, target.id);
    return listForCustomer(customerId);
  }
  if (chronological.some((note) => note.actionItemId || note.status !== "open")) {
    throw httpError(
      "Notes that are actioned, resolved, or linked to an action can't be replaced in bulk",
      400
    );
  }
  await query(`DELETE FROM customer_note_items WHERE customer_id = ?`, [Number(customerId)]);
  for (const body of incoming) {
    await insertNote(customerId, body, actorId);
  }
  await syncStaffNotes(customerId);
  return listForCustomer(customerId);
}

async function listNotes(filters = {}) {
  const clauses = ["1 = 1"];
  const params = [];

  const noteStatus = String(filters.noteStatus || "").trim().toLowerCase();
  if (noteStatus && noteStatus !== "all") {
    if (!NOTE_STATUSES.has(noteStatus)) throw httpError("Unknown note status", 400);
    clauses.push("n.status = ?");
    params.push(noteStatus);
  }

  if (filters.buildingId) {
    clauses.push("c.building_id = ?");
    params.push(Number(filters.buildingId));
  }
  if (filters.hasDstv === true || filters.hasDstv === 1 || filters.hasDstv === "true") {
    clauses.push("p.has_dstv = 1");
  }
  const subscriptionFilter = subscriptionStatusFilterClause(filters.subscriptionStatus);
  if (subscriptionFilter) {
    clauses.push(subscriptionFilter.sql);
    params.push(...subscriptionFilter.params);
  }

  const raw = String(filters.search || "").trim();
  if (raw && raw !== "undefined") {
    const like = `%${escapeLike(raw)}%`;
    clauses.push(`(
      c.first_name LIKE ?
      OR c.middle_name LIKE ?
      OR c.last_name LIKE ?
      OR CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name) LIKE ?
      OR c.customer_number LIKE ?
      OR c.apartment_number LIKE ?
      OR c.business_name LIKE ?
      OR c.shop_location LIKE ?
      OR b.name LIKE ?
      OR n.body LIKE ?
      ${isShopSearchTerm(raw) ? `OR ${shopIdentityMatchSql("c")}` : ""}
    )`);
    params.push(like, like, like, like, like, like, like, like, like, like);
  }

  const page = Math.max(1, Number(filters.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 25));
  const offset = (page - 1) * limit;
  const where = clauses.join(" AND ");
  const from = `
    FROM customer_note_items n
    JOIN customers c ON c.id = n.customer_id
    JOIN buildings b ON b.id = c.building_id
    JOIN products p ON p.id = c.product_id
    LEFT JOIN action_items ai ON ai.id = n.action_item_id
    LEFT JOIN action_types t ON t.id = ai.action_type_id
    LEFT JOIN admin_users creator ON creator.id = n.created_by
  `;
  const noteSelect = `
    SELECT n.id, n.customer_id, n.body, n.status, n.action_item_id,
           n.created_at, n.updated_at, n.actioned_at, n.resolved_at,
           t.type_key AS action_type_key,
           t.name AS action_type_name,
           ai.status AS action_status,
           ai.due_date AS action_due_date,
           ai.title AS action_title,
           creator.name AS created_by_name,
           (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ')
              FROM action_item_assignees aia
              JOIN admin_users u ON u.id = aia.user_id
             WHERE aia.action_item_id = n.action_item_id) AS action_assignee_names,
           c.customer_number, c.first_name, c.middle_name, c.last_name,
           c.business_name, c.premise_type, c.apartment_number, c.shop_location, c.block,
           c.status AS customer_status, c.subscription_status,
           b.name AS building_name
  `;
  const [countRow] = await query(
    `SELECT COUNT(DISTINCT n.customer_id) AS total ${from} WHERE ${where}`,
    params
  );
  const total = Number(countRow?.total || 0);
  const customerRows = await query(
    `SELECT n.customer_id AS customer_id, MAX(n.created_at) AS latest_at, MAX(n.id) AS latest_id
     ${from}
     WHERE ${where}
     GROUP BY n.customer_id
     ORDER BY latest_at DESC, latest_id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const customerIds = customerRows.map((row) => Number(row.customer_id)).filter((id) => id > 0);
  let data = [];
  if (customerIds.length) {
    const placeholders = customerIds.map(() => "?").join(", ");
    const rows = await query(
      `${noteSelect}
       ${from}
       WHERE ${where} AND n.customer_id IN (${placeholders})
       ORDER BY n.created_at DESC, n.id DESC`,
      [...params, ...customerIds]
    );
    const trails = new Map(
      groupNotesIntoTrails(rows.map(mapNoteListItem)).map((trail) => [trail.customerId, trail])
    );
    data = customerIds.map((id) => trails.get(id)).filter(Boolean);
  }

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit) || 1,
    },
  };
}

module.exports = {
  listForCustomer,
  listNotes,
  getForCustomer,
  createNote,
  deleteNote,
  setStatus,
  linkAction,
  actionStillOpen,
  attachActionToNewestWithoutOne,
  reconcileFromText,
  syncStaffNotes,
  groupNotesIntoTrails,
};
