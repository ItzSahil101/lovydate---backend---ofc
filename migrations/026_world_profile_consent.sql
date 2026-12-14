CREATE TABLE IF NOT EXISTS world_profile_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(12) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'rejected')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ,
    CHECK (requester_user_id <> target_user_id),
    UNIQUE (requester_user_id, target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_world_profile_requests_incoming
ON world_profile_requests (target_user_id, status, requested_at DESC);
