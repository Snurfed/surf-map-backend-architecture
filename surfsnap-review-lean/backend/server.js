// backend/server.js
// ─────────────────────────────────────────────────────────────────────────────
// Core requires & env
// ─────────────────────────────────────────────────────────────────────────────
require("dotenv").config();

const express    = require("express");
const http       = require("http");
const socketIo   = require("socket.io");
const path       = require("path");
const fs         = require("fs");
const cors       = require("cors");
const multer     = require("multer");
const nodemailer = require("nodemailer");
const bcrypt     = require("bcryptjs");
const jwt        = require("jsonwebtoken");
const helmet     = require("helmet");
const rateLimit  = require("express-rate-limit");
const pool = require("./db");
const { body, validationResult } = require("express-validator");
const crypto     = require("crypto");
const authenticateToken = require("./authMiddleware");
const marketRoutes = require("./routes/market");
const buildRatingsRouter = require("./routes/ratings");
const settingsRouter = require("./routes/settings"); // removed to avoid duplication
const authExtraRouter = require("./routes/authExtra");
const billingRouter = require("./routes/billing");

// For endpoints that only need fields (no files) from multipart/form-data
const parseFormFieldsOnly = multer().none();

// optional fetch fallback (Node < 18)
let fetchFn = globalThis.fetch;
if (!fetchFn) {
  fetchFn = (...args) => import("node-fetch").then(m => m.default(...args));
}

// ffmpeg + ffprobe (Apple Silicon safe)
const ffmpeg            = require("fluent-ffmpeg");
const ffmpegInstaller   = require("@ffmpeg-installer/ffmpeg");
const ffprobeInstaller  = require("@ffprobe-installer/ffprobe");
ffmpeg.setFfmpegPath(ffmpegInstaller.path);
ffmpeg.setFfprobePath(ffprobeInstaller.path);

// Optional: HEIC conversion. If not installed, we’ll skip gracefully.
let sharp = null;
try { sharp = require("sharp"); } catch {
  console.warn("ℹ️  'sharp' not installed — HEIC/HEIF files will not convert to JPG.");
}

// ─────────────────────────────────────────────────────────────────────────────
/** Config */
// ─────────────────────────────────────────────────────────────────────────────
const PORT          = process.env.PORT || 3001;
const SECRET_KEY    = process.env.JWT_SECRET || "supersecretkey";
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:3000";
const ABS_BASE      = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";
const IS_PROD       = process.env.NODE_ENV === "production";

// ─────────────────────────────────────────────────────────────────────────────
/** App / Server / Socket */
// ─────────────────────────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);
const io     = socketIo(server, { cors: { origin: CLIENT_ORIGIN } });

// ─────────────────────────────────────────────────────────────────────────────
// Socket.IO handshake diagnostics + optional JWT decode
// ─────────────────────────────────────────────────────────────────────────────
io.use((socket, next) => {
  if (!IS_PROD) {
    const hdrAuth = socket.handshake.headers["authorization"] || socket.handshake.headers["Authorization"];
    const hdrX    = socket.handshake.headers["x-auth"] || socket.handshake.headers["x-auth-token"];
    const authTok = socket.handshake.auth?.token;
    console.log("🔐 WS hdr Authorization:", hdrAuth);
    console.log("🔐 WS hdr X-Auth:", hdrX);
    console.log("🔐 WS auth.token:", authTok);
    try {
      const raw =
        (hdrAuth && hdrAuth.replace(/^Bearer\s+/i, "")) ||
        hdrX ||
        authTok ||
        null;
      if (raw) {
        const decoded = jwt.verify(raw, SECRET_KEY);
        socket.userId = decoded.userId;
        console.log("👤 WS decoded userId:", socket.userId);
      } else {
        console.log("⚠️  WS: no token provided on handshake");
      }
    } catch (e) {
      console.log("❌ WS token invalid:", e.message);
    }
  }
  next();
});

const ALLOWED_ORIGINS = [
    CLIENT_ORIGIN,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ].filter(Boolean);
  
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        return cb(null, true); // relaxed for local dev
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "x-auth-token", "x-admin-key"],
      exposedHeaders: ["Authorization"],
    })
  );
  app.options("*", cors());

app.use("/api/shops", require("./routes/shops"));

// Basic security headers (allow cross-origin resource policy for /uploads later)
app.disable("x-powered-by");
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

// Simple health check
app.get("/api/ping", (_req, res) => res.json({ ok: true }));

// ─────────────────────────────────────────────────────────────────────────────
// Ensure upload dirs exist
// ─────────────────────────────────────────────────────────────────────────────
const ensureUploadDirs = () => {
  [
    path.join(__dirname, "uploads"),
    path.join(__dirname, "uploads/thumbs"),
    path.join(__dirname, "uploads/chat"),
    path.join(__dirname, "uploads/profile_pics"),
    path.join(__dirname, "uploads/shops/logos"),
    path.join(__dirname, "uploads/market"),
    path.join(__dirname, "data"),
  ].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      console.log(`📁 Created missing directory: ${dir}`);
    }
  });
};
ensureUploadDirs();


// Minimal bootstrap migration + optional seed
async function initDb() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ───────── Videos (ensure flexible media columns) ─────────
    await client.query(`
      ALTER TABLE videos
        ADD COLUMN IF NOT EXISTS video_url TEXT,
        ADD COLUMN IF NOT EXISTS image_url TEXT
    `);
    // make video_url nullable if an old schema had NOT NULL
    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_name='videos' AND column_name='video_url' AND is_nullable='NO'
        ) THEN
          ALTER TABLE videos ALTER COLUMN video_url DROP NOT NULL;
        END IF;
      END$$;
    `);

    // ───────── Comments / Likes ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS comments (
        id SERIAL PRIMARY KEY,
        video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        user_id  INTEGER NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
        comment  TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS likes (
        user_id  INTEGER NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
        video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (user_id, video_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_comments_video_id ON comments(video_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_likes_video_id    ON likes(video_id)`);

    // ───────── Users (verification/reset) ─────────
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS verify_token_hash TEXT,
        ADD COLUMN IF NOT EXISTS verify_token_expiry TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS reset_token TEXT,
        ADD COLUMN IF NOT EXISTS reset_token_expiry TIMESTAMPTZ
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS users_verify_hash_idx ON users(verify_token_hash)`);

    // ───────── Messages (with listing/shop context) ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id BIGSERIAL PRIMARY KEY,
        sender_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        receiver_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_text TEXT    NOT NULL,
        listing_id   INTEGER NULL,
        shop_id      INTEGER NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Backfill created_at from an old "timestamp" column if it existed
    await client.query(`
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
    `);

    // Helpful indexes for fast thread loads
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_pair_listing
        ON messages (
          LEAST(sender_id, receiver_id),
          GREATEST(sender_id, receiver_id),
          listing_id,
          created_at
        )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_pair_shop
        ON messages (
          LEAST(sender_id, receiver_id),
          GREATEST(sender_id, receiver_id),
          shop_id,
          created_at
        )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_inbox
        ON messages (receiver_id, created_at DESC)
    `);

    // ───────── Shops (directory) ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS shops (
        id   SERIAL PRIMARY KEY,
        name TEXT NOT NULL
      )
    `);
    await client.query(`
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
        ADD COLUMN IF NOT EXISTS created_at      TIMESTAMPTZ DEFAULT NOW()
    `);
    await client.query(`UPDATE shops SET status = 'pending' WHERE status IS NULL`);
    await client.query(`UPDATE shops SET is_featured = FALSE WHERE is_featured IS NULL`);
    await client.query(`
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
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS shops_lat_lng_idx        ON shops(lat, lng)`);
    await client.query(`CREATE INDEX IF NOT EXISTS shops_status_idx         ON shops(status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS shops_featured_status_ix ON shops(is_featured, status)`);

    // ───────── Shop clicks / claims ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS shop_clicks (
        id         BIGSERIAL PRIMARY KEY,
        shop_id    INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
        user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        source     TEXT,
        utm        JSONB,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS shop_clicks_shop_time_idx
      ON shop_clicks(shop_id, created_at DESC)
    `);

    await client.query(`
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
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS shop_claims_one_pending_per_user_per_shop
      ON shop_claims(shop_id, requester_user_id)
      WHERE status = 'pending'
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS shop_claims_shop_idx   ON shop_claims(shop_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS shop_claims_status_idx ON shop_claims(status)`);

    // ───────── Ratings (shops + listings) ─────────
    await client.query(`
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
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ratings_target ON ratings (target_type, target_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_ratings_user   ON ratings (user_id)`);
    await client.query(`
      CREATE OR REPLACE FUNCTION ratings_set_updated_at()
      RETURNS TRIGGER AS $$
      BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
      $$ LANGUAGE plpgsql;
    `);
    await client.query(`
      DROP TRIGGER IF EXISTS trg_ratings_updated ON ratings;
      CREATE TRIGGER trg_ratings_updated
      BEFORE UPDATE ON ratings
      FOR EACH ROW EXECUTE FUNCTION ratings_set_updated_at();
    `);

    // ───────── User favorites unique index (prevent dupes) ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_favorites (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        spot_name TEXT NOT NULL,
        lat DOUBLE PRECISION,
        lng DOUBLE PRECISION,
        region TEXT
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS uf_user_idx ON user_favorites(user_id)`);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS user_favorites_unique
      ON user_favorites(user_id, spot_name)
    `);

    // ───────── Settings / Security columns ─────────
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS show_activity BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS message_requests TEXT NOT NULL DEFAULT 'everyone',
        ADD COLUMN IF NOT EXISTS blocked_users INTEGER[] NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS login_alerts BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS require_verification_for_email_change BOOLEAN NOT NULL DEFAULT true
    `);

    await client.query("COMMIT");
    console.log("✅ DB bootstrap checks complete.");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("❌ DB bootstrap failed:", e);
    throw e;
  } finally {
    client.release();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CORS (single, consolidated)
// ─────────────────────────────────────────────────────────────────────────────


// Body parsers
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Dev-only request auth header logger
if (!IS_PROD) {
  app.use("/api", (req, _res, next) => {
    console.log("🔐 Auth hdr:", req.headers.authorization);
    console.log("🔐 X-Auth:", req.headers["x-auth-token"]);
    next();
  });
}

// --- DIAG: log all message posts/gets
app.use("/api/messages", (req, _res, next) => {
  if (!IS_PROD) {
    console.log("📩 /api/messages", req.method, req.path);
    console.log("   headers.authorization:", req.headers.authorization);
    if (req.method !== "GET") {
      console.log("   body:", JSON.stringify(req.body));
    }
  }
  next();
});

const messagesRoute = require("./routes/messages");
app.use("/api/messages", messagesRoute);


app.use("/api", settingsRouter);
// Removed settingsRouter to avoid overlap; keeping authExtra & billing routers.
app.use("/api", authExtraRouter);
app.use("/api", billingRouter);

// ─────────────────────────────────────────────────────────────────────────────
/** Helpers */
// ─────────────────────────────────────────────────────────────────────────────
const uploadsRoot = path.join(__dirname, "uploads");

function toPublicUrl(u) {
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  const clean = String(u).replace(/^\/+/, "");
  return `${ABS_BASE}/${clean}`;
}
function safeParseMeta(m) {
  try { return typeof m === "string" ? JSON.parse(m) : (m || {}); }
  catch { return {}; }
}
function canonicalEmail(e) { return (e || "").trim().toLowerCase(); }
function makeVerifyToken() {
  const token   = crypto.randomBytes(32).toString("hex");
  const hash    = crypto.createHash("sha256").update(token).digest("hex");
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h
  return { token, hash, expires };
}
async function verifyTurnstile(responseToken, ip) {
  if (!process.env.TURNSTILE_SECRET) return true;
  const params = new URLSearchParams();
  params.append("secret", process.env.TURNSTILE_SECRET);
  params.append("response", responseToken || "");
  if (ip) params.append("remoteip", ip);
  const r = await fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", body: params
  });
  const data = await r.json().catch(() => ({}));
  return !!data.success;
}
function buildVerifyLink(token) {
  const base = CLIENT_ORIGIN.replace(/\/+$/, "");
  return `${base}/verify-email?token=${encodeURIComponent(token)}`;
}
// normalize DB rows to unified media shape
function mergeNormalized(row) {
  const meta = safeParseMeta(row.metadata);
  const toAbs = (u) => (u ? toPublicUrl(u) : null);
  const rawVideo = row.video_url || null;
  const rawImage = row.image_url || null;

  const primaryUrl = toAbs(rawImage) || toAbs(rawVideo) || toAbs(meta.thumbnailUrl);
  const mediaTypeHint = (meta.mediaType || "").toLowerCase();
  const ext = String(primaryUrl || "")
    .split("?")[0].split("#")[0].split(".").pop().toLowerCase();
  const isImageByExt = /^(jpe?g|png|webp|gif|heic|heif|jfif)$/.test(ext);
  const isVideoByExt = /^(mp4|mov|webm|m4v|m3u8|ts)$/.test(ext);
  const isImage = mediaTypeHint === "image" || (!mediaTypeHint && isImageByExt);
  const isVideo = mediaTypeHint === "video" || (!mediaTypeHint && isVideoByExt);

  const mergedMeta = {
    ...meta,
    spotName: row.spot_name || meta.spotName || "Unknown Spot",
    date:
      meta.date ||
      (row.upload_time ? new Date(row.upload_time).toISOString().split("T")[0] : ""),
    waveHeight: row.wave_height ?? meta.waveHeight ?? "",
    weather: row.weather ?? meta.weather ?? "",
    windDirection: row.wind_direction ?? meta.windDirection ?? "",
    crowd: row.crowd_level ?? meta.crowd ?? "",
    description: meta.description || row.caption || "",
    overlays: Array.isArray(meta.overlays) ? meta.overlays : [],
    thumbnailUrl: toAbs(meta.thumbnailUrl) || (isImage ? toAbs(rawImage) : null),
    mediaType: isImage ? "image" : isVideo ? "video" : (meta.mediaType || ""),
  };

  return {
    id: row.id,
    user_id: row.user_id,
    spot_name: row.spot_name,
    video_url: toAbs(rawVideo),
    image_url: toAbs(rawImage),
    upload_time: row.upload_time,
    caption: row.caption,
    tags: row.tags,
    filter_name: row.filter_name,
    music_uri: row.music_uri,
    metadata: mergedMeta,
  };
}
function tryGetAuthUserId(req) {
  const fromReq = req.user?.userId ?? req.user?.id;
  if (fromReq) return fromReq;
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const decoded = jwt.verify(token, SECRET_KEY);
    return decoded.userId ?? null;
  } catch {
    return null;
  }
}
// NEW: used by several routes (including change-password / blocked users)
function authUserId(req) {
  return req.user?.userId ?? req.user?.id ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Static: /uploads (single mount; byte ranges; content-type map; cache)
// ─────────────────────────────────────────────────────────────────────────────
app.use(
  "/uploads",
  (req, res, next) => {
    res.setHeader("Accept-Ranges", "bytes"); // media scrubbing
    if (/\.jpeg(\b|$)/i.test(req.url)) req.url = req.url.replace(/\.jpeg(\b|$)/i, ".jpg");
    next();
  },
  express.static(uploadsRoot, {
    setHeaders(res, filePath) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      const ext = path.extname(filePath).slice(1).toLowerCase();
      const map = {
        mov: "video/quicktime",
        mp4: "video/mp4",
        m4v: "video/mp4",
        webm: "video/webm",
        m3u8: "application/vnd.apple.mpegurl",
        ts: "video/mp2t",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        gif: "image/gif",
        heic: "image/heic",
        heif: "image/heif",
        webp: "image/webp",
      };
      if (map[ext]) res.type(map[ext]);
    },
  })
);

// If you use COOP/COEP globally, keep them OFF for /uploads; safe defaults
app.use((req, res, next) => {
  if (!req.path.startsWith("/uploads")) {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    // res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  }
  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// Marketplace
// ─────────────────────────────────────────────────────────────────────────────
app.use("/api/market", marketRoutes);

// Ratings (shops + listings)
app.use("/api", buildRatingsRouter(pool, authenticateToken));

// ─────────────────────────────────────────────────────────────────────────────
// Surf Shops CRUD + Logo upload
// ─────────────────────────────────────────────────────────────────────────────
const SHOP_LOGO_DIR = path.join(__dirname, "uploads/shops/logos");
const shopLogoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, SHOP_LOGO_DIR),
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}-${file.originalname.replace(/[^\w.\-]/g, "_")}`;
    cb(null, safe);
  },
});
const uploadShopLogo = multer({
  storage: shopLogoStorage,
  fileFilter: (_req, file, cb) => {
    if ((file.mimetype || "").startsWith("image/")) return cb(null, true);
    return cb(new Error("Logo must be an image"));
  },
});

// Create a shop (auto-approve)
app.post(
  "/api/shops",
  uploadShopLogo.single("logo"),
  [
    body("name").isLength({ min: 2 }).trim(),
    body("website_url").optional({ nullable: true }).isString().trim(),
    body("email").optional({ nullable: true }).isEmail().normalizeEmail(),
    body("phone").optional({ nullable: true }).isString().trim(),
    body("address").optional({ nullable: true }).isString().trim(),
    body("lat").optional({ nullable: true }).isFloat({ min: -90, max: 90 }),
    body("lng").optional({ nullable: true }).isFloat({ min: -180, max: 180 }),
    body("nearest_spot").optional({ nullable: true }).isString().trim(),
    body("description").optional({ nullable: true }).isString().trim(),
    body("categories").optional({ nullable: true }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    // categories: JSON or CSV
    let categories = [];
    const rawCats = req.body.categories;
    if (Array.isArray(rawCats)) categories = rawCats;
    else if (typeof rawCats === "string") {
      try { categories = JSON.parse(rawCats); } catch { categories = rawCats.split(","); }
      categories = categories.map(s => String(s).trim()).filter(Boolean);
    }

    let website_url = req.body.website_url || null;
    if (website_url && !/^https?:\/\//i.test(website_url)) website_url = `https://${website_url}`;

    const owner_user_id = tryGetAuthUserId(req);
    const logo_path     = req.file ? path.relative(__dirname, req.file.path) : null;

    try {
      const { rows } = await pool.query(
        `INSERT INTO shops
           (owner_user_id, name, website_url, email, phone, address, lat, lng,
            nearest_spot, description, categories, logo_path, status, is_featured)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'approved',false)
         RETURNING *`,
        [
          owner_user_id || null,
          String(req.body.name).trim(),
          website_url,
          req.body.email || null,
          req.body.phone || null,
          req.body.address || null,
          req.body.lat ?? null,
          req.body.lng ?? null,
          req.body.nearest_spot || null,
          req.body.description || null,
          categories,
          logo_path,
        ]
      );

      const row = rows[0];
      res.json({ ok: true, shop: { ...row, logo_url: row.logo_path ? toPublicUrl(row.logo_path) : null } });
    } catch (e) {
      console.error("Create shop failed:", e);
      res.status(500).json({ ok: false, error: "Server error" });
    }
  }
);

// Edit a shop (owner or admin)
app.patch(
  "/api/shops/:id",
  uploadShopLogo.single("logo"),
  authenticateToken,
  async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

    const me = req.user.userId;
    const isAdmin = !!ADMIN_API_KEY && req.headers["x-admin-key"] === ADMIN_API_KEY;

    // categories accept CSV or JSON
    let categories = null;
    if (req.body.categories !== undefined) {
      const rawCats = req.body.categories;
      if (Array.isArray(rawCats)) categories = rawCats;
      else if (typeof rawCats === "string") {
        try {
          const parsed = JSON.parse(rawCats);
          categories = Array.isArray(parsed) ? parsed : String(rawCats).split(",");
        } catch {
          categories = String(rawCats).split(",");
        }
        categories = categories.map((s) => String(s).trim()).filter(Boolean);
      } else {
        categories = [];
      }
    }

    // normalize website
    let website_url = req.body.website_url;
    if (website_url && !/^https?:\/\//i.test(website_url)) website_url = `https://${website_url}`;

    try {
      const cur = await pool.query(`SELECT id, owner_user_id, logo_path FROM shops WHERE id=$1`, [id]);
      if (!cur.rows.length) return res.status(404).json({ error: "Not found" });
      const shop = cur.rows[0];
      if (!isAdmin && shop.owner_user_id !== me) return res.status(403).json({ error: "Forbidden" });

      let logo_path = shop.logo_path;
      if (req.file) {
        // delete old logo if exists
        if (logo_path) {
          const abs = path.join(__dirname, logo_path);
          fs.unlink(abs, () => {});
        }
        logo_path = path.relative(__dirname, req.file.path);
      }

      const fields = {
        name: req.body.name,
        website_url,
        phone: req.body.phone,
        address: req.body.address,
        nearest_spot: req.body.nearest_spot,
        description: req.body.description,
        categories,
        logo_path,
      };

      const cols = [];
      const vals = [];
      let idx = 1;
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined) continue; // not provided -> keep existing
        cols.push(`${k} = $${idx++}`);
        vals.push(v);
      }
      if (cols.length === 0) {
        const refreshed = await pool.query(`SELECT * FROM shops WHERE id=$1`, [id]);
        const row = refreshed.rows[0];
        return res.json({ ok: true, shop: { ...row, logo_url: row.logo_path ? toPublicUrl(row.logo_path) : null } });
      }
      vals.push(id);

      const { rows } = await pool.query(
        `UPDATE shops SET ${cols.join(", ")} WHERE id = $${idx} RETURNING *`,
        vals
      );

      const row = rows[0];
      res.json({ ok: true, shop: { ...row, logo_url: row.logo_path ? toPublicUrl(row.logo_path) : null } });
    } catch (e) {
      console.error("Update shop failed:", e);
      res.status(500).json({ error: "Server error" });
    }
  }
);

// Fetch approved shops (include no-coord rows when bounding so new posts appear)
app.get("/api/shops", async (req, res) => {
  const f = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const n = f(req.query.n), s = f(req.query.s), e = f(req.query.e), w = f(req.query.w);
  const minLat = f(req.query.minLat) ?? s;
  const maxLat = f(req.query.maxLat) ?? n;
  const minLng = f(req.query.minLng) ?? w;
  const maxLng = f(req.query.maxLng) ?? e;
  const hasBox = [minLat, maxLat, minLng, maxLng].every((v) => v != null);

  try {
    let rows;
    if (hasBox) {
      rows = (await pool.query(
        `SELECT s.*,
                COALESCE(avg_tbl.avg, 0)::float8 AS avg_rating,
                COALESCE(avg_tbl.count, 0)::int   AS rating_count
           FROM shops s
           LEFT JOIN LATERAL (
             SELECT AVG(r.rating) AS avg, COUNT(*) AS count
             FROM ratings r
             WHERE r.target_type = 'shop' AND r.target_id = s.id
           ) AS avg_tbl ON TRUE
          WHERE s.status='approved'
            AND (
              (s.lat BETWEEN $1 AND $2 AND s.lng BETWEEN $3 AND $4)
              OR s.lat IS NULL OR s.lng IS NULL
            )
          ORDER BY (CASE WHEN s.is_featured THEN 1 ELSE 0 END) DESC, s.created_at DESC
          LIMIT 500`,
        [minLat, maxLat, minLng, maxLng]
      )).rows;
    } else {
      rows = (await pool.query(
        `SELECT s.*,
                COALESCE(avg_tbl.avg, 0)::float8 AS avg_rating,
                COALESCE(avg_tbl.count, 0)::int   AS rating_count
           FROM shops s
           LEFT JOIN LATERAL (
             SELECT AVG(r.rating) AS avg, COUNT(*) AS count
             FROM ratings r
             WHERE r.target_type = 'shop' AND r.target_id = s.id
           ) AS avg_tbl ON TRUE
          WHERE s.status='approved'
          ORDER BY (CASE WHEN s.is_featured THEN 1 ELSE 0 END) DESC, s.created_at DESC
          LIMIT 200`
      )).rows;
    }
    res.json(rows.map(r => ({ ...r, logo_url: r.logo_path ? toPublicUrl(r.logo_path) : null })));
  } catch (e) {
    console.error("Fetch shops failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Track outbound click
app.post("/api/shops/:id/click", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const userId = tryGetAuthUserId(req);
  const source = req.body?.source || "map_popup";
  const utm = typeof req.body?.utm === "object" ? req.body.utm : null;
  try {
    await pool.query(
      `INSERT INTO shop_clicks (shop_id, user_id, source, utm)
       VALUES ($1,$2,$3,$4)`,
      [id, userId, source, utm]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error("Shop click failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Approve / Reject / Feature (admin)
app.patch("/api/shops/:id/status", async (req, res) => {
  if (!ADMIN_API_KEY || req.headers["x-admin-key"] !== ADMIN_API_KEY) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const id = Number(req.params.id);
  const { status, is_featured, sponsored_until } = req.body || {};
  if (!id || !status) return res.status(400).json({ error: "id and status required" });
  if (!["pending", "approved", "rejected"].includes(String(status))) {
    return res.status(400).json({ error: "invalid status" });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE shops
         SET status=$1,
             is_featured=COALESCE($2, is_featured),
             sponsored_until=COALESCE($3, sponsored_until)
       WHERE id=$4
       RETURNING *`,
      [status, typeof is_featured === "boolean" ? is_featured : null, sponsored_until || null, id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    const row = rows[0];
    res.json({ ok: true, shop: { ...row, logo_url: row.logo_path ? toPublicUrl(row.logo_path) : null } });
  } catch (e) {
    console.error("Update shop status failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Delete shop (owner or admin)
app.delete("/api/shops/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const userId = tryGetAuthUserId(req);
  const isAdmin = !!ADMIN_API_KEY && req.headers["x-admin-key"] === ADMIN_API_KEY;
  try {
    const { rows } = await pool.query(
      `SELECT id, owner_user_id, logo_path FROM shops WHERE id=$1`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    const shop = rows[0];
    if (!isAdmin && (!userId || shop.owner_user_id !== userId)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    await pool.query(`DELETE FROM shops WHERE id=$1`, [id]);
    if (shop.logo_path) {
      const absLogo = path.join(__dirname, shop.logo_path);
      fs.unlink(absLogo, (err) => {
        if (err) console.warn("⚠️ Couldn't delete logo:", absLogo, err.message);
      });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error("❌ Delete shop failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Claim shop ownership (force via admin optional)
app.post("/api/shops/:id/claim", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const userId = req.user.userId;
  const force = !!req.body?.force;
  const isAdmin = force && !!ADMIN_API_KEY && req.headers["x-admin-key"] === ADMIN_API_KEY;
  try {
    const { rows } = await pool.query(
      `SELECT id, owner_user_id FROM shops WHERE id=$1`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    const currentOwner = rows[0].owner_user_id;
    if (currentOwner && !isAdmin) {
      return res.status(409).json({ error: "Shop already claimed" });
    }
    const { rows: updated } = await pool.query(
      `UPDATE shops SET owner_user_id=$1 WHERE id=$2 RETURNING *`,
      [userId, id]
    );
    res.json({ ok: true, shop: updated[0] });
  } catch (e) {
    console.error("❌ Claim shop failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Soft claim request
app.post("/api/shops/:id/claim-request", authenticateToken, async (req, res) => {
  const shopId = Number(req.params.id);
  if (!Number.isFinite(shopId)) return res.status(400).json({ error: "Bad id" });
  const requesterId = req.user.userId;
  const message = (req.body?.message || "").toString().slice(0, 2000);
  try {
    const { rows: shops } = await pool.query(
      `SELECT id FROM shops WHERE id=$1`,
      [shopId]
    );
    if (!shops.length) return res.status(404).json({ error: "Shop not found" });

    const { rows } = await pool.query(
      `INSERT INTO shop_claims (shop_id, requester_user_id, message)
       VALUES ($1, $2, $3)
       ON CONFLICT ON CONSTRAINT shop_claims_one_pending_per_user_per_shop
       DO NOTHING
       RETURNING *`,
      [shopId, requesterId, message || null]
    );
    if (!rows.length) {
      return res.status(409).json({ error: "You already have a pending claim for this shop" });
    }
    res.json({ ok: true, claim: rows[0] });
  } catch (e) {
    console.error("❌ Create claim failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: list claims
app.get("/api/shops/claims", async (req, res) => {
  if (!ADMIN_API_KEY || req.headers["x-admin-key"] !== ADMIN_API_KEY) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const status = (req.query.status || "pending").toString();
  const shopId = req.query.shop_id ? Number(req.query.shop_id) : null;
  const requesterId = req.query.requester_user_id ? Number(req.query.requester_user_id) : null;
  let limit = req.query.limit ? Number(req.query.limit) : 50;
  if (!Number.isFinite(limit) || limit <= 0) limit = 50;
  if (limit > 200) limit = 200;
  const where = ["1=1"];
  const args = [];
  if (status) { args.push(status); where.push(`status=$${args.length}`); }
  if (Number.isFinite(shopId)) { args.push(shopId); where.push(`shop_id=$${args.length}`); }
  if (Number.isFinite(requesterId)) { args.push(requesterId); where.push(`requester_user_id=$${args.length}`); }
  args.push(limit);
  try {
    const { rows } = await pool.query(
      `SELECT c.*, s.name AS shop_name, s.owner_user_id AS current_owner
         FROM shop_claims c
         JOIN shops s ON s.id = c.shop_id
        WHERE ${where.join(" AND ")}
        ORDER BY c.created_at ASC
        LIMIT $${args.length}`,
      args
    );
    res.json(rows);
  } catch (e) {
    console.error("❌ List claims failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Admin: decide claim
app.patch("/api/shops/claims/:claimId", async (req, res) => {
  if (!ADMIN_API_KEY || req.headers["x-admin-key"] !== ADMIN_API_KEY) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const claimId = Number(req.params.claimId);
  if (!Number.isFinite(claimId)) return res.status(400).json({ error: "Bad id" });
  const newStatus = String(req.body?.status || "").toLowerCase();
  if (!["approved", "rejected"].includes(newStatus)) {
    return res.status(400).json({ error: "status must be 'approved' or 'rejected'" });
  }
  const adminNote = (req.body?.admin_note || "").toString().slice(0, 2000);
  const reassign = req.body?.reassign_on_approve !== false; // default true
  try {
    const { rows: claimRows } = await pool.query(
      `SELECT c.*, s.owner_user_id AS current_owner
         FROM shop_claims c
         JOIN shops s ON s.id = c.shop_id
        WHERE c.id=$1`,
      [claimId]
    );
    if (!claimRows.length) return res.status(404).json({ error: "Claim not found" });
    const claim = claimRows[0];
    if (claim.status !== "pending") {
      return res.status(409).json({ error: `Claim already ${claim.status}` });
    }
    const { rows: updatedClaims } = await pool.query(
      `UPDATE shop_claims
          SET status=$1,
              decided_at=NOW(),
              decided_by_user_id=NULL,
              admin_note=COALESCE($2, admin_note)
        WHERE id=$3
        RETURNING *`,
      [newStatus, adminNote || null, claimId]
    );
    if (newStatus === "approved" && reassign) {
      await pool.query(`UPDATE shops SET owner_user_id=$1 WHERE id=$2`,
        [claim.requester_user_id, claim.shop_id]
      );
      await pool.query(
        `UPDATE shop_claims
            SET status='rejected', decided_at=NOW(),
                admin_note=COALESCE(admin_note,'Auto-rejected: ownership reassigned to another requester')
          WHERE shop_id=$1 AND status='pending' AND id <> $2`,
        [claim.shop_id, claimId]
      );
    }
    res.json({ ok: true, claim: updatedClaims[0] });
  } catch (e) {
    console.error("❌ Decide claim failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// GET one shop
app.get("/api/shops/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  try {
    const { rows } = await pool.query(`SELECT * FROM shops WHERE id=$1`, [id]);
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    const row = rows[0];
    res.json({ ...row, logo_url: row.logo_path ? toPublicUrl(row.logo_path) : null });
  } catch (e) {
    console.error("GET /api/shops/:id failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Video thumbnail endpoint
// ─────────────────────────────────────────────────────────────────────────────
app.get("/api/video-thumb", async (req, res) => {
  try {
    const src = req.query.src ? String(req.query.src) : "";
    if (!src) return res.status(400).json({ error: "Missing src" });

    const uploadsDir = path.join(__dirname, "uploads");

    const input = (src.startsWith("/uploads/") || src.startsWith("uploads/"))
      ? path.join(__dirname, src.replace(/^\//, ""))
      : path.join(uploadsDir, src);

    const normalized = path.normalize(input);
    if (!normalized.startsWith(uploadsDir)) {
      return res.status(400).json({ error: "Invalid path" });
    }
    if (!fs.existsSync(normalized)) {
      return res.status(404).json({ error: "Not found" });
    }

    const thumbsDir = path.join(uploadsDir, "thumbs");
    if (!fs.existsSync(thumbsDir)) fs.mkdirSync(thumbsDir, { recursive: true });

    const key = crypto.createHash("md5").update(normalized).digest("hex");
    const outPath = path.join(thumbsDir, `${key}.jpg`);

    const send = () => {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.type("jpg").sendFile(outPath);
    };

    if (fs.existsSync(outPath)) return send();

    ffmpeg(normalized)
      .on("end", send)
      .on("error", (e) => {
        console.error("ffmpeg thumb error:", e.message);
        res.status(500).json({ error: "thumb_failed" });
      })
      .screenshots({
        timemarks: ["1"],
        filename: path.basename(outPath),
        folder: thumbsDir,
        size: "640x?"
      });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

app.get("/api/thumb", (req, res) => {
  const src = req.query.src || "";
  return res.redirect(307, `/api/video-thumb?src=${encodeURIComponent(src)}`);
});

// ─────────────────────────────────────────────────────────────────────────────
// General uploads (videos/images/HLS m3u8)
// ─────────────────────────────────────────────────────────────────────────────
const EXT_FROM_MIME = {
  "image/jpeg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png":  ".png",
  "image/webp": ".webp",
  "image/gif":  ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "video/mp4":       ".mp4",
  "video/quicktime": ".mov",
  "video/webm":      ".webm",
  "application/x-mpegURL": ".m3u8",
  "application/vnd.apple.mpegurl": ".m3u8",
};
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsRoot),
  filename: (_req, file, cb) => {
    const rawBase = path.basename(file.originalname, path.extname(file.originalname)) || "upload";
    let ext = EXT_FROM_MIME[file.mimetype] || path.extname(file.originalname).toLowerCase();
    if (ext === ".jpeg") ext = ".jpg";
    cb(null, `${Date.now()}-${rawBase}${ext}`);
  },
});
const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    const ok =
      file.mimetype.startsWith("video/") ||
      file.mimetype.startsWith("image/") ||
      file.mimetype === "application/x-mpegURL" ||
      file.mimetype === "application/vnd.apple.mpegurl";
    cb(ok ? null : new Error(`Only image, video, or HLS manifest allowed. Got ${file.mimetype}`), ok);
  },
  limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GB
});

// Profile picture uploads (store relative path)
const profilePicStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(__dirname, "uploads/profile_pics");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    let ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".jpeg") ext = ".jpg";
    cb(null, `profile-${Date.now()}${ext}`);
  },
});
const uploadProfilePic = multer({
  storage: profilePicStorage,
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png"];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Invalid file type. Only JPG and PNG allowed."));
    }
    cb(null, true);
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Email (Gmail)
// ─────────────────────────────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD },
});

// ─────────────────────────────────────────────────────────────────────────────
// Media APIs
// ─────────────────────────────────────────────────────────────────────────────
app.post("/api/upload-profile-pic", uploadProfilePic.single("profilePic"), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const decoded = jwt.verify(token, SECRET_KEY);
    const userId = decoded.userId;

    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const profileRel = path.join("uploads", "profile_pics", req.file.filename);
    await pool.query("UPDATE users SET profile_pic = $1 WHERE id = $2", [profileRel, userId]);
    res.json({ success: true, profilePicUrl: toPublicUrl(profileRel) });
  } catch (error) {
    console.error("🚨 Error uploading profile picture:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Current user's videos (AUTH) — normalized
app.get("/api/user-videos", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const { userId } = jwt.verify(token, SECRET_KEY);
    const { rows } = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
       FROM videos
       WHERE user_id = $1
       ORDER BY upload_time DESC`,
      [userId]
    );
    res.json(rows.map(mergeNormalized));
  } catch (error) {
    console.error("❌ Error fetching user videos:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Get single video by ID (AUTH) — normalized
app.get("/api/videos/:id", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const { userId } = jwt.verify(token, SECRET_KEY);
    const videoId = parseInt(req.params.id, 10);

    const result = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
       FROM videos
       WHERE id = $1 AND user_id = $2`,
      [videoId, userId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Video not found or unauthorized" });

    res.json(mergeNormalized(result.rows[0]));
  } catch (error) {
    console.error("❌ Error fetching video:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Public videos by user ID or username — normalized
app.get("/api/videos/user/:idOrSlug", async (req, res) => {
  try {
    const raw = String(req.params.idOrSlug).trim();
    let userId;

    if (/^\d+$/.test(raw)) {
      userId = parseInt(raw, 10);
    } else {
      const { rows: urows } = await pool.query(
        "SELECT id FROM users WHERE LOWER(username) = LOWER($1)",
        [raw]
      );
      if (!urows[0]) return res.status(404).json({ error: "User not found" });
      userId = urows[0].id;
    }

    const { rows } = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
       FROM videos
       WHERE user_id = $1
       ORDER BY upload_time DESC`,
      [userId]
    );
    res.json(rows.map(mergeNormalized));
  } catch (err) {
    console.error("❌ Error fetching videos for user:", err);
    res.status(500).json({ error: "Failed to fetch videos" });
  }
});

// Videos by spot — normalized, paginated
app.get("/api/videos-by-spot", async (req, res) => {
  try {
    const spot = req.query.spot;
    const page = parseInt(req.query.page || "1", 10);
    const limit = parseInt(req.query.limit || "10", 10);
    const offset = (page - 1) * limit;

    if (!spot) return res.status(400).json({ error: "Missing spot name" });

    const { rows } = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
       FROM videos 
       WHERE LOWER(TRIM(spot_name)) = LOWER(TRIM($1))
       ORDER BY upload_time DESC
       LIMIT $2 OFFSET $3`,
      [spot, limit, offset]
    );

    res.json(rows.map(mergeNormalized));
  } catch (error) {
    console.error("❌ Error fetching videos by spot:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Delete Media (AUTH)
app.delete("/api/media/:id", authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query("SELECT user_id, video_url, image_url FROM videos WHERE id=$1", [id]);
    if (!rows.length) return res.status(404).send("Not found");
    if (rows[0].user_id !== req.user.userId) return res.status(403).send("Forbidden");

    // Attempt to delete underlying files (handle legacy absolute URLs)
    const toRel = (url) => {
      if (!url) return null;
      if (!/^https?:/i.test(url)) return url.replace(/^\//, ""); // already relative
      const i = url.indexOf("/uploads/");
      return i >= 0 ? url.slice(i + 1) : null; // strip leading slash
    };
    const rels = [toRel(rows[0].video_url), toRel(rows[0].image_url)].filter(Boolean);
    rels.forEach((rel) => {
      const abs = path.join(__dirname, rel);
      fs.existsSync(abs) && fs.unlink(abs, () => {});
    });

    await pool.query("DELETE FROM videos WHERE id=$1", [id]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to delete media");
  }
});

// Upload (images/videos/HLS) — stores RELATIVE paths; returns absolute URLs
app.post("/api/upload", authenticateToken, upload.any(), async (req, res) => {
  try {
    const f = (req.files || []).find(x => x.fieldname === "media") || req.files?.[0];
    if (!f) return res.status(400).json({ error: "No media file uploaded" });
    const userId = req.user.userId;

    // HEIC/HEIF → JPG if sharp is available
    let finalFilename = f.filename;
    let finalPath = path.join(uploadsRoot, finalFilename);
    const looksHeic = /\.hei[cf]$/i.test(finalFilename) || /image\/hei[cf]/i.test(f.mimetype);

    if (sharp && looksHeic) {
      try {
        const base = path.basename(finalFilename, path.extname(finalFilename));
        const newFilename = `${base}.jpg`;
        const newPath = path.join(uploadsRoot, newFilename);
        await sharp(finalPath).jpeg({ quality: 90 }).toFile(newPath);
        try { fs.unlinkSync(finalPath); } catch {}
        finalFilename = newFilename;
        finalPath = newPath;
        f.filename = newFilename;
        f.path = newPath;
        f.mimetype = "image/jpeg";
      } catch (e) {
        console.warn("⚠️ HEIC→JPEG conversion failed:", e.message);
      }
    }

    const isVideo = f.mimetype.startsWith("video/") || /\.m3u8$/i.test(finalFilename);
    const isImage = f.mimetype.startsWith("image/");
    if (!isVideo && !isImage) {
      return res.status(415).json({ error: `Unsupported type: ${f.mimetype}` });
    }

    const ext  = path.extname(finalFilename).toLowerCase();
    const base = path.basename(finalFilename, ext);

    const relPath = path.join("uploads", finalFilename);
    const mediaUrlPublic = toPublicUrl(relPath);

    // Thumbnail for videos (safe best-effort)
    let thumbnailRel = relPath;
    if (isVideo) {
      try {
        const thumbName = `${base}-thumb.jpg`;
        const thumbRel  = path.join("uploads", thumbName);
        const thumbAbs  = path.join(__dirname, thumbRel);
        await new Promise((resolve, reject) => {
          ffmpeg(finalPath)
            .screenshots({ count: 1, folder: uploadsRoot, filename: thumbName, size: "640x?" })
            .on("end", resolve)
            .on("error", reject);
        });
        thumbnailRel = thumbRel;
      } catch (e) {
        console.warn("⚠️ Thumbnail generation failed:", e.message);
      }
    }

    const {
      spotName = "",
      caption = "",
      tags = "",
      filter = "",
      musicUri = "",
      date = "",
      waveHeight = "",
      weather = "",
      windDirection = "",
      crowd = "",
    } = req.body;

    const tagsArray = String(tags || "")
      .split(",")
      .map(t => t.trim())
      .filter(Boolean);

    const metadata = JSON.stringify({
      date: date || new Date().toISOString(),
      description: caption || "",
      tags: tagsArray,
      filter: filter || "none",
      musicUri: musicUri || null,
      mediaType: isVideo ? "video" : "image",
      thumbnailUrl: thumbnailRel, // store RELATIVE
      waveHeight: waveHeight || null,
      weather: weather || null,
      windDirection: windDirection || null,
      crowd: crowd || null,
      overlays: [],
    });

    let insertSql, params;
    if (isVideo) {
      insertSql = `
        INSERT INTO videos (
          user_id, spot_name, video_url, image_url, metadata, caption, tags, filter_name, music_uri
        ) VALUES (
          $1, $2, $3, NULL, $4, $5, $6, $7, $8
        )
        RETURNING id
      `;
      params = [userId, spotName, relPath, metadata, caption, tagsArray, filter, musicUri];
    } else {
      insertSql = `
        INSERT INTO videos (
          user_id, spot_name, video_url, image_url, metadata, caption, tags, filter_name, music_uri
        ) VALUES (
          $1, $2, NULL, $3, $4, $5, $6, $7, $8
        )
        RETURNING id
      `;
      params = [userId, spotName, relPath, metadata, caption, tagsArray, filter, musicUri];
    }
    const result = await pool.query(insertSql, params);

    return res.json({
      success: true,
      id: result.rows[0].id,
      mediaType: isVideo ? "video" : "image",
      mediaUrl: mediaUrlPublic,
      thumbnailUrl: toPublicUrl(thumbnailRel),
    });
  } catch (err) {
    console.error("❌ Upload error:", err);
    return res.status(500).json({ error: err.message || "Upload failed" });
  }
});

// Edit Video (metadata and/or new file)
app.put("/api/edit-video/:id", upload.single("file"), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    const decoded = jwt.verify(token, SECRET_KEY);
    const userId = decoded.userId;
    const videoId = req.params.id;

    const found = await pool.query(
      "SELECT * FROM videos WHERE id = $1 AND user_id = $2",
      [videoId, userId]
    );
    if (found.rowCount === 0) {
      return res.status(404).json({ error: "Video not found or unauthorized" });
    }
    const prev = found.rows[0];

    let {
      spot_name, spotName, date, waveHeight, weather, windDirection, crowd,
      caption, tags, filter_name, music_uri, overlays,
    } = req.body;
    if (spot_name == null && spotName != null) spot_name = spotName;

    if (typeof waveHeight === "string" && waveHeight.includes("-")) {
      waveHeight = parseFloat(waveHeight.split("-")[0]);
    } else if (waveHeight !== undefined) {
      waveHeight = Number.isFinite(+waveHeight) ? +waveHeight : null;
    }
    if (typeof tags === "string") { try { tags = JSON.parse(tags); } catch {} }
    let overlaysArr = Array.isArray(overlays) ? overlays : [];
    if (!Array.isArray(overlaysArr) && typeof overlays === "string") {
      try { overlaysArr = JSON.parse(overlays); } catch { overlaysArr = []; }
    }

    const currentMeta = safeParseMeta(prev.metadata);
    const newMeta = {
      ...currentMeta,
      date: date || currentMeta.date || new Date().toISOString(),
      waveHeight: waveHeight ?? currentMeta.waveHeight ?? "",
      weather: weather ?? currentMeta.weather ?? "Unknown",
      windDirection: windDirection ?? currentMeta.windDirection ?? "Unknown",
      crowd: crowd ?? currentMeta.crowd ?? prev.crowd_level ?? "Unknown",
      description: currentMeta.description || "",
      overlays: overlaysArr.length ? overlaysArr : (currentMeta.overlays || []),
    };

    // helper to convert legacy absolute to relative
    const toRel = (urlOrPath) => {
      if (!urlOrPath) return null;
      if (!/^https?:/i.test(urlOrPath)) return urlOrPath.replace(/^\//, ""); // already relative
      const i = urlOrPath.indexOf("/uploads/");
      return i >= 0 ? urlOrPath.slice(i + 1) : null;
    };

    let video_url = toRel(prev.video_url);
    let image_url = toRel(prev.image_url);

    if (req.file) {
      const rel = path.join("uploads", req.file.filename);
      const isVid = (req.file.mimetype || "").startsWith("video/") || /\.m3u8$/i.test(req.file.filename);
      const oldRel = isVid ? video_url : image_url;
      if (oldRel && oldRel !== rel) {
        const abs = path.join(__dirname, oldRel);
        try { fs.existsSync(abs) && fs.unlink(abs, () => {}); } catch {}
      }
      if (isVid) { video_url = rel; image_url = null; }
      else { image_url = rel; video_url = null; }
    }

    const result = await pool.query(
      `UPDATE videos
          SET spot_name      = COALESCE($1, spot_name),
              wave_height    = COALESCE($2, wave_height),
              weather        = COALESCE($3, weather),
              wind_direction = COALESCE($4, wind_direction),
              crowd_level    = COALESCE($5, crowd_level),
              caption        = COALESCE($6, caption),
              tags           = COALESCE($7, tags),
              filter_name    = COALESCE($8, filter_name),
              music_uri      = COALESCE($9, music_uri),
              metadata       = $10,
              video_url      = $11,
              image_url      = $12
        WHERE id = $13 AND user_id = $14
        RETURNING id, user_id, spot_name, video_url, image_url, upload_time,
                  wave_height, weather, wind_direction, crowd_level,
                  metadata, caption, tags, filter_name, music_uri`,
      [
        spot_name ?? null,
        waveHeight ?? null,
        weather ?? null,
        windDirection ?? null,
        crowd ?? null,
        caption ?? null,
        tags ?? null,
        filter_name ?? null,
        music_uri ?? null,
        JSON.stringify(newMeta),
        video_url,
        image_url,
        videoId,
        userId,
      ]
    );

    const row = result.rows[0];
    const normalized = mergeNormalized(row);
    return res.json({ success: true, video: normalized });
  } catch (error) {
    console.error("❌ Error updating video:", error);
    return res.status(500).json({ error: "Server error", details: error.message });
  }
});

// All media — normalized (paginated)
app.get("/api/all-media", async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const offset = (page - 1) * limit;
  try {
    const { rows } = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
       FROM videos
       ORDER BY upload_time DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json(rows.map(mergeNormalized));
  } catch (err) {
    console.error("❌ Failed to fetch media:", err);
    res.status(500).json({ error: "Failed to fetch media" });
  }
});

// Legacy alias: public videos by user id
app.get("/api/user-videos/:userId", async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isFinite(userId)) return res.status(400).json({ error: "Bad id" });
  try {
    const { rows } = await pool.query(
      `SELECT id, user_id, spot_name, video_url, image_url, upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri
         FROM videos
        WHERE user_id = $1
        ORDER BY upload_time DESC`,
      [userId]
    );
    res.json(rows.map(mergeNormalized));
  } catch (err) {
    console.error("❌ /api/user-videos/:userId:", err);
    res.status(500).json({ error: "Failed to fetch videos" });
  }
});

// Public favorites for a user
app.get("/api/favorites/:userId", async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isFinite(userId)) return res.status(400).send("invalid id");
    const { rows } = await pool.query(
      `SELECT id, spot_name, lat, lng, region
         FROM user_favorites
        WHERE user_id = $1
        ORDER BY spot_name ASC, lat NULLS LAST, lng NULLS LAST`,
      [userId]
    );
    res.json(rows);
  } catch (e) {
    console.error("❌ /api/favorites/:userId:", e);
    res.status(500).send("Failed to fetch favorites");
  }
});

// Surf spots file (unified to ./data/surfspots.json)
app.get("/api/surfspots", (_req, res) => {
  const filePath = path.join(__dirname, "data/surfspots.json");
  try {
    if (!fs.existsSync(filePath)) return res.status(500).json({ message: "Surf spots data file not found." });
    const surfSpots = JSON.parse(fs.readFileSync(filePath, "utf8"));
    res.json(surfSpots);
  } catch (error) {
    console.error("❌ Error loading surf spots:", error);
    res.status(500).json({ message: "Failed to load surf spots" });
  }
});

// Favorites: CRUD
app.get("/api/favorites", authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, spot_name, lat, lng, region
       FROM user_favorites
       WHERE user_id = $1
       ORDER BY spot_name ASC, lat NULLS LAST, lng NULLS LAST`,
      [req.user.userId]
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to fetch favorites");
  }
});

app.post("/api/favorites", authenticateToken, async (req, res) => {
  const { spot_name, lat, lng, region } = req.body || {};
  if (!spot_name) return res.status(400).send("spot_name required");
  const latNum = lat === undefined || lat === null || isNaN(+lat) ? null : +lat;
  const lngNum = lng === undefined || lng === null || isNaN(+lng) ? null : +lng;

  try {
    const insert = await pool.query(
      `INSERT INTO user_favorites (user_id, spot_name, lat, lng, region)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, spot_name) DO UPDATE
         SET lat = EXCLUDED.lat,
             lng = EXCLUDED.lng,
             region = EXCLUDED.region
       RETURNING id, spot_name, lat, lng, region`,
      [req.user.userId, spot_name, latNum, lngNum, region ?? null]
    );
    return res.json(insert.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to add favorite");
  }
});

app.delete("/api/favorites/:id", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).send("invalid id");
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM user_favorites WHERE id = $1 AND user_id = $2`,
      [id, req.user.userId]
    );
    if (!rowCount) return res.status(404).send("Favorite not found");
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to remove favorite");
  }
});


// ─────────────────────────────────────────────────────────────────────────────
// Rate limiters (used by signup / login / resend)
// ─────────────────────────────────────────────────────────────────────────────
const signupLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 min
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
  });
  
  const resendLimiter = rateLimit({
    windowMs: 10 * 60 * 1000, // 10 min
    max: 3,
    standardHeaders: true,
    legacyHeaders: false,
  });
  
  const loginLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 min
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });
  


app.post("/api/auth/signup",
  signupLimiter,
  [ body("email").isEmail(), body("password").isLength({ min: 8 }) ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const email = canonicalEmail(req.body.email);
    const password = String(req.body.password || "");
    const { latitude = null, longitude = null, captchaToken } = req.body;

    try {
      const okCaptcha = await verifyTurnstile(captchaToken, req.ip);
      if (!okCaptcha) return res.status(400).json({ message: "Captcha failed" });

      const mix = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r)=>r.test(password)).length;
      if (mix < 3) return res.status(400).json({ message: "Use a stronger password" });

      const { rows: existing } = await pool.query("SELECT id, is_verified FROM users WHERE email = $1", [email]);
      const { token, hash, expires } = makeVerifyToken();

      if (existing.length) {
        if (!existing[0].is_verified) {
          await pool.query(
            "UPDATE users SET verify_token_hash=$1, verify_token_expiry=$2 WHERE email=$3",
            [hash, expires, email]
          );
          await sendVerificationEmail(email, token).catch((e)=>console.warn("sendMail:", e.message));
        }
        return res.json({ ok: true, message: "Check your email to verify your account." });
      }

      const hashedPassword = await bcrypt.hash(password, 12);
      await pool.query(
        `INSERT INTO users (email, password, latitude, longitude, is_verified, verify_token_hash, verify_token_expiry)
         VALUES ($1,$2,$3,$4,false,$5,$6)`,
        [email, hashedPassword, latitude, longitude, hash, expires]
      );

      await sendVerificationEmail(email, token).catch((e)=>console.warn("sendMail:", e.message));
      return res.status(201).json({ ok: true, message: "Check your email to verify your account." });
    } catch (error) {
      console.error("❌ Error in Sign Up:", error);
      res.status(500).json({ message: "Server error" });
    }
  }
);

// Email verification endpoint
app.get("/api/auth/verify", async (req, res) => {
  try {
    const token = String(req.query.token || "");
    if (!token) return res.status(400).json({ ok: false, message: "Missing token" });

    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const { rows } = await pool.query(
      "SELECT id, email, is_verified, verify_token_expiry FROM users WHERE verify_token_hash=$1",
      [hash]
    );
    if (!rows.length) return res.status(400).json({ ok: false, message: "Invalid or used verification link" });

    const u = rows[0];
    if (u.is_verified) {
      const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, { expiresIn: "7d" });
      return res.json({ ok: true, token: tokenJWT, message: "Already verified" });
    }
    if (new Date(u.verify_token_expiry) < new Date()) {
      return res.status(400).json({ ok: false, message: "Verification link expired" });
    }

    await pool.query(
      "UPDATE users SET is_verified=true, verify_token_hash=NULL, verify_token_expiry=NULL WHERE id=$1",
      [u.id]
    );

    const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, { expiresIn: "7d" });
    return res.json({ ok: true, token: tokenJWT });
  } catch (e) {
    console.error("verify error", e);
    return res.status(500).json({ ok: false });
  }
});

// Resend verification
app.post("/api/auth/resend-verification", resendLimiter, async (req, res) => {
  try {
    const email = canonicalEmail(req.body.email);
    const { rows } = await pool.query("SELECT id, is_verified FROM users WHERE email=$1", [email]);
    if (!rows.length || rows[0].is_verified) return res.json({ ok: true }); // generic
    const { token, hash, expires } = makeVerifyToken();
    await pool.query(
      "UPDATE users SET verify_token_hash=$1, verify_token_expiry=$2 WHERE email=$3",
      [hash, expires, email]
    );
    await sendVerificationEmail(email, token).catch((e)=>console.warn("sendMail:", e.message));
    return res.json({ ok: true });
  } catch (e) {
    console.error("resend error", e);
    return res.status(500).json({ ok: false });
  }
});

// Login (guard unverified)
app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const email = canonicalEmail(req.body.email);
  const password = String(req.body.password || "");
  try {
    const user = await pool.query("SELECT id, email, password, is_verified, username FROM users WHERE email = $1", [email]);
    if (user.rows.length === 0) return res.status(400).json({ message: "Invalid email or password" });

    const u = user.rows[0];
    const validPassword = await bcrypt.compare(password, u.password);
    if (!validPassword) return res.status(400).json({ message: "Invalid email or password" });

    if (!u.is_verified) {
      return res.status(403).json({ ok:false, code:"EMAIL_UNVERIFIED", message:"Please verify your email to continue" });
    }

    const token = jwt.sign({ userId: u.id }, SECRET_KEY, { expiresIn: "7d" });
    res.json({ token, user: { id: u.id, username: u.username, email: u.email } });
  } catch (error) {
    console.error("❌ Error in Login:", error);
    res.status(500).json({ message: "Server error" });
  }
});

// Forgot / reset password
app.post("/api/auth/forgot-password", async (req, res) => {
  const { email } = req.body;
  try {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (result.rows.length === 0) {
      return res.json({ message: "✅ If an account exists, a reset link has been sent." });
    }
    const resetToken = crypto.randomBytes(32).toString("hex");
    const expiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await pool.query(
      `UPDATE users SET reset_token = $1, reset_token_expiry = $2 WHERE email = $3`,
      [resetToken, expiry, email]
    );
    const resetLink = `${CLIENT_ORIGIN.replace(/\/+$/,"")}/reset-password?token=${resetToken}`;
    await transporter.sendMail({
      from: '"SurfSnap Support" <support@surfsnap.com>',
      to: email,
      subject: "Reset your SurfSnap password",
      html: `
        <p>Click the link below to reset your password:</p>
        <a href="${resetLink}">${resetLink}</a>
        <p>This link will expire in 1 hour.</p>
      `
    });
    res.json({ message: "✅ If an account exists, a reset link has been sent." });
  } catch (error) {
    console.error("❌ Forgot password error:", error);
    res.status(500).json({ message: "Server error." });
  }
});

app.post("/api/auth/reset-password", async (req, res) => {
  const { token, newPassword } = req.body;
  try {
    const result = await pool.query(
      `SELECT id FROM users WHERE reset_token = $1 AND reset_token_expiry > NOW()`,
      [token]
    );
    if (result.rows.length === 0) {
      return res.status(400).json({ message: "Invalid or expired token." });
    }
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await pool.query(
      `UPDATE users SET password = $1, reset_token = NULL, reset_token_expiry = NULL
       WHERE reset_token = $2`,
      [hashedPassword, token]
    );
    res.json({ message: "✅ Password reset successful! You can now log in." });
  } catch (error) {
    console.error("❌ Reset password error:", error);
    res.status(500).json({ message: "Server error." });
  }
});

// Authenticated user profile
app.get("/api/user-profile", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.userId;
    const result = await pool.query(
      "SELECT id, username, bio, email, profile_pic, home_spot FROM users WHERE id = $1",
      [userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "User not found." });
    const user = result.rows[0];
    res.json({
      id:         user.id,
      username:   user.username,
      bio:        user.bio,
      email:      user.email,
      profile_pic: user.profile_pic ? toPublicUrl(user.profile_pic) : null,
      home_spot:  user.home_spot || "Not Set",
    });
  } catch (error) {
    console.error("❌ Error fetching user profile:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Update Profile
app.put("/api/update-profile", async (req, res) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const decoded = jwt.verify(token, SECRET_KEY);
    const userId = decoded.userId;
    const { username, bio, home_spot } = req.body;
    await pool.query(
      "UPDATE users SET username = $1, bio = $2, home_spot = $3 WHERE id = $4",
      [username, bio || "", home_spot || "Not Set", userId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("❌ Error updating profile:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Users (simple profile fetch by id or username)
const getUser = async (req, res) => {
  const raw = String(req.params.idOrSlug || "").trim();
  if (!raw) return res.status(400).json({ error: "Missing user identifier" });
  try {
    let row;
    if (/^\d+$/.test(raw)) {
      const r = await pool.query(
        "SELECT id, username, bio, profile_pic, home_spot FROM users WHERE id = $1",
        [parseInt(raw, 10)]
      );
      row = r.rows[0];
    } else {
      const r = await pool.query(
        "SELECT id, username, bio, profile_pic, home_spot FROM users WHERE LOWER(username) = LOWER($1)",
        [raw]
      );
      row = r.rows[0];
    }
    if (!row) return res.status(404).json({ error: "User not found" });
    res.json({
      ...row,
      profile_pic: row.profile_pic ? toPublicUrl(row.profile_pic) : null
    });
  } catch (err) {
    console.error("❌ Error fetching user:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};
app.get("/api/users/:idOrSlug", getUser);
app.get("/api/user/:idOrSlug",  getUser);

// Lookup user by email or username (single, unified)
app.get("/api/user/lookup", async (req, res) => {
  try {
    const email = (req.query.email || "").toString().trim();
    const username = (req.query.username || "").toString().trim();

    if (!email && !username) {
      return res.status(400).json({ error: "Provide ?email= or ?username=" });
    }

    let rows;
    if (email) {
      rows = (await pool.query(
        "SELECT id, username, profile_pic FROM users WHERE LOWER(email) = LOWER($1)",
        [email]
      )).rows;
    } else {
      rows = (await pool.query(
        "SELECT id, username, profile_pic FROM users WHERE LOWER(username) = LOWER($1)",
        [username]
      )).rows;
    }

    if (!rows.length) return res.status(404).json({ error: "User not found" });
    const u = rows[0];
    return res.json({ ...u, profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null });
  } catch (err) {
    console.error("❌ /api/user/lookup failed:", err);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

// Comments
app.post("/api/comments", authenticateToken, async (req, res) => {
  try {
    const userId  = req.user.userId;
    const videoId = Number(req.body.video_id || req.body.videoId);
    const text    = String(req.body.comment || "").trim();
    if (!videoId || !text) return res.status(400).json({ error: "video_id and comment are required" });

    const ins = await pool.query(
      `INSERT INTO comments (video_id, user_id, comment)
       VALUES ($1,$2,$3)
       RETURNING id, comment, created_at`,
      [videoId, userId, text]
    );
    const u = await pool.query(`SELECT username FROM users WHERE id=$1`, [userId]);
    res.json({
      id: ins.rows[0].id,
      comment: ins.rows[0].comment,
      created_at: ins.rows[0].created_at,
      username: u.rows[0]?.username || "You",
    });
  } catch (err) {
    console.error("❌ Error adding comment:", err);
    res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/videos/:id/comments", async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: "Invalid id" });
  try {
    const r = await pool.query(
      `SELECT c.id, c.comment, c.created_at, u.username
         FROM comments c
         JOIN users u ON u.id = c.user_id
        WHERE c.video_id = $1
        ORDER BY c.created_at DESC`,
      [id]
    );
    res.json(r.rows);
  } catch (e) {
    console.error("❌ /api/videos/:id/comments failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Chat media upload (images/audio)
const CHAT_DIR = path.join(__dirname, "uploads/chat");
const chatStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, CHAT_DIR),
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}-${file.originalname.replace(/[^\w.\-]/g, "_")}`;
    cb(null, safe);
  },
});
const uploadChat = multer({
  storage: chatStorage,
  fileFilter: (_req, file, cb) => {
    const ok = (file.mimetype || "").startsWith("image/") || (file.mimetype || "").startsWith("audio/");
    return ok ? cb(null, true) : cb(new Error("Only image/audio in chat"));
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// Follow system (detect followed column once)
app.get("/__routes", (_req, res) => {
  const routes = app._router.stack
    .filter(l => l.route)
    .map(l => `${Object.keys(l.route.methods).join(",").toUpperCase()} ${l.route.path}`);
  res.json(routes);
});
let FOLLOWED_COL = null;
async function getFollowedCol() {
  if (FOLLOWED_COL) return FOLLOWED_COL;
  const { rows } = await pool.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='follows'
  `);
  const cols = rows.map(r => r.column_name);
  if (cols.includes("followed_id")) FOLLOWED_COL = "followed_id";
  else if (cols.includes("followee_id")) FOLLOWED_COL = "followee_id";
  else throw new Error("follows table missing 'followed_id' or 'followee_id' column");
  console.log(`✅ Using follows column: ${FOLLOWED_COL}`);
  return FOLLOWED_COL;
}
function who(req) { return req.user?.userId ?? req.user?.id; }
async function insertFollow(followerId, targetId) {
  const col = await getFollowedCol();
  const sql = `
    INSERT INTO follows (follower_id, ${col})
    VALUES ($1, $2)
    ON CONFLICT (follower_id, ${col}) DO NOTHING
  `;
  return pool.query(sql, [followerId, targetId]);
}
async function deleteFollow(followerId, targetId) {
  const col = await getFollowedCol();
  return pool.query(`DELETE FROM follows WHERE follower_id=$1 AND ${col}=$2`, [followerId, targetId]);
}

app.post("/api/users/:id/follow", authenticateToken, async (req, res) => {
  try {
    const followerId = who(req);
    const targetId   = parseInt(req.params.id, 10);
    if (!followerId) return res.status(401).json({ error: "No auth user in token" });
    if (!targetId)   return res.status(400).json({ error: "Invalid user id" });
    if (followerId === targetId) return res.status(400).json({ error: "Cannot follow yourself" });
    await insertFollow(followerId, targetId);
    res.json({ ok: true, isFollowing: true });
  } catch (e) {
    console.error("❌ POST /api/users/:id/follow:", e);
    res.status(500).json({ error: "Failed to follow", detail: e.message });
  }
});
app.delete("/api/users/:id/follow", authenticateToken, async (req, res) => {
  try {
    const followerId = who(req);
    const targetId   = parseInt(req.params.id, 10);
    if (!followerId) return res.status(401).json({ error: "No auth user in token" });
    if (!targetId)   return res.status(400).json({ error: "Invalid user id" });
    await deleteFollow(followerId, targetId);
    res.json({ ok: true, isFollowing: false });
  } catch (e) {
    console.error("❌ DELETE /api/users/:id/follow:", e);
    res.status(500).json({ error: "Failed to unfollow", detail: e.message });
  }
});
app.get("/api/user/:id/followers", authenticateToken, async (req, res) => {
  try {
    const col = await getFollowedCol();
    const userId = parseInt(req.params.id, 10);
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.profile_pic
         FROM follows f
         JOIN users u ON u.id = f.follower_id
        WHERE f.${col} = $1
        ORDER BY u.username ASC`,
      [userId]
    );
    res.json(rows.map(r => ({ ...r, profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null })));
  } catch (e) {
    console.error("❌ /api/user/:id/followers:", e);
    res.status(500).json({ error: "Failed to fetch followers" });
  }
});
app.get("/api/user/:id/following", authenticateToken, async (req, res) => {
  try {
    const col = await getFollowedCol();
    const userId = parseInt(req.params.id, 10);
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.profile_pic
         FROM follows f
         JOIN users u ON u.id = f.${col}
        WHERE f.follower_id = $1
        ORDER BY u.username ASC`,
      [userId]
    );
    res.json(rows.map(r => ({ ...r, profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null })));
  } catch (e) {
    console.error("❌ /api/user/:id/following:", e);
    res.status(500).json({ error: "Failed to fetch following" });
  }
});

// Batch lookup of basic user info used by Inbox.jsx
app.get("/api/users/basic", authenticateToken, async (req, res) => {
    try {
      const ids = String(req.query.ids || "")
        .split(",").map((s) => parseInt(s, 10)).filter(Number.isFinite);
      if (!ids.length) return res.json({});
      const { rows } = await pool.query(
        `SELECT id, username, profile_pic FROM users WHERE id = ANY($1::int[])`, [ids]
      );
      const map = {};
      for (const r of rows) {
        map[r.id] = {
          id: r.id,
          username: r.username,
          profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null,
        };
      }
      res.json(map);
    } catch (e) {
      console.error("GET /api/users/basic error:", e);
      res.status(500).json({ error: "Failed to load users" });
    }
  });
  
  


app.get("/api/is-following/:targetUserId", authenticateToken, async (req, res) => {
  try {
    const col = await getFollowedCol();
    const me  = who(req);
    const other = parseInt(req.params.targetUserId, 10);
    const { rowCount } = await pool.query(
      `SELECT 1 FROM follows WHERE follower_id=$1 AND ${col}=$2`,
      [me, other]
    );
    res.json({ isFollowing: rowCount > 0 });
  } catch (e) {
    console.error("❌ /api/is-following/:targetUserId:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Discover / nearby surfers
app.get("/api/surfers/all", async (_req, res) => {
  try {
    const result = await pool.query("SELECT id, username, profile_pic, latitude, longitude FROM users");
    res.json(result.rows.map(r => ({ ...r, profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null })));
  } catch (error) {
    console.error("Error fetching all surfers:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});
app.post("/api/surfers/update-location", authenticateToken, async (req, res) => {
  const { latitude, longitude } = req.body;
  const userId = req.user.userId;
  if (!latitude || !longitude) return res.status(400).json({ error: "Missing latitude or longitude" });
  try {
    await pool.query(
      `UPDATE users 
       SET latitude = $1, longitude = $2, updated_at = NOW() 
       WHERE id = $3`,
      [latitude, longitude, userId]
    );
    res.json({ success: true, message: "✅ User location updated." });
  } catch (err) {
    console.error("❌ Error updating user location:", err);
    res.status(500).json({ error: "Failed to update location" });
  }
});
app.get("/api/surfers/nearby", async (req, res) => {
  const { lat, lng, radius = 10 } = req.query;
  if (!lat || !lng) return res.status(400).json({ error: "Missing latitude or longitude." });
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const decoded = jwt.verify(token, SECRET_KEY);
    const userId = decoded.userId;

    const searchLat = parseFloat(lat);
    const searchLng = parseFloat(lng);
    const searchRadius = parseFloat(radius);
    const latDelta = searchRadius / 111;
    const lngDelta = searchRadius / (111 * Math.cos((searchLat * Math.PI) / 180));
    const minLat = searchLat - latDelta;
    const maxLat = searchLat + latDelta;
    const minLng = searchLng - lngDelta;
    const maxLng = searchLng + lngDelta;

    const query = `
      SELECT 
        id,
        username,
        bio,
        COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
        home_spot,
        latitude,
        longitude,
        ROUND(
          6371 * acos(
            cos(radians($1)) * cos(radians(latitude)) *
            cos(radians(longitude) - radians($2)) +
            sin(radians($1)) * sin(radians(latitude))
          )::numeric, 2
        ) AS distance_km
      FROM users
      WHERE latitude IS NOT NULL 
        AND longitude IS NOT NULL
        AND latitude != 0 
        AND longitude != 0
        AND id != $3
        AND latitude BETWEEN $4 AND $5
        AND longitude BETWEEN $6 AND $7
      ORDER BY distance_km ASC
    `;
    const values = [searchLat, searchLng, userId, minLat, maxLat, minLng, maxLng];
    const { rows } = await pool.query(query, values);
    let filtered = rows
      .map(r => ({ ...r, profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null }))
      .filter((u) => u.distance_km <= searchRadius);

    if (filtered.length === 0) {
      const mockSurfers = Array.from({ length: 10 }).map((_, i) => ({
        id: 8000 + i,
        username: `NearbyMock${i + 1}`,
        bio: "🌊 Just a test surfer exploring fake spots.",
        profile_pic: toPublicUrl("uploads/default-profile.png"),
        home_spot: "Test Spot",
        latitude: searchLat + (Math.random() - 0.5) * 0.02,
        longitude: searchLng + (Math.random() - 0.5) * 0.02,
        distance_km: (Math.random() * searchRadius).toFixed(2)
      }));
      filtered = mockSurfers;
    }
    res.json(filtered);
  } catch (err) {
    console.error("❌ Error in /api/surfers/nearby:", err);
    res.status(500).json({ error: "Server error" });
  }
});

// Discover by named spot (uses same surfspots source)
app.get("/api/discover", async (req, res) => {
  let { spot, radius } = req.query;
  if (!spot) return res.status(400).json({ error: "Surf spot name is required." });
  radius = radius ? parseFloat(radius) : 50;

  let surfspots = [];
  try {
    surfspots = JSON.parse(fs.readFileSync(path.join(__dirname, "data/surfspots.json"), "utf8"));
  } catch {
    console.warn("⚠️ data/surfspots.json missing → using fallback sample");
    surfspots = [
      { name: "In Betweens", lat: 21.2767, lng: -157.8294 },
      { name: "Ala Moana Bowls", lat: 21.2833, lng: -157.8469 },
      { name: "Kewalo's", lat: 21.2912, lng: -157.8562 }
    ];
  }

  const selectedSpot = surfspots.find(
    (s) => s.name.toLowerCase() === decodeURIComponent(spot.trim()).toLowerCase()
  );
  if (!selectedSpot) {
    return res.status(404).json({ error: `Surf spot "${spot}" not found.` });
  }

  const { lat: spotLat, lng: spotLng } = selectedSpot;
  try {
    const latDelta = radius / 111;
    const lngDelta = radius / (111 * Math.cos((spotLat * Math.PI) / 180));
    const minLat = spotLat - latDelta;
    const maxLat = spotLat + latDelta;
    const minLng = spotLng - lngDelta;
    const maxLng = spotLng + lngDelta;

    const query = `
      SELECT 
        id,
        username,
        bio,
        COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
        home_spot,
        latitude,
        longitude,
        ROUND(
          6371 * acos(
            cos(radians($1)) * cos(radians(latitude)) *
            cos(radians(longitude) - radians($2)) +
            sin(radians($1)) * sin(radians(latitude))
          )::numeric, 2
        ) AS distance_km
      FROM users
      WHERE latitude IS NOT NULL 
        AND longitude IS NOT NULL
        AND latitude != 0 
        AND longitude != 0
        AND latitude BETWEEN $3 AND $4
        AND longitude BETWEEN $5 AND $6
      ORDER BY distance_km ASC
    `;
    const values = [spotLat, spotLng, minLat, maxLat, minLng, maxLng];
    const { rows } = await pool.query(query, values);
    let filtered = rows
      .map(r => ({ ...r, profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null }))
      .filter((u) => u.distance_km <= radius);

    if (filtered.length === 0) {
      const mockSurfers = Array.from({ length: 10 }).map((_, i) => ({
        id: 9000 + i,
        username: `MockSurfer${i + 1}`,
        bio: "🌊 Just a test surfer enjoying fake waves.",
        profile_pic: toPublicUrl("uploads/default-profile.png"),
        home_spot: spot,
        latitude: spotLat + (Math.random() - 0.5) * 0.01,
        longitude: spotLng + (Math.random() - 0.5) * 0.01,
        distance_km: (Math.random() * radius).toFixed(2)
      }));
      filtered = mockSurfers;
    }
    res.json({ surfers: filtered });
  } catch (error) {
    console.error("❌ Error in /api/discover:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Likes
app.post("/api/videos/:id/like", authenticateToken, async (req, res) => {
  const userId = req.user.userId;
  const videoId = parseInt(req.params.id, 10);
  if (Number.isNaN(videoId)) return res.status(400).json({ error: "Invalid video id" });
  try {
    const ins = await pool.query(
      `INSERT INTO likes (video_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING video_id`,
      [videoId, userId]
    );
    if (ins.rowCount === 0) {
      await pool.query(`DELETE FROM likes WHERE video_id = $1 AND user_id = $2`, [videoId, userId]);
      return res.json({ liked: false });
    }
    res.json({ liked: true });
  } catch (e) {
    console.error("like toggle failed", e);
    res.status(500).json({ error: "Server error" });
  }
});
app.get("/api/videos/:id/likes", async (req, res) => {
  const videoId = parseInt(req.params.id, 10);
  if (Number.isNaN(videoId)) return res.status(400).json({ error: "Invalid video id" });
  let userId = null;
  const auth = req.headers.authorization?.split(" ")[1];
  if (auth) { try { userId = jwt.verify(auth, SECRET_KEY).userId; } catch {} }
  try {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM likes WHERE video_id = $1`, [videoId]);
    let liked = false;
    if (userId) {
      const r2 = await pool.query(`SELECT 1 FROM likes WHERE video_id = $1 AND user_id = $2`, [videoId, userId]);
      liked = r2.rowCount > 0;
    }
    res.json({ count: rows[0]?.c || 0, liked });
  } catch (e) {
    console.error("likes fetch failed", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Serve profile.html directly
app.get("/profile.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/profile.html"));
});

// ─────────────────────────────────────────────────────────────────────────────
// React build (guarded so dev doesn't crash if not built yet)
// ─────────────────────────────────────────────────────────────────────────────
const clientBuildPath = path.join(__dirname, "../frontend/react-app/build");
if (fs.existsSync(clientBuildPath)) {
  app.use(express.static(clientBuildPath));
  app.get(/^\/(?!api|uploads).*/, (_req, res) => {
    res.sendFile(path.join(clientBuildPath, "index.html"));
  });
} else {
  console.warn("⚠️ React build not found at:", clientBuildPath);
}

// --- DIAG: dump raw listing row no matter which table name you ended up using
app.get("/api/__diag/listing/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "bad id" });
  try {
    const tryTables = [
      "market_listings",
      "listings",
      "marketplace_listings"
    ];
    for (const t of tryTables) {
      try {
        const { rows } = await pool.query(`SELECT * FROM ${t} WHERE id=$1`, [id]);
        if (rows.length) {
          return res.json({ table: t, row: rows[0] });
        }
      } catch (_) { /* ignore if table doesn't exist */ }
    }
    return res.status(404).json({ error: "listing not found in known tables" });
  } catch (e) {
    console.error("❌ /api/__diag/listing/:id:", e);
    res.status(500).json({ error: "server error" });
  }
});

// Deep route lister (dev only)
app.get("/__routes_deep", (_req, res) => {
    const out = [];
    const walk = (stack, prefix = "") => {
      stack.forEach((layer) => {
        if (layer.route) {
          const methods = Object.keys(layer.route.methods).map(m => m.toUpperCase()).join(",");
          out.push(`${methods} ${prefix}${layer.route.path}`);
        } else if (layer.name === "router" && layer.handle?.stack) {
          // best-effort mount path from regexp
          const mount = layer.regexp && layer.regexp.source
            ? layer.regexp.source
                .replace("^\\/", "/")
                .replace("\\/?(?=\\/|$)", "")
                .replace("(?:\\/(?=$))?$/i", "")
                .replace(/\\\//g, "/")
            : "";
          walk(layer.handle.stack, `${prefix}${mount}`);
        }
      });
    };
    walk(app._router.stack);
    res.json(out);
  });
  
// ─────────────────────────────────────────────────────────────────────────────
// Error handling
// ─────────────────────────────────────────────────────────────────────────────
app.use((err, _req, res, next) => {
  if (err && err.name === "MulterError") {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "File too large. Max 1GB in dev." });
    }
    return res.status(400).json({ error: `Upload error: ${err.code}` });
  }
  next(err);
});
app.use((err, _req, res, _next) => {
  if (res.headersSent) return;
  console.error("❌ Global Error:", err.stack || err);
  res.status(500).json({ error: "Internal Server Error", details: err.message });
});

// ─────────────────────────────────────────────────────────────────────────────
// Start the Server (run DB bootstrap first) + Socket.IO wiring
// ─────────────────────────────────────────────────────────────────────────────
(async () => {
  try { await initDb(); } catch (e) { console.error("initDb failed (continuing):", e); }
  server.listen(PORT, () => {
    console.log(`🚀 Server running at ${ABS_BASE}`);
    console.log(`🧠 Node arch: ${process.arch} | ffmpeg: ${ffmpegInstaller.path} | ffprobe: ${ffprobeInstaller.path}`);
  });
})();

io.on("connection", (socket) => {
  console.log("🔗 WS connected id=", socket.id, " userId=", socket.userId ?? "(unknown)");

  socket.on("joinRoom", (userId) => {
    if (!userId) return;
    const room = `user_${userId}`;
    socket.join(room);
    console.log(`📡 ${socket.id} joined ${room}`);
  });

  socket.on("sendMessage", (msg) => {
    if (!msg || !msg.receiver_id) return;
    io.to(`user_${msg.receiver_id}`).emit("newMessage", msg);
  });

  socket.on("typing", ({ to, from, listing_id = null, shop_id = null }) => {
    if (!to || !from) return;
    io.to(`user_${to}`).emit("typing", { from, listing_id, shop_id });
  });

  socket.on("disconnect", () => {
    console.log("❌ WS disconnected", socket.id);
  });
});
