CREATE TABLE IF NOT EXISTS feed_polls (
  post_id UUID PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feed_poll_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES feed_polls(post_id) ON DELETE CASCADE,
  option_text VARCHAR(100) NOT NULL,
  display_order SMALLINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (poll_id, id),
  UNIQUE (poll_id, display_order),
  CHECK (LENGTH(BTRIM(option_text)) > 0),
  CHECK (display_order BETWEEN 0 AND 3)
);

CREATE TABLE IF NOT EXISTS feed_poll_votes (
  poll_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (poll_id, user_id),

  FOREIGN KEY (poll_id, option_id)
    REFERENCES feed_poll_options(poll_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_feed_poll_votes_option
ON feed_poll_votes(poll_id, option_id);