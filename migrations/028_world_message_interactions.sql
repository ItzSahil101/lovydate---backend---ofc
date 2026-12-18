ALTER TABLE world_messages
ADD COLUMN IF NOT EXISTS reply_to_message_id UUID
REFERENCES world_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_world_messages_reply_to
ON world_messages(reply_to_message_id);

CREATE TABLE IF NOT EXISTS world_message_reactions (
    message_id UUID NOT NULL REFERENCES world_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_world_message_reactions_message
ON world_message_reactions(message_id);

CREATE TABLE IF NOT EXISTS world_message_user_deletions (
    message_id UUID NOT NULL REFERENCES world_messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_world_message_user_deletions_user
ON world_message_user_deletions(user_id, message_id);