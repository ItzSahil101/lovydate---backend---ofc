const { query } = require('../../../infrastructure/database/pool');

async function listRestrictions({ type, isActive = true, limit = 50, cursor }) {
  await query(
    `UPDATE user_restrictions
     SET is_active = FALSE, updated_at = NOW()
     WHERE is_active = TRUE AND expires_at IS NOT NULL AND expires_at <= NOW()`
  );
  const conditions = [];
  const params = [];

  if (isActive !== undefined && isActive !== null) {
    params.push(isActive === 'true' || isActive === true);
    conditions.push(`r.is_active = $${params.length}`);
  }

  if (type) {
    params.push(type);
    conditions.push(`r.restriction_type = $${params.length}`);
  }

  if (cursor) {
    params.push(cursor);
    conditions.push(`r.created_at < $${params.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const pageLimit = Math.min(parseInt(limit, 10) || 50, 100);
  params.push(pageLimit + 1);

  const sql = `
    SELECT r.id, r.user_id AS "userId", r.restriction_type AS "restrictionType",
           r.reason, r.internal_note AS "internalNote", r.is_active AS "isActive",
           r.expires_at AS "expiresAt", r.created_at AS "createdAt",
           u.email AS "userEmail", p.display_name AS "userName",
           (SELECT url FROM profile_photos WHERE user_id = u.id AND is_primary = true LIMIT 1) AS "userPhoto",
           au.display_name AS "adminName"
    FROM user_restrictions r
    JOIN users u ON r.user_id = u.id
    LEFT JOIN profiles p ON u.id = p.user_id
    LEFT JOIN admin_users au ON r.admin_id = au.id
    ${whereClause}
    ORDER BY r.created_at DESC
    LIMIT $${params.length}
  `;

  const res = await query(sql, params);
  const hasMore = res.rows.length > pageLimit;
  const items = hasMore ? res.rows.slice(0, pageLimit) : res.rows;
  const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].createdAt : null;

  return { items, nextCursor, hasMore };
}


async function createWorldRestriction({ userId, type, reason, internalNote, adminId, expiresAt }) {
  const user = await query('SELECT id FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (!user.rows.length) return null;

  await query(
    `UPDATE user_restrictions
     SET is_active = FALSE, updated_at = NOW()
     WHERE user_id = $1
       AND restriction_type IN ('WORLD_CHAT_SUSPENSION', 'WORLD_CHAT_BAN')
       AND is_active = TRUE`,
    [userId]
  );

  const result = await query(
    `INSERT INTO user_restrictions
       (user_id, restriction_type, reason, internal_note, admin_id, expires_at, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE)
     RETURNING id, user_id AS "userId", restriction_type AS "restrictionType",
               reason, expires_at AS "expiresAt", created_at AS "createdAt"`,
    [userId, type, reason, internalNote || null, adminId, expiresAt]
  );

  return result.rows[0];
}

async function removeWorldRestrictions(userId) {
  const result = await query(
    `UPDATE user_restrictions
     SET is_active = FALSE, updated_at = NOW()
     WHERE user_id = $1
       AND restriction_type IN ('WORLD_CHAT_SUSPENSION', 'WORLD_CHAT_BAN')
       AND is_active = TRUE
     RETURNING id`,
    [userId]
  );

  return result.rows.length;
}

async function createWorldWarning({ userId, reason, message, adminId }) {
  const user = await query('SELECT id FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (!user.rows.length) return null;

  const result = await query(
    `INSERT INTO user_warnings (user_id, reason, message, admin_id)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id AS "userId", reason, message,
               is_acknowledged AS "isAcknowledged", created_at AS "createdAt"`,
    [userId, reason, message, adminId]
  );
  return result.rows[0];
}
module.exports = {
  listRestrictions,
  createWorldWarning,
  createWorldRestriction,
  removeWorldRestrictions,
};
