CREATE TABLE IF NOT EXISTS world_system_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 500),
    admin_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_world_system_messages_created
ON world_system_messages(created_at DESC);