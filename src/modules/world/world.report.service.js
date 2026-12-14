const consentRepo = require('./world.consent.repository');
const worldService = require('./world.service');
const reportsService = require('../reports/reports.service');
const { BadRequestError, NotFoundError } = require('../../shared/errors');

async function reportMember(reporterUserId, anonymousId, reason, details = null) {
  await worldService.joinWorld(reporterUserId);

  if (typeof anonymousId !== 'string' || !/^World-[a-f0-9]{10}$/i.test(anonymousId)) {
    throw new BadRequestError('A valid World member is required.', 'INVALID_WORLD_MEMBER');
  }

  const target = await consentRepo.getUserByAnonymousId(anonymousId);
  if (!target) {
    throw new NotFoundError('World member not found.', 'WORLD_MEMBER_NOT_FOUND');
  }

  return reportsService.reportUser(reporterUserId, target.userId, reason, details);
}

module.exports = { reportMember };
