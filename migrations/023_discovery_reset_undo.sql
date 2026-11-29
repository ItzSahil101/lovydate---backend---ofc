CREATE TABLE IF NOT EXISTS discovery_actions (
  source_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(10) NOT NULL CHECK (action IN ('like', 'pass')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_user_id, target_user_id),
  CHECK (source_user_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_discovery_actions_created_at
  ON discovery_actions (source_user_id, created_at DESC);
