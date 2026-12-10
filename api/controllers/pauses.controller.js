const pauseStore = require("../services/pauseModuleStore");

async function listCurrentPauses(req, res, next) {
  try {
    const result = await pauseStore.listCurrentPauses({
      search: req.query.search || req.query.q,
      buildingId: req.query.buildingId,
      kind: req.query.kind,
      overdueReturn: req.query.overdueReturn,
      creditPending: req.query.creditPending,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

async function listPauseHistory(req, res, next) {
  try {
    const result = await pauseStore.listPauseHistory({
      search: req.query.search || req.query.q,
      action: req.query.action,
      from: req.query.from,
      to: req.query.to,
      actorUserId: req.query.actorUserId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listCurrentPauses,
  listPauseHistory,
};
