CREATE TABLE IF NOT EXISTS world_members (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    anonymous_id VARCHAR(20) NOT NULL UNIQUE,
    age_group VARCHAR(10) NOT NULL DEFAULT 'adult'
        CHECK (age_group = 'adult'),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS world_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (char_length(trim(content)) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_world_messages_created_at
    ON world_messages (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_world_messages_user_created
    ON world_messages (user_id, created_at DESC);