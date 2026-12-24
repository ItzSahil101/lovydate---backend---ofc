const redis = require('../../infrastructure/redis/client');
const { CACHE_KEYS, CACHE_TTL } = require('../../config/constants');
const profileRepo = require('./profile.repository');
const { NotFoundError } = require('../../shared/errors');
const { isUuid } = require('../../shared/ids');
const { withTransaction, query } = require('../../infrastructure/database/pool');
const { getAccountMediaKey, deleteAccountMedia } = require('../media/media.service');

async function getPublicProfile(userId, viewerUserId) {
  if (!isUuid(userId)) {
    throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
  }

  if (viewerUserId && viewerUserId !== userId) {
    const isBlocked = await profileRepo.areUsersBlocked(viewerUserId, userId);
    if (isBlocked) {
      throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
    }
  }

  const cacheKey = viewerUserId ? null : CACHE_KEYS.PROFILE(userId);

  if (cacheKey) {
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch {}
  }

  const profile = await profileRepo.getProfileByUserId(
    userId,
    viewerUserId || null
  );

  if (!profile) {
    throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
  }

  const publicData = {
    id: profile.userId,
    displayName: profile.displayName,
    age: profile.age,
    gender: profile.gender,
    relationshipGoal: profile.relationshipGoal,
    bio: profile.bio || '',
    city: profile.city || null,
    photos: profile.photos || [],
    interests: profile.interests || [],
  };

  if (cacheKey) {
    try {
      await redis.set(
        cacheKey,
        JSON.stringify(publicData),
        'EX',
        CACHE_TTL.PROFILE_SECONDS
      );
    } catch {}
  }

  return publicData;
}

async function getMyProfile(userId) {
  const profile = await profileRepo.getProfileByUserId(userId, userId);
  if (!profile) {
    throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
  }
  return profile;
}

async function getProfilesBatch(ids, viewerUserId) {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const clampedIds = ids.filter(isUuid).slice(0, 50);
  return profileRepo.getProfilesBatch(clampedIds, viewerUserId);
}

async function updateMyProfile(userId, patch) {
  const updated = await profileRepo.updateProfile(userId, patch);
  if (!updated) {
    throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
  }

  await redis.del(CACHE_KEYS.PROFILE(userId));
  await redis.del(CACHE_KEYS.DISCOVERY_CANDIDATES(userId));

  return updated;
}

async function searchProfiles(searchTerm, limit = 20, viewerUserId) {
  return profileRepo.searchProfiles(searchTerm, limit, viewerUserId);
}

async function getProfileByName(displayName, viewerUserId) {
  const profile = await profileRepo.getProfileByName(displayName, viewerUserId);
  if (!profile) {
    throw new NotFoundError('Profile not found', 'PROFILE_NOT_FOUND');
  }
  return {
    id: profile.userId,
    displayName: profile.displayName,
    age: profile.age,
    gender: profile.gender,
    relationshipGoal: profile.relationshipGoal,
    bio: profile.bio || '',
    city: profile.city || null,
    photos: profile.photos || [],
    interests: profile.interests || [],
  };
}

async function getPrivacy(userId) {
  return profileRepo.getPrivacySettings(userId);
}

async function updatePrivacy(userId, patch) {
  const result = await profileRepo.updatePrivacySettings(userId, patch);
  await redis.del(CACHE_KEYS.PROFILE(userId)).catch(() => {});
  await redis.del(CACHE_KEYS.DISCOVERY_CANDIDATES(userId)).catch(() => {});
  return result;
}


async function deleteMyAccount(userId) {
  const mediaKeys = await withTransaction(async (client) => {
    const account = await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    if (!account.rows.length) {
      throw new NotFoundError('Account not found', 'ACCOUNT_NOT_FOUND');
    }

    const keys = new Set();

    const profilePhotos = await client.query(
      'SELECT url FROM profile_photos WHERE user_id = $1',
      [userId]
    );
    for (const row of profilePhotos.rows) {
      const key = getAccountMediaKey(row.url);
      if (key) keys.add(key);
    }

    const postPhotos = await client.query(
      `SELECT pp.url FROM post_photos pp
       JOIN posts p ON p.id = pp.post_id
       WHERE p.user_id = $1`,
      [userId]
    );
    for (const row of postPhotos.rows) {
      const key = getAccountMediaKey(row.url);
      if (key) keys.add(key);
    }

    const stories = await client.query(
      'SELECT media_key FROM stories WHERE user_id = $1',
      [userId]
    );
    for (const row of stories.rows) {
      if (row.media_key) keys.add(row.media_key);
    }

    const conversations = await client.query(
      'SELECT conversation_id FROM conversation_members WHERE user_id = $1',
      [userId]
    );
    const conversationIds = conversations.rows.map(
      (row) => row.conversation_id
    );

    if (conversationIds.length) {
      const messages = await client.query(
        `SELECT media_url FROM messages
         WHERE conversation_id = ANY($1::uuid[])
         AND media_url IS NOT NULL`,
        [conversationIds]
      );

      for (const row of messages.rows) {
        const key = getAccountMediaKey(row.media_url);
        if (key) keys.add(key);
      }

      await client.query(
        'DELETE FROM conversations WHERE id = ANY($1::uuid[])',
        [conversationIds]
      );
    }

    if (keys.size) {
      await client.query(
        `INSERT INTO account_deletion_media (media_key)
         SELECT unnest($1::text[])
         ON CONFLICT (media_key) DO NOTHING`,
        [[...keys]]
      );
    }

    await client.query('DELETE FROM users WHERE id = $1', [userId]);

    return [...keys];
  });

  await Promise.all([
    redis.del(CACHE_KEYS.PROFILE(userId)).catch(() => {}),
    redis.del(CACHE_KEYS.DISCOVERY_CANDIDATES(userId)).catch(() => {}),
  ]);

  let pendingMediaCleanup = 0;

  for (const key of mediaKeys) {
    try {
      await deleteAccountMedia([key]);
      await query(
        'DELETE FROM account_deletion_media WHERE media_key = $1',
        [key]
      );
    } catch (error) {
      pendingMediaCleanup++;
      await query(
        `UPDATE account_deletion_media
         SET attempts = attempts + 1, last_error = $2
         WHERE media_key = $1`,
        [key, String(error.message || error).slice(0, 1000)]
      ).catch(() => {});
    }
  }

  return {
    deleted: true,
    pendingMediaCleanup,
  };
}

async function recordProfileView(ownerId, visitorId) {
  if (!isUuid(ownerId) || !isUuid(visitorId) || ownerId === visitorId) return;

  const result = await profileRepo.recordProfileView(ownerId, visitorId);
  if (!result?.shouldNotify) return;

  try {
    const notificationService = require('../notifications/notifications.service');
    await notificationService.createNotification({
      recipientId: ownerId,
      senderId: visitorId,
      type: 'profile_view',
      entityId: visitorId,
      message: 'viewed your profile',
      metadata: {},
    });
  } catch (error) {
    console.warn('[PROFILE_VIEW] Notification failed:', error.message);
  }
}

async function getProfileViewers(userId) {
  const privacy = await profileRepo.getPrivacySettings(userId);
  if (!privacy.profileViewHistoryEnabled) return [];
  return profileRepo.getProfileViewers(userId);
}
module.exports = {
  deleteMyAccount,
  getPublicProfile,
  getMyProfile,
  getProfilesBatch,
  updateMyProfile,
  searchProfiles,
  getProfileByName,
  getPrivacy,
  updatePrivacy,
  recordProfileView,
  getProfileViewers,
};
