const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const redis = require('../redis/client');
const { query } = require('../database/pool');
const { CACHE_KEYS, CACHE_TTL } = require('../../config/constants');
const { authenticateAccessToken } = require('../../middleware/auth');
const { UnauthorizedError } = require('../../shared/errors');
const worldService = require('../../modules/world/world.service');
const worldNotifications = require('../../modules/world/world.notifications.service');

let ioInstance = null;
let pubClient = null;
let subClient = null;
const activeUserSockets = new Map();

async function authenticateAdminSocket(token) {
  const decoded = jwt.verify(token, env.jwt.secret);
  if (!decoded.adminId || decoded.type !== 'admin_access') {
    throw new UnauthorizedError('Invalid admin token');
  }
  const result = await query(
    `SELECT a.id, a.status,
            COALESCE(array_agg(DISTINCT rp.permission_id) FILTER (WHERE rp.permission_id IS NOT NULL), '{}') AS permissions
     FROM admin_users a
     LEFT JOIN admin_user_roles ur ON ur.admin_id = a.id
     LEFT JOIN admin_role_permissions rp ON rp.role_id = ur.role_id
     WHERE a.id = $1
     GROUP BY a.id, a.status`,
    [decoded.adminId]
  );
  const admin = result.rows[0];
  if (!admin || String(admin.status).toLowerCase() !== 'active') {
    throw new UnauthorizedError('Admin account is unavailable');
  }
  return {
    id: admin.id,
    permissions: new Set(admin.permissions || []),
  };
}

function isUserOnline(userId) {
  if (!userId) return false;
  return activeUserSockets.has(userId);
}

async function broadcastWorldOnlineCount(io) {
  const sockets = await io.in('world:global').fetchSockets();
  const userIds = new Set(
    sockets.map((item) => item.data?.userId).filter(Boolean)
  );
  io.to('world:global').emit('world:online-count', {
    count: userIds.size,
  });
}

async function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.cors.origin,
      methods: ['GET', 'POST'],
    },
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  // Socket.IO broadcasts must cross API instances when the load balancer
  // sends connected users to different processes.
  pubClient = redis.duplicate();
  subClient = redis.duplicate();
  await Promise.all([pubClient.connect(), subClient.connect()]);
  io.adapter(createAdapter(pubClient, subClient));

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.replace('Bearer ', '');
    if (!token) {
      return next(new Error('AUTHENTICATION_REQUIRED'));
    }

    try {
      const decoded = jwt.decode(token);
      if (decoded?.type === 'admin_access') {
        const admin = await authenticateAdminSocket(token);
        socket.adminId = admin.id;
        socket.isAdmin = true;
        socket.adminPermissions = admin.permissions;
      } else {
        const user = await authenticateAccessToken(token);
        socket.userId = user.userId;
        socket.data.userId = user.userId;
      }
      return next();
    } catch (err) {
      return next(new Error(err instanceof UnauthorizedError ? 'INVALID_TOKEN' : 'AUTHENTICATION_UNAVAILABLE'));
    }
  });

  io.on('connection', async (socket) => {
    if (socket.isAdmin) {
      if (socket.adminPermissions.has('support.read')) socket.join('admin:support');
      socket.on('join:support-case', (caseId) => {
        if (socket.adminPermissions.has('support.read') && typeof caseId === 'string') {
          socket.join(`support:${caseId}`);
        }
      });
      socket.on('leave:support-case', (caseId) => {
        if (typeof caseId === 'string') socket.leave(`support:${caseId}`);
      });
      return;
    }

    const userId = socket.userId;
    socket.join(`user:${userId}`);

    const checkBlindDateRateLimit = async (action, limit) => {
      if (!socket.connected) return false;

      const key = `blind-date:socket-${action}:${userId}`;
      const count = await redis.incr(key);

      if (count === 1) await redis.expire(key, 60);

      return count <= limit;
    };


    // Blind Date real-time events. Services are loaded lazily to avoid circular imports.
    socket.on('blind-date:signal', async (payload, ack) => {
      try {
                if (!(await checkBlindDateRateLimit('signal', 120))) {
          if (typeof ack === 'function') ack({ success: false, message: 'Signaling rate limit reached.' });
          return;
        }const service = require('../../modules/world/blind_date.service');
        const result = await service.relaySignal(userId, payload?.sessionId, payload?.signal);
        console.log('[BlindDate] SIGNAL', payload?.signal?.type, 'from:', userId, 'to:', result.partnerId);

        const partnerRoom = `user:${result.partnerId}`;
        const partnerSockets = await io.in(partnerRoom).fetchSockets();
        const signalPayload = {
          sessionId: result.sessionId,
          signal: result.signal,
        };

        console.log('[BlindDate] PARTNER SOCKETS:', partnerSockets.length);
        if (partnerSockets.length > 0) {
          io.to(partnerRoom).emit('blind-date:signal', signalPayload);
        } else {
          const queueKey = `blind-date:signals:${result.partnerId}`;
          await redis.lpush(queueKey, JSON.stringify(signalPayload));
          await redis.ltrim(queueKey, 0, 99);
          await redis.expire(queueKey, 300);
        }

        if (typeof ack === 'function') ack({ success: true });
      } catch (error) {
        if (typeof ack === 'function') {
          console.error('[BlindDate] SIGNAL ERROR:', error.message);
          ack({ success: false, message: error.message || 'Signal failed.' });
        }
      }
    });

    socket.on('blind-date:message', async (payload, ack) => {
      try {
                if (!(await checkBlindDateRateLimit('message', 30))) {
          if (typeof ack === 'function') ack({ success: false, message: 'Message rate limit reached.' });
          return;
        }const service = require('../../modules/world/blind_date.service');
        const message = await service.sendMessage(
          userId,
          payload?.sessionId,
          payload?.content
        );
        if (typeof ack === 'function') ack({ success: true, message });
      } catch (error) {
        if (typeof ack === 'function') {
          ack({ success: false, message: error.message || 'Message failed.' });
        }
      }
    });

    socket.on('blind-date:end', async (payload, ack) => {
      try {
                if (!(await checkBlindDateRateLimit('end', 5))) {
          if (typeof ack === 'function') ack({ success: false, message: 'Call action rate limit reached.' });
          return;
        }const service = require('../../modules/world/blind_date.service');
        const result = await service.endSession(userId, payload?.sessionId);
        if (typeof ack === 'function') ack({ success: true, ...result });
      } catch (error) {
        if (typeof ack === 'function') {
          ack({ success: false, message: error.message || 'Unable to end call.' });
        }
      }
    });

    const count = (activeUserSockets.get(userId) || 0) + 1;
    activeUserSockets.set(userId, count);

    // Update database presence and Redis cache
    query('UPDATE profiles SET last_active_at = NOW() WHERE user_id = $1', [userId]).catch(() => {});
    try {
      await redis.set(CACHE_KEYS.PRESENCE(userId), 'online', 'EX', CACHE_TTL.PRESENCE_SECONDS);
    } catch {}

    const handleWorldRestriction = async (error) => {
      if (error?.code !== 'WORLD_CHAT_RESTRICTED') return false;

      await socket.leave('world:global');
      socket.emit('world:restricted', {
        code: error.code,
        message: error.message,
        ...(error.details || {}),
      });
      await broadcastWorldOnlineCount(io).catch(() => {});
      return true;
    };
    // Isolated World chat: never joins or changes private conversation rooms.
    socket.on('join:world', async () => {
      try {
        const member = await worldService.joinWorld(userId);
        const room = `world:global`;
        await socket.join(room);
        socket.emit('world:joined', member);
        await broadcastWorldOnlineCount(io);
      } catch (error) {
        if (await handleWorldRestriction(error)) return;
        socket.emit('world:error', { message: 'Unable to join World.' });
      }
    });

    socket.on('send:world-message', async (payload) => {
      try {
        const member = await worldService.joinWorld(userId);
        const room = `world:global`;

        if (!socket.rooms.has(room)) {
          socket.emit('world:error', { message: 'Join World before sending.' });
          return;
        }

        const rateKey = `world:socket-send:${userId}`;
        if (!socket.connected) return;
        const count = await redis.incr(rateKey);
        if (count === 1) await redis.expire(rateKey, 60);

        if (count > 10) {
          socket.emit('world:error', { message: 'Message rate limit reached.' });
          return;
        }

        const message = await worldService.sendMessage(userId, payload?.content, payload?.replyToMessageId);

        const blocked = await query(
          `SELECT blocked_user_id AS id FROM blocks WHERE blocker_user_id = $1
           UNION
           SELECT blocker_user_id AS id FROM blocks WHERE blocked_user_id = $1`,
          [userId]
        );
        const blockedIds = new Set(blocked.rows.map((row) => row.id));

        const recipients = await io.in(room).fetchSockets();
        const recipientIds = [...new Set(
          recipients.map((recipient) => recipient.data?.userId).filter(Boolean)
        )];

        // Notify opted-in members who are not currently viewing World.
        void worldNotifications.notifyWorldActivity(userId, recipientIds)
          .catch((err) => console.warn('[World] Notification delivery failed:', err.message));

        const eligibleResult = recipientIds.length
          ? await query(
              `SELECT u.id
               FROM users u
               JOIN profiles p ON p.user_id = u.id
               WHERE u.id = ANY($1::uuid[])
                 AND u.status = 'active'
                 AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18`,
              [recipientIds]
            )
          : { rows: [] };

        const eligibleIds = new Set(eligibleResult.rows.map((row) => row.id));

        for (const recipient of recipients) {
          const recipientId = recipient.data?.userId;
          if (!eligibleIds.has(recipientId)) {
            await recipient.leave(room);
            continue;
          }
          if (!blockedIds.has(recipientId)) {
            const recipientMessage =
              await worldService.prepareLiveMessageForRecipient(message, recipientId);
            recipient.emit('world:new-message', recipientMessage);
          }
        }
      } catch (error) {
        if (await handleWorldRestriction(error)) return;
        if (error?.code === 'WORLD_LANGUAGE_BLOCKED') {
          socket.emit('world:error', {
            code: 'WORLD_LANGUAGE_BLOCKED',
            message: 'Please mind your language. This message cannot be sent.',
          });
          return;
        }
        socket.emit('world:error', { message: 'Unable to send World message.' });
      }
    });
    socket.on('react:world-message', async (payload) => {
      try {
        const room = 'world:global';
        if (!socket.rooms.has(room)) {
          socket.emit('world:error', { message: 'Join World before reacting.' });
          return;
        }

        const rateKey = `world:socket-react:${userId}`;
        const count = await redis.incr(rateKey);
        if (count === 1) await redis.expire(rateKey, 60);
        if (count > 30) {
          socket.emit('world:error', { message: 'Reaction rate limit reached.' });
          return;
        }

        const result = await worldService.reactToMessage(
          userId, payload?.messageId, payload?.emoji
        );

        const recipients = await io.in(room).fetchSockets();
        for (const recipient of recipients) {
          const recipientId = recipient.data?.userId;
          if (!recipientId) continue;

          if (String(recipientId) !== String(userId)) {
            try {
              await worldService.joinWorld(recipientId);
              if (!(await worldService.canInteract(userId, recipientId))) continue;
            } catch {
              await recipient.leave(room);
              continue;
            }
          }

          const reactions = await worldService.getMessageReactionsForRecipient(
            result.id, recipientId
          );
          recipient.emit('world:message-updated', {
            id: result.id,
            reactions,
          });
        }
      } catch (error) {
        if (await handleWorldRestriction(error)) return;
        socket.emit('world:error', { message: 'Unable to update World reaction.' });
      }
    });
    socket.on('unsend:world-message', async (payload) => {
      try {
        const room = 'world:global';

        if (!socket.rooms.has(room)) {
          socket.emit('world:error', {
            message: 'Join World before unsending a message.',
          });
          return;
        }

        const rateKey = `world:socket-unsend:${userId}`;
        const count = await redis.incr(rateKey);
        if (count === 1) await redis.expire(rateKey, 60);

        if (count > 10) {
          socket.emit('world:error', {
            message: 'Unsend rate limit reached.',
          });
          return;
        }

        const result = await worldService.unsendMessage(
          userId,
          payload?.messageId
        );

        io.to(room).emit('world:message-unsent', {
          id: result.id,
        });
      } catch (error) {
        if (await handleWorldRestriction(error)) return;
        socket.emit('world:error', {
          message: 'Unable to unsend World message.',
        });
      }
    });

    socket.on('join:conversation', async (conversationId) => {
      if (typeof conversationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(conversationId)) return;
      try {
        const membership = await query(
          'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
          [conversationId, userId]
        );
        if (membership.rows.length > 0 && socket.connected) socket.join(`conv:${conversationId}`);
      } catch { socket.emit('conversation:error', { message: 'Unable to join conversation' }); }
    });

    socket.on('leave:conversation', (conversationId) => {
      if (typeof conversationId === 'string') {
        socket.leave(`conv:${conversationId}`);
      }
    });

    socket.on('typing:start', (payload) => {
      const conversationId = payload?.conversationId;
      if (typeof conversationId === 'string' && socket.rooms.has(`conv:${conversationId}`)) {
        socket.to(`conv:${conversationId}`).emit('typing:start', {
          conversationId,
          userId,
        });
      }
    });

    socket.on('typing:stop', (payload) => {
      const conversationId = payload?.conversationId;
      if (typeof conversationId === 'string' && socket.rooms.has(`conv:${conversationId}`)) {
        socket.to(`conv:${conversationId}`).emit('typing:stop', {
          conversationId,
          userId,
        });
      }
    });

    // Deliver queued Blind Date signals after the socket is ready.
    try {
      const queueKey = `blind-date:signals:${userId}`;
      const pendingKey = `${queueKey}:drain:${socket.id}`;

      await redis.rename(queueKey, pendingKey).catch(() => null);

      const queuedSignals = await redis.lrange(pendingKey, 0, -1);
      await redis.del(pendingKey);

      for (const item of queuedSignals.reverse()) {
        try {
          socket.emit('blind-date:signal', JSON.parse(item));
        } catch (error) {
          console.error('Unable to deliver queued Blind Date signal:', error.message);
        }
      }
    } catch (error) {
      console.error('Blind Date signal queue error:', error.message);
    }
    socket.on('disconnect', async () => {
      const current = (activeUserSockets.get(userId) || 1) - 1;
      if (current <= 0) {
        activeUserSockets.delete(userId);
      } else {
        activeUserSockets.set(userId, current);
      }

      query('UPDATE profiles SET last_active_at = NOW() WHERE user_id = $1', [userId]).catch(() => {});
      try {
        if (!activeUserSockets.has(userId)) await redis.del(CACHE_KEYS.PRESENCE(userId));
      } catch {}

      try {
        await broadcastWorldOnlineCount(io);
      } catch (error) {
        console.error('World online count update failed:', error.message);
      }
    });
  });

  ioInstance = io;
  return io;
}

function getIO() {
  return ioInstance;
}

async function closeSocketRedis() {
  await Promise.all([
    pubClient?.quit().catch(() => {}),
    subClient?.quit().catch(() => {}),
  ]);
  pubClient = null;
  subClient = null;
}

function emitToUser(userId, event, data) {
  if (ioInstance) {
    ioInstance.to(`user:${userId}`).emit(event, data);
  }
}

function emitToConversation(conversationId, event, data) {
  if (ioInstance) {
    ioInstance.to(`conv:${conversationId}`).emit(event, data);
  }
}

function emitToAll(event, data) {
  if (ioInstance) {
    ioInstance.emit(event, data);
  }
}

function emitToSupportAdmins(event, data) {
  if (ioInstance) ioInstance.to('admin:support').emit(event, data);
}

function emitToSupportCase(caseId, event, data) {
  if (ioInstance) ioInstance.to(`support:${caseId}`).emit(event, data);
}

async function restrictWorldUser(userId, restriction) {
  if (!ioInstance) return;

  const sockets = await ioInstance.in(`user:${userId}`).fetchSockets();

  for (const socket of sockets) {
    await socket.leave('world:global');
    socket.emit('world:restricted', restriction);
  }

  await broadcastWorldOnlineCount(ioInstance).catch(() => {});
}
module.exports = {
  initSocketServer,
  closeSocketRedis,
  getIO,
  emitToUser,
  restrictWorldUser,
  emitToConversation,
  emitToAll,
  emitToSupportAdmins,
  emitToSupportCase,
  isUserOnline,
};



