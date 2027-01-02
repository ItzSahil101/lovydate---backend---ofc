CREATE TABLE IF NOT EXISTS lovy_coin_wallets (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    total_earned BIGINT NOT NULL DEFAULT 0 CHECK (total_earned >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lovy_coin_transactions (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK (amount > 0),
    source TEXT NOT NULL CHECK (source IN ('feed_like', 'unity_rewarded_ad')),
    reference_id TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, source, reference_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS lovy_coin_unity_oid_unique
ON lovy_coin_transactions (reference_id)
WHERE source = 'unity_rewarded_ad';

CREATE INDEX IF NOT EXISTS lovy_coin_transactions_user_created_idx
ON lovy_coin_transactions (user_id, created_at DESC);