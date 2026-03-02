"use strict";

const express = require("express");
const path = require("path");
const fs = require("fs");
const fsp = require("fs/promises");
const multer = require("multer");
const authenticateToken = require("../middleware/authMiddleware");

// Shared PG pool
const pool = require("../db");

// Optional converters
let sharp = null;
let heicConvert = null;
try { sharp = require("sharp"); } catch {}
try { heicConvert = require("heic-convert"); } catch {}

const router = express.Router();

/* ─────────────────────────────────────────────────────────────
   Env & paths
────────────────────────────────────────────────────────────── */
const PORT = process.env.PORT || 3001;
const ABS_BASE =
  (process.env.PUBLIC_BASE_URL && process.env.PUBLIC_BASE_URL.replace(/\/+$/, "")) ||
  `http://localhost:${PORT}`;
  
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";
// use the same uploadsRoot as the rest of the app (points at /mnt/snurfed-uploads on Render)
const { uploadsRoot } = require("../middleware/uploads");
const MARKET_DIR = path.join(uploadsRoot, "market");

// ensure market dir exists
if (!fs.existsSync(MARKET_DIR)) {
  fs.mkdirSync(MARKET_DIR, { recursive: true });
}


const toAbs = (p) => (p && !/^https?:/i.test(p) ? `${ABS_BASE}/${String(p).replace(/^\/+/, "")}` : p);

/* ─────────────────────────────────────────────────────────────
   Health
────────────────────────────────────────────────────────────── */
router.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

/* ─────────────────────────────────────────────────────────────
   Helpers
────────────────────────────────────────────────────────────── */
function normalizeRow(row) {
  let images = row.images;
  if (typeof images === "string") {
    try { images = JSON.parse(images); } catch { images = [images]; }
  }
  if (!Array.isArray(images)) images = images ? [images] : [];

  const owner_user_id = row.owner_user_id ?? row.user_id ?? row.seller_user_id ?? null;
  const images_abs = images.map((rel) => toAbs(rel));
  return {
    id: row.id,
    seller_user_id: row.seller_user_id ?? owner_user_id ?? null,
    owner_user_id,
    user_id: row.user_id ?? owner_user_id ?? null,
    seller_username: row.seller_username || null,
    seller_profile_pic: row.seller_profile_pic || null,
    title: row.title,
    price: row.price,
    description: row.description,
    contact: row.contact,
    location: row.location,
    images,          // keep relative (non-breaking)
    images_abs,      // convenience absolute URLs
    created_at: row.created_at,
    updated_at: row.updated_at,
    avg_rating: row.avg_rating ?? null,
    rating_count: row.rating_count ?? null,
  };
}

async function ensureSavedTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_saved (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      listing_id BIGINT NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, listing_id)
    );
    CREATE INDEX IF NOT EXISTS market_saved_user_idx    ON market_saved(user_id);
    CREATE INDEX IF NOT EXISTS market_saved_listing_idx ON market_saved(listing_id);
  `);
}

function asNumberOrNull(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/* ─────────────────────────────────────────────────────────────
   Schema bootstrap + light diagnostics
────────────────────────────────────────────────────────────── */
async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_listings (
      id              SERIAL PRIMARY KEY,
      title           TEXT NOT NULL,
      description     TEXT,
      contact         TEXT,
      location        TEXT,
      price           NUMERIC(10,2),
      images          TEXT[] DEFAULT '{}'::text[],
      user_id         INTEGER,
      owner_user_id   INTEGER,
      seller_user_id  INTEGER REFERENCES users(id),
      is_deleted      BOOLEAN NOT NULL DEFAULT FALSE,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS market_listings_created_idx ON market_listings(created_at DESC);
    CREATE INDEX IF NOT EXISTS market_listings_seller_idx  ON market_listings(seller_user_id);
    CREATE INDEX IF NOT EXISTS market_listings_alive_idx   ON market_listings(is_deleted);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_ratings (
      id          BIGSERIAL PRIMARY KEY,
      listing_id  INTEGER NOT NULL REFERENCES market_listings(id) ON DELETE CASCADE,
      user_id     INTEGER,
      rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment     TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS market_ratings_listing_idx ON market_ratings(listing_id);
  `);

  await ensureSavedTable(pool);
}
ensureSchema().catch((e) => console.error("[market] ensureSchema error:", e));

/* ─────────────────────────────────────────────────────────────
   Image pipeline (memory → JPEG on disk)
────────────────────────────────────────────────────────────── */
const memStorage = multer.memoryStorage();
const upload = multer({
  storage: memStorage,
  limits: { fileSize: 25 * 1024 * 1024, files: 10 },
});

async function bufferToJpeg(buffer) {
  const attemptSharp = async () => {
    if (!sharp) throw new Error("sharp_unavailable");
    return await sharp(buffer).rotate().jpeg({ quality: 82, chromaSubsampling: "4:4:4" }).toBuffer();
  };

  try {
    return await attemptSharp();
  } catch {
    if (heicConvert) {
      try {
        const out = await heicConvert({ buffer, format: "JPEG", quality: 0.8 });
        return Buffer.from(out);
      } catch {}
    }
    // fallback: keep original buffer (may already be jpg)
    return buffer;
  }
}

/** Save main JPG (max 1600w) and thumbnail (640w). Returns {url, thumb, abs}. */
async function saveJpegsToDisk(jpegBuffer, baseName) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const safeBase = (baseName || "img").replace(/[^\w.-]+/g, "_").slice(-80);
  const fileBase = `${safeBase}-${id}`;
  const jpgAbs = path.join(MARKET_DIR, `${fileBase}.jpg`);
  const thumbAbs = path.join(MARKET_DIR, `${fileBase}-thumb.jpg`);

  if (sharp) {
    await sharp(jpegBuffer).resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 82, chromaSubsampling: "4:4:4" }).toFile(jpgAbs);
    await sharp(jpegBuffer).resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 78 }).toFile(thumbAbs);
  } else {
    await fsp.writeFile(jpgAbs, jpegBuffer);
  }

  return {
    url: `uploads/market/${path.basename(jpgAbs)}`,        // relative (no leading /)
    thumb: fs.existsSync(thumbAbs) ? `uploads/market/${path.basename(thumbAbs)}` : null,
    abs: jpgAbs,
  };
}

/* ─────────────────────────────────────────────────────────────
   Auth helpers
────────────────────────────────────────────────────────────── */
function isAdmin(req) {
  return !!ADMIN_API_KEY && req.headers["x-admin-key"] === ADMIN_API_KEY;
}

function userIdFromReq(req) {
  return req?.user?.userId ?? req?.user?.id ?? null;
}

async function mustOwnOrAdmin(req, listingId) {
  if (isAdmin(req)) return true;
  const me = userIdFromReq(req);
  if (!me) return false;
  const { rows } = await pool.query(
    `SELECT seller_user_id, owner_user_id, user_id FROM market_listings WHERE id=$1`,
    [listingId]
  );
  if (!rows.length) return false;
  const r = rows[0];
  return [r.seller_user_id, r.owner_user_id, r.user_id].some((u) => Number(u) === Number(me));
}

/* ─────────────────────────────────────────────────────────────
   Routes
────────────────────────────────────────────────────────────── */

// GET /api/market/listings?limit=50&offset=0
router.get("/listings", async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const { rows } = await pool.query(
      `
      SELECT l.*,
             u.username AS seller_username,
             u.profile_pic AS seller_profile_pic,
             COALESCE((SELECT AVG(r.rating)::float FROM market_ratings r WHERE r.listing_id = l.id), NULL) AS avg_rating,
             (SELECT COUNT(*) FROM market_ratings r WHERE r.listing_id = l.id) AS rating_count
      FROM market_listings l
      LEFT JOIN users u ON u.id = l.seller_user_id
      WHERE l.is_deleted = FALSE
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT $1 OFFSET $2
      `,
      [limit, offset]
    );

    res.json(rows.map(normalizeRow));
  } catch (e) {
    console.error("[market/list] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/market/listings/:id
router.get("/listings/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  try {
    const { rows } = await pool.query(
      `
      SELECT l.*,
             u.username AS seller_username,
             u.profile_pic AS seller_profile_pic,
             COALESCE((SELECT AVG(rating)::float FROM market_ratings WHERE listing_id=l.id), NULL) AS avg_rating,
             (SELECT COUNT(*) FROM market_ratings WHERE listing_id=l.id) AS rating_count
      FROM market_listings l
      LEFT JOIN users u ON u.id = l.seller_user_id
      WHERE l.id=$1 AND l.is_deleted = FALSE
      LIMIT 1
      `,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    res.json(normalizeRow(rows[0]));
  } catch (e) {
    console.error("[market/get one] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/market/listings  (create)
router.post("/listings", authenticateToken, upload.array("images", 10), async (req, res) => {
  try {
    const userId = userIdFromReq(req);
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    // handle images
    const processedRel = [];
    for (const f of (req.files || [])) {
      const jpeg = await bufferToJpeg(f.buffer);
      const saved = await saveJpegsToDisk(jpeg, path.parse(f.originalname || "img").name);
      processedRel.push(saved.url); // already 'uploads/market/xxx.jpg'
    }

    const { title, description, contact, location } = req.body;
    const price = asNumberOrNull(req.body.price);

    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: "Title is required" });
    }

    const { rows } = await pool.query(
      `
      INSERT INTO market_listings
        (title, price, description, contact, location, images,
         user_id, owner_user_id, seller_user_id, is_deleted,
         created_at, updated_at)
      VALUES
        ($1,   $2,    $3,         $4,      $5,       $6,
         $7,     $7,           $7,           FALSE,
         NOW(),  NOW())
      RETURNING *
      `,
      [
        String(title).trim(),
        price,
        description || null,
        contact || null,
        location || null,
        processedRel,   // TEXT[] of 'uploads/market/....jpg'
        userId,
      ]
    );

    res.status(201).json(normalizeRow(rows[0]));
  } catch (e) {
    console.error("[market/create] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────────────────────────────────────────────────────
   SAVED (robust)
────────────────────────────────────────────────────────────── */

// Legacy toggle
router.post("/save/:listingId", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = userIdFromReq(req);
    const listingId = Number(req.params.listingId);
    if (!Number.isFinite(listingId)) return res.status(400).json({ error: "Bad id" });

    const existing = await pool.query(
      `SELECT 1 FROM market_saved WHERE user_id=$1 AND listing_id=$2`,
      [userId, listingId]
    );
    if (existing.rows.length) {
      await pool.query(`DELETE FROM market_saved WHERE user_id=$1 AND listing_id=$2`, [userId, listingId]);
      return res.json({ ok: true, saved: false });
    } else {
      await pool.query(`INSERT INTO market_saved (user_id, listing_id) VALUES ($1, $2)`, [userId, listingId]);
      return res.json({ ok: true, saved: true });
    }
  } catch (e) {
    console.error("[market/save toggle] error:", e);
    res.status(500).json({ error: "save_toggle_failed" });
  }
});

// Explicit endpoints
router.post("/listings/:id/save", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = userIdFromReq(req);
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

    await pool.query(
      `INSERT INTO market_saved (user_id, listing_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, listing_id) DO NOTHING`,
      [userId, id]
    );
    res.json({ ok: true, saved: true });
  } catch (e) {
    console.error("[market/save POST] error:", e);
    res.status(500).json({ error: "save_failed" });
  }
});

router.delete("/listings/:id/save", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = userIdFromReq(req);
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

    await pool.query(
      `DELETE FROM market_saved WHERE user_id=$1 AND listing_id=$2`,
      [userId, id]
    );
    res.json({ ok: true, saved: false });
  } catch (e) {
    console.error("[market/save DELETE] error:", e);
    res.status(500).json({ error: "unsave_failed" });
  }
});

// GET /api/market/saved
router.get("/saved", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = userIdFromReq(req);
    if (!userId) return res.status(401).json({ error: "unauthorized" });

    const { rows } = await pool.query(
      `
      SELECT l.*,
             u.username AS seller_username,
             u.profile_pic AS seller_profile_pic,
             COALESCE((SELECT AVG(r.rating)::float FROM market_ratings r WHERE r.listing_id = l.id), NULL) AS avg_rating,
             (SELECT COUNT(*) FROM market_ratings r WHERE r.listing_id = l.id) AS rating_count
      FROM market_saved ms
      JOIN market_listings l ON l.id = ms.listing_id
      LEFT JOIN users u ON u.id = l.seller_user_id
      WHERE ms.user_id = $1 AND l.is_deleted = FALSE
      ORDER BY ms.created_at DESC, l.created_at DESC, l.id DESC
      `,
      [userId]
    );

    res.json(rows.map(normalizeRow));
  } catch (e) {
    console.error("[market/saved GET] error:", e);
    res.status(500).json({ error: "server_error" });
  }
});

router.get("/saved/ids", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = userIdFromReq(req);
    if (!userId) return res.status(401).json({ error: "unauthorized" });

    const { rows } = await pool.query(
      `SELECT listing_id FROM market_saved WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );

    res.json(rows.map(r => r.listing_id));
  } catch (e) {
    console.error("[market/saved IDs GET] error:", e);
    res.status(500).json({ error: "server_error" });
  }
});

/* ─────────────────────────────────────────────────────────────
   Update / Delete / Rate
────────────────────────────────────────────────────────────── */

// PATCH /api/market/listings/:id
router.patch("/listings/:id", authenticateToken, upload.array("images", 10), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

  try {
    if (!(await mustOwnOrAdmin(req, id))) {
      return res.status(403).json({ error: "forbidden" });
    }

    const { rows: curRows } = await pool.query(`SELECT * FROM market_listings WHERE id=$1 AND is_deleted = FALSE`, [id]);
    if (!curRows.length) return res.status(404).json({ error: "Not found" });

    const current = curRows[0];
    let images = Array.isArray(current.images) ? current.images.slice()
               : current.images ? [current.images] : [];

    // remove list (strings or JSON array); you can pass absolute or relative
    if (req.body.remove) {
      let removeList = [];
      try { removeList = JSON.parse(req.body.remove); }
      catch { removeList = [req.body.remove]; }
      removeList = (removeList || []).map((u) => {
        const s = String(u);
        const ix = s.indexOf("/uploads/");
        return ix >= 0 ? s.slice(ix + 1) : s.replace(/^\/+/, "");
      });

      images = images.filter((p) => !removeList.includes(p));
      for (const rel of removeList) {
        const abs = path.join(__dirname, "..", rel);
        if (abs.startsWith(uploadsRoot) && fs.existsSync(abs)) {
          try { fs.unlinkSync(abs); } catch {}
        }
        const thumb = abs.replace(/\.jpg$/i, "-thumb.jpg");
        if (thumb.startsWith(uploadsRoot) && fs.existsSync(thumb)) {
          try { fs.unlinkSync(thumb); } catch {}
        }
      }
    }

    // add new images
    const added = [];
    for (const f of (req.files || [])) {
      const jpeg = await bufferToJpeg(f.buffer);
      const saved = await saveJpegsToDisk(jpeg, path.parse(f.originalname || "img").name);
      added.push(saved.url);
    }
    images = images.concat(added);

    const title = req.body.title ?? current.title;
    const price = req.body.price !== undefined ? asNumberOrNull(req.body.price) : current.price;
    const description = req.body.description ?? current.description;
    const contact = req.body.contact ?? current.contact;
    const location = req.body.location ?? current.location;

    const { rows } = await pool.query(
      `
      UPDATE market_listings
      SET title=$1, price=$2, description=$3, contact=$4, location=$5,
          images=$6, updated_at=NOW()
      WHERE id=$7
      RETURNING *
      `,
      [title, price, description, contact, location, images, id]
    );

    res.json(normalizeRow(rows[0]));
  } catch (e) {
    console.error("[market/update] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// DELETE (soft) /api/market/listings/:id
router.delete("/listings/:id", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  try {
    if (!(await mustOwnOrAdmin(req, id))) {
      return res.status(403).json({ error: "forbidden" });
    }

    // Soft delete to preserve history / relations
    await pool.query(`UPDATE market_listings SET is_deleted=TRUE, updated_at=NOW() WHERE id=$1`, [id]);
    res.json({ ok: true, deleted: true });
  } catch (e) {
    console.error("[market/delete] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/market/listings/:id/rate
router.post("/listings/:id/rate", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const userId = userIdFromReq(req);
  const rating = Number(req.body.rating);
  const comment = (req.body.comment || "").trim() || null;

  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: "Rating must be 1–5" });
  }

  try {
    // prevent rating deleted listings
    const alive = await pool.query(`SELECT 1 FROM market_listings WHERE id=$1 AND is_deleted=FALSE`, [id]);
    if (!alive.rows.length) return res.status(404).json({ error: "Not found" });

    await pool.query(
      `INSERT INTO market_ratings (listing_id, user_id, rating, comment)
       VALUES ($1,$2,$3,$4)`,
      [id, userId || null, rating, comment]
    );

    const { rows } = await pool.query(
      `SELECT AVG(rating)::float AS avg, COUNT(*)::int AS count
       FROM market_ratings WHERE listing_id=$1`,
      [id]
    );
    res.json({ avg: rows[0].avg, count: rows[0].count });
  } catch (e) {
    console.error("[market/rate] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────────────────────────────────────────────────────
   Ratings summaries / reviews
────────────────────────────────────────────────────────────── */
router.get("/listings/:id/ratings", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  try {
    const { rows } = await pool.query(
      `SELECT AVG(rating)::float AS avg, COUNT(*)::int AS count
       FROM market_ratings WHERE listing_id=$1`,
      [id]
    );
    res.json(rows[0] || { avg: null, count: 0 });
  } catch (e) {
    console.error("[market/listing ratings] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/listings/:id/reviews", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  try {
    const { rows } = await pool.query(
      `
      SELECT r.id,
             r.rating,
             r.comment,
             r.created_at,
             row_to_json(u) AS user_json
        FROM market_ratings r
        LEFT JOIN users u ON u.id = r.user_id
       WHERE r.listing_id = $1
       ORDER BY r.created_at DESC
       LIMIT $2 OFFSET $3
      `,
      [id, limit, offset]
    );

    const out = rows.map((r) => {
      const u = r.user_json || {};
      const avatar =
        u.avatar_url || u.photo_url || u.image_url || u.profile_pic_url || u.picture || null;
      const display =
        u.display_name || u.full_name || u.name || u.username || null;
      return {
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        created_at: r.created_at,
        user: {
          id: u.id || null,
          username: u.username || null,
          display_name: display,
          avatar_url: avatar,
        },
      };
    });

    res.json(out);
  } catch (e) {
    console.error("[market/listing reviews] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────────────────────────────────────────────────────
   Claim & Admin utilities
────────────────────────────────────────────────────────────── */
router.post("/listings/:id/claim", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const me = userIdFromReq(req);
  const admin = isAdmin(req);

  try {
    const cur = await pool.query(`SELECT id, seller_user_id FROM market_listings WHERE id=$1 AND is_deleted=FALSE`, [id]);
    if (!cur.rows.length) return res.status(404).json({ error: "Not found" });
    const row = cur.rows[0];

    if (row.seller_user_id && !admin) {
      return res.status(409).json({ error: "Listing already has a seller" });
    }

    const { rows: updated } = await pool.query(
      `UPDATE market_listings
         SET seller_user_id=$1,
             owner_user_id=COALESCE(owner_user_id,$1),
             user_id=COALESCE(user_id,$1),
             updated_at=NOW()
       WHERE id=$2
       RETURNING *`,
      [me, id]
    );

    console.log(`[market] listing ${id} claimed by user ${me}${admin ? " (admin override)" : ""}`);
    res.json(normalizeRow(updated[0]));
  } catch (e) {
    console.error("[market/claim] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/listings/_assign_missing_all/:userId", async (req, res) => {
  if (!ADMIN_API_KEY || req.headers["x-admin-key"] !== ADMIN_API_KEY) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const userId = Number(req.params.userId);
  if (!Number.isFinite(userId)) return res.status(400).json({ error: "Bad user id" });

  try {
    const { rowCount } = await pool.query(
      `UPDATE market_listings
          SET seller_user_id=$1,
              owner_user_id=COALESCE(owner_user_id,$1),
              user_id=COALESCE(user_id,$1),
              updated_at=NOW()
        WHERE seller_user_id IS NULL`,
      [userId]
    );
    console.log(`[market] bulk assigned ${rowCount} listings to user ${userId}`);
    res.json({ ok: true, assigned: rowCount });
  } catch (e) {
    console.error("[market/_assign_missing_all] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
