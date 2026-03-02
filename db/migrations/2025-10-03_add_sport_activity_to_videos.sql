BEGIN;

DO $$ BEGIN
  CREATE TYPE sport_t AS ENUM ('surf','ski');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE activity_t AS ENUM ('surfing','skiing','snowboarding');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS sport    sport_t    NOT NULL DEFAULT 'surf',
  ADD COLUMN IF NOT EXISTS activity activity_t NULL;

-- helpful indexes for filtering & pagination by id
CREATE INDEX IF NOT EXISTS idx_videos_sport    ON videos (sport);
CREATE INDEX IF NOT EXISTS idx_videos_sport_id ON videos (sport, id DESC);

COMMIT;
