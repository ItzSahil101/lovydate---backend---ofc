const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const state = {
  target: { userId: "user-b" },
  joinCalls: 0,
  lookupCalls: 0,
  reportCalls: [],
};

const consentRepo = {
  getUserByAnonymousId: async (id) => {
    state.lookupCalls++;
    return state.target;
  },
};

const worldService = {
  joinWorld: async () => {
    state.joinCalls++;
    return {};
  },
};

const reportsService = {
  reportUser: async (...args) => {
    state.reportCalls.push(args);
    return { reported: true, reportId: "report-1" };
  },
};

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
  };
}

stub("../src/modules/world/world.consent.repository", consentRepo);
stub("../src/modules/world/world.service", worldService);
stub("../src/modules/reports/reports.service", reportsService);

const service = require("../src/modules/world/world.report.service");

const anonymousId = "World-a1b2c3d4e5";

beforeEach(() => {
  state.target = { userId: "user-b" };
  state.joinCalls = 0;
  state.lookupCalls = 0;
  state.reportCalls = [];
});

test("reports a member using their anonymous ID", async () => {
  const result = await service.reportMember(
    "user-a",
    anonymousId,
    "Harassment",
    "Inappropriate messages"
  );

  assert.deepEqual(result, {
    reported: true,
    reportId: "report-1",
  });
  assert.equal(state.joinCalls, 1);
  assert.equal(state.lookupCalls, 1);
  assert.deepEqual(state.reportCalls, [
    ["user-a", "user-b", "Harassment", "Inappropriate messages"],
  ]);
});

test("rejects an invalid anonymous ID", async () => {
  await assert.rejects(
    service.reportMember("user-a", "real-user-id", "Harassment"),
    { code: "INVALID_WORLD_MEMBER" }
  );

  assert.equal(state.lookupCalls, 0);
  assert.equal(state.reportCalls.length, 0);
});

test("rejects a member that does not exist", async () => {
  state.target = null;

  await assert.rejects(
    service.reportMember("user-a", anonymousId, "Harassment"),
    { code: "WORLD_MEMBER_NOT_FOUND" }
  );

  assert.equal(state.reportCalls.length, 0);
});

test("does not report when joining World is denied", async () => {
  worldService.joinWorld = async () => {
    throw new Error("World access denied");
  };

  await assert.rejects(
    service.reportMember("user-a", anonymousId, "Harassment"),
    /World access denied/
  );

  assert.equal(state.lookupCalls, 0);
  assert.equal(state.reportCalls.length, 0);

  worldService.joinWorld = async () => {
    state.joinCalls++;
    return {};
  };
});
