ALTER TABLE stories
  ALTER COLUMN moderation_status SET DEFAULT 'approved';

UPDATE stories
SET moderation_status = 'approved'
WHERE moderation_status = 'pending';

DROP INDEX IF EXISTS idx_stories_active_visibility;

CREATE INDEX IF NOT EXISTS idx_stories_active_visibility
  ON stories(visibility, created_at DESC)
  WHERE deleted_at IS NULL;
