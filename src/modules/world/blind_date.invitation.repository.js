const { query, withTransaction } = require('../../infrastructure/database/pool');

async function createInvitation(senderId, receiverId) {
  await query(`
    UPDATE blind_date_invitations
    SET status = 'expired', responded_at = NOW()
    WHERE status = 'pending' AND expires_at <= NOW()
  `);

  const existing = await query(`
    SELECT id, status, expires_at
    FROM blind_date_invitations
    WHERE (
      (sender_user_id = $1 AND receiver_user_id = $2)
      OR (sender_user_id = $2 AND receiver_user_id = $1)
    )
      AND status = 'pending' AND expires_at > NOW()
    LIMIT 1
  `, [senderId, receiverId]);

  if (existing.rows[0]) return { ...existing.rows[0], existing: true };

  const result = await query(`
    INSERT INTO blind_date_invitations
      (sender_user_id, receiver_user_id, status, expires_at)
    VALUES ($1, $2, 'pending', NOW() + INTERVAL '2 minutes')
    RETURNING id, status, expires_at
  `, [senderId, receiverId]);

  return { ...result.rows[0], existing: false };
}

async function getInvitationForReceiver(invitationId, receiverId) {
  const result = await query(`
    SELECT id, sender_user_id, receiver_user_id, status, expires_at
    FROM blind_date_invitations
    WHERE id = $1 AND receiver_user_id = $2
      AND status = 'pending' AND expires_at > NOW()
    LIMIT 1
  `, [invitationId, receiverId]);

  return result.rows[0] || null;
}
async function getIncomingInvitations(userId) {
  const result = await query(`
    SELECT id, sender_user_id, status, created_at, expires_at
    FROM blind_date_invitations
    WHERE receiver_user_id = $1
      AND status = 'pending' AND expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT 50
  `, [userId]);

  return result.rows;
}

async function respondInvitation(invitationId, receiverId, action) {
  if (action === 'reject') {
    const result = await query(`
      UPDATE blind_date_invitations
      SET status = 'rejected', responded_at = NOW()
      WHERE id = $1 AND receiver_user_id = $2
        AND status = 'pending' AND expires_at > NOW()
      RETURNING id, sender_user_id, receiver_user_id, status
    `, [invitationId, receiverId]);

    return result.rows[0] || null;
  }

  return withTransaction(async (client) => {
    // Same lock used by queue matchmaking: prevents overlapping sessions.
    await client.query(
      'SELECT pg_advisory_xact_lock(77112233, 1)'
    );

    const invitationResult = await client.query(`
      SELECT id, sender_user_id, receiver_user_id
      FROM blind_date_invitations
      WHERE id = $1 AND receiver_user_id = $2
        AND status = 'pending' AND expires_at > NOW()
      FOR UPDATE
    `, [invitationId, receiverId]);

    const invitation = invitationResult.rows[0];
    if (!invitation) return null;

    const sessionResult = await client.query(`
      INSERT INTO blind_date_sessions
        (user_one_id, user_two_id, status, started_at,
         user_one_accepted_at, user_two_accepted_at)
      SELECT $1, $2, 'active', NOW(), NOW(), NOW()
      WHERE NOT EXISTS (
        SELECT 1 FROM blind_date_active_users
        WHERE user_id IN ($1, $2)
      )
      RETURNING id, user_one_id, user_two_id, status, created_at, started_at
    `, [invitation.sender_user_id, invitation.receiver_user_id]);

    const session = sessionResult.rows[0];

    if (!session) {
      await client.query(`
        UPDATE blind_date_invitations
        SET status = 'expired', responded_at = NOW()
        WHERE id = $1
      `, [invitation.id]);

      return { conflict: true };
    }

    await client.query(`
      INSERT INTO blind_date_active_users (user_id, session_id)
      VALUES ($1, $3), ($2, $3)
    `, [session.user_one_id, session.user_two_id, session.id]);

    await client.query(`
      DELETE FROM blind_date_queue
      WHERE user_id IN ($1, $2)
    `, [session.user_one_id, session.user_two_id]);

    await client.query(`
      UPDATE blind_date_invitations
      SET status = 'accepted', responded_at = NOW()
      WHERE id = $1
    `, [invitation.id]);

    return { invitation, session };
  });
}

async function cancelInvitation(invitationId, senderId) {
  const result = await query(`
    UPDATE blind_date_invitations
    SET status = 'cancelled', responded_at = NOW()
    WHERE id = $1 AND sender_user_id = $2 AND status = 'pending'
    RETURNING id, receiver_user_id, status
  `, [invitationId, senderId]);

  return result.rows[0] || null;
}


async function getOutgoingInvitations(userId) {
  const result = await query(`
    SELECT id, receiver_user_id, status, created_at, expires_at
    FROM blind_date_invitations
    WHERE sender_user_id = $1
      AND status = 'pending' AND expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT 50
  `, [userId]);

  return result.rows;
}
module.exports = {
  createInvitation,
  getInvitationForReceiver,
  getIncomingInvitations,
  getOutgoingInvitations,
  respondInvitation,
  cancelInvitation,
};