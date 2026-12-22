const { query, withTransaction } = require('../../infrastructure/database/pool');

async function createRequest(requesterId, targetId) {
  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext(LEAST($1::text, $2::text)),
         hashtext(GREATEST($1::text, $2::text))
       )`,
      [requesterId, targetId]
    );

    const accepted = await client.query(
      `SELECT id FROM world_profile_requests
       WHERE status = 'accepted'
         AND (
           (requester_user_id = $1 AND target_user_id = $2)
           OR (requester_user_id = $2 AND target_user_id = $1)
         )
       LIMIT 1`,
      [requesterId, targetId]
    );
    if (accepted.rows[0]) {
      return { rows: [{ id: null, status: 'accepted' }], created: false };
    }

    const received = await client.query(
      `SELECT id FROM world_profile_requests
       WHERE requester_user_id = $2
         AND target_user_id = $1
         AND status = 'pending'
       LIMIT 1`,
      [requesterId, targetId]
    );
    if (received.rows[0]) {
      return { rows: [{ id: null, status: 'received' }], created: false };
    }

    const sent = await client.query(
      `SELECT id FROM world_profile_requests
       WHERE requester_user_id = $1
         AND target_user_id = $2
         AND status = 'pending'
       LIMIT 1`,
      [requesterId, targetId]
    );
    if (sent.rows[0]) {
      return { rows: [{ id: sent.rows[0].id, status: 'pending' }], created: false };
    }

    const inserted = await client.query(
      `INSERT INTO world_profile_requests (requester_user_id, target_user_id)
       VALUES ($1, $2)
       ON CONFLICT (requester_user_id, target_user_id)
       DO UPDATE SET status = 'pending',
                     requested_at = NOW(),
                     responded_at = NULL
       WHERE world_profile_requests.status = 'rejected'
       RETURNING id, status`,
      [requesterId, targetId]
    );

    if (!inserted.rows[0]) {
      throw new Error('Could not create profile request.');
    }

    return { rows: inserted.rows, created: true };
  });
}

async function getRequest(requesterId, targetId) {
  const result = await query(
    `SELECT id, status FROM world_profile_requests
     WHERE requester_user_id = $1 AND target_user_id = $2`,
    [requesterId, targetId]
  );
  return result.rows[0] || null;
}

async function getIncomingRequests(userId) {
  const result = await query(
    `SELECT r.id AS "requestId",
            wm.anonymous_id AS "anonymousId",
            r.requester_user_id AS "requesterId",
            r.requested_at AS "requestedAt"
     FROM world_profile_requests r
     JOIN world_members wm ON wm.user_id = r.requester_user_id
     WHERE r.target_user_id = $1 AND r.status = 'pending'
     ORDER BY r.requested_at DESC`,
    [userId]
  );
  return result.rows;
}

async function getSharedProfileMembers(userId) {
  const result = await query(
    `SELECT DISTINCT wm.user_id AS "userId"
     FROM world_profile_requests r
     JOIN world_members wm
       ON wm.user_id = CASE
         WHEN r.requester_user_id = $1 THEN r.target_user_id
         ELSE r.requester_user_id
       END
     JOIN users u ON u.id = wm.user_id AND u.status = 'active'
     JOIN profiles p ON p.user_id = u.id
     WHERE r.status = 'accepted'
       AND (r.requester_user_id = $1 OR r.target_user_id = $1)
       AND wm.user_id <> $1
       AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = wm.user_id)
            OR (b.blocker_user_id = wm.user_id AND b.blocked_user_id = $1)
       )
     ORDER BY wm.user_id`,
    [userId]
  );
  return result.rows;
}
async function getOutgoingRequests(userId) {
  const result = await query(
    `SELECT r.id AS "requestId",
            r.target_user_id AS "targetId",
            r.requested_at AS "requestedAt"
     FROM world_profile_requests r
     WHERE r.requester_user_id = $1 AND r.status = 'pending'
     ORDER BY r.requested_at DESC`,
    [userId]
  );
  return result.rows;
}

async function cancelRequest(userId, requestId) {
  const result = await query(
    `UPDATE world_profile_requests
     SET status = 'rejected', responded_at = NOW()
     WHERE id = $1
       AND requester_user_id = $2
       AND status = 'pending'
     RETURNING id, status`,
    [requestId, userId]
  );
  return result.rows[0] || null;
}

async function getPendingRequest(userId, requestId) {
  const result = await query(
    `SELECT requester_user_id AS "requesterId"
     FROM world_profile_requests
     WHERE id = $1 AND target_user_id = $2 AND status = 'pending'`,
    [requestId, userId]
  );
  return result.rows[0] || null;
}
async function respondToRequest(userId, requestId, status) {
  return withTransaction(async (client) => {
    const locked = await client.query(
      `SELECT requester_user_id AS "requesterId",
              target_user_id AS "targetId"
       FROM world_profile_requests
       WHERE id = $1
         AND target_user_id = $2
         AND status = 'pending'
       FOR UPDATE`,
      [requestId, userId]
    );

    const pending = locked.rows[0];
    if (!pending) return null;

    const { requesterId, targetId } = pending;

    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext(LEAST($1::text, $2::text)),
         hashtext(GREATEST($1::text, $2::text))
       )`,
      [requesterId, targetId]
    );

    if (status === 'accepted') {
      const accepted = await client.query(
        `UPDATE world_profile_requests AS wr
         SET status = 'accepted', responded_at = NOW()
         WHERE wr.id = $1
           AND wr.target_user_id = $2
           AND wr.status = 'pending'
           AND EXISTS (
             SELECT 1 FROM users u
             JOIN profiles p ON p.user_id = u.id
             WHERE u.id = wr.target_user_id
               AND u.status = 'active'
               AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
           )
           AND EXISTS (
             SELECT 1 FROM users u
             JOIN profiles p ON p.user_id = u.id
             WHERE u.id = wr.requester_user_id
               AND u.status = 'active'
               AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
           )
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_user_id = wr.requester_user_id
                    AND b.blocked_user_id = wr.target_user_id)
                OR (b.blocker_user_id = wr.target_user_id
                    AND b.blocked_user_id = wr.requester_user_id)
           )
         RETURNING id, status`,
        [requestId, userId]
      );

      if (!accepted.rows[0]) return null;

      // Acceptance of either direction completes mutual consent.
      await client.query(
        `UPDATE world_profile_requests
         SET status = 'accepted', responded_at = NOW()
         WHERE requester_user_id = $1
           AND target_user_id = $2
           AND status = 'pending'`,
        [targetId, requesterId]
      );

      return accepted.rows[0];
    }

    const rejected = await client.query(
      `UPDATE world_profile_requests
       SET status = 'rejected', responded_at = NOW()
       WHERE id = $1
         AND target_user_id = $2
         AND status = 'pending'
       RETURNING id, status`,
      [requestId, userId]
    );

    return rejected.rows[0] || null;
  });
}
async function hasConsent(firstId, secondId) {
  const result = await query(
    `SELECT EXISTS (
       SELECT 1 FROM world_profile_requests
       WHERE status = 'accepted'
         AND (
           (requester_user_id = $1 AND target_user_id = $2)
           OR (requester_user_id = $2 AND target_user_id = $1)
         )
     ) AS allowed`,
    [firstId, secondId]
  );
  return result.rows[0].allowed;
}

async function getRelationshipStatus(viewerId, memberId) {
  const result = await query(
    `SELECT CASE
       WHEN EXISTS (
         SELECT 1 FROM world_profile_requests
         WHERE status = 'accepted'
           AND (
             (requester_user_id = $1 AND target_user_id = $2)
             OR (requester_user_id = $2 AND target_user_id = $1)
           )
       ) THEN 'accepted'
       WHEN EXISTS (
         SELECT 1 FROM world_profile_requests
         WHERE requester_user_id = $2
           AND target_user_id = $1
           AND status = 'pending'
       ) THEN 'received'
       WHEN EXISTS (
         SELECT 1 FROM world_profile_requests
         WHERE requester_user_id = $1
           AND target_user_id = $2
           AND status = 'pending'
       ) THEN 'sent'
       ELSE 'none'
     END AS status`,
    [viewerId, memberId]
  );
  return result.rows[0].status;
}
async function getRelationshipStatuses(viewerId, memberIds) {
  const ids = [...new Set((memberIds || []).map(String))]
    .filter((id) => id !== String(viewerId));

  if (ids.length === 0) return new Map();

  const result = await query(
    `SELECT ids.member_id AS "memberId",
       CASE
         WHEN EXISTS (
           SELECT 1 FROM world_profile_requests
           WHERE status = 'accepted'
             AND (
               (requester_user_id = $1 AND target_user_id = ids.member_id)
               OR (requester_user_id = ids.member_id AND target_user_id = $1)
             )
         ) THEN 'accepted'
         WHEN EXISTS (
           SELECT 1 FROM world_profile_requests
           WHERE requester_user_id = ids.member_id
             AND target_user_id = $1
             AND status = 'pending'
         ) THEN 'received'
         WHEN EXISTS (
           SELECT 1 FROM world_profile_requests
           WHERE requester_user_id = $1
             AND target_user_id = ids.member_id
             AND status = 'pending'
         ) THEN 'sent'
         ELSE 'none'
       END AS status
     FROM unnest($2::uuid[]) AS ids(member_id)`,
    [viewerId, ids]
  );

  return new Map(
    result.rows.map((row) => [String(row.memberId), row.status])
  );
}
async function getUserByAnonymousId(anonymousId) {
  const result = await query(
    `SELECT user_id AS "userId"
     FROM world_members WHERE anonymous_id = $1`,
    [anonymousId]
  );
  return result.rows[0] || null;
}

module.exports = {
  createRequest,
  getRequest,
  getIncomingRequests,
  getOutgoingRequests,
  getSharedProfileMembers,
  cancelRequest,
  getPendingRequest,
  respondToRequest,
  hasConsent,
  getRelationshipStatus,
  getRelationshipStatuses,
  getUserByAnonymousId,
};
