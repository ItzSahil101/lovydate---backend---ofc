const { query } = require('../../infrastructure/database/pool');

async function insertReport(reporterUserId, reportedUserId, reason, details = null) {
  const res = await query(
    `INSERT INTO reports (reporter_user_id, reported_user_id, reason, details)
     VALUES ($1, $2, $3, $4)
     RETURNING id, created_at AS "createdAt"`,
    [reporterUserId, reportedUserId, reason, details]
  );
  return res.rows[0];
}

module.exports = {
  insertReport,
  getWorldMessageForReport,
  insertWorldMessageReport,
};


async function getWorldMessageForReport(messageId) {
  const res = await query(
    `SELECT id, user_id AS "userId", content, created_at AS "createdAt"
     FROM world_messages WHERE id = $1`,
    [messageId]
  );
  return res.rows[0] || null;
}

async function insertWorldMessageReport(reporterUserId, message, reason, details) {
  const res = await query(
    `INSERT INTO reports
       (reporter_user_id, reported_user_id, reason, details,
        category, target_type, target_id)
     VALUES ($1, $2, $3, $4, 'World Chat', 'world_message', $5)
     RETURNING id`,
    [reporterUserId, message.userId, reason, details, message.id]
  );
  return res.rows[0];
}