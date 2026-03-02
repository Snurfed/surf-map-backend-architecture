// backend/routes/shops.js
const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const { Pool } = require("pg");
const authenticateToken = require("../authMiddleware");

const router = express.Router();

/* ───────────────── config / paths ───────────────── */
const ABS_BASE =
  process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
const uploadsRoot = path.join(__dirname, "..", "uploads");
const SHOPS_DIR = path.join(uploadsRoot, "shops");
for (const d of [uploadsRoot, SHOPS_DIR]) {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

const pool = new Pool({
  user: process.env.DB_USER || "postgres",
  host: process.env.DB_HOST || "localhost",
  database: process.env.DB_NAME || "surf_app_db",
  password: process.env.DB_PASSWORD || "postgres",
  port: Number(process.env.DB_PORT || 5432),
});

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

const toAbs = (p) => {
  if (!p) return null;
  if (/^https?:/i.test(p)) return p;
  return `${ABS_BASE}/${String(p).replace(/^\/+/, "")}`;
};
const relFromPath = (p) =>
  path.relative(path.join(__dirname, ".."), p).replace(/\\/g, "/");

/* ───────────────── UPDATE (owner only) ─────────────────
   PUT /api/shops/:id
   FormData fields (all optional):
     - name, address, nearest_spot, website_url, phone, description,
       categories (CSV or array)
     - logo (file)
*/
router.put("/:id", authenticateToken, uploadLogo.single("logo"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });

    const cur = await pool.query("SELECT * FROM shops WHERE id = $1", [id]);
    if (!cur.rows.length) return res.status(404).json({ error: "Shop not found" });
    const existing = cur.rows[0];

    // Ownership check
    if (Number(existing.owner_user_id) !== Number(req.user?.id)) {
      return res.status(403).json({ error: "You do not own this shop." });
    }

    const {
      name,
      address,
      nearest_spot,
      website_url,
      phone,
      description,
      categories,
    } = req.body;

    // Normalize categories: accept CSV or array; match column type (TEXT or TEXT[])
    const existingIsArray = Array.isArray(existing.categories);
    let nextCategories = categories ?? existing.categories;
    if (typeof nextCategories === "string") {
      nextCategories = nextCategories
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
    }
    const categoriesForDb = existingIsArray
      ? Array.isArray(nextCategories) ? nextCategories : []
      : Array.isArray(nextCategories) ? nextCategories.join(", ") : (nextCategories || "");

    // Handle optional new logo
    let logo_url = existing.logo_url;
    if (req.file) {
      logo_url = relFromPath(req.file.path); // store relative; served via /uploads
    }

    const params = [
      name ?? existing.name,
      address ?? existing.address,
      nearest_spot ?? existing.nearest_spot,
      website_url ?? existing.website_url,
      phone ?? existing.phone,
      categoriesForDb,
      description ?? existing.description,
      logo_url,
      id,
    ];

    const sql = existingIsArray
      ? `
        UPDATE shops SET
          name=$1, address=$2, nearest_spot=$3, website_url=$4, phone=$5,
          categories=$6::text[], description=$7, logo_url=$8, updated_at=NOW()
        WHERE id=$9
        RETURNING *;
      `
      : `
        UPDATE shops SET
          name=$1, address=$2, nearest_spot=$3, website_url=$4, phone=$5,
          categories=$6, description=$7, logo_url=$8, updated_at=NOW()
        WHERE id=$9
        RETURNING *;
      `;

    const up = await pool.query(sql, params);
    const row = up.rows[0];
    row.logo_url = toAbs(row.logo_url);
    return res.json(row);
  } catch (err) {
    console.error("PUT /api/shops/:id failed:", err);
    return res.status(500).json({ error: "Update failed." });
  }
});

module.exports = router;
