const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const state = {
  eligibility: { status: 'active', age: 25 },
  restriction: null,
  blocked: false,
  invitation: { id: 'invite-1', status: 'pending', expires_at: new Date() },
  incoming: [],
  receiverInvitation: { id: 'invite-1', sender_user_id: 'user-a' },
  response: null,
  cancelled: { id: 'invite-1', receiver_user_id: 'user-b' },
  emitted: [],
};

const repo = {
  createInvitation: async () => state.invitation,
  getIncomingInvitations: async () => state.incoming,
  getInvitationForReceiver: async () => state.receiverInvitation,
  respondInvitation: async () => state.response,
  cancelInvitation: async () => state.cancelled,
};

const worldRepo = {
  getUserEligibility: async () => state.eligibility,
  getActiveWorldRestriction: async () => state.restriction,
};

const worldService = {
  canInteract: async () => !state.blocked,
};

const profileService = {
  getPublicProfile: async (userId) => ({
    displayName: userId === 'user-a' ? 'Alice' : 'Bob',
    photos: [{ url: 'https://example.com/photo.jpg', isPrimary: true }],
  }),
};

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub('../src/modules/world/blind_date.invitation.repository', repo);
stub('../src/modules/world/world.repository', worldRepo);
stub('../src/modules/world/world.service', worldService);
stub('../src/modules/profiles/profile.service', profileService);
stub('../src/infrastructure/websocket/socketServer', {
  emitToUser: (...args) => state.emitted.push(args),
});

const service = require('../src/modules/world/blind_date.invitation.service');

beforeEach(() => {
  state.eligibility = { status: 'active', age: 25 };
  state.restriction = null;
  state.blocked = false;
  state.invitation = { id: 'invite-1', status: 'pending', expires_at: new Date() };
  state.incoming = [];
  state.receiverInvitation = { id: 'invite-1', sender_user_id: 'user-a' };
  state.response = null;
  state.cancelled = { id: 'invite-1', receiver_user_id: 'user-b' };
  state.emitted = [];
});

test('rejects missing recipient', async () => {
  await assert.rejects(service.createInvitation('user-a', ''), /recipient/);
});

test('rejects self invitations', async () => {
  await assert.rejects(service.createInvitation('user-a', 'user-a'), /yourself/);
});

test('rejects underage sender', async () => {
  state.eligibility.age = 17;
  await assert.rejects(service.createInvitation('user-a', 'user-b'), /eligible adults/);
});

test('rejects restricted recipient', async () => {
  state.restriction = { reason: 'restricted' };
  await assert.rejects(service.createInvitation('user-a', 'user-b'), /restricted/);
});

test('rejects invitations when users cannot interact', async () => {
  state.blocked = true;
  await assert.rejects(service.createInvitation('user-a', 'user-b'), /cannot invite/);
});

test('creates invitation and emits sender profile without internal ID', async () => {
  const result = await service.createInvitation('user-a', 'user-b');

  assert.equal(result.invitationId, 'invite-1');
  assert.equal(result.status, 'pending');
  assert.equal(state.emitted.length, 1);
  assert.equal(state.emitted[0][0], 'user-b');
  assert.equal(state.emitted[0][1], 'blind-date:invitation');
  assert.equal(state.emitted[0][2].sender.displayName, 'Alice');
  assert.equal('id' in state.emitted[0][2].sender, false);
});

test('does not emit duplicate pending invitations', async () => {
  state.invitation.existing = true;

  await service.createInvitation('user-a', 'user-b');

  assert.equal(state.emitted.length, 0);
});

test('incoming invitations expose sender profile, not sender UUID', async () => {
  state.incoming = [{
    id: 'invite-1',
    sender_user_id: 'user-a',
    created_at: new Date(),
    expires_at: new Date(),
  }];

  const result = await service.getIncomingInvitations('user-b');

  assert.equal(result.length, 1);
  assert.equal(result[0].sender.displayName, 'Alice');
  assert.equal('sender_user_id' in result[0], false);
});

test('rejects unsupported invitation actions', async () => {
  await assert.rejects(
    service.respondInvitation('user-b', 'invite-1', 'skip'),
    /accept or reject/
  );
});

test('rejects expired or missing invitations', async () => {
  state.receiverInvitation = null;

  await assert.rejects(
    service.respondInvitation('user-b', 'invite-1', 'accept'),
    /not found or expired/
  );
});

test('rejects acceptance when users are blocked', async () => {
  state.blocked = true;

  await assert.rejects(
    service.respondInvitation('user-b', 'invite-1', 'accept'),
    /cannot accept/
  );
});

test('acceptance creates session and notifies both users', async () => {
  state.response = {
    session: {
      id: 'session-1',
      user_one_id: 'user-a',
      user_two_id: 'user-b',
    },
  };

  const result = await service.respondInvitation('user-b', 'invite-1', 'accept');

  assert.equal(result.sessionId, 'session-1');
  assert.equal(result.status, 'active');
  assert.equal(result.partner.displayName, 'Alice');
  assert.equal(state.emitted.length, 2);
  assert.equal(state.emitted[0][0], 'user-a');
  assert.equal(state.emitted[1][0], 'user-b');
  assert.equal(state.emitted[0][1], 'blind-date:invitation-accepted');
  assert.equal(state.emitted[1][1], 'blind-date:invitation-accepted');
});

test('rejecting invitation notifies its sender', async () => {
  state.response = {
    id: 'invite-1',
    sender_user_id: 'user-a',
  };

  const result = await service.respondInvitation('user-b', 'invite-1', 'reject');

  assert.equal(result.status, 'rejected');
  assert.equal(state.emitted[0][0], 'user-a');
  assert.equal(state.emitted[0][1], 'blind-date:invitation-rejected');
});

test('reports active-session conflicts', async () => {
  state.response = { conflict: true };

  await assert.rejects(
    service.respondInvitation('user-b', 'invite-1', 'accept'),
    /already have an active/
  );
});

test('cancelling invitation notifies recipient', async () => {
  const result = await service.cancelInvitation('user-a', 'invite-1');

  assert.equal(result.status, 'cancelled');
  assert.equal(state.emitted[0][0], 'user-b');
  assert.equal(state.emitted[0][1], 'blind-date:invitation-cancelled');
});