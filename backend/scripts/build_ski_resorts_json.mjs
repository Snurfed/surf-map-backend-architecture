// backend/scripts/build_ski_resorts_json.mjs
// FAST 2-PASS OSM pipeline with fallback "lift-cluster seeding":
//   A) Single-shot ski resort relations
//   A.2) (NEW) World-tiled aerialways -> cluster to synthesize resorts where no relation exists
//   B) Batched around: counts (lifts + optional pistes), score, dedupe, write JSON

import fs from "fs";
import path from "path";
import url from "url";
import https from "https";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const DATA_DIR  = path.join(__dirname, "../data");
const OUT_ALL   = path.join(DATA_DIR, "ski_resorts_all.json");
const OUT_MAJOR = path.join(DATA_DIR, "ski_resorts_major.json");

/* ---------------- Env tunables ---------------- */
const OVERPASS_URL     = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
const TIMEOUT_SEC      = Number(process.env.OVERPASS_TIMEOUT_SEC || 120);
const RETRIES          = Number(process.env.SKI_RETRIES || 4);
const BACKOFF_MS       = Number(process.env.OVERPASS_BACKOFF_MS || 3000);

const RADIUS_KM        = Number(process.env.SKI_RADIUS_KM || 7);      // count features within this radius
const BATCH_SIZE       = Number(process.env.SKI_BATCH_SIZE || 60);
const BATCH_DELAY_MS   = Number(process.env.SKI_BATCH_DELAY_MS || 600);

const INCLUDE_PISTES   = String(process.env.SKI_INCLUDE_PISTES || "0") === "1";

const DEDUPE_CELL_KM   = Number(process.env.SKI_DEDUPE_CELL_KM || 2);
const MAJOR_THRESHOLD  = Number(process.env.SKI_MAJOR_THRESHOLD || 35);
const MAX_PER_COUNTRY  = Number(process.env.SKI_MAX_PER_COUNTRY || 0); // 0 = unlimited
const DEBUG            = String(process.env.SKI_DEBUG || "0") === "1";

/* ---- lift-cluster seeding (fallback) ---- */
const SEED_BY_LIFTS            = String(process.env.SKI_SEED_LIFT_CLUSTERS || "1") === "1";
const SEED_TILE_DEG            = Number(process.env.SKI_SEED_TILE_DEG || 6);   // tile size (deg) for aerialways
const SEED_TILE_DELAY_MS       = Number(process.env.SKI_SEED_TILE_DELAY_MS || 600);
const SEED_GRID_KM             = Number(process.env.SKI_SEED_GRID_KM || 8);   // grid size ~ cluster cell
const SEED_MIN_LIFTS_IN_CELL   = Number(process.env.SKI_SEED_LIFT_MIN || 4);  // min lifts in cell to keep
const SEED_MIN_DIST_FROM_RESORT= Number(process.env.SKI_SEED_MIN_DIST_KM || 8); // skip seeds near real resort

// scoring weights
const W_LIFTS          = Number(process.env.SKI_W_LIFTS || 6);
const W_PISTE_WAYS     = Number(process.env.SKI_W_PISTE_WAYS || 2);

/* ---------------- Helpers ---------------- */
const N = (v) => (v == null || v === "" ? 0 : Number(v)) || 0;
const S = (v) => (v == null ? "" : String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEG_PER_KM = 1 / 111;

function distKm(a, b) {
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const la1  = a.lat * Math.PI / 180;
  const la2  = b.lat * Math.PI / 180;
  const h = Math.sin(dLat/2)**2 + Math.cos(la1)*Math.cos(la2)*Math.sin(dLng/2)**2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function fetchOverpass(query) {
  const body = `data=${encodeURIComponent(query)}`;
  return new Promise((resolve, reject) => {
    const req = https.request(
      OVERPASS_URL,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, text: data }));
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}
async function overpass(query, label = "") {
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const q = query.replace("{TIMEOUT}", String(TIMEOUT_SEC));
    const { status, text } = await fetchOverpass(q);
    if (status === 200) {
      try { return JSON.parse(text); } catch (_) {}
    } else if (DEBUG) {
      console.warn(`[overpass] HTTP ${status} on ${label} attempt ${attempt}`);
    }
    await sleep(BACKOFF_MS * attempt);
  }
  throw new Error(`Overpass failed after ${RETRIES} retries for ${label}`);
}

/* ---------------- Pass A: single-shot resorts ---------------- */
function resortsSingleShotQuery() {
  return `
[out:json][timeout:{TIMEOUT}];
(
  relation["site"="piste"];
  relation["type"="site"]["sport"~"ski|downhill"];
);
out tags center;`;
}
function normResort(el) {
  const tags = el.tags || {};
  const lat = N(el.lat ?? el.center?.lat);
  const lng = N(el.lon ?? el.center?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    id: `relation/${el.id}`,
    name: S(tags.name || ""),
    country: S(tags["addr:country"] || tags.country || ""),
    lat, lng,
    tags,
    _seedType: "relation",
  };
}

/* ---------------- Pass A.2: aerialway tiling -> lift clusters ---------------- */
const REGIONS = [
  [-170,  15,  -30,  72],
  [ -90, -60,  -30,  15],
  [ -25,  35,   45,  72],
  [  45,   5,  150,  72],
  [  10, -35,   60,   5],
  [  10, -40,   50, -10],
  [-180,  15, -170,  72],
  [ 150, -50,  180,  72],
];
function* tileBBox([minLon, minLat, maxLon, maxLat], stepDeg) {
  for (let lat = minLat; lat < maxLat; lat += stepDeg) {
    const lat2 = Math.min(lat + stepDeg, maxLat);
    for (let lon = minLon; lon < maxLon; lon += stepDeg) {
      const lon2 = Math.min(lon + stepDeg, maxLon);
      yield [lon, lat, lon2, lat2];
    }
  }
}
function aerialwaysQuery([minLon, minLat, maxLon, maxLat]) {
  return `
[out:json][timeout:{TIMEOUT}];
(
  node["aerialway"](${minLat},${minLon},${maxLat},${maxLon});
  way["aerialway"](${minLat},${minLon},${maxLat},${maxLon});
);
out center tags;`;
}
function normAerial(el) {
  const lat = N(el.lat ?? el.center?.lat);
  const lng = N(el.lon ?? el.center?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function clusterAerialwaysToSeeds(aerials, existingResorts) {
  const cellDeg = SEED_GRID_KM * DEG_PER_KM;
  const grid = new Map(); // key -> {count, sumLat, sumLng}
  for (const a of aerials) {
    const gx = Math.round(a.lat / cellDeg);
    const gy = Math.round(a.lng / cellDeg);
    const key = `${gx}:${gy}`;
    const g = grid.get(key) || { count: 0, sumLat: 0, sumLng: 0 };
    g.count++; g.sumLat += a.lat; g.sumLng += a.lng;
    grid.set(key, g);
  }
  const seeds = [];
  for (const [key, g] of grid.entries()) {
    if (g.count < SEED_MIN_LIFTS_IN_CELL) continue;
    const lat = g.sumLat / g.count;
    const lng = g.sumLng / g.count;
    // skip if close to an existing resort relation
    const nearReal = existingResorts.some(r => distKm({lat,lng}, r) < SEED_MIN_DIST_FROM_RESORT);
    if (nearReal) continue;
    seeds.push({
      id: `seed/${key}`,
      name: "", // we'll let UI/PDI fill from user content later if desired
      country: "",
      lat, lng,
      _seedType: "lift-cluster",
      // provisional score from lifts-in-cell; refined in Pass B counts
      _score: g.count * W_LIFTS,
      lifts: g.count,
      tags: {},
    });
  }
  return seeds;
}

/* ---------------- Post-processing ---------------- */
function dedupeByGridTop(points, cellKm = DEDUPE_CELL_KM) {
  const k = cellKm * DEG_PER_KM;
  const grid = new Map();
  for (const p of points) {
    const key = `${Math.round(p.lat / k)}:${Math.round(p.lng / k)}`;
    const prev = grid.get(key);
    if (!prev || (p._score ?? 0) > (prev._score ?? 0)) grid.set(key, p);
  }
  return [...grid.values()];
}
function topPerCountry(arr, limit) {
  if (!limit || limit <= 0) return arr;
  const by = new Map();
  for (const r of arr) {
    const c = (r.country || "UNKNOWN").toUpperCase();
    if (!by.has(c)) by.set(c, []);
    by.get(c).push(r);
  }
  const out = [];
  for (const list of by.values()) {
    list.sort((a, b) => b._score - a._score);
    out.push(...list.slice(0, limit));
  }
  return out;
}

/* ---------------- Pass B: batched around-queries ---------------- */
function batchAroundQuery(batch, radiusKm) {
  const r = Math.max(500, Math.round(radiusKm * 1000));
  const blocks = batch.map((b) => `
    node(around:${r},${b.lat},${b.lng})["aerialway"];
    way(around:${r},${b.lat},${b.lng})["aerialway"];
    ${INCLUDE_PISTES ? `way(around:${r},${b.lat},${b.lng})["piste:type"="downhill"];` : ""}
  `).join("\n");

  return `
[out:json][timeout:{TIMEOUT}];
(
  ${blocks}
);
out center tags;`;
}

/* ---------------- Main ---------------- */
async function main() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  // A) resort relations
  if (DEBUG) console.log("[ski] fetching ALL resort relations (single-shot) …");
  const resortsJson = await overpass(resortsSingleShotQuery(), "resorts-single-shot");
  let resorts = (resortsJson.elements || []).map(normResort).filter(Boolean);
  if (DEBUG) console.log("[ski] resort relations:", resorts.length);

  // A.2) optional lift-cluster seeding
  let seeds = [];
  if (SEED_BY_LIFTS) {
    if (DEBUG) console.log("[ski] lift-cluster seeding enabled");
    for (let r = 0; r < REGIONS.length; r++) {
      const tiles = Array.from(tileBBox(REGIONS[r], SEED_TILE_DEG));
      if (DEBUG) console.log(`[ski]  region ${r+1}/${REGIONS.length} tiles=${tiles.length}`);
      for (let t = 0; t < tiles.length; t++) {
        try {
          const json = await overpass(aerialwaysQuery(tiles[t]), `aerials-r${r+1}t${t+1}`);
          const aerials = (json.elements || []).map(normAerial).filter(Boolean);
          const s = clusterAerialwaysToSeeds(aerials, resorts);
          seeds.push(...s);
        } catch (e) {
          console.warn("[ski]  aerialways tile fetch failed:", e.message || e);
        }
        await sleep(SEED_TILE_DELAY_MS);
      }
    }
    if (DEBUG) console.log("[ski] lift-cluster seeds:", seeds.length);
  }

  // merge resorts + seeds (and dedupe)
  let seedsAll = [...resorts, ...seeds];
  // give relation resorts a tiny score boost so they win ties in dedupe
  seedsAll = seedsAll.map(x => ({ ...x, _score: Number(x._score || 0) + (x._seedType === "relation" ? 0.0001 : 0) }));
  seedsAll = dedupeByGridTop(seedsAll, Math.min(DEDUPE_CELL_KM, 1.2 * SEED_GRID_KM));
 // coarse dedupe so we don’t double-place

  // B) around counts + final scoring
  const allStats = [];
  const totalBatches = Math.ceil(seedsAll.length / BATCH_SIZE);
  for (let i = 0; i < seedsAll.length; i += BATCH_SIZE) {
    const batchIdx = Math.floor(i / BATCH_SIZE) + 1;
    const batch = seedsAll.slice(i, i + BATCH_SIZE);
    try {
      const json = await overpass(batchAroundQuery(batch, RADIUS_KM), `around-batch-${batchIdx}/${totalBatches}`);
      const elements = (json.elements || []).map((el) => {
        const lat = N(el.lat ?? el.center?.lat);
        const lng = N(el.lon ?? el.center?.lon);
        const tags = el.tags || {};
        return { lat, lng, tags };
      }).filter(e => Number.isFinite(e.lat) && Number.isFinite(e.lng));

      for (const res of batch) {
        let lifts = 0, downhill = 0;
        for (const f of elements) {
          const d = distKm(res, f);
          if (d <= RADIUS_KM) {
            if (f.tags["aerialway"]) lifts++;
            if (INCLUDE_PISTES && f.tags["piste:type"] === "downhill") downhill++;
          }
        }
        const score = lifts * W_LIFTS + downhill * W_PISTE_WAYS;
        allStats.push({
          id: res.id,
          name: res.name || "",
          country: res.country || "",
          lat: res.lat,
          lng: res.lng,
          lifts,
          downhillWays: downhill,
          _score: score,
          tags: res.tags,
          _seedType: res._seedType,
        });
      }
      if (DEBUG) console.log(`[ski]   batch ${batchIdx}/${totalBatches}: accum=${allStats.length}`);
    } catch (e) {
      console.warn(`[ski]   around-batch ${batchIdx}/${totalBatches} failed:`, e.message || e);
    }
    await sleep(BATCH_DELAY_MS);
  }

  // Save full list
  allStats.sort((a, b) => b._score - a._score);
  fs.writeFileSync(OUT_ALL, JSON.stringify(allStats, null, 2));

  // Filter, dedupe, balance
  let majors = allStats.filter((r) => r._score >= MAJOR_THRESHOLD);
  majors = dedupeByGridTop(majors, DEDUPE_CELL_KM);
  majors.sort((a, b) => b._score - a._score);
  majors = topPerCountry(majors, MAX_PER_COUNTRY);

  fs.writeFileSync(OUT_MAJOR, JSON.stringify(majors, null, 2));
  console.log(`[ski] wrote ${OUT_ALL} (all resorts with stats, count=${allStats.length})`);
  console.log(`[ski] wrote ${OUT_MAJOR} (major resorts only; kept ${majors.length}, threshold=${MAJOR_THRESHOLD})`);
}

main().catch((e) => {
  console.error("[ski] ERROR:", e.message || e);
  process.exit(1);
});
