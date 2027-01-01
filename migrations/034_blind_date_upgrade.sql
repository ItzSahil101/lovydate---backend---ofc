ALTER TABLE blind_date_active_users
DROP CONSTRAINT blind_date_active_users_pkey;

ALTER TABLE blind_date_active_users
ADD PRIMARY KEY (user_id, session_id);

ALTER TABLE blind_date_sessions
ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE blind_date_sessions
SET expires_at = COALESCE(started_at, created_at) + INTERVAL '24 hours'
WHERE status = 'active' AND expires_at IS NULL;

ALTER TABLE blind_date_sessions
DROP CONSTRAINT IF EXISTS blind_date_sessions_status_check;

ALTER TABLE blind_date_sessions
ADD CONSTRAINT blind_date_sessions_status_check
CHECK (status IN ('ringing', 'active', 'ended', 'rejected', 'unmatched'));

CREATE INDEX IF NOT EXISTS idx_blind_date_sessions_expiry
ON blind_date_sessions (expires_at)
WHERE status = 'active';
