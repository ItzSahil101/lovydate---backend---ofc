const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const calls = {
  created: [],
  votes: [],
  invalidations: [],
};

const stub = (relativePath, exports) => {
  const id = require.resolve(path.join(__dirname, relativePath));
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
  };
};

stub("../src/modules/feed/feed.repository", {
  createPoll: async (userId, data) => {
    calls.created.push({ userId, data });
    return { id: "poll-1", ...data };
  },
  voteOnPoll: async (userId, postId, optionId) => {
    calls.votes.push({ userId, postId, optionId });
    return { postId, poll: { hasVoted: true } };
  },
});

class BadRequestError extends Error {
  constructor(message) {
    super(message);
    this.code = "BAD_REQUEST";
  }
}

stub("../src/shared/errors", { BadRequestError });
stub("../src/middleware/restrictions", {
  assertNoRestriction: async () => {},
});
stub("../src/infrastructure/redis/cache", {
  cacheWrap: async (_key, _ttl, callback) => callback(),
  cacheDel: async () => {},
  cacheDelPattern: async (pattern) => {
    calls.invalidations.push(pattern);
  },
  keys: { feed: () => "feed:test" },
});

const service = require("../src/modules/feed/feed.service");

beforeEach(() => {
  calls.created.length = 0;
  calls.votes.length = 0;
  calls.invalidations.length = 0;
});

test("creates a poll with trimmed question and options", async () => {
  const result = await service.createPoll("user-1", {
    question: "  Best feature?  ",
    options: ["  Stories ", " World Chat "],
  });

  assert.equal(result.question, "Best feature?");
  assert.deepEqual(calls.created[0].data, {
    question: "Best feature?",
    options: ["Stories", "World Chat"],
  });
  assert.deepEqual(calls.invalidations, ["feed:*"]);
});

test("rejects polls with fewer than two options", async () => {
  await assert.rejects(
    service.createPoll("user-1", {
      question: "Question?",
      options: ["Only one"],
    }),
    BadRequestError,
  );
  assert.equal(calls.created.length, 0);
});

test("rejects polls with more than four options", async () => {
  await assert.rejects(
    service.createPoll("user-1", {
      question: "Question?",
      options: ["A", "B", "C", "D", "E"],
    }),
    BadRequestError,
  );
});

test("rejects duplicate options ignoring case", async () => {
  await assert.rejects(
    service.createPoll("user-1", {
      question: "Question?",
      options: ["Yes", " yes "],
    }),
    BadRequestError,
  );
});

test("rejects empty or oversized poll questions", async () => {
  await assert.rejects(
    service.createPoll("user-1", {
      question: "   ",
      options: ["A", "B"],
    }),
    BadRequestError,
  );

  await assert.rejects(
    service.createPoll("user-1", {
      question: "Q".repeat(301),
      options: ["A", "B"],
    }),
    BadRequestError,
  );
});

test("votes and invalidates all feed caches", async () => {
  const result = await service.voteOnPoll("user-2", "poll-1", "option-2");

  assert.deepEqual(calls.votes, [{
    userId: "user-2",
    postId: "poll-1",
    optionId: "option-2",
  }]);
  assert.deepEqual(calls.invalidations, ["feed:*"]);
  assert.equal(result.poll.hasVoted, true);
});

test("rejects a missing vote option", async () => {
  await assert.rejects(
    service.voteOnPoll("user-2", "poll-1", ""),
    BadRequestError,
  );
  assert.equal(calls.votes.length, 0);
});