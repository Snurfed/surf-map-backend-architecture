BEGIN;
DO $$
DECLARE
  has_spot    boolean;
  has_created boolean;
  has_id      boolean;
BEGIN
  SELECT EXISTS(SELECT 1 FROM information_schema.columns
                WHERE table_name='media' AND column_name='spot_id')
    INTO has_spot;

  SELECT EXISTS(SELECT 1 FROM information_schema.columns
                WHERE table_name='media' AND column_name='created_at')
    INTO has_created;

  SELECT EXISTS(SELECT 1 FROM information_schema.columns
                WHERE table_name='media' AND column_name='id')
    INTO has_id;

  -- Prefer created_at when available; otherwise fall back to id DESC.
  IF has_spot AND has_created THEN
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot_created ON media (sport, spot_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot         ON media (sport, spot_id);
  ELSIF has_spot AND has_id THEN
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot_id      ON media (sport, spot_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_media_sport_spot         ON media (sport, spot_id);
  ELSIF has_created THEN
    CREATE INDEX IF NOT EXISTS idx_media_sport_created      ON media (sport, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_media_sport              ON media (sport);
  ELSIF has_id THEN
    CREATE INDEX IF NOT EXISTS idx_media_sport_id           ON media (sport, id DESC);
    CREATE INDEX IF NOT EXISTS idx_media_sport              ON media (sport);
  ELSE
    -- Worst case: just ensure basic sport index exists.
    CREATE INDEX IF NOT EXISTS idx_media_sport              ON media (sport);
  END IF;
END $$;
COMMIT;
