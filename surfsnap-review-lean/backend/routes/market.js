// backend/routes/market.js
const express = require("express");
const path = require("path");
const fs = require("fs");
const { Pool } = require("pg");
const multer = require("multer");
const authenticateToken = require("../authMiddleware");

// Optional HEIC -> JPEG if sharp is available
let sharp = null;
try { sharp = require("sharp"); } catch {}

const router = express.Router();

/* ────────────────────────────────────────────────────────────────────────────
   Env & paths
──────────────────────────────────────────────────────────────────────────── */
const PORT = process.env.PORT || 3001;
const ABS_BASE = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || "";

const uploadsRoot = path.join(__dirname, "..", "uploads");
const MARKET_DIR = path.join(uploadsRoot, "market");
for (const dir of [uploadsRoot, MARKET_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/* ────────────────────────────────────────────────────────────────────────────
   DB
──────────────────────────────────────────────────────────────────────────── */
const pool = new Pool({
  user:     process.env.DB_USER || "postgres",
  password: process.env.DB_PASSWORD || "",
  host:     process.env.DB_HOST || "localhost",
  port:     Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || "surf_app_db",
});

/* ────────────────────────────────────────────────────────────────────────────
   Helpers
──────────────────────────────────────────────────────────────────────────── */
const toRelUploads = (abs) => {
  const rel = path.relative(path.join(__dirname, ".."), abs).replace(/\\/g, "/");
  return rel.startsWith("uploads/") ? rel : `uploads/${rel}`;
};

function normalizeRow(row) {
  let images = row.images;
  if (typeof images === "string") {
    try { images = JSON.parse(images); } catch { images = [images]; }
  }
  if (!Array.isArray(images)) images = images ? [images] : [];

  const owner_user_id = row.owner_user_id ?? row.user_id ?? row.seller_user_id ?? null;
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
    images,
    created_at: row.created_at,
    updated_at: row.updated_at,
    avg_rating: row.avg_rating ?? null,
    rating_count: row.rating_count ?? null,
  };
}

// Ensure the "saved" table exists (prevents 42P01 crash)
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

/* ────────────────────────────────────────────────────────────────────────────
   Schema bootstrap + light diagnostics
──────────────────────────────────────────────────────────────────────────── */
async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_listings (
      id            SERIAL PRIMARY KEY,
      title         TEXT NOT NULL,
      description   TEXT,
      contact       TEXT,
      location      TEXT,
      price         NUMERIC(10,2),
      images        TEXT[] DEFAULT '{}'::text[],
      user_id       INTEGER,
      owner_user_id INTEGER,
      seller_user_id INTEGER REFERENCES users(id),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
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

  // Also make sure saved table exists on startup
  await ensureSavedTable(pool);

  const diag = await pool.query(`
    SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE seller_user_id IS NULL)::int AS missing
    FROM market_listings
  `);
  const { total, missing } = diag.rows[0];
  if (missing > 0) {
    const sample = await pool.query(`
      SELECT id, user_id, owner_user_id, seller_user_id, contact
      FROM market_listings
      WHERE seller_user_id IS NULL
      ORDER BY id DESC
      LIMIT 10
    `);
    console.log(`[market] ensureSchema: total=${total}, missing seller_user_id=${missing}`);
    console.log("[market] first missing rows:", sample.rows);
  }
}
ensureSchema().catch((e) => console.error("[market] ensureSchema error:", e));

/* ────────────────────────────────────────────────────────────────────────────
   Multer storage
──────────────────────────────────────────────────────────────────────────── */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, MARKET_DIR),
  filename: (_req, file, cb) => {
    const safe = String(file.originalname || "image").replace(/[^\w.\-]+/g, "_").slice(-128);
    const stamp = Date.now();
    const ext = path.extname(safe) || ".jpg";
    const base = path.basename(safe, ext);
    cb(null, `${base}_${stamp}${ext}`);
  },
});
const upload = multer({ storage });

// Optional HEIC convert
async function maybeConvertHeic(absPath) {
  if (!sharp) return absPath;
  const ext = path.extname(absPath).toLowerCase();
  if (ext !== ".heic" && ext !== ".heif") return absPath;
  const out = absPath.replace(/\.(heic|heif)$/i, ".jpg");
  try {
    await sharp(absPath).jpeg({ quality: 90 }).toFile(out);
    fs.unlinkSync(absPath);
    return out;
  } catch {
    return absPath;
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Routes
──────────────────────────────────────────────────────────────────────────── */

// GET /api/market/listings
router.get("/listings", async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT l.*,
             u.username AS seller_username,
             u.profile_pic AS seller_profile_pic,
             COALESCE((SELECT AVG(r.rating)::float FROM market_ratings r WHERE r.listing_id = l.id), NULL) AS avg_rating,
             (SELECT COUNT(*) FROM market_ratings r WHERE r.listing_id = l.id) AS rating_count
      FROM market_listings l
      LEFT JOIN users u ON u.id = l.seller_user_id
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 500
    `);

    const missing = rows.filter(r => !r.seller_user_id).length;
    if (missing) {
      const sample = rows
        .filter(r => !r.seller_user_id)
        .slice(0, 10)
        .map(r => ({ id: r.id, user_id: r.user_id, owner_user_id: r.owner_user_id, seller_user_id: r.seller_user_id, contact: r.contact }));
      console.log(`[market] GET /listings → ${rows.length} rows, missing seller=${missing}`);
      console.log("[market] sample missing rows:", sample);
    }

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
    const { rows } = await pool.query(`
      SELECT l.*,
             u.username AS seller_username,
             u.profile_pic AS seller_profile_pic,
             COALESCE((SELECT AVG(rating)::float FROM market_ratings WHERE listing_id=l.id), NULL) AS avg_rating,
             (SELECT COUNT(*) FROM market_ratings WHERE listing_id=l.id) AS rating_count
      FROM market_listings l
      LEFT JOIN users u ON u.id = l.seller_user_id
      WHERE l.id=$1
      LIMIT 1
    `, [id]);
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
    const userId = req.user?.userId ?? req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const savedAbs = [];
    for (const f of (req.files || [])) {
      const maybe = await maybeConvertHeic(f.path);
      savedAbs.push(maybe);
    }
    const images = savedAbs.map(toRelUploads);

    const { title, price, description, contact, location } = req.body;
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: "Title is required" });
    }

    const { rows } = await pool.query(
      `
      INSERT INTO market_listings
        (title, price, description, contact, location, images,
         user_id, owner_user_id, seller_user_id, created_at, updated_at)
      VALUES
        ($1,   $2,    $3,         $4,      $5,       $6,
         $7,     $7,           $7,           NOW(),   NOW())
      RETURNING *
      `,
      [
        String(title).trim(),
        price != null && String(price).trim() !== "" ? Number(price) : null,
        description || null,
        contact || null,
        location || null,
        images,
        userId,
      ]
    );

    res.status(201).json(normalizeRow(rows[0]));
  } catch (e) {
    console.error("[market/create] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* ────────────────────────────────────────────────────────────────────────────
   SAVED: robust, never crashes if table missing
──────────────────────────────────────────────────────────────────────────── */

// Toggle (legacy)
router.post("/save/:listingId", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = req.user?.userId ?? req.user?.id;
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

// Modern explicit endpoints used by the new UI
router.post("/listings/:id/save", authenticateToken, async (req, res) => {
  try {
    await ensureSavedTable(pool);
    const userId = req.user?.userId ?? req.user?.id;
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
    const userId = req.user?.userId ?? req.user?.id;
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

/* ────────────────────────────────────────────────────────────────────────────
   Update / Delete / Rate
──────────────────────────────────────────────────────────────────────────── */

// PATCH /api/market/listings/:id
router.patch("/listings/:id", authenticateToken, upload.array("images", 10), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });

  try {
    const { rows: curRows } = await pool.query(`SELECT * FROM market_listings WHERE id=$1`, [id]);
    if (!curRows.length) return res.status(404).json({ error: "Not found" });

    const current = curRows[0];
    let images = Array.isArray(current.images) ? current.images.slice()
               : current.images ? [current.images] : [];

    // remove list (URLs or relative)
    if (req.body.remove) {
      let removeList = [];
      try { removeList = JSON.parse(req.body.remove); }
      catch { removeList = [req.body.remove]; }
      removeList = (removeList || []).map((u) => {
        const ix = String(u).indexOf("/uploads/");
        return ix >= 0 ? String(u).slice(ix + 1) : String(u).replace(/^\/+/, "");
      });
      images = images.filter((p) => !removeList.includes(p));
      for (const rel of removeList) {
        const abs = path.join(__dirname, "..", rel);
        if (abs.startsWith(uploadsRoot) && fs.existsSync(abs)) {
          try { fs.unlinkSync(abs); } catch {}
        }
      }
    }

    // add new images
    const savedAbs = [];
    for (const f of (req.files || [])) {
      const maybe = await maybeConvertHeic(f.path);
      savedAbs.push(maybe);
    }
    const addRel = savedAbs.map(toRelUploads);
    images = images.concat(addRel);

    const title = req.body.title ?? current.title;
    const price = req.body.price != null && String(req.body.price).trim() !== ""
      ? Number(req.body.price) : current.price;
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

// DELETE /api/market/listings/:id
router.delete("/listings/:id", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  try {
    const { rows } = await pool.query(`SELECT images FROM market_listings WHERE id=$1`, [id]);
    if (!rows.length) return res.status(404).json({ error: "Not found" });

    const images = Array.isArray(rows[0].images) ? rows[0].images : [];
    for (const rel of images) {
      const abs = path.join(__dirname, "..", rel);
      if (abs.startsWith(uploadsRoot) && fs.existsSync(abs)) {
        try { fs.unlinkSync(abs); } catch {}
      }
    }

    await pool.query(`DELETE FROM market_listings WHERE id=$1`, [id]);
    res.json({ ok: true });
  } catch (e) {
    console.error("[market/delete] error:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/market/listings/:id/rate  (writes to market_ratings)
router.post("/listings/:id/rate", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const userId = req.user?.userId ?? req.user?.id;
  const rating = Number(req.body.rating);
  const comment = (req.body.comment || "").trim() || null;

  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: "Rating must be 1–5" });
  }

  try {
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

/* ────────────────────────────────────────────────────────────────────────────
   NEW: GET listing rating summary & reviews (read from market_ratings)
──────────────────────────────────────────────────────────────────────────── */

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

/* ────────────────────────────────────────────────────────────────────────────
   Claim & Admin utilities
──────────────────────────────────────────────────────────────────────────── */

router.post("/listings/:id/claim", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Bad id" });
  const me = req.user?.userId ?? req.user?.id;
  const isAdmin = !!ADMIN_API_KEY && req.headers["x-admin-key"] === ADMIN_API_KEY;

  try {
    const cur = await pool.query(`SELECT id, seller_user_id FROM market_listings WHERE id=$1`, [id]);
    if (!cur.rows.length) return res.status(404).json({ error: "Not found" });
    const row = cur.rows[0];

    if (row.seller_user_id && !isAdmin) {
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

    console.log(`[market] listing ${id} claimed by user ${me}${isAdmin ? " (admin override)" : ""}`);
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
