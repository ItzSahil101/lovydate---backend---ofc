const { query, withTransaction } = require('../../infrastructure/database/pool');

async function insertPass(sourceUserId, targetUserId, trackDiscovery = false) {
  return withTransaction(async (client) => {
    if (trackDiscovery) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`discovery:${sourceUserId}`]);
    const userOneId = sourceUserId < targetUserId ? sourceUserId : targetUserId;
    const userTwoId = sourceUserId < targetUserId ? targetUserId : sourceUserId;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`${userOneId}:${userTwoId}`]
    );

    const targetRes = await client.query(
      `SELECT status FROM users WHERE id = $1`,
      [targetUserId]
    );
    if (targetRes.rows.length === 0 || targetRes.rows[0].status !== 'active') {
      return { targetUnavailable: true };
    }
    const blockedRes = await client.query(
      `SELECT 1 FROM blocks
       WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
          OR (blocker_user_id = $2 AND blocked_user_id = $1)
       LIMIT 1`,
      [sourceUserId, targetUserId]
    );
    if (blockedRes.rows.length > 0) return { blocked: true };

    const matchRes = await client.query(
      `SELECT 1 FROM matches
       WHERE user_one_id = $1 AND user_two_id = $2 AND unmatched_at IS NULL`,
      [userOneId, userTwoId]
    );
    if (matchRes.rows.length > 0) return { alreadyMatched: true };

    await client.query(
      `INSERT INTO passes (source_user_id, target_user_id)
       VALUES ($1, $2)
       ON CONFLICT (source_user_id, target_user_id) DO NOTHING`,
      [sourceUserId, targetUserId]
    );
    await client.query(
      'DELETE FROM likes WHERE source_user_id = $1 AND target_user_id = $2',
      [sourceUserId, targetUserId]
    );
    if (trackDiscovery) {
      await client.query(
        `INSERT INTO discovery_actions (source_user_id, target_user_id, action, created_at)
         VALUES ($1, $2, 'pass', NOW())
         ON CONFLICT (source_user_id, target_user_id)
         DO UPDATE SET action = EXCLUDED.action, created_at = NOW()`,
        [sourceUserId, targetUserId]
      );
    }
    return { passed: true };
  });
}

async function recordLikeAndCheckMatch(sourceUserId, targetUserId, trackDiscovery = false) {
  return withTransaction(async (client) => {
    if (trackDiscovery) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`discovery:${sourceUserId}`]);
    const firstId = sourceUserId < targetUserId ? sourceUserId : targetUserId;
    const secondId = sourceUserId < targetUserId ? targetUserId : sourceUserId;

    // Mutual likes can arrive at the same instant. Serializing by the stable
    // user pair guarantees one of them observes the other and creates a match.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`${firstId}:${secondId}`]
    );

    const targetRes = await client.query(
      `SELECT status FROM users WHERE id = $1`,
      [targetUserId]
    );
    if (targetRes.rows.length === 0 || targetRes.rows[0].status !== 'active') {
      return { targetUnavailable: true };
    }

    const blockedRes = await client.query(
      `SELECT 1 FROM blocks
       WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
          OR (blocker_user_id = $2 AND blocked_user_id = $1)
       LIMIT 1`,
      [sourceUserId, targetUserId]
    );
    if (blockedRes.rows.length > 0) return { blocked: true };

    await client.query(
      `INSERT INTO likes (source_user_id, target_user_id)
       VALUES ($1, $2)
       ON CONFLICT (source_user_id, target_user_id) DO NOTHING`,
      [sourceUserId, targetUserId]
    );

    await client.query(
      'DELETE FROM passes WHERE source_user_id = $1 AND target_user_id = $2',
      [sourceUserId, targetUserId]
    );

    if (trackDiscovery) {
      await client.query(
        `INSERT INTO discovery_actions (source_user_id, target_user_id, action, created_at)
         VALUES ($1, $2, 'like', NOW())
         ON CONFLICT (source_user_id, target_user_id)
         DO UPDATE SET action = EXCLUDED.action, created_at = NOW()`,
        [sourceUserId, targetUserId]
      );
    }

    const reverseLikeRes = await client.query(
      `SELECT id FROM likes
       WHERE source_user_id = $1 AND target_user_id = $2`,
      [targetUserId, sourceUserId]
    );

    if (reverseLikeRes.rows.length === 0) {
      return {
        liked: true,
        isMatch: false,
        match: null,
      };
    }

    const userOneId = firstId;
    const userTwoId = secondId;

    const matchRes = await client.query(
      `INSERT INTO matches (user_one_id, user_two_id)
       VALUES ($1, $2)
        ON CONFLICT (user_one_id, user_two_id) DO UPDATE
        SET created_at = matches.created_at, unmatched_at = NULL
       RETURNING id, user_one_id AS "userOneId", user_two_id AS "userTwoId", created_at AS "createdAt"`,
      [userOneId, userTwoId]
    );
    const match = matchRes.rows[0];

    const convRes = await client.query(
      `INSERT INTO conversations (match_id)
       VALUES ($1)
       ON CONFLICT (match_id) DO UPDATE SET updated_at = NOW()
       RETURNING id, match_id AS "matchId", created_at AS "createdAt"`,
      [match.id]
    );
    const conversation = convRes.rows[0];

    await client.query(
      `INSERT INTO conversation_members (conversation_id, user_id)
       VALUES ($1, $2), ($1, $3)
       ON CONFLICT (conversation_id, user_id) DO NOTHING`,
      [conversation.id, userOneId, userTwoId]
    );

    return {
      liked: true,
      isMatch: true,
      match: {
        id: match.id,
        conversationId: conversation.id,
        createdAt: match.createdAt,
      },
    };
  });
}

async function checkLikeAndMatchStatus(sourceUserId, targetUserId) {
  const blockedRes = await query(
    `SELECT 1 FROM blocks
     WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
        OR (blocker_user_id = $2 AND blocked_user_id = $1)
     LIMIT 1`,
    [sourceUserId, targetUserId]
  );
  if (blockedRes.rows.length > 0) {
    return { isLiked: false, isMatch: false, matchId: null, conversationId: null };
  }
  const likeRes = await query(
    `SELECT 1 FROM likes WHERE source_user_id = $1 AND target_user_id = $2`,
    [sourceUserId, targetUserId]
  );
  const isLiked = likeRes.rows.length > 0;

  const userOneId = sourceUserId < targetUserId ? sourceUserId : targetUserId;
  const userTwoId = sourceUserId < targetUserId ? targetUserId : sourceUserId;

  const matchRes = await query(
        `SELECT m.id AS "matchId", c.id AS "conversationId",
          m.unmatched_at AS "unmatchedAt"
    FROM matches m
     LEFT JOIN conversations c ON c.match_id = m.id
    WHERE m.user_one_id = $1 AND m.user_two_id = $2`,
    [userOneId, userTwoId]
  );

  const isMatch = matchRes.rows.length > 0 && matchRes.rows[0].unmatchedAt == null;
  const conversationId = isMatch ? matchRes.rows[0].conversationId : null;
  const matchId = isMatch ? matchRes.rows[0].matchId : null;

  return {
    isLiked,
    isMatch,
    matchId,
    conversationId,
  };
}

async function unlikeUser(sourceUserId, targetUserId) {
  return withTransaction(async (client) => {
    const userOneId = sourceUserId < targetUserId ? sourceUserId : targetUserId;
    const userTwoId = sourceUserId < targetUserId ? targetUserId : sourceUserId;
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`${userOneId}:${userTwoId}`]
    );
    const deleteLikeRes = await client.query(
      `DELETE FROM likes WHERE source_user_id = $1 AND target_user_id = $2`,
      [sourceUserId, targetUserId]
    );
    const unmatchRes = await client.query(
      `UPDATE matches
       SET unmatched_at = NOW()
       WHERE user_one_id = $1 AND user_two_id = $2 AND unmatched_at IS NULL`,
      [userOneId, userTwoId]
    );
    return {
      unliked: deleteLikeRes.rowCount > 0,
      unmatched: unmatchRes.rowCount > 0,
    };
  });
}


async function undoLatestDiscoveryAction(sourceUserId) {
  return withTransaction(async (client) => {
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`discovery:${sourceUserId}`]
    );

    const result = await client.query(
      `SELECT target_user_id AS "targetUserId", action, created_at AS "createdAt"
       FROM discovery_actions
       WHERE source_user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [sourceUserId]
    );

    if (!result.rows.length) return { undone: false, reason: 'NO_ACTION' };

    const action = result.rows[0];
    const age = await client.query(
      `SELECT NOW() - $1::timestamptz <= INTERVAL '30 seconds' AS valid`,
      [action.createdAt]
    );

    if (!age.rows[0].valid) return { undone: false, reason: 'EXPIRED' };

    const targetUserId = action.targetUserId;
    const firstId = sourceUserId < targetUserId ? sourceUserId : targetUserId;
    const secondId = sourceUserId < targetUserId ? targetUserId : sourceUserId;

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`${firstId}:${secondId}`]
    );

    if (action.action === 'like') {
      // Reverse a match created by this Like, but preserve its conversation.
      const unmatch = await client.query(
        `UPDATE matches
         SET unmatched_at = NOW()
         WHERE user_one_id = $1 AND user_two_id = $2
           AND unmatched_at IS NULL`,
        [firstId, secondId]
      );

      await client.query(
        `DELETE FROM likes WHERE source_user_id = $1 AND target_user_id = $2`,
        [sourceUserId, targetUserId]
      );
    } else {
      await client.query(
        `DELETE FROM passes WHERE source_user_id = $1 AND target_user_id = $2`,
        [sourceUserId, targetUserId]
      );
    }

    await client.query(
      `DELETE FROM discovery_actions WHERE source_user_id = $1 AND target_user_id = $2`,
      [sourceUserId, targetUserId]
    );

    return { undone: true, action: action.action, targetUserId };
  });
}
module.exports = {
  insertPass,
  recordLikeAndCheckMatch,
  checkLikeAndMatchStatus,
  unlikeUser,
  undoLatestDiscoveryAction,
};






