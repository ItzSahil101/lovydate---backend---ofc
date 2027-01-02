const {
  query,
  withTransaction,
} = require("../../infrastructure/database/pool");
const {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
} = require("../../shared/errors");
const notificationService = require("../notifications/notifications.service");

async function getPollData(postIds, userId) {
  if (!Array.isArray(postIds) || postIds.length === 0) return {};

  const result = await query(
    `SELECT
       fp.post_id AS "pollId",
       o.id AS "optionId",
       o.option_text AS "text",
       o.display_order AS "displayOrder",
       COUNT(v.user_id)::int AS "voteCount",
       EXISTS (
         SELECT 1 FROM feed_poll_votes viewer_vote
         WHERE viewer_vote.poll_id = fp.post_id
           AND viewer_vote.user_id = $2
       ) AS "hasVoted",
       (p.user_id = $2) AS "isOwner",
       (
         SELECT viewer_vote.option_id
         FROM feed_poll_votes viewer_vote
         WHERE viewer_vote.poll_id = fp.post_id
           AND viewer_vote.user_id = $2
         LIMIT 1
       ) AS "selectedOptionId"
     FROM feed_polls fp
     JOIN posts p ON p.id = fp.post_id
     JOIN feed_poll_options o ON o.poll_id = fp.post_id
     LEFT JOIN feed_poll_votes v
       ON v.poll_id = fp.post_id AND v.option_id = o.id
     WHERE fp.post_id = ANY($1::uuid[])
     GROUP BY fp.post_id, p.user_id, o.id, o.option_text, o.display_order
     ORDER BY fp.post_id, o.display_order`,
    [postIds, userId],
  );

  const polls = {};

  for (const row of result.rows) {
    if (!polls[row.pollId]) {
      polls[row.pollId] = {
        hasVoted: row.hasVoted,
        canViewResults: row.hasVoted || row.isOwner,
        selectedOptionId: row.selectedOptionId,
        totalVotes: 0,
        options: [],
      };
    }

    polls[row.pollId].totalVotes += row.voteCount;
    polls[row.pollId].options.push({
      id: row.optionId,
      text: row.text,
      voteCount: row.voteCount,
    });
  }

  for (const poll of Object.values(polls)) {
    if (poll.canViewResults) {
      poll.options = poll.options.map((option) => ({
        ...option,
        percentage: poll.totalVotes === 0
          ? 0
          : Math.round((option.voteCount / poll.totalVotes) * 1000) / 10,
      }));
    } else {
      // Do not expose counts, percentages, or totals before this viewer votes.
      poll.options = poll.options.map(({ id, text }) => ({ id, text }));
      delete poll.totalVotes;
      delete poll.selectedOptionId;
    }
  }

  return polls;
}

async function getFeedPosts(userId, limit = 15, page = 1) {
  const offset = (page - 1) * limit;
  // Determine viewer's preferred gender for feed prioritization
  const preferredGenders = [];
  try {
    const userPrefRes = await query(
      `SELECT p.gender, up.interested_in AS "interestedIn"
       FROM profiles p
       LEFT JOIN user_preferences up ON up.user_id = p.user_id
       WHERE p.user_id = $1`,
      [userId],
    );
    if (userPrefRes.rows.length > 0) {
      const { gender, interestedIn } = userPrefRes.rows[0];
      const normGender = (gender || "").toLowerCase();

      // If user has an exclusive single-gender preference (e.g. ['Women'] or ['Men'])
      if (
        interestedIn &&
        Array.isArray(interestedIn) &&
        interestedIn.length === 1 &&
        !interestedIn.includes("Everyone")
      ) {
        const pref = interestedIn[0];
        if (pref === "Men" || pref === "Man")
          preferredGenders.push("Man", "Men");
        else if (pref === "Women" || pref === "Woman")
          preferredGenders.push("Woman", "Women");
        else preferredGenders.push(pref);
      } else {
        // Standard rule: Man sees Women first, Woman sees Men first
        if (normGender.includes("man") && !normGender.includes("wo")) {
          preferredGenders.push("Woman", "Women");
        } else if (
          normGender.includes("woman") ||
          normGender.includes("women")
        ) {
          preferredGenders.push("Man", "Men");
        }
      }
    }
  } catch (_) {}

  const sql = `
    SELECT
      p.id,
      p.user_id AS "userId",
      p.content,
      p.location_name AS "locationName",
      COALESCE(p.is_pinned, FALSE) AS "isPinned",
      p.pinned_at AS "pinnedAt",
      p.created_at AS "createdAt",
      p.updated_at AS "updatedAt",
      COALESCE(p.is_edited, FALSE) AS "isEdited",
      prof.display_name AS "authorName",
      NULLIF(BTRIM(ul.city), '') AS "authorCity",
      prof.gender AS "authorGender",
      (u.email_verified_at IS NOT NULL) AS "isVerified",
      (
        SELECT url FROM profile_photos
        WHERE user_id = p.user_id
        ORDER BY display_order ASC LIMIT 1
      ) AS "authorAvatar",
      (
        SELECT COUNT(*)::int FROM post_likes WHERE post_id = p.id
      ) AS "likesCount",
      (
        SELECT COUNT(*)::int FROM post_comments
        WHERE post_id = p.id
          AND COALESCE(moderation_status, 'approved') != 'removed'
      ) AS "commentsCount",
      EXISTS (
        SELECT 1 FROM post_likes WHERE post_id = p.id AND user_id = $1
      ) AS "isLiked"
    FROM posts p
    JOIN profiles prof ON prof.user_id = p.user_id
    LEFT JOIN user_locations ul ON ul.user_id = prof.user_id
    JOIN users u ON u.id = p.user_id
    WHERE COALESCE(p.moderation_status, 'approved') != 'removed'
      AND u.status = 'active'
      AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = p.user_id)
         OR (b.blocker_user_id = p.user_id AND b.blocked_user_id = $1)
    )

ORDER BY
  COALESCE(p.is_pinned, FALSE) DESC,
  p.pinned_at DESC NULLS LAST,
  p.created_at DESC,
  p.id DESC
LIMIT $2
OFFSET $3

  `;

  let res;
  try {
    res = await query(sql, [userId, limit, offset]);
  } catch (err) {
    if (err.message && err.message.includes("is_edited")) {
      await query(
        `ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE;`,
      ).catch(() => {});
      res = await query(sql, [userId, limit, offset]);
    } else {
      throw err;
    }
  }
  const posts = res.rows;

  if (posts.length === 0) return [];

  const postIds = posts.map((p) => p.id);
  const photosRes = await query(
    `SELECT post_id AS "postId", url, display_order AS "displayOrder"
     FROM post_photos
     WHERE post_id = ANY($1::uuid[])
     ORDER BY display_order ASC`,
    [postIds],
  );

  const photosMap = {};
  photosRes.rows.forEach((ph) => {
    if (!photosMap[ph.postId]) photosMap[ph.postId] = [];
    photosMap[ph.postId].push(ph.url);
  });

  const pollMap = await getPollData(postIds, userId);

  return posts.map((post) => ({
    ...post,
    photos: photosMap[post.id] || [],
    ...(pollMap[post.id] ? { poll: pollMap[post.id] } : {}),
  }));
}

async function createPoll(userId, { question, options }) {
  const post = await withTransaction(async (client) => {
    const postRes = await client.query(
      `INSERT INTO posts
         (user_id, content, location_name, is_edited, created_at, updated_at)
       VALUES ($1, $2, NULL, FALSE, NOW(), NOW())
       RETURNING id, user_id AS "userId", content,
                 created_at AS "createdAt", updated_at AS "updatedAt"`,
      [userId, question],
    );

    const inserted = postRes.rows[0];

    await client.query(
      `INSERT INTO feed_polls (post_id) VALUES ($1)`,
      [inserted.id],
    );

    const insertedOptions = [];
    for (let i = 0; i < options.length; i++) {
      const optionRes = await client.query(
        `INSERT INTO feed_poll_options (poll_id, option_text, display_order)
         VALUES ($1, $2, $3)
         RETURNING id, option_text AS text, display_order AS "displayOrder"`,
        [inserted.id, options[i], i],
      );
      insertedOptions.push(optionRes.rows[0]);
    }

    const userProf = await client.query(
      `SELECT
         prof.display_name AS "authorName",
         NULLIF(BTRIM(ul.city), '') AS "authorCity"
       FROM profiles prof
       LEFT JOIN user_locations ul ON ul.user_id = prof.user_id
       WHERE prof.user_id = $1`,
      [userId],
    );

    const userPhoto = await client.query(
      `SELECT url FROM profile_photos
       WHERE user_id = $1
       ORDER BY display_order ASC
       LIMIT 1`,
      [userId],
    );
    return {
      ...inserted,
      authorName: userProf.rows[0]?.authorName || "Me",
      authorCity: userProf.rows[0]?.authorCity || null,
      authorAvatar: userPhoto.rows[0]?.url || "",
      isVerified: true,
      photos: [],
      likesCount: 0,
      commentsCount: 0,
      isLiked: false,
      poll: {
        hasVoted: false,
        options: insertedOptions.map((option) => ({
          id: option.id,
          text: option.text,
        })),
      },
    };
  });

  return post;
}


async function getPollOptionVoters(userId, postId, optionId) {
  const ownerCheck = await query(
    `SELECT p.user_id AS "ownerId"
     FROM feed_polls fp
     JOIN posts p ON p.id = fp.post_id
     JOIN feed_poll_options o ON o.poll_id = fp.post_id AND o.id = $2
     WHERE fp.post_id = $1`,
    [postId, optionId],
  );

  if (ownerCheck.rows.length === 0) {
    throw new NotFoundError("Poll option not found");
  }
  if (ownerCheck.rows[0].ownerId !== userId) {
    throw new ForbiddenError("Only the poll creator can view voters");
  }

  const result = await query(
    `SELECT
       v.user_id AS "userId",
       prof.display_name AS "displayName",
       COALESCE(photo.url, '') AS "avatarUrl",
       v.created_at AS "votedAt"
     FROM feed_poll_votes v
     JOIN profiles prof ON prof.user_id = v.user_id
     LEFT JOIN LATERAL (
       SELECT url FROM profile_photos
       WHERE user_id = v.user_id
       ORDER BY is_primary DESC, display_order ASC, created_at ASC
       LIMIT 1
     ) photo ON TRUE
     WHERE v.poll_id = $1 AND v.option_id = $2
     ORDER BY v.created_at ASC
     LIMIT 100`,
    [postId, optionId],
  );

  return { postId, optionId, voters: result.rows, total: result.rows.length };
}

async function voteOnPoll(userId, postId, optionId) {
  await assertCanInteractWithPost(userId, postId);

  const pollCheck = await query(
    `SELECT 1 FROM feed_polls WHERE post_id = $1`,
    [postId],
  );

  if (pollCheck.rows.length === 0) {
    throw new NotFoundError("Poll not found");
  }

  try {
    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO feed_poll_votes (poll_id, user_id, option_id)
         VALUES ($1, $2, $3)`,
        [postId, userId, optionId],
      );
    });
  } catch (err) {
    if (err.code === "23505") {
      throw new ConflictError("You have already voted in this poll", "POLL_ALREADY_VOTED");
    }
    if (err.code === "23503") {
      throw new BadRequestError("Invalid poll option", "INVALID_POLL_OPTION");
    }
    throw err;
  }

  const pollMap = await getPollData([postId], userId);
  return {
    postId,
    poll: pollMap[postId],
  };
}

async function createPost(
  userId,
  { content, locationName = null, photos = [] },
) {
  const post = await withTransaction(async (client) => {
    const postRes = await client.query(
      `INSERT INTO posts (user_id, content, location_name, is_edited, created_at, updated_at)
       VALUES ($1, $2, $3, FALSE, NOW(), NOW())
       RETURNING id, user_id AS "userId", content, location_name AS "locationName", is_edited AS "isEdited", created_at AS "createdAt"`,
      [userId, content, locationName],
    );

    const inserted = postRes.rows[0];

    if (Array.isArray(photos) && photos.length > 0) {
      for (let i = 0; i < photos.length; i++) {
        await client.query(
          `INSERT INTO post_photos (post_id, url, display_order, created_at)
           VALUES ($1, $2, $3, NOW())`,
          [inserted.id, photos[i], i],
        );
      }
    }

    const userProf = await client.query(
      `SELECT
         prof.display_name AS "authorName",
         NULLIF(BTRIM(ul.city), '') AS "authorCity"
       FROM profiles prof
       LEFT JOIN user_locations ul ON ul.user_id = prof.user_id
       WHERE prof.user_id = $1`,
      [userId],
    );
    const userPhoto = await client.query(
      `SELECT url FROM profile_photos WHERE user_id = $1 ORDER BY display_order ASC LIMIT 1`,
      [userId],
    );

    return {
      ...inserted,
      authorName: userProf.rows[0]?.authorName || "Me",
      authorAvatar: userPhoto.rows[0]?.url || "",
      isVerified: true,
      photos,
      likesCount: 0,
      commentsCount: 0,
      isLiked: false,
    };
  });

  // Notify any mentioned users asynchronously
  if (content) {
    notificationService
      .notifyMentions({
        senderId: userId,
        text: content,
        entityId: post.id,
        type: "mention",
      })
      .catch(() => {});
  }

  return post;
}

async function updatePost(
  userId,
  postId,
  { content, locationName = null, photos = null },
) {
  const check = await query(
    `SELECT user_id, content FROM posts WHERE id = $1`,
    [postId],
  );
  if (check.rows.length === 0) {
    throw new NotFoundError("Post not found");
  }
  if (check.rows[0].user_id !== userId) {
    throw new UnauthorizedError("You can only edit your own posts");
  }

  const pollCheck = await query(
    `SELECT 1 FROM feed_polls WHERE post_id = $1`,
    [postId],
  );
  if (pollCheck.rows.length > 0) {
    throw new BadRequestError("Polls cannot be edited");
  }

  const updated = await withTransaction(async (client) => {
    const postRes = await client.query(
      `UPDATE posts
       SET content = $1, location_name = $2, is_edited = TRUE, updated_at = NOW()
       WHERE id = $3
       RETURNING id, user_id AS "userId", content, location_name AS "locationName", is_edited AS "isEdited", created_at AS "createdAt", updated_at AS "updatedAt"`,
      [content, locationName, postId],
    );

    const row = postRes.rows[0];

    if (Array.isArray(photos)) {
      await client.query(`DELETE FROM post_photos WHERE post_id = $1`, [
        postId,
      ]);
      for (let i = 0; i < photos.length; i++) {
        await client.query(
          `INSERT INTO post_photos (post_id, url, display_order, created_at)
           VALUES ($1, $2, $3, NOW())`,
          [postId, photos[i], i],
        );
      }
    }

    const currentPhotos = await client.query(
      `SELECT url FROM post_photos WHERE post_id = $1 ORDER BY display_order ASC`,
      [postId],
    );

    const userProf = await client.query(
      `SELECT
         prof.display_name AS "authorName",
         NULLIF(BTRIM(ul.city), '') AS "authorCity"
       FROM profiles prof
       LEFT JOIN user_locations ul ON ul.user_id = prof.user_id
       WHERE prof.user_id = $1`,
      [userId],
    );
    const userPhoto = await client.query(
      `SELECT url FROM profile_photos WHERE user_id = $1 ORDER BY display_order ASC LIMIT 1`,
      [userId],
    );
    const counts = await client.query(
      `SELECT
         (SELECT COUNT(*)::int FROM post_likes WHERE post_id = $1) AS "likesCount",
         (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1) AS "commentsCount",
         EXISTS (SELECT 1 FROM post_likes WHERE post_id = $1 AND user_id = $2) AS "isLiked"`,
      [postId, userId],
    );

    return {
      ...row,
      authorName: userProf.rows[0]?.authorName || "Me",
      authorAvatar: userPhoto.rows[0]?.url || "",
      isVerified: true,
      photos: currentPhotos.rows.map((p) => p.url),
      likesCount: counts.rows[0]?.likesCount || 0,
      commentsCount: counts.rows[0]?.commentsCount || 0,
      isLiked: counts.rows[0]?.isLiked || false,
    };
  });

  // Notify any newly mentioned users
  if (content) {
    notificationService
      .notifyMentions({
        senderId: userId,
        text: content,
        entityId: postId,
        type: "mention",
      })
      .catch(() => {});
  }

  return updated;
}

async function deletePost(userId, postId) {
  const check = await query(`SELECT user_id FROM posts WHERE id = $1`, [
    postId,
  ]);
  if (check.rows.length === 0) {
    throw new NotFoundError("Post not found");
  }
  if (check.rows[0].user_id !== userId) {
    throw new UnauthorizedError("You can only delete your own posts");
  }
  await query(`DELETE FROM posts WHERE id = $1`, [postId]);
  return true;
}

async function reportPost(userId, postId, reason = "Inappropriate content") {
  await query(
    `INSERT INTO reports (
       reporter_user_id, reported_user_id, reason, category, target_type, target_id
     )
     SELECT $1, p.user_id, $3, 'Inappropriate Content', 'post', p.id::text
     FROM posts p
     WHERE p.id = $2`,
    [userId, postId, reason],
  );
  return { reported: true };
}

async function assertCanInteractWithPost(userId, postId) {
  const res = await query(
    `SELECT p.user_id AS "authorId"
     FROM posts p
     JOIN users u ON u.id = p.user_id
     WHERE p.id = $2
       AND COALESCE(p.moderation_status, 'approved') != 'removed'
       AND u.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = p.user_id)
            OR (b.blocked_user_id = $1 AND b.blocker_user_id = p.user_id)
       )`,
    [userId, postId],
  );
  if (res.rows.length === 0) {
    throw new ForbiddenError(
      "You cannot interact with this post",
      "USER_INTERACTION_BLOCKED",
    );
  }
  return res.rows[0].authorId;
}

async function togglePostLike(userId, postId) {
  const authorId = await assertCanInteractWithPost(userId, postId);

  const result = await withTransaction(async (client) => {
    // Serialize concurrent like/unlike requests for this user and post.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
      [String(userId), String(postId)],
    );

    const existing = await client.query(
      `SELECT 1 FROM post_likes WHERE user_id = $1 AND post_id = $2`,
      [userId, postId],
    );

    if (existing.rows.length > 0) {
      await client.query(
        `DELETE FROM post_likes WHERE user_id = $1 AND post_id = $2`,
        [userId, postId],
      );

      return { liked: false, coinAwarded: false };
    }

    await client.query(
      `INSERT INTO post_likes (user_id, post_id, created_at)
       VALUES ($1, $2, NOW())`,
      [userId, postId],
    );

    let coinAwarded = false;

    // Only the first like of another user's post earns a coin.
    if (authorId !== userId) {
      await client.query(
        `INSERT INTO lovy_coin_wallets (user_id)
         VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [userId],
      );

      const ledger = await client.query(
        `INSERT INTO lovy_coin_transactions
           (user_id, amount, source, reference_id, description)
         VALUES ($1, 1, 'feed_like', $2, 'Liked a Feed post')
         ON CONFLICT (user_id, source, reference_id) DO NOTHING
         RETURNING id`,
        [userId, String(postId)],
      );

      if (ledger.rowCount > 0) {
        await client.query(
          `UPDATE lovy_coin_wallets
           SET balance = balance + 1,
               total_earned = total_earned + 1,
               updated_at = NOW()
           WHERE user_id = $1`,
          [userId],
        );

        coinAwarded = true;
      }
    }

    return { liked: true, coinAwarded };
  });

  // Keep the existing notification behavior, outside the DB transaction.
  if (result.liked && authorId !== userId) {
    const senderProf = await query(
      `SELECT display_name AS "senderName"
       FROM profiles WHERE user_id = $1`,
      [userId],
    );
    const senderName = senderProf.rows[0]?.senderName || "Someone";

    notificationService
      .createNotification({
        recipientId: authorId,
        senderId: userId,
        type: "like",
        entityId: postId,
        message: `${senderName} liked your post`,
      })
      .catch(() => {});
  }

  return result;
}
async function getPostComments(postId, userId) {
  await assertCanInteractWithPost(userId, postId);
  const res = await query(
    `SELECT
       c.id,
       c.user_id AS "userId",
       c.comment_text AS "commentText",
       c.parent_comment_id AS "parentCommentId",
       c.reply_to_user_id AS "replyToUserId",
       c.created_at AS "createdAt",
       prof.display_name AS "authorName",
       (
         SELECT display_name FROM profiles
         WHERE user_id = (SELECT user_id FROM post_comments WHERE id = c.parent_comment_id)
       ) AS "replyToUserName",
       (
         SELECT url FROM profile_photos
         WHERE user_id = c.user_id
         ORDER BY display_order ASC LIMIT 1
       ) AS "authorAvatar"
     FROM post_comments c
     JOIN profiles prof ON prof.user_id = c.user_id
     WHERE c.post_id = $1
       AND COALESCE(c.moderation_status, 'approved') != 'removed'
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_user_id = $2 AND b.blocked_user_id = c.user_id)
            OR (b.blocked_user_id = $2 AND b.blocker_user_id = c.user_id)
       )
     ORDER BY c.created_at ASC`,
    [postId, userId],
  );
  return res.rows;
}

async function addPostComment(
  userId,
  postId,
  commentText,
  parentCommentId = null,
) {
  await assertCanInteractWithPost(userId, postId);
  const postSettings = await query(
    `SELECT COALESCE(is_comments_disabled, FALSE) AS "commentsDisabled"
     FROM posts WHERE id = $1`,
    [postId],
  );
  if (postSettings.rows[0]?.commentsDisabled) {
    throw new ForbiddenError(
      "Comments are disabled for this post",
      "COMMENTS_DISABLED",
    );
  }
  let replyToUserId = null;
  if (parentCommentId) {
    const parentCheck = await query(
      `SELECT user_id FROM post_comments WHERE id = $1`,
      [parentCommentId],
    );
    if (parentCheck.rows.length > 0) {
      replyToUserId = parentCheck.rows[0].user_id;
    }
  }

  const res = await query(
    `INSERT INTO post_comments (user_id, post_id, comment_text, parent_comment_id, reply_to_user_id, created_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     RETURNING id, user_id AS "userId", comment_text AS "commentText", parent_comment_id AS "parentCommentId", reply_to_user_id AS "replyToUserId", created_at AS "createdAt"`,
    [userId, postId, commentText, parentCommentId || null, replyToUserId],
  );
  const comment = res.rows[0];
  const userProf = await query(
    `SELECT prof.display_name AS "authorName",
       (SELECT url FROM profile_photos WHERE user_id = $1 ORDER BY display_order ASC LIMIT 1) AS "authorAvatar"
     FROM profiles prof WHERE prof.user_id = $1`,
    [userId],
  );

  const senderName = userProf.rows[0]?.authorName || "Someone";
  const snippet =
    commentText.length > 40
      ? `${commentText.substring(0, 37)}...`
      : commentText;

  // If this is a reply to another comment, notify the parent comment author
  if (replyToUserId && replyToUserId !== userId) {
    notificationService
      .createNotification({
        recipientId: replyToUserId,
        senderId: userId,
        type: "comment",
        entityId: postId,
        message: `${senderName} replied to your comment: "${snippet}"`,
      })
      .catch(() => {});
  }

  // Also notify post author (if not the sender and not the parent comment author already notified)
  const postRes = await query(`SELECT user_id FROM posts WHERE id = $1`, [
    postId,
  ]);
  if (postRes.rows.length > 0) {
    const authorId = postRes.rows[0].user_id;
    if (authorId !== userId && authorId !== replyToUserId) {
      notificationService
        .createNotification({
          recipientId: authorId,
          senderId: userId,
          type: "comment",
          entityId: postId,
          message: `${senderName} commented: "${snippet}"`,
        })
        .catch(() => {});
    }
  }

  // Also notify mentions in comment
  notificationService
    .notifyMentions({
      senderId: userId,
      text: commentText,
      entityId: postId,
      type: "mention",
    })
    .catch(() => {});

  let replyToUserName = null;
  if (replyToUserId) {
    const targetProf = await query(
      `SELECT display_name FROM profiles WHERE user_id = $1`,
      [replyToUserId],
    );
    replyToUserName = targetProf.rows[0]?.display_name || null;
  }

  return {
    ...comment,
    authorName: userProf.rows[0]?.authorName || "Me",
    authorAvatar: userProf.rows[0]?.authorAvatar || "",
    replyToUserName,
  };
}

async function deletePostComment(userId, postId, commentId) {
  const commentCheck = await query(
    `SELECT c.user_id, p.user_id AS "postAuthorId"
     FROM post_comments c
     JOIN posts p ON p.id = c.post_id
     WHERE c.id = $1 AND c.post_id = $2`,
    [commentId, postId],
  );
  if (commentCheck.rows.length === 0) {
    throw new NotFoundError("Comment not found");
  }
  const { user_id: commentAuthorId, postAuthorId } = commentCheck.rows[0];
  if (commentAuthorId !== userId && postAuthorId !== userId) {
    throw new UnauthorizedError(
      "You can only delete your own comments or comments on your posts",
    );
  }
  await query(`DELETE FROM post_comments WHERE id = $1`, [commentId]);
  return true;
}

module.exports = {
  getFeedPosts,
  createPost,
  createPoll,
  voteOnPoll,
  getPollOptionVoters,
  updatePost,
  deletePost,
  reportPost,
  togglePostLike,
  getPostComments,
  addPostComment,
  deletePostComment,
};


