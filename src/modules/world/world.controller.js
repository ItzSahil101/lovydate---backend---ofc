const worldService = require('./world.service');
const { success } = require('../../shared/response');

async function joinWorld(req, res, next) {
  try {
    const result = await worldService.joinWorld(req.user.userId);
    return success(res, result);
  } catch (err) {
    next(err);
  }
}

async function getMessages(req, res, next) {
  try {
    const result = await worldService.getMessages(req.user.userId);
    return success(res, result);
  } catch (err) {
    next(err);
  }
}

async function sendMessage(req, res, next) {
  try {
    const result = await worldService.sendMessage(
      req.user.userId,
      req.body?.content
    );
    return success(res, result, 201);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  joinWorld,
  getMessages,
  sendMessage,
};
