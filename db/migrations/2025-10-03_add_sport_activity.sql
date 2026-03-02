BEGIN;

-- Enums (idempotent)
DO $$ BEGIN
  CREATE TYPE sport_t AS ENUM ('surf','ski');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE activity_t AS ENUM ('surfing','skiing','snowboarding');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Columns on media
ALTER TABLE media
  ADD COLUMN IF NOT EXISTS sport sport_t,
  ADD COLUMN IF NOT EXISTS activity activity_t;

-- Backfill + default + not null
UPDATE media SET sport = 'surf' WHERE sport IS NULL;
ALTER TABLE media ALTER COLUMN sport SET DEFAULT 'surf';

DO $$ BEGIN
  PERFORM 1 FROM information_schema.columns
  WHERE table_name='media' AND column_name='sport' AND is_nullable='NO';
  IF NOT FOUND THEN
    ALTER TABLE media ALTER COLUMN sport SET NOT NULL;
  END IF;
END $$;

-- Indexes (with/without spot_id)
DO $$
DECLARE has_spot boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='media' AND column_name='spot_id'
  ) INTO has_spot;

  IF has_spot THEN
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot ON media (sport, spot_id);
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot_created ON media (sport, spot_id, created_at DESC);
  ELSE
    CREATE INDEX IF NOT EXISTS idx_media_sport ON media (sport);
    CREATE INDEX IF NOT EXISTS idx_media_sport_created ON media (sport, created_at DESC);
  END IF;
END $$;

COMMIT;
