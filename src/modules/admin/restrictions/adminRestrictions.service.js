const restrictionsRepo = require('./adminRestrictions.repository');
const auditService = require('../audit/adminAudit.service');
const { BadRequestError } = require('../../../shared/errors');
const socketServer = require('../../../infrastructure/websocket/socketServer');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function listRestrictions(params) {
  return restrictionsRepo.listRestrictions(params);
}

async function applyWorldRestriction({ userId, type, reason, internalNote, durationMinutes, admin }) {
  if (!UUID_PATTERN.test(String(userId || ''))) {
    throw new BadRequestError('Invalid user ID.');
  }

  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 255) {
    throw new BadRequestError('A reason between 1 and 255 characters is required.');
  }

  let expiresAt = null;

  if (type === 'WORLD_CHAT_SUSPENSION') {
    const duration = Number(durationMinutes);
    if (!Number.isInteger(duration) || duration < 1 || duration > 525600) {
      throw new BadRequestError('Suspension duration must be between 1 minute and 365 days.');
    }
    expiresAt = new Date(Date.now() + duration * 60000);
  }

  const restriction = await restrictionsRepo.createWorldRestriction({
    userId,
    type,
    reason: reason.trim(),
    internalNote: typeof internalNote === 'string' ? internalNote.trim().slice(0, 5000) : null,
    adminId: admin.id,
    expiresAt,
  });

  if (!restriction) throw new BadRequestError('User not found.');

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: type === 'WORLD_CHAT_BAN' ? 'WORLD_USER_BANNED' : 'WORLD_USER_SUSPENDED',
    targetType: 'user',
    targetId: userId,
    reason: reason.trim(),
    details: { restrictionId: restriction.id, expiresAt },
    ipAddress: admin.ip,
  });

  const permanent = type === 'WORLD_CHAT_BAN' || expiresAt == null;
  await socketServer.restrictWorldUser(userId, {
    code: 'WORLD_CHAT_RESTRICTED',
    restrictionType: type,
    reason: reason.trim(),
    expiresAt,
    remainingMs: permanent ? null : Math.max(0, expiresAt.getTime() - Date.now()),
    permanent,
    message: permanent
      ? `Your World access is permanently restricted. Reason: ${reason.trim()}`
      : `Your World access is suspended. Reason: ${reason.trim()}`,
  });

  return restriction;
}

async function unrestrictWorldUser({ userId, admin }) {
  if (!UUID_PATTERN.test(String(userId || ''))) {
    throw new BadRequestError('Invalid user ID.');
  }

  const removed = await restrictionsRepo.removeWorldRestrictions(userId);

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'WORLD_USER_UNRESTRICTED',
    targetType: 'user',
    targetId: userId,
    reason: 'World restriction removed by admin.',
    details: { removedRestrictions: removed },
    ipAddress: admin.ip,
  });

  return { removed };
}


async function warnWorldUser({ userId, reason, message, admin }) {
  if (!UUID_PATTERN.test(String(userId || ''))) {
    throw new BadRequestError('Invalid user ID.');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 255) {
    throw new BadRequestError('A reason between 1 and 255 characters is required.');
  }
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 5000) {
    throw new BadRequestError('A warning message between 1 and 5000 characters is required.');
  }

  const warning = await restrictionsRepo.createWorldWarning({
    userId,
    reason: reason.trim(),
    message: message.trim(),
    adminId: admin.id,
  });

  if (!warning) throw new BadRequestError('User not found.');

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'WORLD_USER_WARNED',
    targetType: 'user',
    targetId: userId,
    reason: reason.trim(),
    details: { warningId: warning.id },
    ipAddress: admin.ip,
  });
  socketServer.emitToUser(userId, 'world:warning', {
    id: warning.id,
    reason: reason.trim(),
    message: message.trim(),
    createdAt: warning.createdAt || new Date().toISOString(),
  });

  return warning;
}

async function removeWorldMessage({ messageId, reason, admin }) {
  if (!UUID_PATTERN.test(String(messageId || ''))) {
    throw new BadRequestError('Invalid message ID.');
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 255) {
    throw new BadRequestError('A removal reason is required (max 255 characters).');
  }

  const worldRepo = require('../../world/world.repository');
  const removed = await worldRepo.adminRemoveMessage(messageId);
  if (!removed) throw new BadRequestError('Message not found or already removed.');

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'WORLD_MESSAGE_REMOVED',
    targetType: 'world_message',
    targetId: messageId,
    reason: reason.trim(),
    details: { senderId: removed.userId },
    ipAddress: admin.ip,
  });

  const io = socketServer.getIO();
  if (io) io.to('world:global').emit('world:message-unsent', { id: messageId });

  return { id: messageId, removed: true };
}

async function getWorldSettings() {
  return require('../../world/world.repository').getWorldChatSettings();
}

async function updateWorldSettings({ lockdownEnabled, slowModeSeconds, reason, admin }) {
  if (typeof lockdownEnabled !== 'boolean') {
    throw new BadRequestError('lockdownEnabled must be true or false.');
  }
  const seconds = Number(slowModeSeconds);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) {
    throw new BadRequestError('Slow mode must be between 0 and 3600 seconds.');
  }
  if (reason != null && (typeof reason !== 'string' || reason.trim().length > 255)) {
    throw new BadRequestError('Lockdown reason must be 255 characters or fewer.');
  }

  const settings = await require('../../world/world.repository').updateWorldChatSettings({
    lockdownEnabled,
    slowModeSeconds: seconds,
    reason: lockdownEnabled ? (reason?.trim() || 'World chat is temporarily unavailable.') : null,
    adminId: admin.id,
  });

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'WORLD_CHAT_SETTINGS_UPDATED',
    targetType: 'world_chat',
    targetId: 'global',
    reason: reason?.trim() || 'World chat settings updated.',
    details: settings,
    ipAddress: admin.ip,
  });

  const io = socketServer.getIO();
  if (io) io.to('world:global').emit('world:settings-updated', settings);

  return settings;
}

async function getWorldFeed(limit) {
  return require('../../world/world.repository').getAdminWorldFeed(limit);
}

async function sendWorldAnnouncement({ content, admin }) {
  if (typeof content !== 'string' || !content.trim() || content.trim().length > 500) {
    throw new BadRequestError('Announcement must contain 1 to 500 characters.');
  }

  const message = await require('../../world/world.repository')
    .createWorldSystemMessage(content.trim(), admin.id);

  await auditService.logAudit({
    adminId: admin.id,
    adminEmail: admin.email,
    action: 'WORLD_ANNOUNCEMENT_SENT',
    targetType: 'world_chat',
    targetId: message.id,
    reason: 'Official LovyDate World announcement',
    details: { content: message.content },
    ipAddress: admin.ip,
  });

  const io = socketServer.getIO();
  if (io) io.to('world:global').emit('world:new-message', {
    id: message.id,
    senderId: null,
    userId: null,
    content: message.content,
    isUnsent: false,
    createdAt: message.createdAt,
    anonymousId: 'LovyDate',
    publicId: null,
    displayName: 'LovyDate',
    profilePhotoUrl: null,
    ageRange: null,
    isMine: false,
    isSystem: true,
    messageType: 'system',
    reactions: [],
    replyTo: null,
    isConsented: false,
    profile: null,
  });

  return message;
}
module.exports = {
  getWorldSettings,
  getWorldFeed,
  sendWorldAnnouncement,
  updateWorldSettings,
  listRestrictions,
  warnWorldUser,
  removeWorldMessage,
  applyWorldRestriction,
  unrestrictWorldUser,
};