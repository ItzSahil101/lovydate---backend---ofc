const worldNotifications = require('./world.notifications.service');
const { success } = require('../../shared/response');

async function getSettings(req, res, next) {
  try {
    return success(res, await worldNotifications.getSettings(req.user.userId));
  } catch (err) { next(err); }
}

async function updateSettings(req, res, next) {
  try {
    return success(res, await worldNotifications.updateSettings(
      req.user.userId,
      {
        enabled: req.body?.enabled,
        muteDuration: req.body?.muteDuration,
      }
    ));
  } catch (err) { next(err); }
}

module.exports = { getSettings, updateSettings };