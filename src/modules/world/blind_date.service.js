const repo = require('./blind_date.repository');
const worldRepo = require('./world.repository');
const worldService = require('./world.service');
const profileService = require('../profiles/profile.service');
const consentRepo = require('./world.consent.repository');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../../shared/errors');
const { emitToUser } = require('../../infrastructure/websocket/socketServer');

async function requireEligible(userId) {
  const eligibility = await worldRepo.getUserEligibility(userId);
  const age = Number(eligibility?.age);

  if (
    String(eligibility?.status || '').toLowerCase() !== 'active' ||
    !Number.isInteger(age) ||
    age < 18
  ) {
    throw new ForbiddenError('Blind Date is available only to eligible adult accounts.');
  }

  const restriction = await worldRepo.getActiveWorldRestriction(userId);
  if (restriction) {
    throw new ForbiddenError('Your account is restricted from accessing this feature.');
  }
}

function sessionForClient(session, userId) {
  return {
    id: session.id,
    status: session.status,
    isInitiator: session.user_one_id === userId,
    createdAt: session.created_at || null,
    startedAt: session.started_at || null,
  };
}

async function getBasicProfile(userId, viewerId, includeUserId = false) {
  const profile = await profileService.getPublicProfile(userId, viewerId);
  const primary = (profile.photos || []).find((photo) => photo.isPrimary)
    || (profile.photos || [])[0];

  return {
    ...(includeUserId ? { userId } : {}),
    displayName: profile.displayName,
    photoUrl: primary?.url || null,
  };
}

async function joinQueue(userId) {
  await requireEligible(userId);

  const result = await repo.joinQueue(userId, worldService.canInteract);
  if (!result.matched) return result;

  const session = result.session;
  if (result.existing) {
    const partnerId = session.user_one_id === userId
      ? session.user_two_id : session.user_one_id;
    return {
      ...sessionForClient(session, userId),
      partner: await getBasicProfile(partnerId, userId),
    };
  }

  const firstId = session.user_one_id;
  const secondId = session.user_two_id;

  const [firstProfile, secondProfile] = await Promise.all([
    getBasicProfile(firstId, secondId),
    getBasicProfile(secondId, firstId),
  ]);

  const firstPayload = {
    ...sessionForClient(session, firstId),
    partner: secondProfile,
  };
  const secondPayload = {
    ...sessionForClient(session, secondId),
    partner: firstProfile,
  };

  emitToUser(firstId, 'blind-date:matched', firstPayload);
  emitToUser(secondId, 'blind-date:matched', secondPayload);

  return { ...sessionForClient(session, userId), partner: await getBasicProfile(session.user_one_id === userId ? session.user_two_id : session.user_one_id, userId) };
}

async function getQueueCount(userId) {
  await requireEligible(userId);
  return { count: await repo.getQueueCount() };
}

async function leaveQueue(userId) {
  await repo.leaveQueue(userId);
  return { status: 'left' };
}

async function getActiveSession(userId) {
  await requireEligible(userId);

  const session = await repo.getActiveSession(userId);
  if (!session) return null;

  const partnerId = session.user_one_id === userId
    ? session.user_two_id
    : session.user_one_id;

  return {
    ...sessionForClient(session, userId),
    partner: await getBasicProfile(partnerId, userId),
  };
}

async function acceptSession(userId, sessionId) {
  await requireEligible(userId);

  const member = await repo.getSessionMember(sessionId, userId);
  if (!member) throw new NotFoundError('Active invitation not found.');

  const session = await repo.acceptSession(sessionId, userId);
  if (!session) throw new BadRequestError('This session is no longer available.');

  const otherId = session.user_one_id === userId
    ? session.user_two_id
    : session.user_one_id;

  if (session.status === 'active') {
    const payload = { sessionId: session.id, status: 'active' };
    emitToUser(userId, 'blind-date:accepted', payload);
    emitToUser(otherId, 'blind-date:accepted', payload);
    return payload;
  }

  const payload = { sessionId: session.id, status: 'ringing' };
  emitToUser(userId, 'blind-date:acceptance-updated', payload);
  emitToUser(otherId, 'blind-date:partner-accepted', payload);
  return payload;
}

async function endSession(userId, sessionId, status = 'ended') {
  if (!['ended', 'rejected'].includes(status)) {
    throw new BadRequestError('Invalid session status.');
  }

  const session = await repo.endSession(sessionId, userId, status);
  if (!session) throw new NotFoundError('Active session not found.');

  const otherId = session.user_one_id === userId
    ? session.user_two_id
    : session.user_one_id;

  const payload = { sessionId: session.id, status };
  emitToUser(userId, 'blind-date:ended', payload);
  emitToUser(otherId, 'blind-date:ended', payload);

  return payload;
}

async function sendMessage(userId, sessionId, content) {
  await requireEligible(userId);

  if (typeof content !== 'string' || !content.trim() || content.trim().length > 2000) {
    throw new BadRequestError('Message must contain 1 to 2000 characters.');
  }

  const member = await repo.getSessionMember(sessionId, userId);
  if (!member || member.status !== 'active') {
    throw new ForbiddenError('You are not an active member of this call.');
  }

  const message = await repo.createMessage(sessionId, userId, content.trim());
  if (!message) throw new NotFoundError('Active call not found.');

  const otherId = member.user_one_id === userId
    ? member.user_two_id
    : member.user_one_id;

  const safeMessage = {
    id: message.id,
    sessionId: message.session_id,
    content: message.content,
    createdAt: message.created_at,
  };

  emitToUser(otherId, 'blind-date:message', safeMessage);
  return safeMessage;
}

async function requestProfile(userId, sessionId) {
  await requireEligible(userId);

  const session = await repo.getSessionMember(sessionId, userId);
  if (!session || session.status !== 'active') {
    throw new NotFoundError('Active call not found.');
  }

  const otherId = session.user_one_id === userId
    ? session.user_two_id
    : session.user_one_id;

  if (!(await worldService.canInteract(userId, otherId))) {
    throw new NotFoundError('Profile not found.');
  }

  const result = await consentRepo.createRequest(userId, otherId);
  const request = result.rows[0];

  if (result.created && request) {
    emitToUser(otherId, 'blind-date:profile-request', {
      requestId: request.id,
      sessionId,
    });
  }

  return {
    requestId: request?.id || null,
    status: request?.status || 'accepted',
  };
}

async function getPartnerProfile(userId, sessionId) {
  await requireEligible(userId);

  const session = await repo.getSessionMember(sessionId, userId);
  if (!session) throw new NotFoundError('Call not found.');

  const otherId = session.user_one_id === userId
    ? session.user_two_id
    : session.user_one_id;

  if (!(await worldService.canInteract(userId, otherId))) {
    throw new NotFoundError('Profile not found.');
  }

  if (!(await consentRepo.hasConsent(userId, otherId))) {
    return getBasicProfile(otherId, userId, true);
  }

  const profile = await profileService.getPublicProfile(otherId, userId);
  const { id, ...safeProfile } = profile;
  return { ...safeProfile, userId: otherId };
}

async function relaySignal(userId, sessionId, signal) {
  await requireEligible(userId);

  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new BadRequestError('Invalid call session.');
  }

  if (!signal || typeof signal !== 'object' || Array.isArray(signal)) {
    throw new BadRequestError('Invalid call signal.');
  }

  const allowedTypes = ['offer', 'answer', 'ice-candidate'];
  if (!allowedTypes.includes(signal.type)) {
    throw new BadRequestError('Unsupported call signal.');
  }

  let serialized;
  try {
    serialized = JSON.stringify(signal);
  } catch {
    throw new BadRequestError('Invalid call signal.');
  }

  if (!serialized || serialized.length > 16000) {
    throw new BadRequestError('Call signal is too large.');
  }

  const member = await repo.getSessionMember(sessionId, userId);
  if (!member || member.status !== 'active') {
    throw new ForbiddenError('You are not an active member of this call.');
  }

  const partnerId = member.user_one_id === userId
    ? member.user_two_id
    : member.user_one_id;

  if (!(await worldService.canInteract(userId, partnerId))) {
    throw new ForbiddenError('This call is no longer available.');
  }

  return {
    sessionId: member.id || sessionId,
    partnerId,
    signal,
  };
}
module.exports = {
  joinQueue,
  getQueueCount,
  leaveQueue,
  getActiveSession,
  acceptSession,
  endSession,
  sendMessage,
  relaySignal,
  requestProfile,
  getPartnerProfile,
};
