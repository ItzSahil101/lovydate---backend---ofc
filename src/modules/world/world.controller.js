const worldService = require('./world.service');
const { success } = require('../../shared/response');

async function joinWorld(req, res, next) {
  try {
    return success(res, await worldService.joinWorld(req.user.userId));
  } catch (err) { next(err); }
}

async function getMessages(req, res, next) {
  try {
    return success(res, await worldService.getMessages(req.user.userId));
  } catch (err) { next(err); }
}

async function sendMessage(req, res, next) {
  try {
    const result = await worldService.sendMessage(
      req.user.userId, req.body?.content, req.body?.replyToMessageId
    );
    return success(res, result, 201);
  } catch (err) { next(err); }
}

async function reactToMessage(req, res, next) {
  try {
    return success(res, await worldService.reactToMessage(
      req.user.userId, req.params.messageId, req.body?.emoji
    ));
  } catch (err) { next(err); }
}

async function deleteMessageForMe(req, res, next) {
  try {
    return success(res, await worldService.deleteMessageForMe(
      req.user.userId, req.params.messageId
    ));
  } catch (err) { next(err); }
}

module.exports = {
  joinWorld,
  getMessages,
  sendMessage,
  reactToMessage,
  deleteMessageForMe,
};