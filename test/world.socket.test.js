const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const senderId = '00000000-0000-4000-8000-000000000001';
const recipientId = '00000000-0000-4000-8000-000000000002';

let blockedIds = [];
let eligibleIds = new Set([senderId, recipientId]);
let messageCalls = 0;
let blindSignalCalls = 0;
let blindMessageCalls = 0;
let blindEndCalls = 0;
const rateCounts = new Map();
let ioInstance;

class FakeSocket {
  constructor(id) {
    this.id = id;
    this.userId = id;
    this.data = { userId: id };
    this.connected = true;
    this.rooms = new Set([id]);
    this.handlers = new Map();
    this.outbound = [];
  }
  on(event, handler) { this.handlers.set(event, handler); }
  emit(event, data) { this.outbound.push({ event, data }); }
  async join(room) { this.rooms.add(room); }
  async leave(room) { this.rooms.delete(room); }
}

class FakeServer {
  constructor() {
    this.handlers = new Map();
    this.sockets = [];
    ioInstance = this;
  }
  use(handler) { this.middleware = handler; }
  on(event, handler) { this.handlers.set(event, handler); }
  adapter() {}
  to(room) {
    return {
      emit: (event, data) => {
        for (const socket of this.sockets) {
          if (socket.rooms.has(room)) socket.emit(event, data);
        }
      },
    };
  }
  in(room) {
    return {
      fetchSockets: async () => this.sockets.filter(s => s.rooms.has(room)),
    };
  }
}

const redisLists = new Map();

const redis = {
  duplicate: () => ({
    connect: async () => {},
    quit: async () => {},
  }),
  set: async () => {},
  del: async (...keys) => {
    for (const key of keys) redisLists.delete(key);
  },
  lpush: async (key, ...values) => {
    const list = redisLists.get(key) || [];
    list.unshift(...values.map(String));
    redisLists.set(key, list);
    return list.length;
  },
  ltrim: async (key, start, end) => {
    const list = redisLists.get(key) || [];
    redisLists.set(key, list.slice(start, end === -1 ? undefined : end + 1));
    return 'OK';
  },
  lrange: async (key, start, end) => {
    const list = redisLists.get(key) || [];
    return list.slice(start, end === -1 ? undefined : end + 1);
  },
  rename: async (source, destination) => {
    if (!redisLists.has(source)) throw new Error('ERR no such key');
    redisLists.set(destination, redisLists.get(source));
    redisLists.delete(source);
    return 'OK';
  },
  incr: async key => {
    const count = (rateCounts.get(key) || 0) + 1;
    rateCounts.set(key, count);
    return count;
  },
  expire: async () => {},
};

const query = async sql => {
  if (sql.includes('FROM blocks')) {
    return { rows: blockedIds.map(id => ({ id })) };
  }
  if (sql.includes('ANY($1::uuid[])')) {
    return { rows: [...eligibleIds].map(id => ({ id })) };
  }
  return { rows: [] };
};

const stub = (path, exports) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};

stub('../src/infrastructure/websocket/../redis/client', redis);
stub('../src/infrastructure/websocket/../database/pool', { query });
stub('../src/config/env', { cors: { origin: '*' }, jwt: { secret: 'test' } });
stub('socket.io', { Server: FakeServer });
stub('@socket.io/redis-adapter', { createAdapter: () => ({}) });
stub('jsonwebtoken', { verify: () => ({}), decode: () => ({}) });
stub('../src/middleware/auth', { authenticateAccessToken: async () => ({ userId: senderId }) });
stub('../src/shared/errors', { UnauthorizedError: class UnauthorizedError extends Error {} });
stub('../src/modules/world/world.service', {
  joinWorld: async () => ({ anonymousId: 'World-abcdef1234', ageGroup: 'adult' }),
  prepareLiveMessageForRecipient: async (message) => ({ ...message, isConsented: false }),
  sendMessage: async (userId, content) => {
    messageCalls++;
    return { id: `message-${messageCalls}`, anonymousId: 'World-abcdef1234', content };
  },
});

stub('../src/modules/world/blind_date.service', {
  relaySignal: async (userId, sessionId, signal) => {
    blindSignalCalls++;
    return { partnerId: recipientId, sessionId, signal };
  },
  sendMessage: async (userId, sessionId, content) => {
    blindMessageCalls++;
    return {
      id: `blind-message-${blindMessageCalls}`,
      sessionId,
      content,
      createdAt: new Date().toISOString(),
    };
  },
  endSession: async (userId, sessionId) => {
    blindEndCalls++;
    return { sessionId, status: 'ended' };
  },
});
const socketServer = require('../src/infrastructure/websocket/socketServer');

async function connectUser(id) {
  const socket = new FakeSocket(id);
  ioInstance.sockets.push(socket);
  await ioInstance.handlers.get('connection')(socket);
  return socket;
}

async function joinWorld(socket) {
  await socket.handlers.get('join:world')();
}

before(async () => {
  await socketServer.initSocketServer({});
});

after(async () => {
  await socketServer.closeSocketRedis();
});

test('World join returns anonymous identity only', async () => {
  const socket = await connectUser(senderId);
  await joinWorld(socket);

  const joined = socket.outbound.find(x => x.event === 'world:joined');
  assert.ok(joined);
  assert.equal(joined.data.anonymousId, 'World-abcdef1234');
  assert.equal(joined.data.realName, undefined);
  assert.equal(joined.data.email, undefined);
});

test('live messages reach eligible room members', async () => {
  const sender = await connectUser(senderId);
  const recipient = await connectUser(recipientId);
  await joinWorld(sender);
  await joinWorld(recipient);

  await sender.handlers.get('send:world-message')({ content: 'Hello World' });

  assert.equal(sender.outbound.filter(x => x.event === 'world:new-message').length, 1);
  assert.equal(recipient.outbound.filter(x => x.event === 'world:new-message').length, 1);
});

test('blocked members do not receive messages', async () => {
  blockedIds = [recipientId];
  const sender = await connectUser(senderId);
  const recipient = await connectUser(recipientId);
  await joinWorld(sender);
  await joinWorld(recipient);

  await sender.handlers.get('send:world-message')({ content: 'Filtered message' });

  assert.equal(recipient.outbound.filter(x => x.event === 'world:new-message').length, 0);
  blockedIds = [];
});

test('ineligible members are removed from the World room', async () => {
  eligibleIds = new Set([senderId]);
  const sender = await connectUser(senderId);
  const recipient = await connectUser(recipientId);
  await joinWorld(sender);
  await joinWorld(recipient);

  await sender.handlers.get('send:world-message')({ content: 'Adults only' });

  assert.equal(recipient.rooms.has('world:global'), false);
  assert.equal(recipient.outbound.filter(x => x.event === 'world:new-message').length, 0);
  eligibleIds = new Set([senderId, recipientId]);
});

test('World socket rate limit blocks the eleventh message in a minute', async () => {
  const rateUserId = '00000000-0000-4000-8000-000000000005';
  eligibleIds.add(rateUserId);
  const sender = await connectUser(rateUserId);
  await joinWorld(sender);

  const beforeCount = messageCalls;
  for (let i = 0; i < 11; i++) {
    await sender.handlers.get('send:world-message')({ content: `Message ${i}` });
  }

  assert.equal(messageCalls - beforeCount, 10);
  assert.ok(sender.outbound.some(x =>
    x.event === 'world:error' &&
    x.data.message === 'Message rate limit reached.'
  ));
});

test('Blind Date signal rate limit blocks the 121st event', async () => {
  const id = '00000000-0000-4000-8000-000000000011';
  const socket = await connectUser(id);
  const beforeCount = blindSignalCalls;
  let lastAck;

  for (let i = 0; i < 121; i++) {
    await socket.handlers.get('blind-date:signal')(
      { sessionId: 'test-session', signal: { type: 'offer' } },
      result => { lastAck = result; }
    );
  }

  assert.equal(blindSignalCalls - beforeCount, 120);
  assert.equal(lastAck.success, false);
  assert.match(lastAck.message, /rate limit/i);
});

test('Blind Date message rate limit blocks the 31st event', async () => {
  const id = '00000000-0000-4000-8000-000000000012';
  const socket = await connectUser(id);
  const beforeCount = blindMessageCalls;
  let lastAck;

  for (let i = 0; i < 31; i++) {
    await socket.handlers.get('blind-date:message')(
      { sessionId: 'test-session', content: 'Hello' },
      result => { lastAck = result; }
    );
  }

  assert.equal(blindMessageCalls - beforeCount, 30);
  assert.equal(lastAck.success, false);
  assert.match(lastAck.message, /rate limit/i);
});

test('Blind Date end rate limit blocks the 6th event', async () => {
  const id = '00000000-0000-4000-8000-000000000013';
  const socket = await connectUser(id);
  const beforeCount = blindEndCalls;
  let lastAck;

  for (let i = 0; i < 6; i++) {
    await socket.handlers.get('blind-date:end')(
      { sessionId: 'test-session' },
      result => { lastAck = result; }
    );
  }

  assert.equal(blindEndCalls - beforeCount, 5);
  assert.equal(lastAck.success, false);
  assert.match(lastAck.message, /rate limit/i);
});

test('Blind Date socket message acknowledgement does not expose sender UUID', async () => {
  const id = '00000000-0000-4000-8000-000000000014';
  const socket = await connectUser(id);
  let ack;

  await socket.handlers.get('blind-date:message')(
    { sessionId: 'safe-session', content: 'Hello' },
    result => { ack = result; }
  );

  assert.equal(ack.success, true);
  assert.equal(ack.message.content, 'Hello');
  assert.equal(ack.message.sender_user_id, undefined);
  assert.equal(ack.message.senderId, undefined);
});
