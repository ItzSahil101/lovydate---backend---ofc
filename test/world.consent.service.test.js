const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const state = {
  eligibility: {},
  members: {},
  target: { userId: "user-b" },
  pending: { requesterId: "user-a" },
  consent: false,
  blocked: false,
  profileCalls: 0,
  responseCalls: 0,
};

const repo = {
  getUserByAnonymousId: async () => state.target,
  createRequest: async () => ({ rows: [{ id: "request-1", status: "pending" }] }),
  getRequest: async () => null,
  getIncomingRequests: async () => [],
  getPendingRequest: async () => state.pending,
  respondToRequest: async () => {
    state.responseCalls++;
    return { id: "request-1", status: "accepted" };
  },
  hasConsent: async () => state.consent,
};

const worldRepo = {
  getMember: async (id) => state.members[id] || null,
  getUserEligibility: async (id) => state.eligibility[id] || null,
};

const worldService = {
  joinWorld: async () => ({}),
  canInteract: async () => !state.blocked,
};

const profileService = {
  getPublicProfile: async () => {
    state.profileCalls++;
    return { displayName: "Alice" };
  },
};

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub("../src/modules/world/world.consent.repository", repo);
stub("../src/modules/world/world.repository", worldRepo);
stub("../src/modules/world/world.service", worldService);
stub("../src/modules/profiles/profile.service", profileService);

const service = require("../src/modules/world/world.consent.service");

const validId = "World-a1b2c3d4e5";
const requestId = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  state.eligibility = {
    "user-a": { status: "active", age: 25 },
    "user-b": { status: "active", age: 30 },
  };
  state.members = {
    "user-a": { anonymousId: "World-a1b2c3d4e5" },
    "user-b": { anonymousId: "World-b1b2c3d4e5" },
  };
  state.target = { userId: "user-b" };
  state.pending = { requesterId: "user-a" };
  state.consent = false;
  state.blocked = false;
  state.profileCalls = 0;
  state.responseCalls = 0;
});

test("rejects target with missing age", async () => {
  state.eligibility["user-b"].age = null;
  await assert.rejects(service.requestProfile("user-a", validId));
});

test("rejects target with non-integer age", async () => {
  state.eligibility["user-b"].age = 20.5;
  await assert.rejects(service.requestProfile("user-a", validId));
});

test("rejects inactive target", async () => {
  state.eligibility["user-b"].status = "suspended";
  await assert.rejects(service.requestProfile("user-a", validId));
});

test("rejects blocked profile requests", async () => {
  state.blocked = true;
  await assert.rejects(service.requestProfile("user-a", validId));
});

test("does not accept if requester is no longer an eligible adult", async () => {
  state.eligibility["user-a"].age = 17;
  await assert.rejects(service.respondToRequest("user-b", requestId, "accept"));
  assert.equal(state.responseCalls, 0);
});

test("does not accept if requester is inactive", async () => {
  state.eligibility["user-a"].status = "suspended";
  await assert.rejects(service.respondToRequest("user-b", requestId, "accept"));
  assert.equal(state.responseCalls, 0);
});

test("does not accept if either member blocks the other", async () => {
  state.blocked = true;
  await assert.rejects(service.respondToRequest("user-b", requestId, "accept"));
  assert.equal(state.responseCalls, 0);
});

test("does not reveal profile without accepted consent", async () => {
  await assert.rejects(service.getConsentedProfile("user-a", "World-b1b2c3d4e5"));
  assert.equal(state.profileCalls, 0);
});

test("does not reveal profile if target is no longer eligible", async () => {
  state.consent = true;
  state.eligibility["user-b"].status = "suspended";
  await assert.rejects(service.getConsentedProfile("user-a", "World-b1b2c3d4e5"));
  assert.equal(state.profileCalls, 0);
});

test("reveals profile only after consent and eligibility checks", async () => {
  state.consent = true;
  const result = await service.getConsentedProfile("user-a", "World-b1b2c3d4e5");
  assert.deepEqual(result, { displayName: "Alice" });
  assert.equal(state.profileCalls, 1);
});
