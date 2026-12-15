ALTER TABLE world_members
ADD COLUMN IF NOT EXISTS public_id VARCHAR(5);

DO $$
DECLARE
    member_row RECORD;
    candidate TEXT;
BEGIN
    FOR member_row IN
        SELECT user_id FROM world_members WHERE public_id IS NULL
    LOOP
        LOOP
            candidate := substring(md5(random()::text || clock_timestamp()::text) FROM 1 FOR 5);

            UPDATE world_members
            SET public_id = candidate
            WHERE user_id = member_row.user_id
              AND NOT EXISTS (
                  SELECT 1 FROM world_members
                  WHERE public_id = candidate
              );

            EXIT WHEN FOUND;
        END LOOP;
    END LOOP;
END $$;

ALTER TABLE world_members
ALTER COLUMN public_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_world_members_public_id
ON world_members(public_id);

ALTER TABLE world_members
ADD CONSTRAINT world_members_public_id_format
CHECK (public_id ~ '^[a-f0-9]{5}$');
