const crypto = require('crypto');
const { query, withTransaction } = require('../../infrastructure/database/pool');

async function getUserEligibility(userId) {
  const result = await query(
    `SELECT
       EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth))::int AS age,
       u.status,
       p.gender,
       ul.country_code AS "countryCode"
     FROM users u
     JOIN profiles p ON p.user_id = u.id
     LEFT JOIN user_locations ul ON ul.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );
  return result.rows[0] || null;
}

async function getActiveWorldRestriction(userId) {
  await query(
    `UPDATE user_restrictions
     SET is_active = FALSE, updated_at = NOW()
     WHERE user_id = $1
       AND restriction_type IN ('WORLD_CHAT_SUSPENSION', 'WORLD_CHAT_BAN')
       AND is_active = TRUE
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()`,
    [userId]
  );

  const result = await query(
    `SELECT
       id,
       restriction_type AS "restrictionType",
       reason,
       expires_at AS "expiresAt"
     FROM user_restrictions
     WHERE user_id = $1
       AND restriction_type IN ('WORLD_CHAT_SUSPENSION', 'WORLD_CHAT_BAN')
       AND is_active = TRUE
       AND (expires_at IS NULL OR expires_at > NOW())
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );

  return result.rows[0] || null;
}
async function ensureMember(userId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const publicId = crypto.randomBytes(3).toString('hex').slice(0, 5);
    const anonymousId = `World-${crypto.randomBytes(5).toString('hex')}`;

    try {
      const result = await query(
        `INSERT INTO world_members (user_id, anonymous_id, public_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id)
         DO UPDATE SET age_group = 'adult'
         RETURNING anonymous_id AS "anonymousId",
                   public_id AS "publicId",
                   age_group AS "ageGroup"`,
        [userId, anonymousId, publicId]
      );
      return result.rows[0];
    } catch (error) {
      if (error.code !== '23505' || attempt === 19) throw error;
    }
  }
}

async function getOrCreateViewerAlias(viewerId, memberId) {
  if (String(viewerId) === String(memberId)) return null;

  for (let attempt = 0; attempt < 30; attempt++) {
    const alias = crypto.randomBytes(3).toString('hex');
    try {
      const result = await query(
        `INSERT INTO world_viewer_aliases
           (viewer_user_id, member_user_id, alias)
         VALUES ($1, $2, $3)
         ON CONFLICT (viewer_user_id, member_user_id)
         DO UPDATE SET member_user_id = EXCLUDED.member_user_id
         RETURNING alias`,
        [viewerId, memberId, alias]
      );
      return result.rows[0].alias;
    } catch (error) {
      if (error.code !== '23505' || attempt === 29) throw error;
    }
  }
}

async function getOrCreateViewerAliases(viewerId, memberIds) {
  const ids = [...new Set((memberIds || []).map(String))]
    .filter((id) => id !== String(viewerId));

  if (ids.length === 0) return new Map();

  let pending = ids;

  for (let attempt = 0; attempt < 5 && pending.length > 0; attempt++) {
    const aliases = pending.map(() => crypto.randomBytes(3).toString('hex'));

    await query(
      `INSERT INTO world_viewer_aliases
         (viewer_user_id, member_user_id, alias)
       SELECT $1, input.member_id, input.alias
       FROM unnest($2::uuid[], $3::text[]) AS input(member_id, alias)
       ON CONFLICT DO NOTHING`,
      [viewerId, pending, aliases]
    );

    const result = await query(
      `SELECT member_user_id AS "memberId", alias
       FROM world_viewer_aliases
       WHERE viewer_user_id = $1
         AND member_user_id = ANY($2::uuid[])`,
      [viewerId, ids]
    );

    const found = new Map(
      result.rows.map((row) => [String(row.memberId), row.alias])
    );

    pending = ids.filter((id) => !found.has(id));

    if (pending.length === 0) return found;
  }

  throw new Error('Could not create all World viewer aliases.');
}
async function getMember(userId) {
  const result = await query(
    `SELECT anonymous_id AS "anonymousId",
            age_group AS "ageGroup"
     FROM world_members
     WHERE user_id = $1`,
    [userId]
  );
  return result.rows[0] || null;
}

async function getRecentMessages(userId) {
  const result = await query(
    `SELECT
       m.id,
       m.user_id AS "userId",
       m.content,
       m.is_unsent AS "isUnsent",
       m.created_at AS "createdAt",
       wm.anonymous_id AS "anonymousId",
       wm.public_id AS "publicId",
       p.display_name AS "displayName",
       (
         SELECT pp.url
         FROM profile_photos pp
         WHERE pp.user_id = m.user_id
         ORDER BY pp.is_primary DESC, pp.display_order ASC
         LIMIT 1
       ) AS "profilePhotoUrl",
       CASE
         WHEN LOWER(TRIM(p.gender)) IN ('male', 'man', 'men') THEN 'Male'
         WHEN LOWER(TRIM(p.gender)) IN ('female', 'woman', 'women') THEN 'Woman'
         WHEN LOWER(REPLACE(TRIM(p.gender), '-', '_')) IN ('non_binary', 'nonbinary') THEN 'Non-binary'
         ELSE NULL
       END AS gender,
       ul.country_code AS "countryCode",
       CASE
         WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 25 THEN '18-24'
         WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 35 THEN '25-34'
         WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 45 THEN '35-44'
         ELSE '45+'
       END AS "ageRange",
       reply.id AS "replyId",
       reply.user_id AS "replyUserId",
       reply.content AS "replyContent",
       reply.is_unsent AS "replyIsUnsent",
       reply_wm.anonymous_id AS "replyAnonymousId",
       COALESCE(reactions.items, '[]'::jsonb) AS reactions
     FROM world_messages m
     JOIN world_members wm ON wm.user_id = m.user_id
     JOIN users u ON u.id = m.user_id
     JOIN profiles p ON p.user_id = m.user_id
     LEFT JOIN user_locations ul ON ul.user_id = m.user_id
     LEFT JOIN world_messages reply ON reply.id = m.reply_to_message_id
     LEFT JOIN world_members reply_wm ON reply_wm.user_id = reply.user_id
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(
         jsonb_build_object(
           'emoji', grouped.emoji,
           'count', grouped.reaction_count,
           'reactedByMe', grouped.reacted_by_me
         )
       ) AS items
       FROM (
         SELECT emoji,
                COUNT(*)::int AS reaction_count,
                BOOL_OR(user_id = $1) AS reacted_by_me
         FROM world_message_reactions
         WHERE message_id = m.id
         GROUP BY emoji
       ) grouped
     ) reactions ON TRUE
     WHERE wm.age_group = 'adult'
       AND u.status = 'active'
       AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = m.user_id)
            OR (b.blocker_user_id = m.user_id AND b.blocked_user_id = $1)
       )
       AND NOT EXISTS (
         SELECT 1 FROM world_message_user_deletions d
         WHERE d.message_id = m.id AND d.user_id = $1
       )
     ORDER BY m.created_at DESC
     LIMIT 150`,
    [userId]
  );
  return result.rows.reverse();
}

async function getReplyTarget(userId, messageId) {
  const result = await query(
    `SELECT m.id, m.content, m.is_unsent AS "isUnsent",
            m.user_id AS "userId",
            wm.anonymous_id AS "anonymousId"
     FROM world_messages m
     JOIN world_members wm ON wm.user_id = m.user_id
     WHERE m.id = $1
       AND m.is_unsent = FALSE
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = m.user_id)
            OR (b.blocker_user_id = m.user_id AND b.blocked_user_id = $2)
       )`,
    [messageId, userId]
  );
  return result.rows[0] || null;
}
async function createMessage(userId, content, replyToMessageId = null, slowModeSeconds = 0) {
  return withTransaction(async (client) => {
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [userId]
    );

    if (slowModeSeconds > 0) {
      const last = await client.query(
        `SELECT created_at AS "createdAt"
         FROM world_messages
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      );

      if (last.rows[0]) {
        const elapsedMs = Date.now() - new Date(last.rows[0].createdAt).getTime();
        const retryAfterMs = slowModeSeconds * 1000 - elapsedMs;

        if (retryAfterMs > 0) {
          return { slowModeBlocked: true, retryAfterMs, slowModeSeconds };
        }
      }
    }

    const result = await client.query(
      `WITH inserted AS (
         INSERT INTO world_messages (user_id, content, reply_to_message_id)
         VALUES ($1, $2, $3)
         RETURNING id, user_id, content, reply_to_message_id, created_at
       )
       SELECT
         i.id,
         i.user_id AS "userId",
         i.content,
         i.reply_to_message_id AS "replyToMessageId",
         i.created_at AS "createdAt",
         p.display_name AS "displayName",
         (
           SELECT pp.url
           FROM profile_photos pp
           WHERE pp.user_id = i.user_id
           ORDER BY pp.is_primary DESC, pp.display_order ASC
           LIMIT 1
         ) AS "profilePhotoUrl",
         CASE
           WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 25 THEN '18-24'
           WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 35 THEN '25-34'
           WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) < 45 THEN '35-44'
           ELSE '45+'
         END AS "ageRange"
       FROM inserted i
       JOIN profiles p ON p.user_id = i.user_id`,
      [userId, content, replyToMessageId]
    );

    return result.rows[0];
  });
}async function reactToMessage(userId, messageId, emoji) {
  if (!emoji) {
    await query(
      `DELETE FROM world_message_reactions
       WHERE message_id = $1 AND user_id = $2`,
      [messageId, userId]
    );
  } else {
    await query(
      `INSERT INTO world_message_reactions (message_id, user_id, emoji)
       SELECT $1, $2, $3
       WHERE EXISTS (
         SELECT 1 FROM world_messages
         WHERE id = $1 AND is_unsent = FALSE
       )
       ON CONFLICT (message_id, user_id)
       DO UPDATE SET emoji = EXCLUDED.emoji, created_at = NOW()`,
      [messageId, userId, emoji]
    );
  }

  const result = await query(
    `SELECT emoji,
            COUNT(*)::int AS count,
            BOOL_OR(user_id = $2) AS "reactedByMe"
     FROM world_message_reactions
     WHERE message_id = $1
     GROUP BY emoji
     ORDER BY MIN(created_at)`,
    [messageId, userId]
  );
  return result.rows;
}

async function getMessageReactions(messageId, userId) {
  const result = await query(
    `SELECT emoji,
            COUNT(*)::int AS count,
            BOOL_OR(user_id = $2) AS "reactedByMe"
     FROM world_message_reactions
     WHERE message_id = $1
     GROUP BY emoji
     ORDER BY MIN(created_at)`,
    [messageId, userId]
  );
  return result.rows;
}
async function deleteMessageForMe(userId, messageId) {
  const result = await query(
    `INSERT INTO world_message_user_deletions (message_id, user_id)
     SELECT m.id, $2
     FROM world_messages m
     WHERE m.id = $1
     ON CONFLICT (message_id, user_id) DO NOTHING
     RETURNING message_id AS id`,
    [messageId, userId]
  );
  return result.rows[0] || null;
}

async function deleteMessage(userId, messageId) {
  const result = await query(
    `UPDATE world_messages
     SET is_unsent = TRUE,
         content = 'This message was unsent'
     WHERE id = $1 AND user_id = $2 AND is_unsent = FALSE
     RETURNING id`,
    [messageId, userId]
  );
  return result.rows[0] || null;
}


async function adminRemoveMessage(messageId) {
  const result = await query(
    `UPDATE world_messages
     SET is_unsent = TRUE,
         content = 'This message was removed by moderators'
     WHERE id = $1 AND is_unsent = FALSE
     RETURNING id, user_id AS "userId"`,
    [messageId]
  );
  return result.rows[0] || null;
}

async function getWorldChatSettings() {
  const result = await query(
    `SELECT lockdown_enabled AS "lockdownEnabled",
            slow_mode_seconds AS "slowModeSeconds",
            lockdown_reason AS "lockdownReason"
     FROM world_chat_settings
     WHERE id = 1`
  );
  return result.rows[0] || {
    lockdownEnabled: false,
    slowModeSeconds: 0,
    lockdownReason: null,
  };
}

async function updateWorldChatSettings({ lockdownEnabled, slowModeSeconds, reason, adminId }) {
  const result = await query(
    `INSERT INTO world_chat_settings
       (id, lockdown_enabled, slow_mode_seconds, lockdown_reason, updated_by, updated_at)
     VALUES (1, $1, $2, $3, $4, NOW())
     ON CONFLICT (id) DO UPDATE SET
       lockdown_enabled = EXCLUDED.lockdown_enabled,
       slow_mode_seconds = EXCLUDED.slow_mode_seconds,
       lockdown_reason = EXCLUDED.lockdown_reason,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING lockdown_enabled AS "lockdownEnabled",
               slow_mode_seconds AS "slowModeSeconds",
               lockdown_reason AS "lockdownReason"`,
    [lockdownEnabled, slowModeSeconds, reason, adminId]
  );
  return result.rows[0];
}

async function getLastWorldMessageAt(userId) {
  const result = await query(
    `SELECT created_at AS "createdAt"
     FROM world_messages
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
  return result.rows[0]?.createdAt || null;
}

async function getAdminWorldFeed(limit = 100) {
  const pageLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const result = await query(
    `SELECT *
     FROM (
       SELECT m.id, m.user_id AS "userId", m.content, m.is_unsent AS "isUnsent",
              p.display_name AS "userName",
              (SELECT pp.url FROM profile_photos pp
               WHERE pp.user_id = m.user_id AND pp.is_primary = TRUE
               LIMIT 1) AS "userPhoto",
              m.created_at AS "createdAt",
              'user'::text AS "messageType"
       FROM world_messages m
       JOIN world_members wm ON wm.user_id = m.user_id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN profiles p ON p.user_id = u.id

       UNION ALL

       SELECT s.id, NULL::uuid AS "userId", s.content, FALSE AS "isUnsent",
              'LovyDate'::text AS "userName",
              NULL::text AS "userPhoto",
              s.created_at AS "createdAt",
              'system'::text AS "messageType"
       FROM world_system_messages s
     ) feed
     ORDER BY "createdAt" DESC
     LIMIT $1`,
    [pageLimit]
  );

  return result.rows.reverse();
}

async function createWorldSystemMessage(content, adminId) {
  const result = await query(
    `INSERT INTO world_system_messages (content, admin_id)
     VALUES ($1, $2)
     RETURNING id, content, created_at AS "createdAt"`,
    [content, adminId]
  );
  return result.rows[0];
}

async function getRecentSystemMessages(limit = 150) {
  const result = await query(
    `SELECT id, content, created_at AS "createdAt"
     FROM world_system_messages
     ORDER BY created_at DESC
     LIMIT $1`,
    [Math.min(Number(limit) || 150, 150)]
  );
  return result.rows.reverse();
}
module.exports = {
  getWorldChatSettings,
  getLastWorldMessageAt,
  updateWorldChatSettings,
  getUserEligibility,
  getActiveWorldRestriction,
  ensureMember,
  getMember,
  getOrCreateViewerAlias,
  getOrCreateViewerAliases,
  getRecentMessages,
  getAdminWorldFeed,
  getRecentSystemMessages,
  createWorldSystemMessage,
  createMessage,
  getReplyTarget,
  reactToMessage,
  getMessageReactions,
  deleteMessageForMe,
  deleteMessage,
  adminRemoveMessage,
};