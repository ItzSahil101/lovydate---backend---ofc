CREATE TABLE IF NOT EXISTS world_chat_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lockdown_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  slow_mode_seconds INTEGER NOT NULL DEFAULT 0
    CHECK (slow_mode_seconds BETWEEN 0 AND 3600),
  lockdown_reason VARCHAR(255),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO world_chat_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;