const restrictionsService = require('./adminRestrictions.service');

async function listRestrictions(req, res, next) {
  try {
    const result = await restrictionsService.listRestrictions(req.query);
    res.status(200).json({ data: result });
  } catch (err) {
    next(err);
  }
}

async function suspendWorldUser(req, res, next) {
  try {
    const data = await restrictionsService.applyWorldRestriction({
      userId: req.params.userId,
      type: 'WORLD_CHAT_SUSPENSION',
      reason: req.body?.reason,
      internalNote: req.body?.internalNote,
      durationMinutes: req.body?.durationMinutes,
      admin: req.admin,
    });
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
}

async function banWorldUser(req, res, next) {
  try {
    const data = await restrictionsService.applyWorldRestriction({
      userId: req.params.userId,
      type: 'WORLD_CHAT_BAN',
      reason: req.body?.reason,
      internalNote: req.body?.internalNote,
      admin: req.admin,
    });
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
}

async function unrestrictWorldUser(req, res, next) {
  try {
    const data = await restrictionsService.unrestrictWorldUser({
      userId: req.params.userId,
      admin: req.admin,
    });
    res.status(200).json({ data });
  } catch (err) {
    next(err);
  }
}


async function warnWorldUser(req, res, next) {
  try {
    const data = await restrictionsService.warnWorldUser({
      userId: req.params.userId,
      reason: req.body?.reason,
      message: req.body?.message,
      admin: req.admin,
    });
    res.status(201).json({ data });
  } catch (err) {
    next(err);
  }
}

async function removeWorldMessage(req, res, next) {
  try {
    const data = await restrictionsService.removeWorldMessage({
      messageId: req.params.messageId,
      reason: req.body?.reason,
      admin: req.admin,
    });
    res.status(200).json({ data });
  } catch (err) {
    next(err);
  }
}

async function getWorldSettings(req, res, next) {
  try {
    const data = await restrictionsService.getWorldSettings();
    res.status(200).json({ data });
  } catch (err) {
    next(err);
  }
}

async function updateWorldSettings(req, res, next) {
  try {
    const data = await restrictionsService.updateWorldSettings({
      lockdownEnabled: req.body?.lockdownEnabled,
      slowModeSeconds: req.body?.slowModeSeconds,
      reason: req.body?.reason,
      admin: req.admin,
    });
    res.status(200).json({ data });
  } catch (err) {
    next(err);
  }
}

async function getWorldFeed(req, res, next) {
  try {
    const data = await restrictionsService.getWorldFeed(req.query.limit);
    res.status(200).json({ data });
  } catch (err) { next(err); }
}

async function sendWorldAnnouncement(req, res, next) {
  try {
    const data = await restrictionsService.sendWorldAnnouncement({
      content: req.body?.content,
      admin: req.admin,
    });
    res.status(201).json({ data });
  } catch (err) { next(err); }
}
module.exports = {
  getWorldSettings,
  getWorldFeed,
  sendWorldAnnouncement,
  updateWorldSettings,
  listRestrictions,
  warnWorldUser,
  removeWorldMessage,
  suspendWorldUser,
  banWorldUser,
  unrestrictWorldUser,
};