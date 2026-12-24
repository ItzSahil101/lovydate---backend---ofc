ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_posts_pinned_feed
  ON posts (pinned_at DESC, created_at DESC)
  WHERE is_pinned = TRUE;