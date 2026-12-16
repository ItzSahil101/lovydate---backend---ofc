CREATE TABLE IF NOT EXISTS world_viewer_aliases (
  viewer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias VARCHAR(6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (viewer_user_id, member_user_id),
  UNIQUE (viewer_user_id, alias),
  CHECK (viewer_user_id <> member_user_id),
  CHECK (alias ~ '^[a-f0-9]{6}$')
);
