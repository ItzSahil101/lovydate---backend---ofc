const { query } = require('../../infrastructure/database/pool');
const { sendPushToUser } = require('../../infrastructure/firebase/fcm');

async function getSettings(userId) {
  await query(
    `INSERT INTO world_notification_settings (user_id)
     VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );

  const result = await query(
    `SELECT enabled, muted_until AS "mutedUntil",
            muted_forever AS "mutedForever"
     FROM world_notification_settings WHERE user_id = $1`,
    [userId]
  );
  return result.rows[0];
}

async function updateSettings(userId, { enabled, muteDuration }) {
  await query(
    `INSERT INTO world_notification_settings (user_id)
     VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );

  const validDurations = ['none', '5m', '10m', '1h', 'forever'];
  if (muteDuration !== undefined && !validDurations.includes(muteDuration)) {
    const error = new Error('Invalid mute duration.');
    error.statusCode = 400;
    throw error;
  }

  let updateMute = false;
  let mutedForever = null;
  let mutedUntil = null;

  if (muteDuration !== undefined) {
    updateMute = true;
    const durations = { '5m': 5, '10m': 10, '1h': 60 };
    mutedForever = muteDuration === 'forever';
    if (durations[muteDuration]) {
      mutedUntil = new Date(Date.now() + durations[muteDuration] * 60000);
    }
  }

  if (enabled !== undefined && typeof enabled !== 'boolean') {
    const error = new Error('enabled must be true or false.');
    error.statusCode = 400;
    throw error;
  }

  await query(
    `UPDATE world_notification_settings
     SET enabled = COALESCE($2::boolean, enabled),
         muted_forever = CASE WHEN $3 THEN $4
                               WHEN $2 IS TRUE THEN FALSE
                               ELSE muted_forever END,
         muted_until = CASE WHEN $3 THEN $5::timestamptz
                            WHEN $2 IS TRUE THEN NULL
                            ELSE muted_until END,
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId, enabled ?? null, updateMute, mutedForever, mutedUntil]
  );

  return getSettings(userId);
}

async function notifyWorldActivity(senderId, activeUserIds = []) {
  // Create default preferences for existing World members.
  await query(
    `INSERT INTO world_notification_settings (user_id)
     SELECT user_id FROM world_members
     ON CONFLICT (user_id) DO NOTHING`
  );

  // One alert per user per five minutes, avoiding global-chat notification spam.
  const eligible = await query(
    `UPDATE world_notification_settings s
     SET last_notified_at = NOW(), updated_at = NOW()
     WHERE s.enabled = TRUE
       AND s.muted_forever = FALSE
       AND (s.muted_until IS NULL OR s.muted_until <= NOW())
       AND (s.last_notified_at IS NULL
            OR s.last_notified_at <= NOW() - INTERVAL '5 minutes')
       AND s.user_id <> $1
       AND NOT (s.user_id = ANY($2::uuid[]))
       AND EXISTS (
         SELECT 1 FROM world_members wm
         JOIN users u ON u.id = wm.user_id
         JOIN profiles p ON p.user_id = u.id
         WHERE wm.user_id = s.user_id
           AND u.status = 'active'
           AND EXTRACT(YEAR FROM AGE(CURRENT_DATE, p.date_of_birth)) >= 18
       )
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = s.user_id AND b.blocked_user_id = $1)
            OR (b.blocker_user_id = $1 AND b.blocked_user_id = s.user_id)
       )
     RETURNING s.user_id`,
    [senderId, activeUserIds]
  );

  const recipientIds = eligible.rows.map((row) => row.user_id);
  if (!recipientIds.length) return 0;

  // Generic notification text: never expose the sender's identity.
  await query(
    `INSERT INTO notifications
       (recipient_id, sender_id, type, message, metadata, created_at)
     SELECT recipient_id, $1, 'world_message',
            'There is new activity in Lovy World.',
            '{"source":"world"}'::jsonb, NOW()
     FROM UNNEST($2::uuid[]) AS recipient_id`,
    [senderId, recipientIds]
  );

  await Promise.allSettled(recipientIds.map((recipientId) =>
    sendPushToUser(recipientId, {
      title: 'Lovy World',
      body: 'There is new activity in Lovy World.',
      data: { type: 'world_message' },
    })
  ));

  return recipientIds.length;
}

module.exports = { getSettings, updateSettings, notifyWorldActivity };