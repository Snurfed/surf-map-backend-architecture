// backend/scripts/postfilter_from_existing.mjs
// Input:  data/ski_resorts.json  (array or GeoJSON; items have name,country,lat,lng)
// Output: data/ski_resorts_major.json
// Approach: geometry-only scoring via neighbor density within ~RADIUS_KM.
// Works even if lifts/piste/vertical are missing.

import fs from "fs";
import path from "path";
import url from "url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "../data");
const IN  = path.join(DATA_DIR, "ski_resorts.json");
const OUT = path.join(DATA_DIR, "ski_resorts_major.json");

// ---- Tunables (env overridable) ----
const RADIUS_KM        = Number(process.env.SKI_RADIUS_KM ?? 3);     // neighborhood size
const CELL_KM          = Number(process.env.SKI_CELL_KM ?? 2);       // grid cell size (dedupe & hash)
const MAJOR_THRESHOLD  = Number(process.env.SKI_MAJOR_THRESHOLD ?? 6); // keep if >= neighbors
const TOP_PER_COUNTRY  = Number(process.env.SKI_MAX_PER_COUNTRY ?? 0); // 0 = unlimited
const DEBUG            = String(process.env.SKI_DEBUG ?? "0") === "1";
const SHOW_TOP         = Number(process.env.SKI_DEBUG_TOP ?? 20);

const N = (v) => (v == null || v === "" ? 0 : Number(v)) || 0;
const S = (v) => (v == null ? "" : String(v));
const DEG_PER_KM = 1 / 111; // rough conversion (ok for small radii)

// ---------- Normalize ----------
function pick(obj, keys, def = undefined) { for (const k of keys) if (obj?.[k] != null && obj[k] !== "") return obj[k]; return def; }

function getLatLng(any) {
  let lat = pick(any, ["lat", "latitude"]);
  let lng = pick(any, ["lng", "lon", "longitude"]);
  if ((lat == null || lng == null) && any?.center) {
    lat = pick(any.center, ["lat", "latitude"], lat);
    lng = pick(any.center, ["lng", "lon", "longitude"], lng);
  }
  if ((lat == null || lng == null) && any?.geometry && Array.isArray(any.geometry.coordinates)) {
    const g = any.geometry;
    if (g.type === "Point" && g.coordinates.length >= 2) {
      lng = g.coordinates[0]; lat = g.coordinates[1];
    } else if (any.bbox && any.bbox.length === 4) {
      const [minX, minY, maxX, maxY] = any.bbox; lng = (minX + maxX) / 2; lat = (minY + maxY) / 2;
    }
  }
  if ((lat == null || lng == null) && any?.properties) {
    lat = pick(any.properties, ["lat", "latitude"], lat);
    lng = pick(any.properties, ["lng", "lon", "longitude"], lng);
  }
  lat = N(lat); lng = N(lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function normalizeOne(raw) {
  const p = raw?.properties ?? raw?.tags ?? raw ?? {};
  const coords = getLatLng(raw);
  if (!coords) return null;
  const { lat, lng } = coords;
  const name = S(p.name ?? p.title ?? "");
  const country = S(p.country ?? p["addr:country"] ?? p.iso_country ?? "");
  const id = raw.id ?? p.id ?? p.osm_id ?? `${lat.toFixed(5)},${lng.toFixed(5)}`;
  return { id, name, country, lat, lng, __raw: raw };
}

function normalize(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(normalizeOne).filter(Boolean);
  if (raw.type === "FeatureCollection" && Array.isArray(raw.features)) {
    return raw.features.map(normalizeOne).filter(Boolean);
  }
  const one = normalizeOne(raw);
  return one ? [one] : [];
}

// ---------- Fast neighbor count via hash grid ----------
function keyFor(lat, lng, cellKm) {
  const k = cellKm * DEG_PER_KM;
  return `${Math.floor(lat / k)}:${Math.floor(lng / k)}`;
}
function buildGrid(points, cellKm) {
  const grid = new Map();
  for (const p of points) {
    const key = keyFor(p.lat, p.lng, cellKm);
    let bucket = grid.get(key); if (!bucket) { bucket = []; grid.set(key, bucket); }
    bucket.push(p);
  }
  return grid;
}
function neighborCount(points, radiusKm, cellKm) {
  const rDeg = radiusKm * DEG_PER_KM;
  const cellDeg = cellKm * DEG_PER_KM;
  const grid = buildGrid(points, cellKm);
  for (const p of points) p._score = 0;

  for (const p of points) {
    const baseKey = keyFor(p.lat, p.lng, cellKm);
    const [gx, gy] = baseKey.split(":").map(Number);
    let count = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const nb = grid.get(`${gx + dx}:${gy + dy}`); if (!nb) continue;
        for (const q of nb) {
          const dLat = Math.abs(q.lat - p.lat);
          const dLng = Math.abs(q.lng - p.lng);
          if (dLat > rDeg || dLng > rDeg) continue;
          // quick circle check (approx on lat/lng grid; fine for small r)
          if (Math.hypot(dLat, dLng) <= rDeg) count++;
        }
      }
    }
    // include self; larger clusters => higher scores
    p._score = count;
  }
  return points;
}

// ---------- Dedupe & balance ----------
function dedupeByCellTop(points, cellKm) {
  const grid = new Map();
  for (const p of points) {
    const key = keyFor(p.lat, p.lng, cellKm);
    const prev = grid.get(key);
    if (!prev || (p._score ?? 0) > (prev._score ?? 0)) grid.set(key, p);
  }
  return [...grid.values()];
}

function topPerCountry(points, limit) {
  if (!limit || limit <= 0) return points;
  const byC = new Map();
  for (const r of points) {
    const c = (r.country || "UNKNOWN").toUpperCase();
    if (!byC.has(c)) byC.set(c, []);
    byC.get(c).push(r);
  }
  const out = [];
  for (const arr of byC.values()) {
    arr.sort((a, b) => (b._score ?? 0) - (a._score ?? 0));
    out.push(...arr.slice(0, limit));
  }
  return out;
}

// ---------- Debug ----------
function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a,b)=>a-b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))));
  return s[idx];
}
function debugReport(all, kept) {
  if (!DEBUG) return;
  const scores = all.map(x => x._score || 0);
  console.log(`[ski][debug] total normalized: ${all.length}`);
  console.log(`[ski][debug] score percentiles (neighbor count): p50=${pct(scores,0.50)}, p75=${pct(scores,0.75)}, p90=${pct(scores,0.90)}, p95=${pct(scores,0.95)}, max=${Math.max(...scores)}`);
  console.log(`[ski][debug] kept >= ${MAJOR_THRESHOLD}: ${kept.length}`);
  const top = [...all].sort((a,b)=>(b._score||0)-(a._score||0)).slice(0, SHOW_TOP);
  console.log(`[ski][debug] Top ${SHOW_TOP}:`);
  for (const r of top) {
    console.log(`  ${r.name || "(unnamed)"} | score=${r._score} | ${r.country} @ ${r.lat.toFixed(3)},${r.lng.toFixed(3)}`);
  }
}

// ---------- Main ----------
function main() {
  if (!fs.existsSync(IN)) {
    console.error(`[ski] Input not found: ${IN}`);
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(IN, "utf8"));
  let list = normalize(raw);
  if (!list.length) {
    console.error("[ski] No items normalized. Check input format.");
    process.exit(1);
  }

  // Geometry-only score
  neighborCount(list, RADIUS_KM, CELL_KM);

  // Filter, dedupe, sort, balance
  let kept = list.filter(r => (r._score ?? 0) >= MAJOR_THRESHOLD);
  kept = dedupeByCellTop(kept, CELL_KM);
  kept.sort((a,b)=>(b._score ?? 0)-(a._score ?? 0));
  kept = topPerCountry(kept, TOP_PER_COUNTRY);

  debugReport(list, kept);

  fs.writeFileSync(OUT, JSON.stringify(kept, null, 2));
  console.log(`[ski] kept ${kept.length} major resorts (threshold=${MAJOR_THRESHOLD}, radius_km=${RADIUS_KM}, cell_km=${CELL_KM})`);
  console.log(`[ski] wrote ${OUT}`);
}

main();
