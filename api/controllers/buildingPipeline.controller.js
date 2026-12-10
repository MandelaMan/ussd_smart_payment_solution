const store = require("../services/buildingPipelineStore");
const { logActivitySafe } = require("../services/activityLogStore");
const { hasReqPermission } = require("../middleware/permissions");
const { MILESTONE_STAGES, STAGE_LABELS } = require("../services/buildingPipelineRules");
const { listAssignableUsers } = require("../services/actionItemStore");

function actorId(req) {
  const id = Number(req.user?.id);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function respond(err, res, next) {
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.code === "ER_DUP_ENTRY") {
    return res.status(409).json({ error: "That record already exists" });
  }
  if (err.code === "ER_NO_REFERENCED_ROW_2" || err.code === "ER_NO_REFERENCED_ROW") {
    return res.status(400).json({ error: "Assignee, POP, or building could not be found" });
  }
  return next(err);
}

async function logMilestone(req, lead, previousStage) {
  if (!lead || !previousStage || lead.stage === previousStage) return;
  if (!MILESTONE_STAGES.includes(lead.stage)) return;
  const label = STAGE_LABELS[lead.stage] || lead.stage;
  await logActivitySafe({
    eventType: "building_lead_stage",
    title: `Building lead ${label.toLowerCase()}`,
    message: lead.name,
    source: "admin",
    referenceId: String(lead.id),
    metadata: {
      buildingLeadId: lead.id,
      fromStage: previousStage,
      toStage: lead.stage,
      buildingId: lead.buildingId,
    },
    actor: req.user,
  });
}

async function listBuildingPipeline(req, res, next) {
  try {
    const [result, stats] = await Promise.all([
      store.listBuildingLeads(req.query || {}),
      store.getBuildingLeadStats(),
    ]);
    return res.json({ ...result, stats });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function listBuildingPipelineAssignees(req, res, next) {
  try {
    const users = await listAssignableUsers();
    return res.json({ ok: true, users });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function getBuildingPipelineLead(req, res, next) {
  try {
    const lead = await store.getBuildingLead(req.params.id);
    if (!lead) return res.status(404).json({ error: "Building lead not found" });
    const events = await store.listEvents(lead.id);
    return res.json({ lead, events });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function createBuildingPipelineLead(req, res, next) {
  try {
    const lead = await store.createBuildingLead(req.body || {}, actorId(req));
    await logActivitySafe({
      eventType: "building_lead_created",
      title: "Building lead added",
      message: lead.name,
      source: "admin",
      referenceId: String(lead.id),
      metadata: { buildingLeadId: lead.id, source: lead.source },
      actor: req.user,
    });
    return res.status(201).json({ ok: true, lead });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function updateBuildingPipelineLead(req, res, next) {
  try {
    const result = await store.updateBuildingLead(req.params.id, req.body || {}, actorId(req));
    await logMilestone(req, result.lead, result.previousStage);
    return res.json({ ok: true, lead: result.lead, events: result.events });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function addBuildingPipelineNote(req, res, next) {
  try {
    const result = await store.addBuildingLeadNote(
      req.params.id,
      req.body?.body,
      actorId(req)
    );
    return res.json({ ok: true, lead: result.lead, events: result.events });
  } catch (err) {
    return respond(err, res, next);
  }
}

async function onboardBuildingPipelineLead(req, res, next) {
  try {
    const existing = await store.getBuildingLead(req.params.id);
    if (!existing) return res.status(404).json({ error: "Building lead not found" });
    const body = req.body || {};
    const creating = !body.linkBuildingId && !existing.buildingId;
    if (creating && !hasReqPermission(req, "buildings.create")) {
      return res.status(403).json({
        error: "Creating a building requires permission to create buildings",
      });
    }
    const result = await store.onboardBuildingLead(req.params.id, body, actorId(req));
    await logActivitySafe({
      eventType: "building_lead_onboarded",
      title: result.created ? "Building created from pipeline" : "Building linked from pipeline",
      message: result.lead?.name,
      source: "admin",
      referenceId: String(result.lead?.id || req.params.id),
      metadata: {
        buildingLeadId: result.lead?.id,
        buildingId: result.buildingId,
        created: result.created,
      },
      actor: req.user,
    });
    if (result.previousStage && result.lead?.stage !== result.previousStage) {
      await logMilestone(req, result.lead, result.previousStage);
    }
    return res.json({
      ok: true,
      lead: result.lead,
      events: result.events,
      buildingId: result.buildingId,
      created: result.created,
    });
  } catch (err) {
    return respond(err, res, next);
  }
}

module.exports = {
  listBuildingPipeline,
  listBuildingPipelineAssignees,
  getBuildingPipelineLead,
  createBuildingPipelineLead,
  updateBuildingPipelineLead,
  addBuildingPipelineNote,
  onboardBuildingPipelineLead,
};
