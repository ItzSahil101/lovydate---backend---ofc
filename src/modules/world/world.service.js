const worldRepo = require('./world.repository');
const worldLanguageFilter = require('./world-language-filter');
const consentRepo = require('./world.consent.repository');
const profileRepo = require('../profiles/profile.repository');
const profileService = require('../profiles/profile.service');
const { BadRequestError, ForbiddenError } = require('../../shared/errors');

const WORLD_REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeWorldGender(value) {
  const gender = String(value || '').trim().toLowerCase().replace(/-/g, '_');
  if (['male', 'man', 'men'].includes(gender)) return 'Male';
  if (['female', 'woman', 'women'].includes(gender)) return 'Woman';
  if (['non_binary', 'nonbinary'].includes(gender)) return 'Non-binary';
  return null;
}

function validateMessageId(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new BadRequestError('Invalid message ID.', 'INVALID_MESSAGE_ID');
  }
  return value;
}

async function getWorldMember(userId) {
  const eligibility = await worldRepo.getUserEligibility(userId);
  if (!eligibility || String(eligibility.status).toLowerCase() !== 'active') {
    throw new ForbiddenError('Your account cannot access World.');
  }
  const age = Number(eligibility.age);
  if (!Number.isInteger(age) || age < 18) {
    throw new ForbiddenError('World is available to users aged 18 and above.');
  }
  const restriction = await worldRepo.getActiveWorldRestriction(userId);

  if (restriction) {
    const permanent =
      restriction.expiresAt == null ||
      restriction.restrictionType === 'WORLD_CHAT_BAN';

    const remainingMs = permanent
      ? null
      : Math.max(0, new Date(restriction.expiresAt).getTime() - Date.now());

    const message = permanent
      ? `Your World access is permanently restricted. Reason: ${restriction.reason}`
      : `Your World access is suspended. Reason: ${restriction.reason}`;

    const error = new ForbiddenError(message, 'WORLD_CHAT_RESTRICTED');
    error.details = {
      restrictionType: restriction.restrictionType,
      reason: restriction.reason,
      expiresAt: restriction.expiresAt,
      remainingMs,
      permanent,
    };
    throw error;
  }

  const member = await worldRepo.ensureMember(userId);
  return {
    ...member,
    hints: {
      ageRange: age < 25 ? '18-24' : age < 35 ? '25-34' : age < 45 ? '35-44' : '45+',
      gender: normalizeWorldGender(eligibility.gender),
      countryCode: eligibility.countryCode || null,
    },
  };
}

async function joinWorld(userId) {
  const member = await getWorldMember(userId);
  return {
    anonymousId: member.anonymousId,
    publicId: member.publicId,
    ageGroup: member.ageGroup,
    hints: member.hints,
  };
}

async function prepareMessageForRecipient(
  message,
  senderId,
  recipientId,
  aliases,
  relationshipStatuses,
  profileCache
) {
  const senderKey = String(senderId);
  const recipientKey = String(recipientId);

  const result = {
    id: message.id,
    senderId,
    content: message.content,
    isUnsent: message.isUnsent === true,
    createdAt: message.createdAt,
    anonymousId: message.anonymousId,
    publicId: aliases.get(senderKey) || null,
    displayName: message.displayName || '',
    profilePhotoUrl: message.profilePhotoUrl || null,
    ageRange: message.ageRange ?? message.hints?.ageRange ?? '',
    isMine: senderKey === recipientKey,
    gender: message.gender ?? message.hints?.gender ?? null,
    countryCode: message.countryCode ?? message.hints?.countryCode ?? null,
    reactions: message.reactions || [],
    replyTo: null,
    isConsented: false,
    profile: null,
  };

  if (message.replyId && message.replyUserId) {
    result.replyTo = {
      id: message.replyId,
      content: message.replyIsUnsent
        ? 'This message was unsent'
        : message.replyContent,
      isUnsent: message.replyIsUnsent === true,
      publicId: aliases.get(String(message.replyUserId)) || null,
    };
  }

  if (senderKey === recipientKey) return result;

  const relationshipStatus = relationshipStatuses.get(senderKey) || 'none';
  result.requestStatus = relationshipStatus;

  if (relationshipStatus !== 'accepted') return result;

  let profilePromise = profileCache.get(senderKey);

  if (!profilePromise) {
    profilePromise = profileService.getPublicProfile(senderId, recipientId);
    profileCache.set(senderKey, profilePromise);
  }

  const profile = await profilePromise;

  result.isConsented = true;
  result.profile = {
    id: profile.id,
    displayName: profile.displayName,
    photos: profile.photos || [],
  };

  return result;
}
async function prepareLiveMessageForRecipient(message, recipientId) {
  const senderId = message.userId;
  const recipientKey = String(recipientId);
  const senderKey = String(senderId);

  const aliasIds = [...new Set([
    senderKey,
    ...(message.replyUserId ? [String(message.replyUserId)] : []),
  ])].filter((id) => id !== recipientKey);

  const senderIds = senderKey === recipientKey ? [] : [senderKey];

  const [aliases, relationshipStatuses] = await Promise.all([
    worldRepo.getOrCreateViewerAliases(recipientId, aliasIds),
    consentRepo.getRelationshipStatuses(recipientId, senderIds),
  ]);

  return prepareMessageForRecipient(
    message,
    senderId,
    recipientId,
    aliases,
    relationshipStatuses,
    new Map()
  );
}
async function getMessages(userId) {
  await getWorldMember(userId);

  const [messages, systemMessages] = await Promise.all([
    worldRepo.getRecentMessages(userId),
    worldRepo.getRecentSystemMessages(150),
  ]);

  const senderIds = [...new Set(
    messages
      .map((message) => String(message.userId))
      .filter((id) => id !== String(userId))
  )];

  const aliasIds = [...new Set([
    ...senderIds,
    ...messages
      .map((message) => message.replyUserId)
      .filter(Boolean)
      .map(String)
      .filter((id) => id !== String(userId)),
  ])];

  const [aliases, relationshipStatuses] = await Promise.all([
    worldRepo.getOrCreateViewerAliases(userId, aliasIds),
    consentRepo.getRelationshipStatuses(userId, senderIds),
  ]);

  const profileCache = new Map();

  const prepared = await Promise.all(messages.map((message) =>
    prepareMessageForRecipient(
      message,
      message.userId,
      userId,
      aliases,
      relationshipStatuses,
      profileCache
    )
  ));

  const officialMessages = systemMessages.map((message) => ({
    id: message.id,
    senderId: null,
    content: message.content,
    isUnsent: false,
    createdAt: message.createdAt,
    anonymousId: 'LovyDate',
    publicId: 'LovyDate',
    displayName: 'LovyDate',
    profilePhotoUrl: null,
    ageRange: '',
    isMine: false,
    gender: null,
    countryCode: null,
    reactions: [],
    replyTo: null,
    isConsented: false,
    profile: null,
    isSystem: true,
    messageType: 'system',
  }));

  const combined = [...prepared, ...officialMessages]
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .slice(-150);

  return { messages: combined, limit: 150 };
}

async function sendMessage(userId, rawContent, rawReplyToMessageId = null) {
  if (typeof rawContent !== 'string') {
    throw new BadRequestError('Message must be text.', 'INVALID_MESSAGE');
  }
  const content = rawContent.trim();
  if (!content || content.length > 500) {
    throw new BadRequestError(
      'Message must contain between 1 and 500 characters.',
      'INVALID_MESSAGE_LENGTH'
    );
  }

  const member = await getWorldMember(userId);

  const settings = await worldRepo.getWorldChatSettings();

  if (settings.lockdownEnabled) {
    throw new ForbiddenError(
      settings.lockdownReason || 'World chat is temporarily in lockdown.',
      'WORLD_CHAT_LOCKDOWN'
    );
  }

  if (worldLanguageFilter.containsBlockedLanguage(content)) {
    throw new BadRequestError(
      'Please mind your language. This message cannot be sent.',
      'WORLD_LANGUAGE_BLOCKED'
    );
  }

  let reply = null;
  if (rawReplyToMessageId != null) {
    const replyId = validateMessageId(rawReplyToMessageId);
    reply = await worldRepo.getReplyTarget(userId, replyId);
    if (!reply) {
      throw new BadRequestError('The message being replied to is unavailable.', 'INVALID_REPLY_TARGET');
    }
  }

  const message = await worldRepo.createMessage(
    userId, content, reply ? reply.id : null,
    Number(settings.slowModeSeconds || 0)
  );

  if (message?.slowModeBlocked) {
    const error = new BadRequestError(
      'Slow mode is enabled. Please wait before sending another message.',
      'WORLD_SLOW_MODE'
    );
    error.details = {
      retryAfterMs: message.retryAfterMs,
      slowModeSeconds: message.slowModeSeconds,
    };
    throw error;
  }

  return {
    ...message,
    userId,
    anonymousId: member.anonymousId,
    publicId: member.publicId,
    ageGroup: member.ageGroup,
    hints: member.hints,
    replyId: reply?.id || null,
    replyUserId: reply?.userId || null,
    replyContent: reply?.content || null,
    replyIsUnsent: false,
    reactions: [],
  };
}

async function reactToMessage(userId, rawMessageId, emoji) {
  await getWorldMember(userId);
  const messageId = validateMessageId(rawMessageId);
  if (typeof emoji !== 'string' || (emoji !== '' && !WORLD_REACTIONS.includes(emoji))) {
    throw new BadRequestError('Unsupported reaction.', 'INVALID_WORLD_REACTION');
  }
  const reactions = await worldRepo.reactToMessage(userId, messageId, emoji);
  return { id: messageId, reactions };
}

async function getMessageReactionsForRecipient(messageId, recipientId) {
  return worldRepo.getMessageReactions(messageId, recipientId);
}
async function deleteMessageForMe(userId, rawMessageId) {
  await getWorldMember(userId);
  const messageId = validateMessageId(rawMessageId);
  const deleted = await worldRepo.deleteMessageForMe(userId, messageId);
  if (!deleted) {
    throw new ForbiddenError('This message is no longer available.');
  }
  return { id: deleted.id };
}

async function unsendMessage(userId, rawMessageId) {
  const messageId = validateMessageId(rawMessageId);
  await getWorldMember(userId);
  const deleted = await worldRepo.deleteMessage(userId, messageId);
  if (!deleted) {
    throw new ForbiddenError('You can only unsend your own messages or messages that still exist.');
  }
  return { id: deleted.id };
}

async function canInteract(firstUserId, secondUserId) {
  if (firstUserId === secondUserId) return false;
  return !(await profileRepo.areUsersBlocked(firstUserId, secondUserId));
}

module.exports = {
  joinWorld,
  getMessages,
  sendMessage,
  reactToMessage,
  getMessageReactionsForRecipient,
  deleteMessageForMe,
  unsendMessage,
  prepareLiveMessageForRecipient,
  prepareMessageForRecipient,
  canInteract,
};