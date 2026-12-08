-- Optional music metadata for Stories.
-- Audio files are not stored in PostgreSQL.

ALTER TABLE stories
    ADD COLUMN IF NOT EXISTS music_track_id VARCHAR(160),
    ADD COLUMN IF NOT EXISTS music_start_ms INTEGER,
    ADD COLUMN IF NOT EXISTS music_duration_ms INTEGER,
    ADD COLUMN IF NOT EXISTS music_volume SMALLINT,
    ADD COLUMN IF NOT EXISTS original_audio_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS original_audio_volume SMALLINT NOT NULL DEFAULT 100;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'stories_music_metadata_check'
          AND conrelid = 'stories'::regclass
    ) THEN
        ALTER TABLE stories
            ADD CONSTRAINT stories_music_metadata_check CHECK (
                (
                    music_track_id IS NULL
                    AND music_start_ms IS NULL
                    AND music_duration_ms IS NULL
                    AND music_volume IS NULL
                )
                OR
                (
                    music_track_id IS NOT NULL
                    AND music_start_ms IS NOT NULL
                    AND music_duration_ms IS NOT NULL
                    AND music_volume IS NOT NULL
                    AND music_start_ms >= 0
                    AND music_duration_ms BETWEEN 1 AND 40000
                    AND music_volume BETWEEN 0 AND 100
                    AND (
                        media_type = 'image'
                        OR music_duration_ms <= CEIL(duration_seconds * 1000)
                    )
                )
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'stories_original_audio_volume_check'
          AND conrelid = 'stories'::regclass
    ) THEN
        ALTER TABLE stories
            ADD CONSTRAINT stories_original_audio_volume_check
            CHECK (original_audio_volume BETWEEN 0 AND 100);
    END IF;
END $$;



