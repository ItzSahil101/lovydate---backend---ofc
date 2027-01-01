
const { query, withTransaction } = require('../../infrastructure/database/pool');

async function joinQueue(userId, canInteract) {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(77112233, 1)');

    const eligibility = await client.query(
      `SELECT
         EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth))::int AS age,
         LOWER(TRIM(p.gender)) AS gender,
         u.status
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId]
    );

    const user = eligibility.rows[0];

    if (!user || Number(user.age) < 18 ||
        String(user.status).toLowerCase() !== 'active') {
      const error = new Error(
        'Blind Date is available only to eligible active adult accounts.'
      );
      error.statusCode = 403;
      throw error;
    }

    const gender = normalizeGender(user.gender);

    if (!gender) {
      const error = new Error(
        'A valid male or female profile gender is required for Blind Date.'
      );
      error.statusCode = 403;
      throw error;
    }

    await client.query(
      `INSERT INTO blind_date_queue (user_id, status)
       VALUES ($1, 'waiting')
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const oppositeGender = gender === 'male'
      ? ['female', 'woman', 'women']
      : ['male', 'man', 'men'];

    const candidates = await client.query(
      `SELECT q.user_id
       FROM blind_date_queue q
       JOIN users u ON u.id = q.user_id
       JOIN profiles p ON p.user_id = u.id
       WHERE q.user_id <> $1
         AND u.status = 'active'
         AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
         AND LOWER(TRIM(p.gender)) = ANY($2::text[])
         AND NOT EXISTS (
           SELECT 1
           FROM blind_date_sessions s
           WHERE (
             (s.user_one_id = $1 AND s.user_two_id = q.user_id)
             OR (s.user_one_id = q.user_id AND s.user_two_id = $1)
           )
           AND s.status IN ('ringing', 'active', 'ended', 'unmatched')
         )
       ORDER BY random()
       LIMIT 30
       FOR UPDATE OF q SKIP LOCKED`,
      [userId, oppositeGender]
    );

    let candidateId = null;

    for (const candidate of candidates.rows) {
      if (await canInteract(userId, candidate.user_id)) {
        candidateId = candidate.user_id;
        break;
      }
    }

    if (!candidateId) {
      return { matched: false, status: 'waiting' };
    }

    const sessionResult = await client.query(
      `INSERT INTO blind_date_sessions (user_one_id, user_two_id, status)
       VALUES ($1, $2, 'ringing')
       RETURNING id, user_one_id, user_two_id, status, created_at`,
      [candidateId, userId]
    );

    const session = sessionResult.rows[0];

    await client.query(
      `INSERT INTO blind_date_active_users (user_id, session_id)
       VALUES ($1, $3), ($2, $3)`,
      [candidateId, userId, session.id]
    );

    await client.query(
      'DELETE FROM blind_date_queue WHERE user_id = ANY($1::uuid[])',
      [[candidateId, userId]]
    );

    return { matched: true, session };
  });
}

function normalizeGender(value) {
  const gender = String(value || '').trim().toLowerCase();

  if (['male', 'man', 'men'].includes(gender)) return 'male';
  if (['female', 'woman', 'women'].includes(gender)) return 'female';

  return null;
}

async function leaveQueue(userId) {
  await query(
    'DELETE FROM blind_date_queue WHERE user_id = $1',
    [userId]
  );
}


async function expireSessions() {
  await query(
    `UPDATE blind_date_sessions
     SET status = 'ended', ended_at = NOW()
     WHERE status = 'active'
       AND expires_at IS NOT NULL
       AND expires_at <= NOW()`
  );

  await query(
    `DELETE FROM blind_date_active_users a
     USING blind_date_sessions s
     WHERE a.session_id = s.id
       AND s.status = 'ended'`
  );
}
async function getActiveSessions(userId) {
  await expireSessions();
  const result = await query(
    `SELECT s.id, s.user_one_id, s.user_two_id, s.status,
            s.created_at, s.started_at, s.expires_at
     FROM blind_date_active_users a
     JOIN blind_date_sessions s ON s.id = a.session_id
     WHERE a.user_id = $1
       AND s.status IN ('ringing', 'active')
       AND (s.expires_at IS NULL OR s.expires_at > NOW())
     ORDER BY s.created_at DESC`,
    [userId]
  );

  return result.rows;
}

async function getActiveSession(userId) {
  await expireSessions();
  const result = await query(
    `SELECT s.id, s.user_one_id, s.user_two_id, s.status,
            s.created_at, s.started_at, s.expires_at
     FROM blind_date_active_users a
     JOIN blind_date_sessions s ON s.id = a.session_id
     WHERE a.user_id = $1
       AND s.status IN ('ringing', 'active')
       AND (s.expires_at IS NULL OR s.expires_at > NOW())
     ORDER BY s.created_at DESC
     LIMIT 1`,
    [userId]
  );

  return result.rows[0] || null;
}

async function getSessionMember(sessionId, userId) {
  await expireSessions();
  const result = await query(
    `SELECT id, user_one_id, user_two_id, status
     FROM blind_date_sessions
     WHERE id = $1
       AND (user_one_id = $2 OR user_two_id = $2)
       AND status IN ('ringing', 'active')
       AND (expires_at IS NULL OR expires_at > NOW())`,
    [sessionId, userId]
  );

  return result.rows[0] || null;
}

async function acceptSession(sessionId, userId) {
  return withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE blind_date_sessions
       SET user_one_accepted_at = CASE
             WHEN user_one_id = $2 THEN COALESCE(user_one_accepted_at, NOW())
             ELSE user_one_accepted_at
           END,
           user_two_accepted_at = CASE
             WHEN user_two_id = $2 THEN COALESCE(user_two_accepted_at, NOW())
             ELSE user_two_accepted_at
           END,
           status = CASE
             WHEN (user_one_id = $2 OR user_one_accepted_at IS NOT NULL)
              AND (user_two_id = $2 OR user_two_accepted_at IS NOT NULL)
             THEN 'active'
             ELSE 'ringing'
           END,
           started_at = CASE
             WHEN (user_one_id = $2 OR user_one_accepted_at IS NOT NULL)
              AND (user_two_id = $2 OR user_two_accepted_at IS NOT NULL)
             THEN COALESCE(started_at, NOW())
             ELSE started_at
           END,
           expires_at = CASE
             WHEN (user_one_id = $2 OR user_one_accepted_at IS NOT NULL)
              AND (user_two_id = $2 OR user_two_accepted_at IS NOT NULL)
             THEN COALESCE(expires_at, NOW() + INTERVAL '24 hours')
             ELSE expires_at
           END
       WHERE id = $1
         AND (user_one_id = $2 OR user_two_id = $2)
         AND status = 'ringing'
       RETURNING id, user_one_id, user_two_id, status, started_at, expires_at`,
      [sessionId, userId]
    );

    if (result.rows[0]) return result.rows[0];

    const existing = await client.query(
      `SELECT id, user_one_id, user_two_id, status, started_at, expires_at
       FROM blind_date_sessions
       WHERE id = $1
         AND (user_one_id = $2 OR user_two_id = $2)
         AND status = 'active'
         AND (expires_at IS NULL OR expires_at > NOW())`,
      [sessionId, userId]
    );

    return existing.rows[0] || null;
  });
}

async function getQueueCount() {
  const result = await query(
    `SELECT COUNT(*)::int AS count
     FROM blind_date_queue
     WHERE status = 'waiting'`
  );

  return Number(result.rows[0]?.count || 0);
}

async function endSession(sessionId, userId, status = 'ended') {
  if (!['ended', 'unmatched', 'rejected'].includes(status)) {
    throw new Error('Invalid Blind Date ending status.');
  }

  return withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE blind_date_sessions
       SET status = $3, ended_at = NOW()
       WHERE id = $1
         AND (user_one_id = $2 OR user_two_id = $2)
         AND status IN ('ringing', 'active')
       RETURNING id, user_one_id, user_two_id, status`,
      [sessionId, userId, status]
    );

    if (!result.rows[0]) return null;

    await client.query(
      'DELETE FROM blind_date_active_users WHERE session_id = $1',
      [sessionId]
    );

    return result.rows[0];
  });
}

async function createMessage(sessionId, senderId, content) {
  const result = await query(
    `INSERT INTO blind_date_messages (session_id, sender_user_id, content)
     SELECT $1, $2, $3
     WHERE EXISTS (
       SELECT 1
       FROM blind_date_sessions
       WHERE id = $1
         AND status = 'active'
         AND (user_one_id = $2 OR user_two_id = $2)
         AND (expires_at IS NULL OR expires_at > NOW())
     )
     RETURNING id, session_id, sender_user_id, content, created_at`,
    [sessionId, senderId, content]
  );

  return result.rows[0] || null;
}

module.exports = {
  joinQueue,
  leaveQueue,
  getActiveSession,
  getActiveSessions,
  getSessionMember,
  acceptSession,
  getQueueCount,
  endSession,
  createMessage,
};
