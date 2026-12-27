const service = require('./turn.service');

async function getCredentials(req, res, next) {
  try {
    const data = service.getCredentials(req.user.userId);

    if (!data || !data.iceServers) {
      return res.status(503).json({
        success: false,
        message: 'Voice calling is temporarily unavailable',
      });
    }

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

module.exports = { getCredentials };
