-- backend/db/migrations/20251123_add_stories_table.sql

BEGIN;

-- Create stories table
CREATE TABLE IF NOT EXISTS stories (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_id   BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  spot_key   TEXT   NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  -- optional simple "seen" array for v1 (you can replace with story_views table later)
  seen_by    BIGINT[] DEFAULT '{}',
  -- soft delete support for stories
  deleted_at TIMESTAMPTZ
);

-- Index to quickly fetch active (non-deleted) stories by spot + expiry
CREATE INDEX IF NOT EXISTS idx_stories_spot_expires
  ON stories (spot_key, expires_at)
  WHERE deleted_at IS NULL;

-- Index to quickly fetch active (non-deleted) stories by user + expiry
CREATE INDEX IF NOT EXISTS idx_stories_user_expires
  ON stories (user_id, expires_at)
  WHERE deleted_at IS NULL;

-- Helpful index if you ever need to quickly look up by media_id
CREATE INDEX IF NOT EXISTS idx_stories_media_id
  ON stories (media_id);

COMMIT;
