const reportsRepo = require('./reports.repository');
const { BadRequestError } = require('../../shared/errors');
const { isUuid } = require('../../shared/ids');

async function reportUser(reporterUserId, reportedUserId, reason, details = null) {
  if (!isUuid(reportedUserId)) {
    throw new BadRequestError('A valid reported user is required', 'INVALID_TARGET_USER');
  }
  if (reporterUserId === reportedUserId) {
    throw new BadRequestError('You cannot report yourself', 'SELF_REPORT_NOT_ALLOWED');
  }
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw new BadRequestError('Report reason is required', 'REASON_REQUIRED');
  }
  if (reason.length > 255 || (details && details.length > 2000)) {
    throw new BadRequestError('Report details are too long', 'REPORT_TOO_LONG');
  }
  if (details !== null && details !== undefined && typeof details !== 'string') {
    throw new BadRequestError('Report details must be text', 'INVALID_REPORT_DETAILS');
  }

  const report = await reportsRepo.insertReport(
    reporterUserId,
    reportedUserId,
    reason.trim(),
    details
  );

  return {
    reported: true,
    reportId: report.id,
  };
}


async function reportWorldMessage(reporterUserId, messageId, reason, details = null) {
  if (!isUuid(messageId)) {
    throw new BadRequestError('A valid World message is required.');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 255) {
    throw new BadRequestError('A valid report reason is required.');
  }
  if (details !== null && details !== undefined &&
      (typeof details !== 'string' || details.length > 2000)) {
    throw new BadRequestError('Invalid report details.');
  }

  const message = await reportsRepo.getWorldMessageForReport(messageId);
  if (!message) throw new BadRequestError('World message not found.');
  if (String(message.userId) === String(reporterUserId)) {
    throw new BadRequestError('You cannot report your own message.');
  }

  const report = await reportsRepo.insertWorldMessageReport(
    reporterUserId, message, reason.trim(), details
  );

  return { reported: true, reportId: report.id };
}
module.exports = {
  reportUser,
  reportWorldMessage,
};
