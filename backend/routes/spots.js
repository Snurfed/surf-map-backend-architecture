"use strict";

const express = require("express");
const fs = require("fs");
const path = require("path");

/**
 * Read JSON from the first path that exists.
 * This prevents deploy-time ENOENT issues when files live in a different folder on Render.
 */
function loadJsonFromCandidates(label, candidates) {
  const tried = [];
  for (const p of candidates) {
    const abs = path.isAbsolute(p) ? p : path.resolve(__dirname, p);
    tried.push(abs);
    try {
      if (fs.existsSync(abs)) {
        const raw = fs.readFileSync(abs, "utf8");
        const json = JSON.parse(raw);
        console.log(`✅ [spots] loaded ${label} from: ${abs} (${Array.isArray(json) ? json.length : "?"} items)`);
        return json;
      }
    } catch (e) {
      console.warn(`⚠️ [spots] failed reading ${label} at ${abs}: ${e.message}`);
    }
  }

  // If none exist, throw with helpful diagnostics
  const err = new Error(
    `[spots] Missing ${label}. Tried:\n- ` + tried.join("\n- ")
  );
  err.code = "SPOTS_JSON_MISSING";
  throw err;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;

  return 2 * R * Math.asin(Math.sqrt(a));
}

function makeFallbackKey(name, lat, lng) {
  const base = String(name || "spot")
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  const latS = Number.isFinite(Number(lat)) ? Number(lat).toFixed(4) : "0.0000";
  const lngS = Number.isFinite(Number(lng)) ? Number(lng).toFixed(4) : "0.0000";
  return `${base}_${latS}_${lngS}`;
}

function normalizeNearestSpot(best, sport, bestDist) {
  const bestLat = Number(best?.lat);
  const bestLng = Number(best?.lng);

  const spotKey =
    best?.spot_key ||
    best?.spotKey ||
    best?.spot_id ||
    best?.spotId ||
    best?.id ||
    best?.key ||
    makeFallbackKey(best?.name, bestLat, bestLng);

  const spotName =
    best?.name ||
    best?.spot_name ||
    best?.spotName ||
    best?.title ||
    "Spot";

  const key = String(spotKey || "").trim();
  const name = String(spotName || "").trim();

  return {
    sport,

    // camelCase
    spotKey: key,
    spotName: name,

    // snake_case
    spot_key: key,
    spot_name: name,

    distanceMeters: Math.round(Number(bestDist || 0)),
    lat: Number.isFinite(bestLat) ? bestLat : null,
    lng: Number.isFinite(bestLng) ? bestLng : null,
    country: best?.country || null,
    region: best?.region || best?.city_region || null,
  };
}

// Load at module init so failures are obvious in logs
let surfSpots = [];
let skiResorts = [];

function loadDatasets() {
  // Common candidate locations (relative to backend/routes/)
  // Adjusts automatically to different build roots.
  const surfCandidates = [
    "../surfspots.json",                  // original assumption
    "../../surfspots.json",               // one more level up
    "../data/surfspots.json",
    "../../data/surfspots.json",
    "../../../surfspots.json",
    "../../../data/surfspots.json",
    "../../../../surfspots.json",
    "../../../../data/surfspots.json",
    // if you keep them under backend/static or backend/public
    "../public/surfspots.json",
    "../../public/surfspots.json",
    "../static/surfspots.json",
    "../../static/surfspots.json",
    // absolute fallback if you ever mount it
    "/opt/render/project/src/surfspots.json",
    "/opt/render/project/src/backend/surfspots.json",
    "/opt/render/project/src/backend/src/surfspots.json",
    "/opt/render/project/src/backend/src/backend/surfspots.json",
  ];

  const skiCandidates = [
    "../ski_resorts.json",
    "../../ski_resorts.json",
    "../data/ski_resorts.json",
    "../../data/ski_resorts.json",
    "../../../ski_resorts.json",
    "../../../data/ski_resorts.json",
    "../../../../ski_resorts.json",
    "../../../../data/ski_resorts.json",
    "../public/ski_resorts.json",
    "../../public/ski_resorts.json",
    "../static/ski_resorts.json",
    "../../static/ski_resorts.json",
    "/opt/render/project/src/ski_resorts.json",
    "/opt/render/project/src/backend/ski_resorts.json",
    "/opt/render/project/src/backend/src/ski_resorts.json",
    "/opt/render/project/src/backend/src/backend/ski_resorts.json",
  ];

  surfSpots = loadJsonFromCandidates("surfspots.json", surfCandidates);
  skiResorts = loadJsonFromCandidates("ski_resorts.json", skiCandidates);
}

try {
  loadDatasets();
} catch (e) {
  // Don’t crash the whole server; let routes return 500 with a clear message
  console.error("❌ [spots] dataset load failed:", e.message);
  surfSpots = [];
  skiResorts = [];
}

module.exports = function spotsRouter() {
  const router = express.Router();

  /**
   * GET /api/spots/nearest?sport=surf|ski&lat=..&lng=..
   */
  router.get("/spots/nearest", (req, res) => {
    // If datasets failed to load, return a helpful error
    if (!Array.isArray(surfSpots) || surfSpots.length === 0) {
      return res.status(500).json({
        error:
          "spots dataset not loaded on server. Check Render logs for [spots] loaded surfspots.json path.",
      });
    }

    const sport =
      String(req.query.sport || "").toLowerCase() === "ski" ? "ski" : "surf";

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: "Invalid coordinates" });
    }

    const list = sport === "ski" ? skiResorts : surfSpots;
    if (!Array.isArray(list) || list.length === 0) {
      return res.status(500).json({
        error: `No ${sport} dataset available on server.`,
      });
    }

    let best = null;
    let bestDist = Infinity;

    for (const s of list) {
      const slat = Number(s?.lat);
      const slng = Number(s?.lng);
      if (!Number.isFinite(slat) || !Number.isFinite(slng)) continue;

      const d = distanceMeters(lat, lng, slat, slng);
      if (d < bestDist) {
        best = s;
        bestDist = d;
      }
    }

    if (!best) {
      return res.status(404).json({ error: "No spot found" });
    }

    return res.json(normalizeNearestSpot(best, sport, bestDist));
  });

  /**
   * GET /api/spots/reload  (optional dev/debug)
   * Lets you reload JSON without rebooting the process.
   */
  router.get("/spots/reload", (_req, res) => {
    try {
      loadDatasets();
      return res.json({ ok: true, surfCount: surfSpots.length, skiCount: skiResorts.length });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  });

  return router;
};
