const reportService = require('./world.report.service');
const { success } = require('../../shared/response');

async function reportMember(req, res, next) {
  try {
    const result = await reportService.reportMember(
      req.user.userId,
      req.params.anonymousId,
      req.body?.reason,
      req.body?.details
    );
    return success(res, result, 201);
  } catch (err) {
    next(err);
  }
}

module.exports = { reportMember };
