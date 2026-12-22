const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const state = {
  eligibility: { status: "active", age: 25 },
  member: { anonymousId: "World-test12345", ageGroup: "adult" },
  messages: [],
  blocked: false,
  createdMessage: null,
};

const worldRepo = {
  getUserEligibility: async () => state.eligibility,
  ensureMember: async () => state.member,
  getActiveWorldRestriction: async () => null,
  getWorldChatSettings: async () => ({ enabled: true, slowModeSeconds: 0 }),
  getOrCreateViewerAliases: async () => new Map(),
  getRecentSystemMessages: async () => [],
  getOrCreateViewerAlias: async (viewerId, memberId) => "a1b2c3",
  getRecentMessages: async () => state.messages,
  createMessage: async (userId, content) => {
    state.createdMessage = { userId, content };
    return { id: "message-1", content };
  },
};

const profileRepo = {
  areUsersBlocked: async () => state.blocked,
};

function stub(relativePath, exports) {
  const id = require.resolve(relativePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub("../src/modules/world/world.repository", worldRepo);
stub("../src/modules/profiles/profile.repository", profileRepo);
stub("../src/modules/world/world.consent.repository", { hasConsent: async () => false, getRelationshipStatus: async () => null, getRelationshipStatuses: async () => new Map() });

const service = require("../src/modules/world/world.service");

beforeEach(() => {
  state.eligibility = { status: "active", age: 25 };
  state.member = { anonymousId: "World-test12345", ageGroup: "adult" };
  state.messages = [];
  state.blocked = false;
  state.createdMessage = null;
});

test("World join returns an anonymous ID without exposing identity", async () => {
  const result = await service.joinWorld("user-1");
  assert.equal(result.anonymousId, state.member.anonymousId);
  assert.equal(result.ageGroup, "adult");
  assert.equal("userId" in result, false);
});

test("World rejects users below 18", async () => {
  state.eligibility.age = 17;
  await assert.rejects(service.joinWorld("user-1"), /18 and above/);
});

test("World rejects inactive accounts", async () => {
  state.eligibility.status = "suspended";
  await assert.rejects(service.joinWorld("user-1"), /cannot access World/);
});

test("World rejects missing or invalid age", async () => {
  state.eligibility.age = null;
  await assert.rejects(service.joinWorld("user-1"), /18 and above/);
});

test("World message history returns the repository messages", async () => {
  state.messages = [{ id: "message-1", content: "Hello" }];
  const result = await service.getMessages("user-1");
  assert.equal(result.limit, 150);
  assert.equal(result.messages[0].id, "message-1");
  assert.equal(result.messages[0].content, "Hello");
  assert.equal(result.messages[0].isConsented, false);
});

test("World accepts valid messages", async () => {
  const result = await service.sendMessage("user-1", " Hello World ");
  assert.equal(state.createdMessage.content, "Hello World");
  assert.equal(result.anonymousId, state.member.anonymousId);
});

test("World rejects empty messages", async () => {
  await assert.rejects(service.sendMessage("user-1", "   "), /1 and 500/);
});

test("World rejects messages longer than 500 characters", async () => {
  await assert.rejects(service.sendMessage("user-1", "a".repeat(501)), /1 and 500/);
});

test("World blocks interactions between blocked users", async () => {
  state.blocked = true;
  assert.equal(await service.canInteract("user-1", "user-2"), false);
});

test("World allows interactions when users are not blocked", async () => {
  assert.equal(await service.canInteract("user-1", "user-2"), true);
});

test("World prevents self-interaction", async () => {
  assert.equal(await service.canInteract("user-1", "user-1"), false);
});
