const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const db = new PGlite();
const deletedKeys = [];

const query = async (sql, params = []) => {
  const result = await db.query(sql, params);
  return { ...result, rowCount: result.affectedRows ?? result.rows.length };
};

const stub = (relativePath, exports) => {
  const id = require.resolve(relativePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};

stub("../src/infrastructure/database/pool", {
  query,
  withTransaction: (fn) =>
    db.transaction((tx) => fn({ query: (sql, params = []) => tx.query(sql, params) })),
});

stub("../src/infrastructure/redis/client", {
  del: async () => {},
});

stub("../src/modules/profiles/profile.repository", {});

stub("../src/modules/media/media.service", {
  getAccountMediaKey: (url) => {
    if (!url) return null;
    return url.split("/").pop();
  },
  deleteAccountMedia: async (keys) => deletedKeys.push(...keys),
});

const { deleteMyAccount } = require("../src/modules/profiles/profile.service");

const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const conversation = "00000000-0000-4000-8000-000000000010";

const migration = (name) =>
  fs.readFileSync(path.join(__dirname, "../migrations", name), "utf8");

before(async () => {
  await db.exec(
    migration("001_initial_schema.sql").replace(/CREATE EXTENSION[^;]+;/g, "")
  );

  for (const file of [
    "002_feed_posts.sql",
    "002_profile_details.sql",
    "005_chat_attachments.sql",
    "006_privacy_settings.sql",
    "012_soft_unmatch.sql",
    "020_stories.sql",
    "022_account_deletion_media.sql",
  ]) {
    await db.exec(migration(file));
  }
});

after(async () => {
  await db.close();
});

test("account deletion removes user data, conversations and uploaded media", async () => {
  deletedKeys.length = 0;

  for (const [id, email] of [
    [alice, "alice@test.local"],
    [bob, "bob@test.local"],
  ]) {
    await query("INSERT INTO users (id, email) VALUES ($1, $2)", [id, email]);
  }

  await query(
    "INSERT INTO profile_photos (user_id, url) VALUES ($1, $2)",
    [alice, "https://media.test/profile-photo.jpg"]
  );

  const post = await query(
    "INSERT INTO posts (user_id, content) VALUES ($1, 'Test post') RETURNING id",
    [alice]
  );

  await query(
    "INSERT INTO post_photos (post_id, url) VALUES ($1, $2)",
    [post.rows[0].id, "https://media.test/post-photo.jpg"]
  );

  await query(
    "INSERT INTO matches (id, user_one_id, user_two_id) VALUES ($1, $2, $3)",
    [conversation, alice, bob]
  );

  await query(
    "INSERT INTO conversations (id, match_id) VALUES ($1, $1)",
    [conversation]
  );

  await query(
    "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)",
    [conversation, alice, bob]
  );

  const result = await deleteMyAccount(alice);

  assert.equal(result.deleted, true);
  assert.equal(result.pendingMediaCleanup, 0);

  assert.equal((await query("SELECT id FROM users WHERE id = $1", [alice])).rows.length, 0);
  assert.equal((await query("SELECT id FROM posts WHERE user_id = $1", [alice])).rows.length, 0);
  assert.equal((await query("SELECT id FROM profile_photos WHERE user_id = $1", [alice])).rows.length, 0);
  assert.equal((await query("SELECT id FROM conversations WHERE id = $1", [conversation])).rows.length, 0);

  assert.deepEqual(
    deletedKeys.sort(),
    ["profile-photo.jpg", "post-photo.jpg"].sort()
  );

  assert.equal((await query("SELECT media_key FROM account_deletion_media")).rows.length, 0);

  assert.equal((await query("SELECT id FROM users WHERE id = $1", [bob])).rows.length, 1);
});
