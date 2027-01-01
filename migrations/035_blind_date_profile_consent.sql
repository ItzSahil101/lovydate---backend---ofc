CREATE TABLE IF NOT EXISTS blind_date_profile_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    session_id UUID NOT NULL
        REFERENCES blind_date_sessions(id) ON DELETE CASCADE,

    requester_user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    target_user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'rejected')),

    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ,

    CONSTRAINT blind_date_profile_requests_different_users
        CHECK (requester_user_id <> target_user_id),

    CONSTRAINT blind_date_profile_requests_unique
        UNIQUE (session_id, requester_user_id, target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_blind_date_profile_requests_target
ON blind_date_profile_requests (session_id, target_user_id, status);