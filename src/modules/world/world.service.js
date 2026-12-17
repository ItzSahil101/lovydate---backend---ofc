const worldRepo = require('./world.repository');
const consentRepo = require('./world.consent.repository');
const profileRepo = require('../profiles/profile.repository');
const profileService = require('../profiles/profile.service');
const { BadRequestError, ForbiddenError } = require('../../shared/errors');

function normalizeWorldGender(value) {
  const gender = String(value || '').trim().toLowerCase().replace(/-/g, '_');
  if (['male', 'man', 'men'].includes(gender)) return 'Male';
  if (['female', 'woman', 'women'].includes(gender)) return 'Woman';
  if (['non_binary', 'nonbinary'].includes(gender)) return 'Non-binary';
  return null;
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

async function prepareMessageForRecipient(message, senderId, recipientId) {
  const result = {
    id: message.id,
    senderId,
    content: message.content,
    isUnsent: message.isUnsent === true,
    createdAt: message.createdAt,
    anonymousId: message.anonymousId,
    publicId: await worldRepo.getOrCreateViewerAlias(recipientId, senderId),
    ageRange: message.ageRange ?? message.hints?.ageRange ?? '',
    isMine: String(senderId) === String(recipientId),
    gender: message.gender ?? message.hints?.gender ?? null,
    countryCode: message.countryCode ?? message.hints?.countryCode ?? null,
    isConsented: false,
    profile: null,
  };

  if (String(senderId) === String(recipientId)) return result;

  const relationshipStatus = await consentRepo.getRelationshipStatus(
    recipientId,
    senderId
  );
  result.requestStatus = relationshipStatus;

  if (relationshipStatus !== 'accepted' ||
      await profileRepo.areUsersBlocked(senderId, recipientId)) {
    return result;
  }

  const profile = await profileService.getPublicProfile(senderId, recipientId);

  result.isConsented = true;
  result.profile = {
    id: profile.id,
    displayName: profile.displayName,
    photos: profile.photos || [],
  };

  return result;
}

async function getMessages(userId) {
  await getWorldMember(userId);
  const messages = await worldRepo.getRecentMessages(userId);

  const prepared = await Promise.all(messages.map((message) =>
    prepareMessageForRecipient(message, message.userId, userId)
  ));

  return { messages: prepared, limit: 150 };
}

async function sendMessage(userId, rawContent) {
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
  const message = await worldRepo.createMessage(userId, content);

  return {
    ...message,
    userId,
    anonymousId: member.anonymousId,
    publicId: member.publicId,
    ageGroup: member.ageGroup,
    hints: member.hints,
  };
}

async function unsendMessage(userId, rawMessageId) {
  if (
    typeof rawMessageId !== 'string' ||
    !rawMessageId.trim() ||
    rawMessageId.trim().length > 100
  ) {
    throw new BadRequestError('Invalid message ID.', 'INVALID_MESSAGE_ID');
  }

  await getWorldMember(userId);

  const deleted = await worldRepo.deleteMessage(
    userId,
    rawMessageId.trim()
  );

  if (!deleted) {
    throw new ForbiddenError(
      'You can only unsend your own messages or messages that still exist.'
    );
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
  unsendMessage,
  prepareMessageForRecipient,
  canInteract,
};


