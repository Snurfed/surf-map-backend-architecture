// backend/services/geo.js
const fs = require("fs");
const path = require("path");

// Default data file paths (can be overridden via setDataPaths)
let SURF_FILE = path.join(__dirname, "..", "data", "surfspots.json");
let SKI_FILE  = path.join(__dirname, "..", "data", "ski_resorts.json");

// In-memory caches
let SURF_SPOTS = [];
let SKI_RESORTS = [];

/** Safe JSON loader */
function safeLoadJSON(absPath) {
  try {
    if (!fs.existsSync(absPath)) return [];
    const txt = fs.readFileSync(absPath, "utf8");
    const json = JSON.parse(txt);
    return Array.isArray(json) ? json : [];
  } catch (_e) {
    return [];
  }
}

/** (Re)load both datasets into memory */
function refreshCaches() {
  SURF_SPOTS = safeLoadJSON(SURF_FILE);
  SKI_RESORTS = safeLoadJSON(SKI_FILE);
  return { surf: SURF_SPOTS.length, ski: SKI_RESORTS.length };
}

// Initial load
refreshCaches();

/** Allow overriding default file locations (e.g., for tests) */
function setDataPaths({ surfFile, skiFile } = {}) {
  if (surfFile) SURF_FILE = surfFile;
  if (skiFile)  SKI_FILE  = skiFile;
  return refreshCaches();
}

/** String → slug for lookups */
function slug(s) {
  return String(s || "")
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-");
}

/** Degrees → radians */
function toRad(d) { return (d * Math.PI) / 180; }

/** Haversine distance in km between {lat,lng} points */
function distKm(a, b) {
  const R = 6371;
  const dLat = toRad((b.lat || 0) - (a.lat || 0));
  const dLng = toRad((b.lng || 0) - (a.lng || 0));
  const la1 = toRad(a.lat || 0), la2 = toRad(b.lat || 0);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Compute a naive bounding box (lat/lng degrees) from a center/radius (km).
 * Useful for cheap prefilters before precise Haversine checks.
 */
function bboxFromCenter(lat, lng, radiusKm) {
  const latDelta = radiusKm / 111; // ~111km per deg latitude
  const lngDelta = radiusKm / (111 * Math.cos(toRad(lat || 0)) || 1);
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  };
}

function pointInBBox({ lat, lng }, bbox) {
  return (
    lat >= bbox.minLat &&
    lat <= bbox.maxLat &&
    lng >= bbox.minLng &&
    lng <= bbox.maxLng
  );
}

/**
 * Look up approximate coordinates by spot/resort name and map context.
 * - mapCtx: 'surf' | 'snow' | 'river' | 'lake' | 'global'
 *   (currently only 'surf' and 'snow' datasets are shipped)
 * Returns {lat, lng} | null
 */
function lookupLatLng(spotName, mapCtx) {
  const key = slug(spotName);
  if (!key) return null;

  const ctx = (mapCtx || "").toLowerCase();
  if (ctx === "surf" || !ctx) {
    const row = SURF_SPOTS.find((s) => slug(s.name) === key);
    if (row && Number.isFinite(+row.lat) && Number.isFinite(+row.lng)) {
      return { lat: +row.lat, lng: +row.lng };
    }
  }
  if (ctx === "snow") {
    const row = SKI_RESORTS.find((s) => slug(s.name) === key);
    if (row && Number.isFinite(+row.lat) && Number.isFinite(+row.lng)) {
      return { lat: +row.lat, lng: +row.lng };
    }
  }
  // Future: add river/lake datasets if/when available
  return null;
}

module.exports = {
  // data management
  setDataPaths,
  refreshCaches,

  // math helpers
  slug,
  toRad,
  distKm,
  bboxFromCenter,
  pointInBBox,

  // lookups
  lookupLatLng,

  // expose counts (for quick diagnostics)
  get SURF_COUNT() { return SURF_SPOTS.length; },
  get SKI_COUNT()  { return SKI_RESORTS.length; },
};
