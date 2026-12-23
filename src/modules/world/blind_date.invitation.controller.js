const service = require('./blind_date.invitation.service');

async function create(req, res, next) {
  try {
    const data = await service.createInvitation(
      req.user.userId,
      req.body?.receiverId
    );
    res.status(201).json({ success: true, data });
  } catch (error) { next(error); }
}

async function incoming(req, res, next) {
  try {
    const data = await service.getIncomingInvitations(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function respond(req, res, next) {
  try {
    const data = await service.respondInvitation(
      req.user.userId,
      req.params.invitationId,
      req.body?.action
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

async function cancel(req, res, next) {
  try {
    const data = await service.cancelInvitation(
      req.user.userId,
      req.params.invitationId
    );
    res.json({ success: true, data });
  } catch (error) { next(error); }
}


async function outgoing(req, res, next) {
  try {
    const data = await service.getOutgoingInvitations(req.user.userId);
    res.json({ success: true, data });
  } catch (error) { next(error); }
}
module.exports = { create, incoming, outgoing, respond, cancel };