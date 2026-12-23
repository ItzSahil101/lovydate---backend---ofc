const invitationRepo = require('./blind_date.invitation.repository');
const worldRepo = require('./world.repository');
const worldService = require('./world.service');
const profileService = require('../profiles/profile.service');
const { emitToUser } = require('../../infrastructure/websocket/socketServer');
const { BadRequestError, ForbiddenError, NotFoundError, ConflictError } =
  require('../../shared/errors');

async function requireEligible(userId) {
  const eligibility = await worldRepo.getUserEligibility(userId);

  if (!eligibility || eligibility.status !== 'active' || (!Number.isInteger(Number(eligibility.age)) || Number(eligibility.age) < 18)) {
    throw new ForbiddenError('Blind Date is available only to eligible adults.');
  }

  const restriction = await worldRepo.getActiveWorldRestriction(userId);
  if (restriction) throw new ForbiddenError('Your World access is restricted.');
}

async function basicProfile(userId, viewerId) {
  const result = await profileService.getPublicProfile(userId, viewerId);
  const profile = result?.publicData || result?.data || result;

  if (!profile) throw new NotFoundError('User profile not found.');

  const photos = Array.isArray(profile.photos) ? profile.photos : [];
  const primary = photos.find((photo) => photo.isPrimary) || photos[0];

  return {
    displayName: profile.displayName || 'LovyDate User',
    photoUrl: primary?.url || null,
  };
}

async function createInvitation(senderId, receiverId) {
  if (!receiverId || typeof receiverId !== 'string') {
    throw new BadRequestError('A valid recipient is required.');
  }
  if (senderId === receiverId) {
    throw new BadRequestError('You cannot invite yourself.');
  }

  await requireEligible(senderId);
  await requireEligible(receiverId);

  if (!(await worldService.canInteract(senderId, receiverId))) {
    throw new ForbiddenError('You cannot invite this user.');
  }

  let invitation;
  try {
    invitation = await invitationRepo.createInvitation(senderId, receiverId);
  } catch (error) {
    if (error.code === '23505') {
      throw new ConflictError('An invitation is already pending.');
    }
    throw error;
  }

  const sender = await basicProfile(senderId, receiverId);

  if (!invitation.existing) {
    emitToUser(receiverId, 'blind-date:invitation', {
      invitationId: invitation.id,
      sender,
      expiresAt: invitation.expires_at,
    });
  }

  return {
    invitationId: invitation.id,
    status: invitation.status,
    expiresAt: invitation.expires_at,
    alreadyPending: invitation.existing,
  };
}

async function getIncomingInvitations(userId) {
  await requireEligible(userId);
  const invitations = await invitationRepo.getIncomingInvitations(userId);

  return Promise.all(invitations.map(async (item) => ({
    invitationId: item.id,
    sender: await basicProfile(item.sender_user_id, userId),
    createdAt: item.created_at,
    expiresAt: item.expires_at,
  })));
}

async function respondInvitation(userId, invitationId, action) {
  await requireEligible(userId);

  if (!['accept', 'reject'].includes(action)) {
    throw new BadRequestError('Action must be accept or reject.');
  }

  if (action === 'accept') {
    const invitation = await invitationRepo.getInvitationForReceiver(
      invitationId,
      userId
    );

    if (!invitation) throw new NotFoundError('Invitation not found or expired.');

    await requireEligible(invitation.sender_user_id);

    if (!(await worldService.canInteract(userId, invitation.sender_user_id))) {
      throw new ForbiddenError('You cannot accept this invitation.');
    }
  }

  const result = await invitationRepo.respondInvitation(invitationId, userId, action);

  if (!result) throw new NotFoundError('Invitation not found or expired.');
  if (result.conflict) {
    throw new ConflictError('You or the other user already have an active Blind Date.');
  }

  if (action === 'reject') {
    emitToUser(result.sender_user_id, 'blind-date:invitation-rejected', {
      invitationId: result.id,
    });
    return { status: 'rejected' };
  }

  const session = result.session;
  const senderProfile = await basicProfile(session.user_one_id, session.user_two_id);
  const receiverProfile = await basicProfile(session.user_two_id, session.user_one_id);

  emitToUser(session.user_one_id, 'blind-date:invitation-accepted', {
    sessionId: session.id,
    partner: receiverProfile,
  });
  emitToUser(session.user_two_id, 'blind-date:invitation-accepted', {
    sessionId: session.id,
    partner: senderProfile,
  });

  return {
    sessionId: session.id,
    status: 'active',
    partner: senderProfile,
  };
}

async function cancelInvitation(userId, invitationId) {
  const result = await invitationRepo.cancelInvitation(invitationId, userId);
  if (!result) throw new NotFoundError('Pending invitation not found.');

  emitToUser(result.receiver_user_id, 'blind-date:invitation-cancelled', {
    invitationId: result.id,
  });

  return { status: 'cancelled' };
}


async function getOutgoingInvitations(userId) {
  await requireEligible(userId);
  const invitations = await invitationRepo.getOutgoingInvitations(userId);

  return Promise.all(invitations.map(async (item) => ({
    invitationId: item.id,
    recipient: { userId: item.receiver_user_id, ...(await basicProfile(item.receiver_user_id, userId)) },
    createdAt: item.created_at,
    expiresAt: item.expires_at,
  })));
}
module.exports = {
  createInvitation,
  getIncomingInvitations,
  getOutgoingInvitations,
  respondInvitation,
  cancelInvitation,
};