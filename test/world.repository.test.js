const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const db = new PGlite();
const query = async (sql, params) => db.query(sql, params);

const poolPath = require.resolve("../src/infrastructure/database/pool");
require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    query,
    withTransaction: (callback) => db.transaction((tx) => callback({
      query: (sql, params = []) => tx.query(sql, params),
    })),
  },
};

const repo = require("../src/modules/world/world.repository");
const migration = (name) =>
  fs.readFileSync(path.join(__dirname, "../migrations", name), "utf8");

const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const carol = "00000000-0000-4000-8000-000000000003";

before(async () => {
  await db.exec(migration("001_initial_schema.sql").replace(/CREATE EXTENSION[^;]+;/g, ""));
  await db.exec(migration("025_world_chat.sql"));
  await db.exec(migration("026_world_public_ids.sql"));
  await db.exec(migration("027_world_message_unsend.sql"));
  await db.exec(migration("028_world_message_interactions.sql"));

  for (const [id, name, gender, dob, country] of [
    [alice, "Alice", "Woman", "2000-01-01", "NP"],
    [bob, "Bob", "Man", "1995-01-01", "IN"],
    [carol, "Carol", "Woman", "1985-01-01", null],
  ]) {
    await query("INSERT INTO users (id,email) VALUES ($1,$2)", [id, `${name}@test.com`]);
    await query(
      "INSERT INTO profiles (user_id,display_name,date_of_birth,gender) VALUES ($1,$2,$3,$4)",
      [id, name, dob, gender]
    );
    if (country) {
      await query(
        "INSERT INTO user_locations (user_id,country_code) VALUES ($1,$2)",
        [id, country]
      );
    }
    await repo.ensureMember(id);
  }
});

after(async () => db.close());

test("eligibility returns age, status, gender and country", async () => {
  const result = await repo.getUserEligibility(alice);
  assert.equal(result.status, "active");
  assert.equal(result.gender, "Woman");
  assert.equal(result.countryCode, "NP");
  assert.ok(result.age >= 25);
});

test("anonymous ID remains stable after joining again", async () => {
  const first = await repo.ensureMember(alice);
  const second = await repo.ensureMember(alice);
  assert.equal(first.anonymousId, second.anonymousId);
});

test("message creation and retrieval include anonymous hints", async () => {
  await repo.createMessage(alice, "Hello World");
  const messages = await repo.getRecentMessages(bob);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content, "Hello World");
  assert.equal(messages[0].gender, "Woman");
  assert.equal(messages[0].countryCode, "NP");
  assert.equal(messages[0].ageRange, "25-34");
  assert.ok(messages[0].anonymousId.startsWith("World-"));
  assert.equal(messages[0].userId, alice);
});

test("missing country is returned as null", async () => {
  await repo.createMessage(carol, "Country hidden");
  const messages = await repo.getRecentMessages(alice);
  const message = messages.find((item) => item.content === "Country hidden");
  assert.equal(message.countryCode, null);
});

test("messages are hidden when either user blocks the other", async () => {
  await query("INSERT INTO blocks (blocker_user_id,blocked_user_id) VALUES ($1,$2)", [bob, alice]);
  const messages = await repo.getRecentMessages(bob);
  assert.equal(messages.some((item) => item.content === "Hello World"), false);
});

test("message history is capped at 150", async () => {
  await query("DELETE FROM blocks");
  await query("DELETE FROM world_messages");
  for (let i = 0; i < 155; i++) {
    await repo.createMessage(alice, `Message ${i}`);
  }
  const messages = await repo.getRecentMessages(bob);
  assert.equal(messages.length, 150);
  assert.ok(messages.some((m) => m.content === "Message 154"));
  assert.ok(!messages.some((m) => m.content === "Message 0"));
});
