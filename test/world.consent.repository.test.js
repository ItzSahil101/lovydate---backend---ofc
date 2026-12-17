const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const db = new PGlite();
const query = async (sql, params) => db.query(sql, params);
const poolPath = require.resolve("../src/infrastructure/database/pool");

require.cache[poolPath] = {
  id: poolPath, filename: poolPath, loaded: true, exports: {
    query,
    withTransaction: (callback) =>
      db.transaction(async (tx) =>
        callback({ query: (sql, params) => tx.query(sql, params) })
      ),
  },
};

const repo = require("../src/modules/world/world.consent.repository");
const read = (f) => fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8");

const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";

before(async () => {
  await db.exec(read("001_initial_schema.sql").replace(/CREATE EXTENSION[^;]+;/g, ""));
  await db.exec(read("025_world_chat.sql"));
  await db.exec(read("026_world_public_ids.sql"));
  await db.exec(read("027_world_message_unsend.sql"));
  for (const statement of read("026_world_profile_consent.sql").split(";").map(s => s.trim()).filter(Boolean)) { await db.exec(statement + ";"); }

  for (const [id, name] of [[a, "Alice"], [b, "Bob"]]) {
    await query("INSERT INTO users (id,email) VALUES ($1,$2)", [id, `${name}@test.com`]);
    await query(
      "INSERT INTO profiles (user_id,display_name,date_of_birth,gender) VALUES ($1,$2,'2000-01-01','Woman')",
      [id, name]
    );
    await query(
      "INSERT INTO world_members (user_id,anonymous_id,public_id) VALUES ($1,$2,$3)",
      [id, `World-${id.slice(-10)}`, id.slice(-5)]
    );
  }
});

after(async () => db.close());

test("request is created pending", async () => {
  const r = await repo.createRequest(a, b);
  assert.equal(r.rows[0].status, "pending");
});

test("recipient sees incoming request without real identity", async () => {
  const rows = await repo.getIncomingRequests(b);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].anonymousId, `World-${a.slice(-10)}`);
  assert.equal("userId" in rows[0], false);
});

test("pending request does not grant profile access", async () => {
  assert.equal(await repo.hasConsent(a, b), false);
});

test("only recipient can accept; accepted request grants mutual consent", async () => {
  const pending = await repo.getRequest(a, b);
  assert.ok(pending);

  const wrongUser = await repo.respondToRequest(a, pending.id, "accepted");
  assert.equal(wrongUser, null);

  const accepted = await repo.respondToRequest(b, pending.id, "accepted");
  assert.equal(accepted.status, "accepted");
  assert.equal(await repo.hasConsent(a, b), true);
  assert.equal(await repo.hasConsent(b, a), true);
});

test("accepted request cannot be changed by a second response", async () => {
  const pending = await repo.getRequest(a, b);
  const result = await repo.respondToRequest(b, pending.id, "rejected");
  assert.equal(result, null);
});


test("only the requester can cancel, and a cancelled request can be retried", async () => {
  const created = await repo.createRequest(b, a);
  const requestId = created.rows[0].id;

  assert.equal(await repo.cancelRequest(a, requestId), null);

  const outgoing = await repo.getOutgoingRequests(b);
  assert.equal(outgoing.length, 1);
  assert.equal(outgoing[0].targetId, a);

  const cancelled = await repo.cancelRequest(b, requestId);
  assert.equal(cancelled.status, "rejected");

  assert.equal((await repo.getOutgoingRequests(b)).length, 0);

  const retried = await repo.createRequest(b, a);
  assert.equal(retried.rows[0].status, "pending");
});
