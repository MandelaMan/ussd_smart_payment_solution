const camCardStore = require("../services/camCardStore");
const { emitAdminUpdate } = require("../lib/adminEvents");
const { logActivitySafe } = require("../services/activityLogStore");

async function listCamCards(req, res, next) {
  try {
    const popId = req.query.popId ? Number(req.query.popId) : undefined;
    const cards = await camCardStore.listCamCards({ popId });
    return res.json({ cards, summary: await camCardStore.summarizeCamCardsByPop() });
  } catch (err) {
    return next(err);
  }
}

async function listPopCamCards(req, res, next) {
  try {
    const popId = Number(req.params.id);
    const cards = await camCardStore.listCamCards({ popId });
    return res.json({ cards });
  } catch (err) {
    return next(err);
  }
}

async function createCamCard(req, res, next) {
  try {
    const popId = Number(req.params.id || req.body?.popId);
    const card = await camCardStore.createCamCard({
      popId,
      serialNumber: req.body?.serialNumber,
      label: req.body?.label,
      notes: req.body?.notes,
    });
    emitAdminUpdate("pops", { action: "cam_card_created", popId: card.popId });
    await logActivitySafe({
      eventType: "building_updated",
      title: "CAM card added",
      message: `${card.serialNumber} → ${card.popName || `POP #${card.popId}`}`,
      source: "admin",
      referenceId: String(card.id),
      metadata: { popId: card.popId, camCardId: card.id },
    });
    return res.status(201).json({ ok: true, card });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "A CAM card with this serial already exists" });
    }
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

async function updateCamCard(req, res, next) {
  try {
    const id = Number(req.params.cardId || req.params.id);
    const card = await camCardStore.updateCamCard(id, {
      popId: req.body?.popId,
      serialNumber: req.body?.serialNumber,
      label: req.body?.label,
      notes: req.body?.notes,
    });
    emitAdminUpdate("pops", { action: "cam_card_updated", popId: card.popId });
    return res.json({ ok: true, card });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "A CAM card with this serial already exists" });
    }
    if (err.message === "CAM card not found") {
      return res.status(404).json({ error: err.message });
    }
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

async function deleteCamCard(req, res, next) {
  try {
    const id = Number(req.params.cardId || req.params.id);
    const existing = await camCardStore.getCamCardById(id);
    if (!existing) return res.status(404).json({ error: "CAM card not found" });
    await camCardStore.deleteCamCard(id);
    emitAdminUpdate("pops", { action: "cam_card_deleted", popId: existing.popId });
    return res.json({ ok: true });
  } catch (err) {
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

module.exports = {
  listCamCards,
  listPopCamCards,
  createCamCard,
  updateCamCard,
  deleteCamCard,
};
