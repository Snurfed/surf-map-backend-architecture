// backend/routes/dataFiles.js
const express = require("express");
const path = require("path");
const fs = require("fs");

const router = express.Router();

const DATA_DIR = path.join(__dirname, "..", "data");
const SURF_FILE = path.join(DATA_DIR, "surfspots.json");
const SKI_FILE  = path.join(DATA_DIR, "ski_resorts.json");

// tiny helper to read+parse JSON safely
function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return { ok: false, error: "FILE_NOT_FOUND" };
    const txt = fs.readFileSync(filePath, "utf8");
    return { ok: true, data: JSON.parse(txt) };
  } catch (e) {
    return { ok: false, error: e.message || "PARSE_ERROR" };
  }
}

/**
 * GET /api/surfspots
 * Returns the surf spots JSON (no filtering here—frontends can filter locally).
 */
router.get("/surfspots", (_req, res) => {
  const r = readJson(SURF_FILE);
  if (!r.ok) {
    const code = r.error === "FILE_NOT_FOUND" ? 500 : 500;
    return res.status(code).json({ message: "Surf spots data file not found." });
  }
  return res.json(r.data);
});

/**
 * GET /api/ski-resorts
 * Optional filters:
 * - q: case-insensitive substring on name or country
 * - n/s/e/w OR maxLat/minLat/maxLng/minLng: bounding box
 */
router.get("/ski-resorts", (req, res) => {
  const r = readJson(SKI_FILE);
  if (!r.ok) {
    const code = r.error === "FILE_NOT_FOUND" ? 500 : 500;
    return res.status(code).json({ message: "Ski resorts data file not found." });
  }

  let resorts = Array.isArray(r.data) ? r.data : [];

  // --- optional filters ---
  const q = String(req.query.q || "").toLowerCase();

  // support both (n,s,e,w) and (maxLat,minLat,maxLng,minLng)
  const n = parseFloat(req.query.n ?? req.query.maxLat);
  const s = parseFloat(req.query.s ?? req.query.minLat);
  const e = parseFloat(req.query.e ?? req.query.maxLng);
  const w = parseFloat(req.query.w ?? req.query.minLng);

  if (q) {
    resorts = resorts.filter(
      (item) =>
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.country || "").toLowerCase().includes(q)
    );
  }

  if ([n, s, e, w].every((v) => Number.isFinite(v))) {
    resorts = resorts.filter(
      (r) => r.lat >= s && r.lat <= n && r.lng >= w && r.lng <= e
    );
  }

  return res.json(resorts);
});

module.exports = router;
