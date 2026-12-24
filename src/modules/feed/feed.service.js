const feedRepo = require('./feed.repository');
const { BadRequestError } = require('../../shared/errors');
const { assertNoRestriction } = require('../../middleware/restrictions');
const { cacheWrap, cacheDel, cacheDelPattern, keys } = require('../../infrastructure/redis/cache');

const FEED_POSTING_DISABLED = 'FEED_POSTING_DISABLED';

// ── TTLs ──────────────────────────────────────────────────────────────────
// Feed is shared social content — 60 s is safe. A new post/like busts it.
const TTL_FEED = 60;

// ── Invalidation ──────────────────────────────────────────────────────────
// The feed is global (any user can see any post) so when anything changes we
// bust every user's cached feed. We use a key pattern rather than tracking
// individual user keys.
async function _invalidateFeed(userId) {
  await cacheDelPattern("feed:*");
}

// ── Public service methods ────────────────────────────────────────────────

async function getFeed(userId, limit = 15, page = 1) {
  return cacheWrap(
    keys.feed(userId, limit, page),
    TTL_FEED,
    async () => {
      const posts = await feedRepo.getFeedPosts(userId, limit, page);

      return {
        items: posts,
        page,
        limit,
        hasMore: posts.length === limit,
      };
    },
  );
}

async function createPoll(userId, data = {}) {
  await assertNoRestriction(userId, FEED_POSTING_DISABLED);

  const question = typeof data.question === "string" ? data.question.trim() : "";
  const options = Array.isArray(data.options)
    ? data.options.map((option) => typeof option === "string" ? option.trim() : "")
    : [];

  if (!question || question.length > 300) {
    throw new BadRequestError("Poll question is required and must be 300 characters or fewer");
  }
  if (options.length < 2 || options.length > 4) {
    throw new BadRequestError("A poll must have between 2 and 4 options");
  }
  if (options.some((option) => !option || option.length > 100)) {
    throw new BadRequestError("Each poll option must be 1–100 characters");
  }

  const normalized = options.map((option) => option.toLocaleLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    throw new BadRequestError("Poll options must be unique");
  }

  const post = await feedRepo.createPoll(userId, { question, options });
  await _invalidateFeed(userId);
  return post;
}

async function getPollOptionVoters(userId, postId, optionId) {
  return feedRepo.getPollOptionVoters(userId, postId, optionId);
}

async function voteOnPoll(userId, postId, optionId) {
  await assertNoRestriction(userId, FEED_POSTING_DISABLED);

  if (typeof optionId !== "string" || !optionId.trim()) {
    throw new BadRequestError("A poll option is required");
  }

  const result = await feedRepo.voteOnPoll(userId, postId, optionId);
  // Poll totals are viewer-specific and change for every viewer after a vote.
  await cacheDelPattern("feed:*");
  return result;
}

async function createPost(userId, data) {
  await assertNoRestriction(userId, FEED_POSTING_DISABLED);
  if (!data.content && (!data.photos || data.photos.length === 0)) {
    throw new BadRequestError('Post must have content or photos');
  }
  const post = await feedRepo.createPost(userId, data);
  await _invalidateFeed(userId);
  return post;
}

async function updatePost(userId, postId, data) {
  await assertNoRestriction(userId, FEED_POSTING_DISABLED);
  if (!data.content && (!data.photos || data.photos.length === 0)) {
    throw new BadRequestError('Post must have content or photos');
  }
  const post = await feedRepo.updatePost(userId, postId, data);
  await _invalidateFeed(userId);
  return post;
}

async function deletePost(userId, postId) {
  const result = await feedRepo.deletePost(userId, postId);
  await _invalidateFeed(userId);
  return result;
}

async function reportPost(userId, postId, reason) {
  return feedRepo.reportPost(userId, postId, reason);
}

async function toggleLike(userId, postId) {
  const result = await feedRepo.togglePostLike(userId, postId);
  // Likes change the likesCount visible to everyone — bust the liker's feed.
  await cacheDel(keys.feed(userId, 20), keys.feed(userId, 50));
  return result;
}

async function getComments(postId, userId) {
  return feedRepo.getPostComments(postId, userId);
}

async function addComment(userId, postId, commentText, parentCommentId = null) {
  await assertNoRestriction(userId, FEED_POSTING_DISABLED);
  if (!commentText || commentText.trim().length === 0) {
    throw new BadRequestError('Comment cannot be empty');
  }
  return feedRepo.addPostComment(userId, postId, commentText.trim(), parentCommentId);
}

async function deleteComment(userId, postId, commentId) {
  return feedRepo.deletePostComment(userId, postId, commentId);
}

module.exports = {
  getFeed,
  createPost,
  createPoll,
  voteOnPoll,
  getPollOptionVoters,
  updatePost,
  deletePost,
  reportPost,
  toggleLike,
  getComments,
  addComment,
  deleteComment,
};
