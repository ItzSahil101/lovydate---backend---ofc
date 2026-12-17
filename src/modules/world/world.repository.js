const crypto = require('crypto');
const { query } = require('../../infrastructure/database/pool');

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
       END AS "ageRange"
     FROM world_messages m
     JOIN world_members wm ON wm.user_id = m.user_id
     JOIN users u ON u.id = m.user_id
     JOIN profiles p ON p.user_id = m.user_id
     LEFT JOIN user_locations ul ON ul.user_id = m.user_id
     WHERE wm.age_group = 'adult'
       AND u.status = 'active'
       AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = m.user_id)
            OR (b.blocker_user_id = m.user_id AND b.blocked_user_id = $1)
       )
     ORDER BY m.created_at DESC
     LIMIT 150`,
    [userId]
  );

  return result.rows.reverse();
}

async function createMessage(userId, content) {
  const result = await query(
    `INSERT INTO world_messages (user_id, content)
     VALUES ($1, $2)
     RETURNING id, user_id AS "userId", content, created_at AS "createdAt"`,
    [userId, content]
  );

  return result.rows[0];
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

module.exports = {
  getUserEligibility,
  ensureMember,
  getMember,
  getOrCreateViewerAlias,
  getRecentMessages,
  createMessage,
  deleteMessage,
};
