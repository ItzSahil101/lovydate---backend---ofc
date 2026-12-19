const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

let calls = [];
let pushCalls = [];
let eligibleIds = [];

const poolPath = require.resolve("../src/infrastructure/database/pool");
const fcmPath = require.resolve("../src/infrastructure/firebase/fcm");

require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    query: async (sql, params = []) => {
      calls.push({ sql, params });

      if (sql.includes("RETURNING s.user_id")) {
        return { rows: eligibleIds.map(user_id => ({ user_id })) };
      }

      if (sql.includes("SELECT enabled")) {
        return {
          rows: [{
            enabled: true,
            mutedUntil: null,
            mutedForever: false
          }]
        };
      }

      return { rows: [] };
    }
  }
};

require.cache[fcmPath] = {
  id: fcmPath,
  filename: fcmPath,
  loaded: true,
  exports: {
    sendPushToUser: async (id, payload) => {
      pushCalls.push({ id, payload });
    }
  }
};

const service = require("../src/modules/world/world.notifications.service");

beforeEach(() => {
  calls = [];
  pushCalls = [];
  eligibleIds = [];
});

test("default settings are created and fetched", async () => {
  const result = await service.getSettings("user-1");

  assert.equal(calls.length, 2);
  assert.ok(calls[0].sql.includes("ON CONFLICT"));
  assert.equal(result.enabled, true);
});

test("notification toggle and mute duration are updated", async () => {
  await service.updateSettings("user-1", {
    enabled: false,
    muteDuration: "5m"
  });

  const update = calls.find(c => c.sql.includes("UPDATE world_notification_settings"));
  assert.ok(update);
  assert.equal(update.params[1], false);
  assert.equal(update.params[3], false);
  assert.ok(update.params[4] instanceof Date);
});

test("forever mute and unmute are supported", async () => {
  await service.updateSettings("user-1", { muteDuration: "forever" });
  let update = calls.find(c => c.sql.includes("UPDATE world_notification_settings"));
  assert.equal(update.params[3], true);
  assert.equal(update.params[4], null);

  calls = [];
  await service.updateSettings("user-1", { muteDuration: "none" });
  update = calls.find(c => c.sql.includes("UPDATE world_notification_settings"));
  assert.equal(update.params[3], false);
  assert.equal(update.params[4], null);
});

test("invalid mute duration is rejected", async () => {
  await assert.rejects(
    service.updateSettings("user-1", { muteDuration: "2d" }),
    error => error.statusCode === 400
  );
});

test("World activity creates anonymous notifications and pushes only eligible recipients", async () => {
  eligibleIds = ["recipient-1", "recipient-2"];

  const count = await service.notifyWorldActivity(
    "sender-1",
    ["active-user"]
  );

  assert.equal(count, 2);
  assert.equal(pushCalls.length, 2);

  const insert = calls.find(c =>
    c.sql.includes("INSERT INTO notifications")
  );

  assert.ok(insert);
  assert.ok(insert.sql.includes("'world_message'"));
  assert.ok(insert.sql.includes("There is new activity in Lovy World."));
  assert.deepEqual(insert.params[1], eligibleIds);

  const eligibility = calls.find(c =>
    c.sql.includes("RETURNING s.user_id")
  );

  assert.ok(eligibility.sql.includes("last_notified_at"));
  assert.ok(eligibility.sql.includes("muted_forever"));
  assert.ok(eligibility.sql.includes("blocks"));
  assert.deepEqual(eligibility.params[1], ["active-user"]);

  assert.equal(pushCalls[0].payload.data.type, "world_message");
});

test("no eligible recipients means no notification or push", async () => {
  const count = await service.notifyWorldActivity("sender-1", []);

  assert.equal(count, 0);
  assert.equal(pushCalls.length, 0);
  assert.equal(calls.some(c =>
    c.sql.includes("INSERT INTO notifications")
  ), false);
});
