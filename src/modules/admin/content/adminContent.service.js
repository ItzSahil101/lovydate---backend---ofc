const contentRepo = require('./adminContent.repository');
const { logAudit } = require('../audit/adminAudit.service');
const { BadRequestError, NotFoundError } = require('../../../shared/errors');

async function listFeed(params) {
  return contentRepo.listFeedContent(params);
}

async function listPhotos(params) {
  return contentRepo.listPhotos(params);
}

async function listComments(params) {
  return contentRepo.listComments(params);
}

async function listProfiles(params) {
  return contentRepo.listProfilesPendingReview(params);
}

async function removeContent({ contentType, contentId, reason, admin, ipAddress }) {
  if (!reason) throw new BadRequestError('Reason is required for removing content');
  await contentRepo.updateContentModerationStatus(contentType, contentId, 'removed');

  await logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'CONTENT_REMOVED',
    targetType: contentType,
    targetId: contentId,
    reason,
    ipAddress,
  });

  return { success: true };
}

async function deleteStoryByAdmin({ storyId, reason, admin, ipAddress }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(storyId || "")) {
    throw new BadRequestError("Invalid story ID", "INVALID_STORY_ID");
  }

  const normalizedReason = typeof reason === "string" ? reason.trim() : "";

  if (!normalizedReason || normalizedReason.length > 500) {
    throw new BadRequestError("A deletion reason between 1 and 500 characters is required");
  }

  const deleted = await contentRepo.deleteStoryByAdmin({
    storyId,
    adminId: admin.id,
    adminEmail: admin.email,
    reason: normalizedReason,
    ipAddress,
  });

  if (!deleted) {
    throw new NotFoundError("Story not found or already deleted", "STORY_NOT_FOUND");
  }

  return { success: true, storyId: deleted.id };
}
async function restoreContent({ contentType, contentId, reason, admin, ipAddress }) {
  await contentRepo.updateContentModerationStatus(contentType, contentId, 'approved');

  await logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'CONTENT_RESTORED',
    targetType: contentType,
    targetId: contentId,
    reason,
    ipAddress,
  });

  return { success: true };
}

async function approvePhoto({ photoId, admin, ipAddress }) {
  await contentRepo.updateContentModerationStatus('photo', photoId, 'approved');

  await logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'PHOTO_APPROVED',
    targetType: 'photo',
    targetId: photoId,
    ipAddress,
  });

  return { success: true };
}

module.exports = {
  listFeed,
  listPhotos,
  listComments,
  listProfiles,
  removeContent,
  restoreContent,
  deleteStoryByAdmin,
  approvePhoto,
};
