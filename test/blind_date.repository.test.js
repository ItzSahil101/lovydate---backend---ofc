const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const db = new PGlite();

const query = async (sql, params = []) => {
  if (sql.includes("pg_advisory_xact_lock")) {
    return { rows: [], affectedRows: 0 };
  }
  return db.query(sql, params);
};

const poolPath = require.resolve("../src/infrastructure/database/pool");
require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    query,
    withTransaction: (callback) =>
      db.transaction((tx) =>
        callback({
          query: (sql, params = []) => {
            if (sql.includes("pg_advisory_xact_lock")) {
              return Promise.resolve({ rows: [], affectedRows: 0 });
            }
            return tx.query(sql, params);
          },
        })
      ),
  },
};

const invitations = require("../src/modules/world/blind_date.invitation.repository");
const matchmaking = require("../src/modules/world/blind_date.repository");

const migration = (name) =>
  fs.readFileSync(path.join(__dirname, "../migrations", name), "utf8");

const ids = {
  alice: "00000000-0000-4000-8000-000000000001",
  bob:   "00000000-0000-4000-8000-000000000002",
  carol: "00000000-0000-4000-8000-000000000003",
  dave:  "00000000-0000-4000-8000-000000000004",
  eve:   "00000000-0000-4000-8000-000000000005",
  frank: "00000000-0000-4000-8000-000000000006",
  grace: "00000000-0000-4000-8000-000000000007",
};

before(async () => {
  await db.exec(
    migration("001_initial_schema.sql").replace(
      /CREATE EXTENSION[^;]+;/g,
      ""
    )
  );

  await db.exec(migration("033_blind_date.sql"));

  for (const [name, id] of Object.entries(ids)) {
    await query(
      "INSERT INTO users (id,email) VALUES ($1,$2)",
      [id, `${name}@blind-date.test`]
    );

    await query(
      `INSERT INTO profiles
       (user_id,display_name,date_of_birth,gender)
       VALUES ($1,$2,'1995-01-01','Man')`,
      [id, name]
    );
  }
});

after(async () => db.close());

test("invitation acceptance creates session and removes both queue entries", async () => {
  await query(
    `INSERT INTO blind_date_queue (user_id)
     VALUES ($1),($2)`,
    [ids.alice, ids.bob]
  );

  const invitation = await invitations.createInvitation(
    ids.alice,
    ids.bob
  );

  const result = await invitations.respondInvitation(
    invitation.id,
    ids.bob,
    "accept"
  );

  assert.ok(result.session);
  assert.equal(result.session.status, "active");

  const queue = await query(
    `SELECT user_id FROM blind_date_queue
     WHERE user_id IN ($1,$2)`,
    [ids.alice, ids.bob]
  );
  assert.equal(queue.rows.length, 0);

  const active = await query(
    `SELECT user_id FROM blind_date_active_users
     WHERE user_id IN ($1,$2)`,
    [ids.alice, ids.bob]
  );
  assert.equal(active.rows.length, 2);

  const status = await query(
    "SELECT status FROM blind_date_invitations WHERE id = $1",
    [invitation.id]
  );
  assert.equal(status.rows[0].status, "accepted");
});

test("invitation acceptance rejects users already in another session", async () => {
  const existing = await query(
    `INSERT INTO blind_date_sessions
       (user_one_id,user_two_id,status)
     VALUES ($1,$2,'active')
     RETURNING id`,
    [ids.carol, ids.grace]
  );

  await query(
    `INSERT INTO blind_date_active_users (user_id,session_id)
     VALUES ($1,$3),($2,$3)`,
    [ids.carol, ids.grace, existing.rows[0].id]
  );

  const invitation = await invitations.createInvitation(
    ids.carol,
    ids.dave
  );

  const result = await invitations.respondInvitation(
    invitation.id,
    ids.dave,
    "accept"
  );

  assert.equal(result.conflict, true);

  const status = await query(
    "SELECT status FROM blind_date_invitations WHERE id = $1",
    [invitation.id]
  );
  assert.equal(status.rows[0].status, "expired");
});

test("matchmaking inserts queue entries and creates a session", async () => {
  const waiting = await matchmaking.joinQueue(ids.eve, async () => true);
  assert.equal(waiting.matched, false);
  assert.equal(waiting.status, "waiting");

  const matched = await matchmaking.joinQueue(
    ids.frank,
    async () => true
  );

  assert.equal(matched.matched, true);
  assert.equal(matched.session.status, "ringing");

  const queue = await query(
    `SELECT user_id FROM blind_date_queue
     WHERE user_id IN ($1,$2)`,
    [ids.eve, ids.frank]
  );
  assert.equal(queue.rows.length, 0);

  const active = await query(
    `SELECT user_id FROM blind_date_active_users
     WHERE user_id IN ($1,$2)`,
    [ids.eve, ids.frank]
  );
  assert.equal(active.rows.length, 2);
});

test("session acceptance, messaging and ending execute real SQL", async () => {
  const session = await matchmaking.getActiveSession(ids.eve);
  assert.ok(session);

  const first = await matchmaking.acceptSession(session.id, ids.eve);
  assert.equal(first.status, "ringing");

  const second = await matchmaking.acceptSession(session.id, ids.frank);
  assert.equal(second.status, "active");

  const message = await matchmaking.createMessage(
    session.id,
    ids.eve,
    "Hello"
  );
  assert.equal(message.content, "Hello");

  const unauthorized = await matchmaking.createMessage(
    session.id,
    ids.carol,
    "Not allowed"
  );
  assert.equal(unauthorized, null);

  const ended = await matchmaking.endSession(session.id, ids.eve);
  assert.equal(ended.status, "ended");

  const active = await query(
    "SELECT user_id FROM blind_date_active_users WHERE session_id = $1",
    [session.id]
  );
  assert.equal(active.rows.length, 0);

  const afterEnd = await matchmaking.createMessage(
    session.id,
    ids.eve,
    "Too late"
  );
  assert.equal(afterEnd, null);
});