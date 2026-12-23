const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const state = {
  eligibility: { status: 'active', age: 25 },
  restriction: null,
  sessionMember: {
    id: 'session-1',
    user_one_id: 'user-a',
    user_two_id: 'user-b',
    status: 'active',
  },
  queueResult: { matched: false, status: 'waiting' },
  acceptedSession: null,
  message: null,
  blocked: false,
  consent: false,
  emitted: [],
  profileCalls: [],
  messageCalls: [],
};

const repo = {
  joinQueue: async (userId, canInteract) => {
    state.queueCanInteract = canInteract;
    return state.queueResult;
  },
  leaveQueue: async () => {},
  getActiveSession: async () => state.sessionMember,
  getSessionMember: async () => state.sessionMember,
  acceptSession: async () => state.acceptedSession,
  endSession: async () => state.sessionMember,
  createMessage: async (...args) => {
    state.messageCalls.push(args);
    return state.message;
  },
};

const worldRepo = {
  getUserEligibility: async () => state.eligibility,
  getActiveWorldRestriction: async () => state.restriction,
};

const worldService = {
  canInteract: async () => !state.blocked,
};

const profileService = {
  getPublicProfile: async (userId, viewerId) => {
    state.profileCalls.push({ userId, viewerId });
    return {
      id: userId,
      displayName: userId === 'user-a' ? 'Alice' : 'Bob',
      photos: [{ url: 'https://example.com/photo.jpg', isPrimary: true }],
      bio: 'Private profile details',
    };
  },
};

const consentRepo = {
  createRequest: async () => ({
    created: true,
    rows: [{ id: 'request-1', status: 'pending' }],
  }),
  hasConsent: async () => state.consent,
};

const socket = {
  emitToUser: (...args) => state.emitted.push(args),
};

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub('../src/modules/world/blind_date.repository', repo);
stub('../src/modules/world/world.repository', worldRepo);
stub('../src/modules/world/world.service', worldService);

stub('../src/modules/profiles/profile.service', profileService);
stub('../src/modules/world/world.consent.repository', consentRepo);
stub('../src/infrastructure/websocket/socketServer', socket);

const service = require('../src/modules/world/blind_date.service');

beforeEach(() => {
  state.eligibility = { status: 'active', age: 25 };
  state.restriction = null;
  state.sessionMember = {
    id: 'session-1',
    user_one_id: 'user-a',
    user_two_id: 'user-b',
    status: 'active',
  };
  state.queueResult = { matched: false, status: 'waiting' };
  state.acceptedSession = null;
  state.message = null;
  state.blocked = false;
  state.consent = false;
  state.emitted = [];
  state.profileCalls = [];
  state.messageCalls = [];
  state.queueCanInteract = null;
});

test('rejects users below 18', async () => {
  state.eligibility.age = 17;
  await assert.rejects(service.joinQueue('user-a'), /eligible adult accounts/);
});

test('rejects inactive accounts', async () => {
  state.eligibility.status = 'suspended';
  await assert.rejects(service.joinQueue('user-a'), /eligible adult accounts/);
});

test('rejects restricted World accounts', async () => {
  state.restriction = { reason: 'restriction' };
  await assert.rejects(service.joinQueue('user-a'), /restricted/);
});

test('eligible users can enter the matchmaking queue', async () => {
  const result = await service.joinQueue('user-a');
  assert.equal(result.status, 'waiting');
  assert.equal(typeof state.queueCanInteract, 'function');
  assert.equal(await state.queueCanInteract('user-a', 'user-b'), true);
});

test('blocked users cannot interact', async () => {
  state.blocked = true;
  const result = await service.joinQueue('user-a');
  assert.equal(await state.queueCanInteract('user-a', 'user-b'), false);
});

test('matched users receive display names and photos without UUIDs', async () => {
  state.queueResult = {
    matched: true,
    session: {
      id: 'session-1',
      status: 'ringing',
      user_one_id: 'user-a',
      user_two_id: 'user-b',
      created_at: new Date(),
    },
  };

  const result = await service.joinQueue('user-a');

  assert.equal(result.partner.displayName, 'Bob');
  assert.equal(result.partner.photoUrl, 'https://example.com/photo.jpg');
  assert.equal('user_one_id' in result, false);
  assert.equal('user_two_id' in result, false);
  assert.equal(state.emitted.length, 2);
  assert.equal(state.emitted[0][1], 'blind-date:matched');
  assert.equal(state.emitted[1][1], 'blind-date:matched');
});

test('first acceptance keeps session ringing', async () => {
  state.acceptedSession = {
    id: 'session-1',
    user_one_id: 'user-a',
    user_two_id: 'user-b',
    status: 'ringing',
  };

  const result = await service.acceptSession('user-a', 'session-1');

  assert.equal(result.status, 'ringing');
  assert.equal(state.emitted.length, 2);
  assert.equal(state.emitted[1][1], 'blind-date:partner-accepted');
});

test('mutual acceptance activates the session', async () => {
  state.acceptedSession = {
    id: 'session-1',
    user_one_id: 'user-a',
    user_two_id: 'user-b',
    status: 'active',
  };

  const result = await service.acceptSession('user-b', 'session-1');

  assert.equal(result.status, 'active');
  assert.equal(state.emitted.length, 2);
  assert.equal(state.emitted[0][1], 'blind-date:accepted');
});

test('messages are trimmed and delivered to the other participant', async () => {
  state.message = { id: 'message-1', content: 'Hello' };

  const result = await service.sendMessage('user-a', 'session-1', ' Hello ');

  assert.equal(result.content, 'Hello');
  assert.deepEqual(state.messageCalls[0], ['session-1', 'user-a', 'Hello']);
  assert.equal(state.emitted[0][0], 'user-b');
  assert.equal(state.emitted[0][1], 'blind-date:message');
});

test('rejects empty and oversized messages', async () => {
  await assert.rejects(service.sendMessage('user-a', 'session-1', '   '), /1 to 2000/);
  await assert.rejects(service.sendMessage('user-a', 'session-1', 'x'.repeat(2001)), /1 to 2000/);
});

test('does not send messages from non-active sessions', async () => {
  state.sessionMember.status = 'ringing';
  await assert.rejects(service.sendMessage('user-a', 'session-1', 'Hello'), /active member/);
});

test('partner profile exposes only basic details before consent', async () => {
  const result = await service.getPartnerProfile('user-a', 'session-1');

  assert.equal(result.displayName, 'Bob');
  assert.equal(result.photoUrl, 'https://example.com/photo.jpg');
  assert.equal('bio' in result, false);
  assert.equal('id' in result, false);
});

test('partner profile exposes full public details after consent', async () => {
  state.consent = true;

  const result = await service.getPartnerProfile('user-a', 'session-1');

  assert.equal(result.bio, 'Private profile details');
  assert.equal('id' in result, false);
});

test('profile request is sent to the call partner', async () => {
  const result = await service.requestProfile('user-a', 'session-1');

  assert.equal(result.requestId, 'request-1');
  assert.equal(state.emitted[0][0], 'user-b');
  assert.equal(state.emitted[0][1], 'blind-date:profile-request');
});

test('rejects unsupported WebRTC signal types', async () => {
  await assert.rejects(
    service.relaySignal('user-a', 'session-1', { type: 'unknown' }),
    /Unsupported call signal/
  );
});

test('rejects oversized WebRTC signals', async () => {
  await assert.rejects(
    service.relaySignal('user-a', 'session-1', {
      type: 'offer',
      data: 'x'.repeat(17000),
    }),
    /too large/
  );
});

test('valid WebRTC signals identify the partner server-side', async () => {
  const result = await service.relaySignal('user-a', 'session-1', {
    type: 'offer',
    sdp: 'test-sdp',
  });

  assert.equal(result.partnerId, 'user-b');
  assert.equal(result.sessionId, 'session-1');
});