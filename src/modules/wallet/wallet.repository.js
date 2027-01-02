const { query, withTransaction } = require('../../infrastructure/database/pool');

async function getWallet(userId) {
  await query(
    `INSERT INTO lovy_coin_wallets (user_id)
     VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );

  const wallet = await query(
    `SELECT balance, total_earned AS "totalEarned"
     FROM lovy_coin_wallets WHERE user_id = $1`,
    [userId],
  );

  const transactions = await query(
    `SELECT id, amount, source, description,
            created_at AS "createdAt"
     FROM lovy_coin_transactions
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 50`,
    [userId],
  );

  return {
    balance: Number(wallet.rows[0]?.balance || 0),
    totalEarned: Number(wallet.rows[0]?.totalEarned || 0),
    transactions: transactions.rows,
  };
}

async function awardUnityReward(userId, orderId) {
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO lovy_coin_wallets (user_id)
       VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );

    const inserted = await client.query(
      `INSERT INTO lovy_coin_transactions
         (user_id, amount, source, reference_id, description)
       VALUES ($1, 25, 'unity_rewarded_ad', $2, 'Completed rewarded ad')
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [userId, orderId],
    );

    if (inserted.rowCount === 0) {
      return { duplicate: true };
    }

    const updated = await client.query(
      `UPDATE lovy_coin_wallets
       SET balance = balance + 25,
           total_earned = total_earned + 25,
           updated_at = NOW()
       WHERE user_id = $1
       RETURNING balance`,
      [userId],
    );

    return {
      duplicate: false,
      balance: Number(updated.rows[0].balance),
    };
  });
}

module.exports = { getWallet, awardUnityReward };