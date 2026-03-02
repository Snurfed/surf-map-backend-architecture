// backend/db/bootstrap.js
const { pool: defaultPool } = require("./index");

// tiny helper – logs once per section
const step = (name) => ({
  async run(client, sql) {
    await client.query(sql);
    console.log(`  • ${name}`);
  },
});

/** NEW: ensure a basic users table BEFORE anything that FK's to it */
async function ensureUsersBase(client) {
  const s = step("users base table + indexes");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email       TEXT NOT NULL UNIQUE,
      password    TEXT NOT NULL,
      username    TEXT UNIQUE,
      bio         TEXT,
      profile_pic TEXT,
      home_spot   TEXT,
      latitude    DOUBLE PRECISION,
      longitude   DOUBLE PRECISION,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS users_email_idx    ON users(LOWER(email));
    CREATE INDEX IF NOT EXISTS users_username_idx ON users(LOWER(username));

    CREATE OR REPLACE FUNCTION users_set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW(); RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_users_updated ON users;
    CREATE TRIGGER trg_users_updated
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION users_set_updated_at();
  `
  );
}

async function ensureNotifications(client) {
  const s = step("notifications + settings + indexes");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS notifications (
      id          BIGSERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type        TEXT    NOT NULL,
      title       TEXT    NOT NULL,
      body        TEXT,
      data        JSONB,
      is_read     BOOLEAN NOT NULL DEFAULT FALSE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS notifications_user_time_idx
      ON notifications (user_id, is_read, created_at DESC);

    CREATE TABLE IF NOT EXISTS notification_settings (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      push_enabled        BOOLEAN NOT NULL DEFAULT TRUE,
      messages            BOOLEAN NOT NULL DEFAULT TRUE,
      wave_alerts         BOOLEAN NOT NULL DEFAULT TRUE,
      quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      quiet_start         TIME    NOT NULL DEFAULT '22:00',
      quiet_end           TIME    NOT NULL DEFAULT '07:00'
    );

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE table_name='notifications'
          AND constraint_name='notifications_type_check'
      ) THEN
        ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
      END IF;
    END$$;

    ALTER TABLE notifications
      ADD CONSTRAINT notifications_type_check
      CHECK (type IN (
        'message','system','wave',
        'follow_request','new_follower','follow_approved','follow_declined'
      ));
  `
  );
}

async function ensureFollowRequests(client) {
  const s = step("follow_requests + indexes");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS follow_requests (
      id BIGSERIAL PRIMARY KEY,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status       TEXT NOT NULL DEFAULT 'pending',
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (requester_id, target_id)
    );
    CREATE INDEX IF NOT EXISTS follow_requests_target_status_idx
      ON follow_requests (target_id, status, created_at DESC);
  `
  );
}

async function ensurePushDevices(client) {
  const s = step("push_devices + index");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS push_devices (
      token      TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform   TEXT NOT NULL CHECK (platform IN ('web','ios','android')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS push_devices_user_idx ON push_devices(user_id);
  `
  );
}

async function ensureWaveSubscriptions(client) {
  const s = step("wave_subscriptions");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS wave_subscriptions (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      spot_id    INTEGER NOT NULL,
      min_height NUMERIC NOT NULL DEFAULT 0,
      max_height NUMERIC NOT NULL DEFAULT 100,
      enabled    BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, spot_id)
    );
  `
  );
}

async function ensureVideosAndEnums(client) {
  const s = step("videos columns + sport_t enum + defaults + indexes");
  await s.run(
    client,
    `
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'sport_t') THEN
        CREATE TYPE sport_t AS ENUM ('surf','ski');
      END IF;
    END$$;

    CREATE TABLE IF NOT EXISTS videos (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

    ALTER TABLE videos
      ADD COLUMN IF NOT EXISTS video_url TEXT,
      ADD COLUMN IF NOT EXISTS image_url TEXT,
      ADD COLUMN IF NOT EXISTS hls_master_url TEXT,
      ADD COLUMN IF NOT EXISTS poster_url TEXT,
      ADD COLUMN IF NOT EXISTS spot_name   TEXT,
      ADD COLUMN IF NOT EXISTS caption     TEXT,
      ADD COLUMN IF NOT EXISTS tags        TEXT[],
      ADD COLUMN IF NOT EXISTS filter_name TEXT,
      ADD COLUMN IF NOT EXISTS music_uri   TEXT,
      ADD COLUMN IF NOT EXISTS metadata    JSONB,
      ADD COLUMN IF NOT EXISTS upload_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS wave_height NUMERIC NULL,
      ADD COLUMN IF NOT EXISTS weather     TEXT,
      ADD COLUMN IF NOT EXISTS wind_direction TEXT,
      ADD COLUMN IF NOT EXISTS crowd_level TEXT;

    DO $$
    BEGIN
      UPDATE videos SET metadata = COALESCE(metadata, '{}'::jsonb);
      BEGIN
        ALTER TABLE videos ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;
        ALTER TABLE videos ALTER COLUMN metadata SET NOT NULL;
      EXCEPTION WHEN others THEN
        NULL;
      END;
    END$$;

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='videos' AND column_name='tags' AND data_type='text'
      ) THEN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='videos' AND column_name='tags_new'
        ) THEN
          ALTER TABLE videos ADD COLUMN tags_new TEXT[];
        END IF;

        UPDATE videos
           SET tags_new = CASE
             WHEN tags IS NULL OR tags = '' THEN ARRAY[]::text[]
             ELSE string_to_array(tags, ',')
           END;

        ALTER TABLE videos DROP COLUMN tags;
        ALTER TABLE videos RENAME COLUMN tags_new TO tags;
      END IF;
    END$$;

    ALTER TABLE videos
      ADD COLUMN IF NOT EXISTS sport    sport_t,
      ADD COLUMN IF NOT EXISTS activity TEXT;

    UPDATE videos SET sport = 'surf'::sport_t WHERE sport IS NULL;

    CREATE INDEX IF NOT EXISTS idx_videos_sport_upload_time
      ON videos (sport, upload_time DESC);

    ALTER TABLE videos
      ADD COLUMN IF NOT EXISTS map_ctx TEXT;

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.videos'::regclass
          AND conname  = 'videos_map_ctx_chk'
      ) THEN
        ALTER TABLE videos DROP CONSTRAINT videos_map_ctx_chk;
      END IF;
    END$$;

    ALTER TABLE videos
      ADD CONSTRAINT videos_map_ctx_chk
      CHECK (map_ctx IN ('surf','snow','river','lake','global'));

    UPDATE videos
       SET map_ctx = CASE sport
                       WHEN 'ski'  THEN 'snow'
                       WHEN 'surf' THEN 'surf'
                       ELSE 'global'
                     END
     WHERE map_ctx IS NULL;

    CREATE INDEX IF NOT EXISTS videos_map_ctx_id_idx
      ON videos(map_ctx, id DESC);
  `
  );
}

async function ensureCommentsLikes(client) {
  const s = step("comments + likes + indexes");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS comments (
      id SERIAL PRIMARY KEY,
      video_id  INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      user_id   INTEGER NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
      comment   TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_comments_video_id ON comments(video_id);

    CREATE TABLE IF NOT EXISTS likes (
      user_id  INTEGER NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
      video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      created_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (user_id, video_id)
    );
    CREATE INDEX IF NOT EXISTS idx_likes_video_id ON likes(video_id);
  `
  );
}

async function ensureSavedMedia(client) {
  const s = step("saved_media (normalize columns + unique indexes)");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS saved_media (
      user_id   INTEGER REFERENCES users(id)   ON DELETE CASCADE,
      video_id  INTEGER REFERENCES videos(id)  ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='saved_media' AND column_name='media_id'
      ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='saved_media' AND column_name='video_id'
      ) THEN
        ALTER TABLE saved_media RENAME COLUMN media_id TO video_id;
      END IF;

      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='saved_media' AND column_name='post_id'
      ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='saved_media' AND column_name='video_id'
      ) THEN
        ALTER TABLE saved_media RENAME COLUMN post_id TO video_id;
      END IF;
    END$$;

    DELETE FROM saved_media a
    USING saved_media b
    WHERE a.ctid < b.ctid
      AND a.user_id = b.user_id
      AND a.video_id = b.video_id;

    CREATE UNIQUE INDEX IF NOT EXISTS saved_media_user_video_uniq
      ON saved_media(user_id, video_id);
    CREATE INDEX IF NOT EXISTS saved_media_user_idx  ON saved_media(user_id);
    CREATE INDEX IF NOT EXISTS saved_media_video_idx ON saved_media(video_id);
  `
  );
}

async function ensureUsersSecurity(client) {
  const s = step("users verification/reset + settings/privacy");
  await s.run(
    client,
    `
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS verify_token_hash TEXT,
      ADD COLUMN IF NOT EXISTS verify_token_expiry TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reset_token TEXT,
      ADD COLUMN IF NOT EXISTS reset_token_expiry TIMESTAMPTZ;

    CREATE INDEX IF NOT EXISTS users_verify_hash_idx ON users(verify_token_hash);

    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS show_activity BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS message_requests TEXT NOT NULL DEFAULT 'everyone',
      ADD COLUMN IF NOT EXISTS blocked_users INTEGER[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS login_alerts BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS require_verification_for_email_change BOOLEAN NOT NULL DEFAULT true;
  `
  );
}

async function ensureMessages(client) {
  const s = step("messages + indexes (thread/shop/listing)");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS messages (
      id BIGSERIAL PRIMARY KEY,
      sender_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_text TEXT    NOT NULL,
      listing_id   INTEGER NULL,
      shop_id      INTEGER NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='messages' AND column_name='timestamp'
      ) THEN
        UPDATE messages
           SET created_at = COALESCE(created_at, "timestamp", NOW())
         WHERE created_at IS NULL;
      ELSE
        UPDATE messages
           SET created_at = COALESCE(created_at, NOW())
         WHERE created_at IS NULL;
      END IF;
    END$$;

    CREATE INDEX IF NOT EXISTS idx_messages_pair_listing
      ON messages (
        LEAST(sender_id, receiver_id),
        GREATEST(sender_id, receiver_id),
        listing_id,
        created_at
      );

    CREATE INDEX IF NOT EXISTS idx_messages_pair_shop
      ON messages (
        LEAST(sender_id, receiver_id),
        GREATEST(sender_id, receiver_id),
        shop_id,
        created_at
      );

    CREATE INDEX IF NOT EXISTS idx_messages_inbox
      ON messages (receiver_id, created_at DESC);
  `
  );
}

async function ensureShops(client) {
  const s = step("shops + clicks + claims + indexes/defaults");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS shops (
      id   SERIAL PRIMARY KEY,
      name TEXT NOT NULL
    );

    ALTER TABLE shops
      ADD COLUMN IF NOT EXISTS owner_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS website_url     TEXT,
      ADD COLUMN IF NOT EXISTS email           TEXT,
      ADD COLUMN IF NOT EXISTS phone           TEXT,
      ADD COLUMN IF NOT EXISTS address         TEXT,
      ADD COLUMN IF NOT EXISTS lat             DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS lng             DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS nearest_spot    TEXT,
      ADD COLUMN IF NOT EXISTS description     TEXT,
      ADD COLUMN IF NOT EXISTS categories      TEXT[],
      ADD COLUMN IF NOT EXISTS logo_path       TEXT,
      ADD COLUMN IF NOT EXISTS status          TEXT,
      ADD COLUMN IF NOT EXISTS is_featured     BOOLEAN,
      ADD COLUMN IF NOT EXISTS sponsored_until TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS created_at      TIMESTAMPTZ DEFAULT NOW();

    UPDATE shops SET status = 'pending' WHERE status IS NULL;
    UPDATE shops SET is_featured = FALSE WHERE is_featured IS NULL;

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='shops' AND column_name='status') THEN
        ALTER TABLE shops
          ALTER COLUMN status SET DEFAULT 'pending',
          ALTER COLUMN status SET NOT NULL;
      END IF;
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='shops' AND column_name='is_featured') THEN
        ALTER TABLE shops
          ALTER COLUMN is_featured SET DEFAULT FALSE,
          ALTER COLUMN is_featured SET NOT NULL;
      END IF;
    END$$;

    CREATE INDEX IF NOT EXISTS shops_lat_lng_idx        ON shops(lat, lng);
    CREATE INDEX IF NOT EXISTS shops_status_idx         ON shops(status);
    CREATE INDEX IF NOT EXISTS shops_featured_status_ix ON shops(is_featured, status);

    CREATE TABLE IF NOT EXISTS shop_clicks (
      id         BIGSERIAL PRIMARY KEY,
      shop_id    INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      source     TEXT,
      utm        JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS shop_clicks_shop_time_idx
      ON shop_clicks(shop_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS shop_claims (
      id                 SERIAL PRIMARY KEY,
      shop_id            INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      requester_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message            TEXT,
      status             TEXT NOT NULL DEFAULT 'pending',
      created_at         TIMESTAMPTZ DEFAULT NOW(),
      decided_at         TIMESTAMPTZ,
      decided_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      admin_note         TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS shop_claims_one_pending_per_user_per_shop
      ON shop_claims(shop_id, requester_user_id)
      WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS shop_claims_shop_idx   ON shop_claims(shop_id);
    CREATE INDEX IF NOT EXISTS shop_claims_status_idx ON shop_claims(status);
  `
  );
}

async function ensureRatings(client) {
  const s = step("ratings + trigger + indexes");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS ratings (
      id           BIGSERIAL PRIMARY KEY,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type  TEXT   NOT NULL CHECK (target_type IN ('shop','listing')),
      target_id    BIGINT NOT NULL,
      rating       INT    NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment      TEXT,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT ratings_unique UNIQUE (user_id, target_type, target_id)
    );

    CREATE INDEX IF NOT EXISTS idx_ratings_target ON ratings (target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_user   ON ratings (user_id);

    CREATE OR REPLACE FUNCTION ratings_set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW(); RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_ratings_updated ON ratings;
    CREATE TRIGGER trg_ratings_updated
      BEFORE UPDATE ON ratings
      FOR EACH ROW EXECUTE FUNCTION ratings_set_updated_at();
  `
  );
}

async function ensureFavorites(client) {
  const s = step("user_favorites + indexes/unique");
  await s.run(
    client,
    `
    CREATE TABLE IF NOT EXISTS user_favorites (
      id SERIAL PRIMARY KEY,
      user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      spot_name TEXT NOT NULL,
      lat DOUBLE PRECISION,
      lng DOUBLE PRECISION,
      region TEXT
    );
    CREATE INDEX IF NOT EXISTS uf_user_idx ON user_favorites(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS user_favorites_unique
      ON user_favorites(user_id, spot_name);
  `
  );
}

async function initDb(pool = defaultPool) {
  const client = await pool.connect();
  console.log("🛠  Running DB bootstrap…");
  try {
    await client.query("BEGIN");

    // MUST come first
    await ensureUsersBase(client);

    await ensureNotifications(client);
    await ensureFollowRequests(client);
    await ensurePushDevices(client);
    await ensureWaveSubscriptions(client);

    await ensureVideosAndEnums(client);
    await ensureCommentsLikes(client);
    await ensureSavedMedia(client);

    await ensureUsersSecurity(client);
    await ensureMessages(client);

    await ensureShops(client);
    await ensureRatings(client);
    await ensureFavorites(client);

    await client.query("COMMIT");
    console.log("✅ DB bootstrap checks complete.");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("❌ DB bootstrap failed:", err.message);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { initDb };
