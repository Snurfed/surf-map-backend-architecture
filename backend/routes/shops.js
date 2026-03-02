// backend/routes/shops.js
"use strict";

const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const authenticateToken = require("../middleware/authMiddleware");

// ✅ Shared PG pool (stay consistent with other routes)
const { pool } = require("../db");

const router = express.Router();

// Health first and with two aliases to avoid collisions with "/:id"
router.get("/health", async (_req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
router.get("/healthz", async (_req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});


/* ───────────────── config / paths ───────────────── */
const ABS_BASE =
  (process.env.PUBLIC_BASE_URL && process.env.PUBLIC_BASE_URL.replace(/\/+$/, "")) ||
  `http://localhost:${process.env.PORT || 3001}`;

  const { uploadsRoot } = require("../middleware/uploads");
  const SHOPS_DIR = path.join(uploadsRoot, "shops");
  
  if (!fs.existsSync(SHOPS_DIR)) {
    fs.mkdirSync(SHOPS_DIR, { recursive: true });
  }
  

/** Where static datasets live (backend/data) */
const DATA_DIR = path.join(__dirname, "..", "data");


/* ───────────────── helpers ───────────────── */
const toAbs = (p) => {
  if (!p) return null;
  if (/^https?:/i.test(p)) return p;
  // p is something like "uploads/shops/filename.png"
  return `${ABS_BASE}/${String(p).replace(/^\/+/, "")}`;
};

const relFromPath = (p) => {
  if (!p) return null;
  // If it's already an absolute URL, keep it
  if (/^https?:/i.test(p)) return p;

  // p will be something like /mnt/snurfed-uploads/shops/shop-12345-foo.png
  const filename = path.basename(p);
  // Return a relative path that matches your /uploads static mount
  return `uploads/shops/${filename}`;
};

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function loadJsonSafe(fileCandidates) {
  for (const fp of fileCandidates) {
    try {
      const txt = fs.readFileSync(fp, "utf8");
      const json = JSON.parse(txt);
      return Array.isArray(json) ? json : [];
    } catch {
      /* try next candidate */
    }
  }
  return [];
}


/**
 * Try to find coords by name in surf/ski datasets.
 */
function lookupCoordsByNearest(nearest_spot, sportRaw) {
  if (!nearest_spot) return null;
  const name = String(nearest_spot).trim().toLowerCase();
  const sport = String(sportRaw || "surf").toLowerCase();

  if (sport === "ski" || sport === "snow") {
    const resorts = loadJsonSafe([
      path.join(DATA_DIR, "ski_resorts.json"),
      path.join(DATA_DIR, "ski-resorts.json"),
      path.join(DATA_DIR, "resorts.json"),
    ]);
    const hit = (resorts || []).find(
      (r) => String(r.name || r.spot_name || "").trim().toLowerCase() === name
    );
    if (hit) {
      const lat = Number(hit.lat ?? hit.latitude);
      const lng = Number(hit.lng ?? hit.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
  } else {
    const spots = loadJsonSafe([
      path.join(DATA_DIR, "surfspots.json"),
      path.join(DATA_DIR, "surf_spots.json"),
      path.join(DATA_DIR, "spots.json"),
    ]);
    const hit = (spots || []).find(
      (r) => String(r.name || r.spot_name || "").trim().toLowerCase() === name
    );
    if (hit) {
      const lat = Number(hit.lat ?? hit.latitude);
      const lng = Number(hit.lng ?? hit.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
  }
  return null;
}

function normalizeCategories(input) {
  if (input == null) return [];
  if (Array.isArray(input)) {
    return input.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof input === "string") {
    try {
      const maybeJson = JSON.parse(input);
      if (Array.isArray(maybeJson)) {
        return maybeJson.map((t) => String(t).trim()).filter(Boolean);
      }
    } catch {
      /* not JSON */
    }
    return input
      .split(/[,;\n]/g)
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

/** Accept JSON or plain text, always return a JSON string (or null) for ::jsonb */
function normalizeHoursJson(input) {
  if (input == null || input === "") return null;

  if (typeof input === "object") {
    try {
      return JSON.stringify(input);
    } catch {}
  }
  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return null;
    try {
      const obj = JSON.parse(s);
      return JSON.stringify(obj);
    } catch {
      return JSON.stringify({ raw: s });
    }
  }
  try {
    return JSON.stringify(input);
  } catch {
    return null;
  }
}

/* ─────────────── uploads (logo) ─────────────── */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, SHOPS_DIR),
  filename: (_req, file, cb) => {
    const safe = `shop-${Date.now()}-${file.originalname.replace(/[^\w.\-]/g, "_")}`;
    cb(null, safe);
  },
});
const uploadLogo = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

/* ───────────────── health ───────────────── */
router.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
});

/* ───────────────── CREATE ─────────────────
   POST /api/shops  (FormData or JSON)
   Require auth + attach owner at creation
*/
router.post("/", authenticateToken, uploadLogo.single("logo"), async (req, res) => {
  try {
    const me = Number(req.user?.id);
    if (!Number.isFinite(me)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const {
      name,
      address,
      nearest_spot,
      website_url,
      phone,
      description,
      sport,
    } = req.body;

    if (!name || String(name).trim().length < 2) {
      return res.status(400).json({ error: "Shop name is required." });
    }

    const sportNorm = String(sport || "surf").toLowerCase() === "ski" ? "ski" : "surf";

    // incoming numbers (may be null)
    let lat = toNum(req.body.lat);
    let lng = toNum(req.body.lng);

    // If coords missing but nearest_spot provided, try dataset lookup
    if ((lat == null || lng == null) && nearest_spot) {
      const hit = lookupCoordsByNearest(nearest_spot, sportNorm);
      if (hit) {
        lat = hit.lat;
        lng = hit.lng;
      }
    }

    // Require coords for map placement
    if (lat == null || lng == null) {
      return res.status(400).json({
        error:
          "Please choose a Nearest Spot/Resort so we can place your shop on the map.",
      });
    }

    const categoriesArr = normalizeCategories(req.body.categories);
    const hoursJson = normalizeHoursJson(req.body.hours);
    const logo_url = req.file ? relFromPath(req.file.path) : null;

    // Detect categories column type (TEXT vs TEXT[])
    const colInfo = await pool.query(
      `SELECT udt_name
         FROM information_schema.columns
        WHERE table_name='shops' AND column_name='categories'
        LIMIT 1`
    );
    const isArrayCol =
      (colInfo.rows[0]?.udt_name || "").toLowerCase() === "_text";

    const owner_user_id = me;

    const params = [
      name,
      address || null,
      lat,
      lng,
      nearest_spot || null,
      website_url || null,
      phone || null,
      description || null,
      logo_url,
      hoursJson, // json text or null
      sportNorm,
      owner_user_id,
    ];

    const sql = `
      INSERT INTO shops (
        name, address, lat, lng, nearest_spot,
        website_url, phone,
        description, logo_url, hours, sport, owner_user_id,
        categories, created_at, updated_at
      )
      VALUES (
        $1,$2,$3,$4,$5,
        $6,$7,
        $8,$9,$10::jsonb,$11,$12,
        ${isArrayCol ? "$13::text[]" : "$13"}, NOW(), NOW()
      )
      RETURNING
        id, name, address, lat::double precision AS lat, lng::double precision AS lng,
        nearest_spot, website_url, phone, categories, is_featured, hours,
        owner_user_id, logo_url, description, sport, created_at, updated_at
    `;

    const catParam = isArrayCol ? categoriesArr : categoriesArr.join(", ");
    const { rows } = await pool.query(sql, [...params, catParam]);

    const row = rows[0];
    row.logo_url = toAbs(row.logo_url);
    return res.status(201).json(row);
  } catch (err) {
    console.error("POST /api/shops error:", err);
    const msg =
      err?.message?.includes("json") || err?.code === "22P02"
        ? "Invalid hours format. Send JSON or plain text (e.g., 'Mon–Fri 9–5; Sat 10–4')."
        : err.message || "Create failed.";
    return res.status(400).json({ error: msg });
  }
});

/* ───────────────── LIST NEARBY ─────────────────
   GET /api/shops?n=..&s=..&e=..&w=..
   or  /api/shops?r=25&lat=21.3&lng=-157.8  (we compute bbox)
*/
router.get("/", async (req, res) => {
  try {
    let n = toNum(req.query.n);
    let s = toNum(req.query.s);
    let e = toNum(req.query.e);
    let w = toNum(req.query.w);

    const r = toNum(req.query.r);
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);

    // If bbox not fully present, but we have r+lat+lng, compute bbox
    if ([n, s, e, w].some((x) => x == null) && r != null && lat != null && lng != null) {
      const dLat = r / 111;
      const dLng = r / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01)); // ✅ Math.PI
      n = lat + dLat;
      s = lat - dLat;
      e = lng + dLng;
      w = lng - dLng;
    }

    if ([n, s, e, w].some((x) => x == null)) {
      return res
        .status(400)
        .json({ error: "Missing bbox or radius+center (n,s,e,w or r+lat+lng)" });
    }

    const q = (req.query.q || "").trim();

    const latMin = Math.min(n, s);
    const latMax = Math.max(n, s);
    const lngMin = Math.min(e, w);
    const lngMax = Math.max(e, w);

    const params = [latMin, latMax, lngMin, lngMax];
    let where = `
      lat BETWEEN $1 AND $2
      AND lng BETWEEN $3 AND $4
      AND (is_deleted IS NULL OR is_deleted = false)
    `;

    if (q) {
      params.push(`%${q}%`);
      where += `
        AND (
          name ILIKE $5 OR
          COALESCE(address,'') ILIKE $5 OR
          COALESCE(nearest_spot,'') ILIKE $5 OR
          COALESCE(description,'') ILIKE $5 OR
          COALESCE(categories::text,'') ILIKE $5
        )
      `;
    }

    const sql = `
      SELECT
        id, name, address,
        lat::double precision AS lat, lng::double precision AS lng,
        nearest_spot, website_url, phone, categories, is_featured, hours,
        owner_user_id, logo_url, description, sport
      FROM shops
      WHERE ${where}
      ORDER BY is_featured DESC, id DESC
      LIMIT 500
    `;

    const { rows } = await pool.query(sql, params);
    for (const r of rows) r.logo_url = toAbs(r.logo_url);
    return res.json(rows);
  } catch (err) {
    console.error("GET /api/shops error", err);
    return res.status(500).json({ error: err.message || "Server error" });
  }
});

/* ───────────────── GET BY ID ───────────────── */
router.get("/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });

    const { rows } = await pool.query(
      `SELECT
          id, name, address,
          lat::double precision AS lat, lng::double precision AS lng,
          nearest_spot, website_url, phone, categories, is_featured, hours,
          owner_user_id, logo_url, description, sport, created_at, updated_at
        FROM shops
        WHERE id = $1
        LIMIT 1`,
      [id]
    );

    if (!rows.length) return res.status(404).json({ error: "Not found" });
    const row = rows[0];
    row.logo_url = toAbs(row.logo_url);
    return res.json(row);
  } catch (err) {
    console.error("GET /api/shops/:id failed", err);
    return res.status(500).json({ error: "Server error" });
  }
});

/* ───────────────── REVIEWS / RATINGS ───────────────── */
router.get("/:id/reviews", async (req, res) => {
  try {
    const shopId = Number(req.params.id);
    if (!Number.isFinite(shopId)) return res.status(400).json({ error: "Invalid id" });
    const limit = Math.max(1, Math.min(500, Number(req.query.limit || 100)));

    const [{ rows: reviews }, { rows: aggRows }] = await Promise.all([
      pool.query(
        `SELECT id, user_id, stars AS rating, comment, created_at
           FROM shop_reviews
          WHERE shop_id = $1
          ORDER BY created_at DESC
          LIMIT $2`,
        [shopId, limit]
      ),
      pool.query(
        `SELECT COALESCE(AVG(stars)::float, 0) AS avg, COALESCE(COUNT(*), 0)::int AS count
           FROM shop_reviews
          WHERE shop_id = $1`,
        [shopId]
      ),
    ]);

    const agg = aggRows[0] || { avg: 0, count: 0 };
    return res.json({ reviews, avg: agg.avg, count: agg.count });
  } catch (err) {
    console.error("GET /api/shops/:id/reviews failed:", err);
    return res.status(500).json({ error: "Server error" });
  }
});

router.post("/:id/rate", authenticateToken, async (req, res) => {
  try {
    const shopId = Number(req.params.id);
    if (!Number.isFinite(shopId)) return res.status(400).json({ error: "Invalid id" });

    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId)) return res.status(401).json({ error: "Unauthorized" });

    const rating = Number(req.body?.rating);
    const comment = (req.body?.comment ?? "").toString().trim();
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: "Rating must be 1..5" });
    }

    await pool.query(
      `INSERT INTO shop_reviews (shop_id, user_id, stars, comment)
       VALUES ($1, $2, $3, NULLIF($4, ''))
       ON CONFLICT (shop_id, user_id) DO UPDATE
         SET stars = EXCLUDED.stars,
             comment = COALESCE(NULLIF(EXCLUDED.comment, ''), shop_reviews.comment),
             updated_at = NOW()`,
      [shopId, userId, rating, comment]
    );

    const [{ rows: aggRows }, { rows: mineRows }] = await Promise.all([
      pool.query(
        `SELECT COALESCE(AVG(stars)::float, 0) AS avg, COALESCE(COUNT(*), 0)::int AS count
           FROM shop_reviews
          WHERE shop_id = $1`,
        [shopId]
      ),
      pool.query(
        `SELECT id, user_id, stars AS rating, comment, created_at, updated_at
           FROM shop_reviews
          WHERE shop_id = $1 AND user_id = $2
          LIMIT 1`,
        [shopId, userId]
      ),
    ]);

    return res.json({
      ok: true,
      avg: aggRows[0]?.avg ?? 0,
      count: aggRows[0]?.count ?? 0,
      review: mineRows[0] || null,
    });
  } catch (err) {
    console.error("POST /api/shops/:id/rate failed:", err);
    return res.status(500).json({ error: "Server error" });
  }
});

/* ───────────────── CLAIM (attach owner) ───────────────── */
router.post("/:id/claim", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });

    const userId = Number(req.user?.id);
    if (!Number.isFinite(userId)) return res.status(401).json({ error: "Unauthorized" });

    const { rows } = await pool.query("SELECT owner_user_id FROM shops WHERE id=$1", [id]);
    if (!rows.length) return res.status(404).json({ error: "Shop not found" });

    const curOwner = rows[0].owner_user_id ? Number(rows[0].owner_user_id) : null;
    if (curOwner && curOwner !== userId) {
      return res.status(409).json({ error: "Already claimed by another user" });
    }

    await pool.query("UPDATE shops SET owner_user_id=$1, updated_at=NOW() WHERE id=$2", [
      userId,
      id,
    ]);

    res.json({ ok: true, owner_user_id: userId });
  } catch (err) {
    console.error("POST /api/shops/:id/claim failed:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/* ───────────────── UPDATE (owner only) ─────────────────
   Accept JSON or multipart. Works for PUT and PATCH.
*/
async function updateShop(req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });

    const me = Number(req.user?.id);
    if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

    const cur = await pool.query("SELECT * FROM shops WHERE id = $1 LIMIT 1", [id]);
    if (!cur.rows.length) return res.status(404).json({ error: "Shop not found" });
    const existing = cur.rows[0];

    // Owner check (auto-claim empty owner)
    if (!existing.owner_user_id) {
      await pool.query("UPDATE shops SET owner_user_id=$1 WHERE id=$2", [me, id]);
      existing.owner_user_id = me;
    }
    if (Number(existing.owner_user_id) !== me) {
      return res.status(403).json({ error: "You do not own this shop." });
    }

    // Gather incoming fields (JSON or multipart)
    const raw = req.body || {};
    const fields = {
      name: raw.name,
      address: raw.address,
      nearest_spot: raw.nearest_spot,
      website_url: raw.website_url,
      phone: raw.phone,
      description: raw.description,
      sport: raw.sport,
      categories: raw.categories,
      hours: raw.hours,
    };

    // categories normalization
    const existingIsArray = Array.isArray(existing.categories);
    let nextCategories = fields.categories != null ? fields.categories : existing.categories;
    if (typeof nextCategories === "string") {
      try {
        const maybe = JSON.parse(nextCategories);
        if (Array.isArray(maybe)) nextCategories = maybe;
        else
          nextCategories = nextCategories
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
      } catch {
        nextCategories = nextCategories
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
      }
    }
    const categoriesForDb = existingIsArray
      ? Array.isArray(nextCategories)
        ? nextCategories
        : []
      : Array.isArray(nextCategories)
      ? nextCategories.join(", ")
      : nextCategories || "";

    // optional logo file
    let logo_url = existing.logo_url;
    if (req.file) logo_url = relFromPath(req.file.path);

    // optional hours (jsonb); include only if provided
    const hoursJson =
      fields.hours !== undefined ? normalizeHoursJson(fields.hours) : undefined;

    // build dynamic SQL pieces
    const set = [];
    const params = [];
    const add = (col, val, cast) => {
      if (val === undefined) return; // skip undefined; allow null clears
      params.push(val);
      const idx = params.length;
      set.push(`${col}=$${idx}${cast ? `::${cast}` : ""}`);
    };

    add("name", fields.name ?? existing.name);
    add("address", fields.address ?? existing.address);
    add("nearest_spot", fields.nearest_spot ?? existing.nearest_spot);
    add("website_url", fields.website_url ?? existing.website_url);
    add("phone", fields.phone ?? existing.phone);
    if (existingIsArray) add("categories", categoriesForDb, "text[]");
    else add("categories", categoriesForDb);
    add("description", fields.description ?? existing.description);
    add("logo_url", logo_url);
    add("sport", (fields.sport ?? existing.sport) === "ski" ? "ski" : "surf");
    if (hoursJson !== undefined) add("hours", hoursJson, "jsonb");
    set.push("updated_at=NOW()");

    if (!set.length) {
      return res.json({
        shop: {
          ...existing,
          logo_url: toAbs(existing.logo_url),
        },
      });
    }

    params.push(id);
    const idIdx = params.length;

    const sql = `
      UPDATE shops SET
        ${set.join(",\n        ")}
      WHERE id=$${idIdx}
      RETURNING
        id, name, address, lat::double precision AS lat, lng::double precision AS lng,
        nearest_spot, website_url, phone, categories, is_featured, hours,
        owner_user_id, logo_url, description, sport, created_at, updated_at
    `;

    const up = await pool.query(sql, params);
    const row = up.rows[0];
    row.logo_url = toAbs(row.logo_url);
    return res.json({ shop: row });
  } catch (err) {
    console.error("UPDATE /api/shops/:id failed:", err);
    return res.status(500).json({ error: "Update failed." });
  }
}

// Accept both JSON and multipart, via PUT or PATCH
router.put("/:id", authenticateToken, uploadLogo.single("logo"), updateShop);
router.patch("/:id", authenticateToken, uploadLogo.single("logo"), updateShop);

/* ───────────────── DELETE (owner only, soft delete) ─────────────────
   DELETE /api/shops/:id
*/
router.delete("/:id", authenticateToken, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ error: "Invalid id" });
    }

    const me = Number(req.user?.id);
    if (!Number.isFinite(me)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { rows } = await pool.query(
      "SELECT owner_user_id, is_deleted FROM shops WHERE id = $1 LIMIT 1",
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: "Shop not found" });

    const shop = rows[0];
    if (Number(shop.owner_user_id) !== me) {
      return res.status(403).json({ error: "You do not own this shop." });
    }

    if (shop.is_deleted === true) {
      return res.json({ ok: true, alreadyDeleted: true });
    }

    await pool.query(
      "UPDATE shops SET is_deleted = true, updated_at = NOW() WHERE id = $1",
      [id]
    );

    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/shops/:id failed:", err);
    return res.status(500).json({ error: "Delete failed." });
  }
});

module.exports = router;
