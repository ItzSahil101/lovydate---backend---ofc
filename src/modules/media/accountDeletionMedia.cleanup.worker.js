const { query, withTransaction } = require("../../infrastructure/database/pool");
const { deleteAccountMedia } = require("./media.service");

function startAccountDeletionMediaCleanupWorker({
  intervalMs = 60000,
  batchSize = 20,
} = {}) {
  let stopped = false;
  let timer = null;
  let activeRun = null;

  async function claimBatch() {
    return withTransaction(async (client) => {
      const result = await client.query(
        `SELECT media_key
         FROM account_deletion_media
         WHERE next_attempt_at IS NULL OR next_attempt_at <= NOW()
         ORDER BY created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [batchSize]
      );

      const keys = result.rows.map((row) => row.media_key);

      if (keys.length) {
        await client.query(
          `UPDATE account_deletion_media
           SET next_attempt_at = NOW() + INTERVAL '5 minutes'
           WHERE media_key = ANY($1::text[])`,
          [keys]
        );
      }

      return keys;
    });
  }

  async function processBatch() {
    const keys = await claimBatch();

    for (const key of keys) {
      try {
        await deleteAccountMedia([key]);
        await query(
          "DELETE FROM account_deletion_media WHERE media_key = $1",
          [key]
        );
      } catch (error) {
        await query(
          `UPDATE account_deletion_media
           SET attempts = attempts + 1,
               last_error = $2,
               next_attempt_at = NOW() + (
                 LEAST(3600, 30 * POWER(2, LEAST(attempts, 7)))
                 * INTERVAL '1 second'
               )
           WHERE media_key = $1`,
          [key, String(error.message || error).slice(0, 1000)]
        ).catch((recordError) => {
          console.error("[account-media-cleanup] Could not record retry:", recordError.message);
        });

        console.error("[account-media-cleanup] Failed:", key, error.message);
      }
    }

    return keys.length;
  }

  async function tick() {
    if (stopped) return;

    activeRun = processBatch();

    try {
      const count = await activeRun;
      if (count) {
        console.log(`[account-media-cleanup] Processed ${count} media keys`);
      }
    } catch (error) {
      console.error("[account-media-cleanup] Batch failed:", error.message);
    } finally {
      activeRun = null;
      if (!stopped) timer = setTimeout(tick, intervalMs);
    }
  }

  timer = setTimeout(tick, 0);

  return {
    async close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (activeRun) await activeRun;
      console.log("[account-media-cleanup] Worker stopped");
    },
  };
}

module.exports = { startAccountDeletionMediaCleanupWorker };
