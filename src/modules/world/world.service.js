const worldRepo = require('./world.repository');
const profileRepo = require('../profiles/profile.repository');
const {
  BadRequestError,
  ForbiddenError,
} = require('../../shared/errors');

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
      ageRange: age < 25 ? '18-24'
        : age < 35 ? '25-34'
        : age < 45 ? '35-44' : '45+',
      gender: normalizeWorldGender(eligibility.gender),
      countryCode: eligibility.countryCode || null,
    },
  };
}

async function joinWorld(userId) {
  const member = await getWorldMember(userId);
  return {
    anonymousId: member.anonymousId,
    ageGroup: member.ageGroup,
    hints: member.hints,
  };
}

async function getMessages(userId) {
  await getWorldMember(userId);
  const messages = await worldRepo.getRecentMessages(userId);

  return {
    messages,
    limit: 150,
  };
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
    anonymousId: member.anonymousId,
    ageGroup: member.ageGroup,
    hints: member.hints,
  };
}

async function canInteract(firstUserId, secondUserId) {
  if (firstUserId === secondUserId) return false;
  return !(await profileRepo.areUsersBlocked(firstUserId, secondUserId));
}

module.exports = {
  joinWorld,
  getMessages,
  sendMessage,
  canInteract,
};
