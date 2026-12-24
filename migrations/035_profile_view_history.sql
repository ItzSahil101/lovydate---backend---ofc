ALTER TABLE user_preferences
ADD COLUMN IF NOT EXISTS profile_view_history_enabled BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE user_preferences
SET profile_view_history_enabled = TRUE
WHERE profile_view_history_enabled IS NULL;

CREATE TABLE IF NOT EXISTS profile_views (
    profile_owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    visitor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_notified_at TIMESTAMPTZ,
    PRIMARY KEY (profile_owner_id, visitor_id),
    CONSTRAINT profile_views_no_self CHECK (profile_owner_id <> visitor_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_views_owner_viewed
ON profile_views (profile_owner_id, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_profile_views_expiry
ON profile_views (viewed_at);
