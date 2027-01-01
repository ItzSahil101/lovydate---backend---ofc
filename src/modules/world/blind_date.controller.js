const service = require('./blind_date.service');

async function joinQueue(req, res, next) {
  try {
    const data = await service.joinQueue(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function getQueueCount(req, res, next) {
  try {
    const data = await service.getQueueCount(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function leaveQueue(req, res, next) {
  try {
    const data = await service.leaveQueue(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function getActiveSession(req, res, next) {
  try {
    const data = await service.getActiveSession(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}


async function getActiveSessions(req, res, next) {
  try {
    const data = await service.getActiveSessions(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}
async function acceptSession(req, res, next) {
  try {
    const data = await service.acceptSession(
      req.user.userId,
      req.params.sessionId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function endSession(req, res, next) {
  try {
    const data = await service.endSession(
      req.user.userId,
      req.params.sessionId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}


async function unmatchSession(req, res, next) {
  try {
    const data = await service.endSession(
      req.user.userId,
      req.params.sessionId,
      'unmatched'
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}
async function sendMessage(req, res, next) {
  try {
    const data = await service.sendMessage(
      req.user.userId,
      req.params.sessionId,
      req.body?.content
    );
    res.status(201).json({ success: true, data });
  } catch (error) { next(error); }
}

async function requestProfile(req, res, next) {
  try {
    const data = await service.requestProfile(
      req.user.userId,
      req.params.sessionId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}


async function respondToProfileRequest(req, res, next) {
  try {
    const data = await service.respondToProfileRequest(
      req.user.userId,
      req.params.sessionId,
      req.params.requestId,
      req.body.status
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}
async function getPendingProfileRequests(req, res, next) {
  try {
    const data = await service.getPendingProfileRequests(
      req.user.userId,
      req.params.sessionId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}
async function getPartnerProfile(req, res, next) {
  try {
    const data = await service.getPartnerProfile(
      req.user.userId,
      req.params.sessionId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

module.exports = {
  joinQueue,
  getQueueCount,
  leaveQueue,
  getActiveSession,
  getActiveSessions,
  acceptSession,
  endSession,
  unmatchSession,
  sendMessage,
  requestProfile,
  respondToProfileRequest,
  getPendingProfileRequests,
  getPartnerProfile
};

