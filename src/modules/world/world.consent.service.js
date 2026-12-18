const repo = require('./world.consent.repository');
const worldRepo = require('./world.repository');
const worldService = require('./world.service');
const profileService = require('../profiles/profile.service');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../../shared/errors');
const { emitToUser } = require('../../infrastructure/websocket/socketServer');

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const worldIdPattern = /^World-[a-f0-9]{10}$/i;

function isEligible(eligibility) {
  const age = Number(eligibility?.age);
  return String(eligibility?.status || '').toLowerCase() === 'active' &&
    Number.isInteger(age) && age >= 18;
}

async function requireEligibleMember(userId) {
  const eligibility = await worldRepo.getUserEligibility(userId);
  if (!isEligible(eligibility)) {
    throw new NotFoundError('World member not found.', 'WORLD_MEMBER_NOT_FOUND');
  }
}

async function requestProfile(userId, anonymousId) {
  await worldService.joinWorld(userId);

  if (typeof anonymousId !== 'string' || !worldIdPattern.test(anonymousId)) {
    throw new BadRequestError('Invalid anonymous World ID.', 'INVALID_WORLD_ID');
  }

  const target = await repo.getUserByAnonymousId(anonymousId);
  if (!target || target.userId === userId) {
    throw new NotFoundError('World member not found.', 'WORLD_MEMBER_NOT_FOUND');
  }

  const targetMember = await worldRepo.getMember(target.userId);
  const eligibility = await worldRepo.getUserEligibility(target.userId);

  if (!targetMember || !isEligible(eligibility) ||
      !(await worldService.canInteract(userId, target.userId))) {
    throw new NotFoundError('World member not found.', 'WORLD_MEMBER_NOT_FOUND');
  }

  const relationshipStatus = await repo.getRelationshipStatus(
    userId,
    target.userId
  );

  if (relationshipStatus === 'accepted') {
    return { requestId: null, status: 'accepted' };
  }

  if (relationshipStatus === 'received') {
    return { requestId: null, status: 'received' };
  }

  const result = await repo.createRequest(userId, target.userId);
  if (result.rows[0]) {
    emitToUser(target.userId, 'world:profile-request-received', {
      requestId: result.rows[0].id,
    });
    return { requestId: result.rows[0].id, status: result.rows[0].status };
  }

  const existing = await repo.getRequest(userId, target.userId);
  if (existing) return { requestId: existing.id, status: existing.status };
  throw new BadRequestError('Could not create profile request.');
}

async function getIncomingRequests(userId) {
  await worldService.joinWorld(userId);
  const requests = await repo.getIncomingRequests(userId);

  return Promise.all(requests.map(async (request) => {
    const profile = await profileService.getPublicProfile(
      request.requesterId,
      userId
    );

    return {
      requestId: request.requestId,
      requestedAt: request.requestedAt,
      profile,
    };
  }));
}

async function getOutgoingRequests(userId) {
  await worldService.joinWorld(userId);
  const requests = await repo.getOutgoingRequests(userId);

  return Promise.all(requests.map(async (request) => {
    const publicId = await worldRepo.getOrCreateViewerAlias(
      userId,
      request.targetId
    );

    return {
      requestId: request.requestId,
      publicId,
      requestedAt: request.requestedAt,
    };
  }));
}

async function getSharedProfiles(userId) {
  await worldService.joinWorld(userId);
  const members = await repo.getSharedProfileMembers(userId);
  const sharedProfiles = [];

  for (const member of members) {
    if (!(await worldService.canInteract(userId, member.userId))) continue;

    const memberDetails = await worldRepo.getMember(member.userId);
    const anonymousId = memberDetails?.anonymousId;
    if (!anonymousId) continue;
    const profile = await profileService.getPublicProfile(
      member.userId,
      userId
    );

    sharedProfiles.push({ anonymousId, profile });
  }

  return sharedProfiles;
}
async function cancelOutgoingRequest(userId, requestId) {
  await worldService.joinWorld(userId);

  if (!uuidPattern.test(requestId || '')) {
    throw new BadRequestError('Invalid request ID.');
  }

  const result = await repo.cancelRequest(userId, requestId);

  if (!result) {
    throw new NotFoundError('Pending request not found.');
  }

  return result;
}

async function respondToRequest(userId, requestId, action) {
  await worldService.joinWorld(userId);

  if (!uuidPattern.test(requestId || '')) {
    throw new BadRequestError('Invalid request ID.');
  }
  if (!['accept', 'reject'].includes(action)) {
    throw new BadRequestError('Action must be accept or reject.');
  }

  const pending = await repo.getPendingRequest(userId, requestId);
  if (!pending) throw new NotFoundError('Pending request not found.');

  if (action === 'accept') {
    await requireEligibleMember(pending.requesterId);
    if (!(await worldService.canInteract(userId, pending.requesterId))) {
      throw new NotFoundError('Pending request not found.');
    }
  }

  const result = await repo.respondToRequest(
    userId,
    requestId,
    action === 'accept' ? 'accepted' : 'rejected'
  );

  if (!result) throw new NotFoundError('Pending request not found.');

  if (action === 'accept') {
    const event = {
      requestId: result.id,
      status: result.status,
    };
    emitToUser(pending.requesterId, 'world:profile-request-accepted', event);
    emitToUser(userId, 'world:profile-request-accepted', event);
  }

  return result;
}

async function getConsentedProfile(userId, anonymousId) {
  await worldService.joinWorld(userId);

  if (typeof anonymousId !== 'string' || !worldIdPattern.test(anonymousId)) {
    throw new BadRequestError('Invalid anonymous World ID.');
  }

  const target = await repo.getUserByAnonymousId(anonymousId);
  if (!target || target.userId === userId) {
    throw new NotFoundError('Profile not found.', 'PROFILE_NOT_FOUND');
  }

  await requireEligibleMember(target.userId);

  if (!(await worldService.canInteract(userId, target.userId)) ||
      !(await repo.hasConsent(userId, target.userId))) {
    throw new ForbiddenError('Both members must approve profile sharing first.');
  }

  return profileService.getPublicProfile(target.userId, userId);
}

module.exports = {
  requestProfile,
  getIncomingRequests,
  getOutgoingRequests,
  getSharedProfiles,
  cancelOutgoingRequest,
  respondToRequest,
  getConsentedProfile,
};
