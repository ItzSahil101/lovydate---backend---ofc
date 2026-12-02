-- Stories feed performance indexes
-- PostgreSQL 16 compatible

CREATE INDEX IF NOT EXISTS idx_stories_feed_active
ON stories (created_at DESC)
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_profile_photos_feed
ON profile_photos (user_id, is_primary DESC, display_order ASC)
INCLUDE (url);

CREATE INDEX IF NOT EXISTS idx_matches_user_two_active
ON matches (user_two_id, user_one_id)
WHERE unmatched_at IS NULL;
