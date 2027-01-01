const { query } = require('../../infrastructure/database/pool');

async function createRequest(sessionId, requesterId, targetId) {
  const result = await query(
    `INSERT INTO blind_date_profile_requests
       (session_id, requester_user_id, target_user_id, status)
     SELECT $1, $2, $3, 'pending'
     WHERE EXISTS (
       SELECT 1
       FROM blind_date_sessions
       WHERE id = $1
         AND status = 'active'
         AND (user_one_id = $2 OR user_two_id = $2)
         AND (user_one_id = $3 OR user_two_id = $3)
         AND (expires_at IS NULL OR expires_at > NOW())
     )
     ON CONFLICT (session_id, requester_user_id, target_user_id)
     DO UPDATE SET
       status = CASE
         WHEN blind_date_profile_requests.status = 'accepted' THEN 'accepted'
         ELSE 'pending'
       END,
       requested_at = CASE
         WHEN blind_date_profile_requests.status = 'accepted' THEN blind_date_profile_requests.requested_at
         ELSE NOW()
       END,
       responded_at = CASE
         WHEN blind_date_profile_requests.status = 'accepted' THEN blind_date_profile_requests.responded_at
         ELSE NULL
       END
     RETURNING id, session_id, requester_user_id,
               target_user_id, status, requested_at`,
    [sessionId, requesterId, targetId]
  );

  return result.rows[0] || null;
}

async function respondToRequest(sessionId, requestId, targetId, status) {
  const result = await query(
    `UPDATE blind_date_profile_requests r
     SET status = $4,
         responded_at = NOW()
     WHERE r.id = $1
       AND r.session_id = $2
       AND r.target_user_id = $3
       AND r.status = 'pending'
       AND EXISTS (
         SELECT 1
         FROM blind_date_sessions s
         WHERE s.id = r.session_id
           AND s.status = 'active'
           AND (s.expires_at IS NULL OR s.expires_at > NOW())
       )
     RETURNING r.id, r.session_id, r.requester_user_id,
               r.target_user_id, r.status`,
    [requestId, sessionId, targetId, status]
  );

  return result.rows[0] || null;
}

async function getPendingRequests(sessionId, targetId) {
  const result = await query(
    `SELECT id AS "requestId", session_id AS "sessionId",
            requester_user_id AS "requesterUserId", requested_at AS "requestedAt"
     FROM blind_date_profile_requests
     WHERE session_id = $1 AND target_user_id = $2 AND status = 'pending'
     ORDER BY requested_at DESC`,
    [sessionId, targetId]
  );
  return result.rows;
}
async function hasConsent(sessionId, firstId, secondId) {
  const result = await query(
    `SELECT EXISTS (
       SELECT 1
       FROM blind_date_profile_requests
       WHERE session_id = $1
         AND (
           (requester_user_id = $2 AND target_user_id = $3)
           OR (requester_user_id = $3 AND target_user_id = $2)
         )
         AND status = 'accepted'
     ) AS accepted`,
    [sessionId, firstId, secondId]
  );
  return result.rows[0]?.accepted === true;
}
module.exports = {
  createRequest,
  respondToRequest,
  getPendingRequests,
  hasConsent,
};
