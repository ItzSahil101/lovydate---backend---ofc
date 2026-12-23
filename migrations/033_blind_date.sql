CREATE TABLE IF NOT EXISTS blind_date_queue (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(12) NOT NULL DEFAULT 'waiting'
        CHECK (status IN ('waiting')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blind_date_queue_waiting
ON blind_date_queue (joined_at);

CREATE TABLE IF NOT EXISTS blind_date_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_one_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_two_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(12) NOT NULL DEFAULT 'ringing'
        CHECK (status IN ('ringing', 'active', 'ended', 'rejected')),
    started_at TIMESTAMPTZ,
    user_one_accepted_at TIMESTAMPTZ,
    user_two_accepted_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (user_one_id <> user_two_id)
);

CREATE INDEX IF NOT EXISTS idx_blind_date_sessions_user_one
ON blind_date_sessions (user_one_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_blind_date_sessions_user_two
ON blind_date_sessions (user_two_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_blind_date_active_user_one
ON blind_date_sessions (user_one_id)
WHERE status IN ('ringing', 'active');

CREATE INDEX IF NOT EXISTS idx_blind_date_active_user_two
ON blind_date_sessions (user_two_id)
WHERE status IN ('ringing', 'active');

CREATE TABLE IF NOT EXISTS blind_date_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES blind_date_sessions(id) ON DELETE CASCADE,
    sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blind_date_messages_session
ON blind_date_messages (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS blind_date_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(12) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ,
    CHECK (sender_user_id <> receiver_user_id)
);

CREATE INDEX IF NOT EXISTS idx_blind_date_invitations_receiver
ON blind_date_invitations (receiver_user_id, status, created_at DESC);
-- Guarantees that one user can participate in only one live session.
CREATE TABLE IF NOT EXISTS blind_date_active_users (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES blind_date_sessions(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_blind_date_active_users_session
ON blind_date_active_users (session_id);

ALTER TABLE blind_date_invitations
ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 minutes');

UPDATE blind_date_invitations
SET status = 'expired', responded_at = NOW()
WHERE status = 'pending' AND expires_at <= NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_blind_date_pending_invitation_pair
ON blind_date_invitations (
  LEAST(sender_user_id, receiver_user_id),
  GREATEST(sender_user_id, receiver_user_id)
)
WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_blind_date_invitations_sender
ON blind_date_invitations (sender_user_id, status, created_at DESC);