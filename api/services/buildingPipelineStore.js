const { query } = require("../config/db");
const customerStore = require("./customerModuleStore");
const {
  STAGES,
  STAGE_LABELS,
  SOURCES,
  SOURCE_LABELS,
  fail,
  normalizeLeadDraft,
  assertStageMove,
  normalizeNote,
} = require("./buildingPipelineRules");

const COLUMNS = {
  name: "name",
  address: "address",
  city: "city",
  area: "area",
  estimatedUnits: "estimated_units",
  contactName: "contact_name",
  contactRole: "contact_role",
  contactPhone: "contact_phone",
  contactEmail: "contact_email",
  source: "source",
  sourceDetail: "source_detail",
  priority: "priority",
  score: "score",
  nextAction: "next_action",
  nextActionOn: "next_action_on",
  lostReason: "lost_reason",
  notes: "notes",
  assignedTo: "assigned_to",
  popId: "pop_id",
};

const CHANGE_LABELS = [
  ["name", "name"],
  ["address", "address"],
  ["city", "city"],
  ["area", "area"],
  ["estimatedUnits", "estimated units"],
  ["contactName", "contact"],
  ["contactRole", "contact role"],
  ["contactPhone", "phone"],
  ["contactEmail", "email"],
  ["source", "source"],
  ["sourceDetail", "source detail"],
  ["priority", "priority"],
  ["score", "score"],
  ["nextAction", "next step"],
  ["nextActionOn", "next step date"],
  ["lostReason", "lost reason"],
  ["notes", "notes"],
  ["assignedTo", "assignee"],
  ["popId", "preferred POP"],
];

const LEAD_SELECT = `
  SELECT l.id, l.name, l.address, l.city, l.area, l.estimated_units,
         l.contact_name, l.contact_role, l.contact_phone, l.contact_email,
         l.source, l.source_detail, l.stage, l.priority, l.score, l.next_action, l.next_action_on,
         l.lost_reason, l.notes, l.assigned_to, l.pop_id, l.building_id, l.created_by,
         l.stage_changed_at, l.created_at, l.updated_at,
         assignee.name AS assigned_to_name,
         creator.name AS created_by_name,
         b.name AS building_name,
         p.name AS pop_name
  FROM building_leads l
  LEFT JOIN admin_users assignee ON assignee.id = l.assigned_to
  LEFT JOIN admin_users creator ON creator.id = l.created_by
  LEFT JOIN buildings b ON b.id = l.building_id
  LEFT JOIN pops p ON p.id = l.pop_id
`;

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function mapLead(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    address: row.address || null,
    city: row.city || null,
    area: row.area || null,
    estimatedUnits: row.estimated_units != null ? Number(row.estimated_units) : null,
    contactName: row.contact_name || null,
    contactRole: row.contact_role || null,
    contactPhone: row.contact_phone || null,
    contactEmail: row.contact_email || null,
    source: row.source,
    sourceDetail: row.source_detail || null,
    stage: row.stage,
    priority: row.priority || null,
    score: row.score != null ? Number(row.score) : null,
    nextAction: row.next_action || null,
    nextActionOn: dateOnly(row.next_action_on),
    lostReason: row.lost_reason || null,
    notes: row.notes || null,
    assignedTo: row.assigned_to != null ? Number(row.assigned_to) : null,
    assignedToName: row.assigned_to_name || null,
    popId: row.pop_id != null ? Number(row.pop_id) : null,
    popName: row.pop_name || null,
    buildingId: row.building_id != null ? Number(row.building_id) : null,
    buildingName: row.building_name || null,
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    createdByName: row.created_by_name || null,
    stageChangedAt: row.stage_changed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEvent(row) {
  return {
    id: Number(row.id),
    buildingLeadId: Number(row.building_lead_id),
    eventType: row.event_type,
    body: row.body || null,
    fromStage: row.from_stage || null,
    toStage: row.to_stage || null,
    actorId: row.actor_id != null ? Number(row.actor_id) : null,
    actorName: row.actor_name || null,
    createdAt: row.created_at,
  };
}

function changeSummary(before, after, skipKeys = []) {
  const skip = new Set(skipKeys);
  const labels = [];
  for (const [key, label] of CHANGE_LABELS) {
    if (skip.has(key)) continue;
    const left = before[key] ?? null;
    const right = after[key] ?? null;
    if (left !== right) labels.push(label);
  }
  if (!labels.length) return null;
  if (labels.length === 1) return `Updated ${labels[0]}`;
  return `Updated ${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

async function insertEvent(leadId, { eventType, body, fromStage, toStage, actorId }) {
  await query(
    `INSERT INTO building_lead_events
       (building_lead_id, event_type, body, from_stage, to_stage, actor_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      eventType,
      body || null,
      fromStage || null,
      toStage || null,
      actorId || null,
    ]
  );
}

async function listEvents(leadId) {
  const rows = await query(
    `SELECT e.id, e.building_lead_id, e.event_type, e.body, e.from_stage, e.to_stage,
            e.actor_id, e.created_at, u.name AS actor_name
     FROM building_lead_events e
     LEFT JOIN admin_users u ON u.id = e.actor_id
     WHERE e.building_lead_id = ?
     ORDER BY e.created_at ASC, e.id ASC`,
    [leadId]
  );
  return rows.map(mapEvent);
}

async function getBuildingLead(id) {
  const leadId = Number(id);
  if (!Number.isInteger(leadId) || leadId < 1) return null;
  const rows = await query(`${LEAD_SELECT} WHERE l.id = ? LIMIT 1`, [leadId]);
  return mapLead(rows[0]);
}

async function getBuildingLeadStats() {
  const rows = await query(
    `SELECT stage, COUNT(*) AS c, COALESCE(SUM(estimated_units), 0) AS units
     FROM building_leads
     GROUP BY stage`
  );
  const byStage = Object.fromEntries(STAGES.map((stage) => [stage, 0]));
  let open = 0;
  let live = 0;
  let lost = 0;
  let estimatedUnitsOpen = 0;
  for (const row of rows) {
    const count = Number(row.c) || 0;
    if (Object.prototype.hasOwnProperty.call(byStage, row.stage)) {
      byStage[row.stage] = count;
    }
    if (row.stage === "active_client") live += count;
    else if (row.stage === "lost") lost += count;
    else {
      open += count;
      estimatedUnitsOpen += Number(row.units) || 0;
    }
  }
  const overdueRows = await query(
    `SELECT COUNT(*) AS c
     FROM building_leads
     WHERE stage NOT IN ('active_client', 'lost')
       AND next_action_on IS NOT NULL
       AND next_action_on < CURDATE()`
  );
  return {
    open,
    live,
    lost,
    overdue: Number(overdueRows[0]?.c) || 0,
    estimatedUnitsOpen,
    byStage,
  };
}

async function listBuildingLeads(filters = {}) {
  const clauses = ["1=1"];
  const params = [];
  const search = String(filters.search || "").trim().slice(0, 100);
  if (search) {
    const q = `%${search}%`;
    clauses.push(
      `(l.name LIKE ? OR l.area LIKE ? OR l.city LIKE ? OR l.address LIKE ?
        OR l.contact_name LIKE ? OR l.contact_phone LIKE ? OR l.contact_email LIKE ?
        OR l.source_detail LIKE ? OR b.name LIKE ?)`
    );
    params.push(q, q, q, q, q, q, q, q, q);
  }
  if (filters.source && SOURCES.includes(String(filters.source))) {
    clauses.push("l.source = ?");
    params.push(String(filters.source));
  }
  const includeLost = filters.includeLost === "1" || filters.includeLost === "true";
  if (!includeLost) clauses.push("l.stage <> 'lost'");
  const assignedTo = Number(filters.assignedTo);
  if (Number.isInteger(assignedTo) && assignedTo > 0) {
    clauses.push("l.assigned_to = ?");
    params.push(assignedTo);
  }

  const leads = await query(
    `${LEAD_SELECT}
     WHERE ${clauses.join(" AND ")}
     ORDER BY FIELD(l.stage, 'new','contacted','qualified','proposal_sent','needs_assessment','negotiation','won','installing','active_client','lost'),
              CASE l.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
              l.next_action_on IS NULL,
              l.next_action_on ASC,
              l.updated_at DESC
     LIMIT 500`,
    params
  );
  return {
    leads: leads.map(mapLead),
    truncated: leads.length === 500,
  };
}

async function createBuildingLead(input, actorId) {
  const draft = normalizeLeadDraft(input, { partial: false });
  const result = await query(
    `INSERT INTO building_leads (
       name, address, city, area, estimated_units,
       contact_name, contact_role, contact_phone, contact_email,
       source, source_detail, stage, priority, score, next_action, next_action_on,
       notes, assigned_to, pop_id, created_by, stage_changed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      draft.name,
      draft.address,
      draft.city,
      draft.area,
      draft.estimatedUnits,
      draft.contactName,
      draft.contactRole,
      draft.contactPhone,
      draft.contactEmail,
      draft.source,
      draft.sourceDetail,
      draft.priority,
      draft.score,
      draft.nextAction,
      draft.nextActionOn,
      draft.notes,
      draft.assignedTo,
      draft.popId,
      actorId || null,
    ]
  );
  const id = result.insertId;
  await insertEvent(id, {
    eventType: "created",
    body: `Added from ${SOURCE_LABELS[draft.source] || "Other"}`,
    toStage: "new",
    actorId,
  });
  return getBuildingLead(id);
}

async function applyDraft(id, draft, { stage, existing }) {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(COLUMNS)) {
    if (!Object.prototype.hasOwnProperty.call(draft, key)) continue;
    sets.push(`${column} = ?`);
    params.push(draft[key]);
  }
  if (stage && stage !== existing.stage) {
    sets.push("stage = ?");
    params.push(stage);
    sets.push("stage_changed_at = CURRENT_TIMESTAMP");
  }
  if (!sets.length) return;
  params.push(id);
  await query(`UPDATE building_leads SET ${sets.join(", ")} WHERE id = ?`, params);
}

async function updateBuildingLead(id, input, actorId) {
  const existing = await getBuildingLead(id);
  if (!existing) throw fail(404, "Building lead not found");

  const body = input || {};
  const draft = normalizeLeadDraft(body, { partial: true });
  let stage = null;
  if (Object.prototype.hasOwnProperty.call(body, "stage") && body.stage != null && body.stage !== "") {
    stage = String(body.stage);
  }

  const lostReason =
    draft.lostReason != null
      ? draft.lostReason
      : stage === "lost"
        ? existing.lostReason
        : null;
  if (stage) {
    if (stage !== existing.stage) {
      assertStageMove({ to: stage, lead: { ...existing, ...draft, lostReason } });
    } else if (!STAGES.includes(stage)) {
      throw fail(400, "Unknown pipeline stage");
    }
    if (stage === "lost") draft.lostReason = lostReason;
    if (stage !== "lost" && stage !== existing.stage) draft.lostReason = null;
  }

  const next = { ...existing, ...draft, ...(stage ? { stage } : {}) };
  const stageChanged = Boolean(stage && stage !== existing.stage);
  const summary = changeSummary(existing, next, stageChanged ? ["lostReason"] : []);
  if (!summary && !stageChanged) {
    return { lead: existing, events: await listEvents(existing.id) };
  }

  await applyDraft(existing.id, draft, { stage, existing });
  if (summary) {
    await insertEvent(existing.id, {
      eventType: "edited",
      body: summary,
      actorId,
    });
  }
  if (stageChanged) {
    const reason = stage === "lost" && lostReason ? `: ${lostReason}` : "";
    await insertEvent(existing.id, {
      eventType: "stage",
      body: `Moved to ${STAGE_LABELS[stage] || stage}${reason}`,
      fromStage: existing.stage,
      toStage: stage,
      actorId,
    });
  }
  return {
    lead: await getBuildingLead(existing.id),
    events: await listEvents(existing.id),
    previousStage: existing.stage,
  };
}

async function addBuildingLeadNote(id, body, actorId) {
  const existing = await getBuildingLead(id);
  if (!existing) throw fail(404, "Building lead not found");
  const text = normalizeNote(body);
  await insertEvent(existing.id, {
    eventType: "note",
    body: text,
    actorId,
  });
  await query(`UPDATE building_leads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [
    existing.id,
  ]);
  return {
    lead: await getBuildingLead(existing.id),
    events: await listEvents(existing.id),
  };
}

async function onboardBuildingLead(id, input, actorId) {
  const existing = await getBuildingLead(id);
  if (!existing) throw fail(404, "Building lead not found");
  if (existing.stage === "lost") {
    throw fail(400, "Reopen this lead before onboarding it");
  }

  const data = input || {};
  let buildingId = existing.buildingId;
  let buildingName = existing.buildingName;
  let created = false;
  let popId = existing.popId;

  if (data.linkBuildingId) {
    const linkedId = Number(data.linkBuildingId);
    if (!Number.isInteger(linkedId) || linkedId < 1) {
      throw fail(400, "Building is not valid");
    }
    const building = await customerStore.getBuildingById(linkedId);
    if (!building) throw fail(404, "Building not found");
    const clash = await query(
      `SELECT id, name FROM building_leads WHERE building_id = ? AND id <> ? LIMIT 1`,
      [building.id, existing.id]
    );
    if (clash[0]) {
      throw fail(409, `That building is already linked to ${clash[0].name}`);
    }
    buildingId = Number(building.id);
    buildingName = building.name;
    popId = building.pop_id != null ? Number(building.pop_id) : popId;
  } else if (!buildingId) {
    const chosenPop = Number(data.popId || existing.popId);
    if (!Number.isInteger(chosenPop) || chosenPop < 1) {
      throw fail(400, "Choose a POP for the new building");
    }
    try {
      buildingId = await customerStore.createBuilding({
        name: existing.name,
        popId: chosenPop,
        buildingCode: data.buildingCode || null,
        addressAttention: existing.contactName,
        addressStreet: existing.address,
        addressStreet2: existing.area,
        addressCity: existing.city,
        addressCountry: existing.address || existing.city || existing.area ? "Kenya" : null,
      });
    } catch (err) {
      if (err.status) throw err;
      if (err.code === "ER_DUP_ENTRY") {
        throw fail(409, "A building with this name already exists");
      }
      if (err.message) throw fail(400, err.message);
      throw err;
    }
    created = true;
    popId = chosenPop;
    const createdRow = await customerStore.getBuildingById(buildingId);
    buildingName = createdRow?.name || existing.name;
  }

  if (!buildingId) throw fail(400, "Choose a POP or an existing building");

  // Onboarding always converts the lead to Active Client in the same step.
  const nextStage = "active_client";
  const stageChanged = nextStage !== existing.stage;

  await query(
    `UPDATE building_leads
     SET building_id = ?, pop_id = ?, stage = ?,
         stage_changed_at = ${stageChanged ? "CURRENT_TIMESTAMP" : "stage_changed_at"},
         lost_reason = NULL
     WHERE id = ?`,
    [buildingId, popId, nextStage, existing.id]
  );

  const verb = created ? "Created building" : "Linked building";
  const stageBit =
    stageChanged && STAGE_LABELS[nextStage]
      ? ` and moved the lead to ${STAGE_LABELS[nextStage]}`
      : "";
  await insertEvent(existing.id, {
    eventType: "linked",
    body: `${verb} ${buildingName}${stageBit}`,
    fromStage: stageChanged ? existing.stage : null,
    toStage: stageChanged ? nextStage : null,
    actorId,
  });

  return {
    lead: await getBuildingLead(existing.id),
    events: await listEvents(existing.id),
    buildingId,
    created,
    previousStage: existing.stage,
  };
}

module.exports = {
  listBuildingLeads,
  getBuildingLeadStats,
  getBuildingLead,
  listEvents,
  createBuildingLead,
  updateBuildingLead,
  addBuildingLeadNote,
  onboardBuildingLead,
};
