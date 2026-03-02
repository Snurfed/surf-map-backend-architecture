// backend/routes/media.js
"use strict";

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto"); // kept in case other routes use it later
const jwt = require("jsonwebtoken"); // kept in case other routes use it later
// R2/S3 (AWS SDK v3)
const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} = require("@aws-sdk/client-s3");

const mime = require("mime-types");


const pool = require("../db");
const authenticateToken = require("../middleware/authMiddleware");
const { upload, uploadsRoot, HLS_DIR, maybeTrimUploadedVideo } = require("../middleware/uploads");

const { IS_PROD, SECRET_KEY } = require("../config/env");
const { toPublicUrl, mergeNormalized, safeParseMeta } = require("../services/media");
const { lookupLatLng, distKm } = require("../services/geo");
const { ffmpeg } = require("../services/ffmpeg");
const { createNotification } = require("../services/notify");


// NEW: enqueue jobs to the media worker
const { enqueueUpload } = require("../workers/queue");


// If SKIP_HEAVY_VIDEO is set at all (true/1/yes/on), skip heavy ffmpeg/HLS work
const skipRaw = String(process.env.SKIP_HEAVY_VIDEO || "").trim().toLowerCase();
const SKIP_HEAVY_VIDEO =
  skipRaw === "true" ||
  skipRaw === "1" ||
  skipRaw === "yes" ||
  skipRaw === "y" ||
  skipRaw === "on";

console.log("[media] SKIP_HEAVY_VIDEO =", SKIP_HEAVY_VIDEO);

function envBool(v) {
  const s = String(v || "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "y" || s === "on";
}

const WORKERS_ENABLED = envBool(process.env.WORKERS_ENABLED);
console.log("[media] WORKERS_ENABLED =", WORKERS_ENABLED);

 /* ──────────────────────────────────────────────────────────────────────────
   Object Storage (Cloudflare R2 / S3)
   - Mirror newly uploaded files to object storage
   - Keep DB paths the same: "uploads/<filename>"
   - Bucket object keys are "<filename>" (no "uploads/" prefix)
   ────────────────────────────────────────────────────────────────────────── */
const STORAGE_DRIVER = String(process.env.STORAGE_DRIVER || "")
.trim()
.toLowerCase();

const USE_OBJECT_STORAGE = STORAGE_DRIVER === "r2" || STORAGE_DRIVER === "s3";

// Support either R2_* or S3_* envs (so you can name them however you want)
const STORAGE_BUCKET =
process.env.R2_BUCKET ||
process.env.S3_BUCKET ||
process.env.AWS_S3_BUCKET ||
"";

const STORAGE_ENDPOINT =
process.env.R2_ENDPOINT ||
process.env.S3_ENDPOINT ||
process.env.AWS_S3_ENDPOINT ||
process.env.AWS_ENDPOINT_URL ||
"";

const STORAGE_ACCESS_KEY_ID =
process.env.R2_ACCESS_KEY_ID ||
process.env.S3_ACCESS_KEY_ID ||
process.env.AWS_ACCESS_KEY_ID ||
"";

const STORAGE_SECRET_ACCESS_KEY =
process.env.R2_SECRET_ACCESS_KEY ||
process.env.S3_SECRET_ACCESS_KEY ||
process.env.AWS_SECRET_ACCESS_KEY ||
"";

const r2 = USE_OBJECT_STORAGE
? new S3Client({
    region: process.env.S3_REGION || process.env.AWS_REGION || "auto",
    endpoint: STORAGE_ENDPOINT,
    // R2 is happiest with path-style. Keeps behavior consistent.
    forcePathStyle: true,
    credentials: {
      accessKeyId: STORAGE_ACCESS_KEY_ID,
      secretAccessKey: STORAGE_SECRET_ACCESS_KEY,
    },
  })
: null;

async function putToObjectStorage({ key, filePath, contentType }) {
if (!USE_OBJECT_STORAGE) return;

if (!STORAGE_BUCKET) throw new Error("Missing env: R2_BUCKET/S3_BUCKET");
if (!STORAGE_ENDPOINT) throw new Error("Missing env: R2_ENDPOINT/S3_ENDPOINT");
if (!STORAGE_ACCESS_KEY_ID || !STORAGE_SECRET_ACCESS_KEY) {
  throw new Error("Missing env: access keys (R2_/S3_/AWS_)");
}

if (!key) throw new Error("putToObjectStorage: missing key");
if (!filePath) throw new Error("putToObjectStorage: missing filePath");
if (!fs.existsSync(filePath)) {
  throw new Error(`putToObjectStorage: file not found: ${filePath}`);
}

const Body = fs.createReadStream(filePath);

await r2.send(
  new PutObjectCommand({
    Bucket: STORAGE_BUCKET,
    Key: key, // IMPORTANT: no "uploads/" prefix
    Body,
    ContentType: contentType || "application/octet-stream",
    CacheControl: "public, max-age=31536000, immutable",
  })
);
}

async function deleteFromObjectStorage(key) {
  if (!USE_OBJECT_STORAGE) return;
  if (!STORAGE_BUCKET) throw new Error("Missing env: R2_BUCKET/S3_BUCKET");
  if (!key) return;

  await r2.send(
    new DeleteObjectCommand({
      Bucket: STORAGE_BUCKET,
      Key: key,
    })
  );
}

async function deletePrefixFromObjectStorage(prefix) {
  if (!USE_OBJECT_STORAGE) return;
  if (!STORAGE_BUCKET) throw new Error("Missing env: R2_BUCKET/S3_BUCKET");
  if (!prefix) return;

  let ContinuationToken = undefined;
  const safePrefix =
    String(prefix).replace(/^\/+/, "").replace(/\/+$/, "") + "/";

  while (true) {
    const listed = await r2.send(
      new ListObjectsV2Command({
        Bucket: STORAGE_BUCKET,
        Prefix: safePrefix,
        ContinuationToken,
      })
    );

    const keys = (listed.Contents || []).map((o) => o.Key).filter(Boolean);

    if (keys.length) {
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        await r2.send(
          new DeleteObjectsCommand({
            Bucket: STORAGE_BUCKET,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          })
        );
      }
    }

    if (!listed.IsTruncated) break;
    ContinuationToken = listed.NextContinuationToken;
  }
}


async function putDirToObjectStorage({ dirAbs, keyPrefix }) {
  if (!USE_OBJECT_STORAGE) return;
  if (!dirAbs) throw new Error("putDirToObjectStorage: missing dirAbs");
  if (!keyPrefix) throw new Error("putDirToObjectStorage: missing keyPrefix");

  const walk = (dir) => {
    const out = [];
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const it of items) {
      const abs = path.join(dir, it.name);
      if (it.isDirectory()) out.push(...walk(abs));
      else if (it.isFile()) out.push(abs);
    }
    return out;
  };

  const files = walk(dirAbs);

  for (const absFile of files) {
    const rel = path.relative(dirAbs, absFile).split(path.sep).join("/");
    const key = `${String(keyPrefix).replace(/\/+$/, "")}/${rel}`;

    // mime-types sometimes returns odd values for m3u8; normalize it
    let ct = mime.lookup(absFile) || "application/octet-stream";
    if (/\.m3u8(\?|#|$)/i.test(absFile)) ct = "application/vnd.apple.mpegurl";

    await putToObjectStorage({
      key,
      filePath: absFile,
      contentType: ct,
    });
  }
}

// optional: delete local folder after successful mirror (guarded by env)
function rmrfSafe(absDir) {
  try {
    fs.rmSync(absDir, { recursive: true, force: true });
  } catch {}
}

const delMirrorRaw = String(
  process.env.DELETE_LOCAL_AFTER_MIRROR ||
    process.env.DO_DELETE_LOCAL_AFTER_MIRROR ||
    ""
).toLowerCase();

const DO_DELETE_LOCAL_AFTER_MIRROR =
  delMirrorRaw === "1" ||
  delMirrorRaw === "true" ||
  delMirrorRaw === "yes" ||
  delMirrorRaw === "on";


function safeUnlink(p) {
  try {
    if (p && fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
}

// ─────────────────────────────────────────────────────────────
// Realtime alerts (Socket.IO)
// - server.js sets: app.set("io", io)
// - sockets join rooms: user:<id> and user_<id>
// We emit a toast event + a "counts changed" ping so the bell refreshes.
// ─────────────────────────────────────────────────────────────
function getIoFromReq(req) {
  try {
    return req?.app?.get ? req.app.get("io") : null;
  } catch {
    return null;
  }
}
function emitToUserRooms(io, userId, event, payload) {
  if (!io) return;
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;

  // Support multiple historical room conventions
  io.to(`user:${uid}`).emit(event, payload);
  io.to(`user_${uid}`).emit(event, payload);
  io.to(`user-${uid}`).emit(event, payload);
  io.to(`user${uid}`).emit(event, payload);

  // Some apps join a room equal to the numeric id
  io.to(String(uid)).emit(event, payload);
}


function emitAlertToUsers(req, userIds, alertPayload) {
  const io = getIoFromReq(req);

  // If io isn't wired, DB notifications will still exist (bell works) but NO banner will show.
  if (!io) {
    console.warn(
      "[alerts] Socket.IO io missing on req.app — check server.js does app.set('io', io)"
    );
    return;
  }

  const uniq = Array.from(
    new Set(
      (userIds || [])
        .map((x) => Number(x))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );

  for (const uid of uniq) {
    // 🔔 Toast/banner events (different frontend builds listen to different names)
    emitToUserRooms(io, uid, "alert:new", alertPayload);
    emitToUserRooms(io, uid, "notification:new", alertPayload);

    // extra aliases commonly used by toast systems
    emitToUserRooms(io, uid, "toast:new", alertPayload);
    emitToUserRooms(io, uid, "toast", alertPayload);

    // 🔄 Bell refresh pings
    emitToUserRooms(io, uid, "alerts:counts", { ping: 1 });
    emitToUserRooms(io, uid, "alerts:unread", { ping: 1 });
    emitToUserRooms(io, uid, "alerts:refresh", { ping: 1 });
  }
}



/* ──────────────────────────────────────────────────────────────────────────
   Shared validators / helpers
   ────────────────────────────────────────────────────────────────────────── */
const VALID_MAPS = new Set(["surf", "snow", "river", "lake", "global", "all"]);
const VALID_SPORTS_ENUM = new Set(["surf", "ski"]); // matches sport_t
const VALID_ACTS = new Set(["surfing", "skiing", "snowboarding"]);
const VALID_SPORTS_UPLOAD = new Set(["surf", "ski"]);
const VALID_ACTIVITIES_UPLOAD = new Set(["skiing", "snowboarding", "surfing"]);

const inferMapCtx = (req, sportString) => {
  const rawBodyMap = String(req.body?.map_ctx || req.body?.map || "").trim().toLowerCase();
  if (VALID_MAPS.has(rawBodyMap)) return rawBodyMap;

  const ref = (req.get("referer") || "").toLowerCase();
  if (ref.includes("/snow") || ref.includes("/skimap") || ref.includes("/reels/snow")) return "snow";
  if (ref.includes("/surf") || ref.includes("/surfmap") || ref.includes("/reels/surf")) return "surf";
  if (ref.includes("/river") || ref.includes("/rivermap") || ref.includes("/reels/river")) return "river";
  if (ref.includes("/lake") || ref.includes("/lakemap") || ref.includes("/reels/lake")) return "lake";

  const s = (sportString || "").toLowerCase();
  if (s === "ski") return "snow";
  if (s === "surf") return "surf";
  return "global";
};

const toRelFromUploads = (url) => {
  if (!url) return null;
  if (!/^https?:/i.test(url)) return url.replace(/^\//, "");
  const i = url.indexOf("/uploads/");
  return i >= 0 ? url.slice(i + 1) : null;
};

function absUploadsPath(rel) {
  if (!rel) return null;
  let r = String(rel).replace(/^\/+/, "");
  if (r.startsWith("uploads/")) r = r.slice("uploads/".length);
  return path.join(uploadsRoot, r); // uploadsRoot is /mnt/snurfed-uploads
}


function toIntOrNull(val) {
  if (val == null) return null;
  const m = String(val).match(/-?\d+/);
  return m ? parseInt(m[0], 10) : null;
}
function toFloatOrNull(val) {
  if (val == null) return null;
  const m = String(val).match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

function slugifySpot(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")        // remove apostrophes
    .replace(/[^a-z0-9]+/g, "_") // non-alnum -> _
    .replace(/^_+|_+$/g, "");
}

function canonicalSpotKey({ spotName, lat, lng }) {
  const name = slugifySpot(spotName) || "spot";
  const la = Number(lat);
  const ln = Number(lng);
  if (Number.isFinite(la) && Number.isFinite(ln)) {
    // match your existing style: name_21.2763_-157.8292
    return `${name}_${la.toFixed(4)}_${ln.toFixed(4)}`;
  }
  return name; // fallback if no coords
}

// If someone passes "39.164442,-106.818485", convert to a key using best name + coords
function spotKeyFromCoordString(raw, fallbackName) {
  const m = String(raw || "").match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return canonicalSpotKey({ spotName: fallbackName, lat, lng });
}

function stripLatLngSuffix(key) {
  const parts = String(key || "").split("_");
  if (parts.length < 3) return String(key || "");

  const a = parts[parts.length - 2];
  const b = parts[parts.length - 1];

  const isNum = (s) => /^-?\d+(\.\d+)?$/.test(String(s));

  // If last two chunks look like numbers (lat + lng), remove them
  if (isNum(a) && isNum(b)) return parts.slice(0, -2).join("_");

  return String(key || "");
}

/* ──────────────────────────────────────────────────────────────────────────
   Duration guard (max seconds) + ffprobe helper
   ────────────────────────────────────────────────────────────────────────── */
const MAX_VIDEO_SECONDS = parseInt(process.env.MAX_VIDEO_SECONDS || "60", 10);

async function getVideoDurationSeconds(absPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(absPath, (err, data) => {
      if (err) return reject(err);
      const dur = Number(data?.format?.duration || 0);
      resolve(Number.isFinite(dur) ? dur : NaN);
    });
  });
}

/* Helper: decide video/image using multiple hints */
function isVideoLikeFile(file, forceVideo) {
  if (forceVideo) return true;
  const mt = (file.mimetype || "").toLowerCase();
  if (mt.startsWith("video/")) return true;
  const name = (file.filename || file.originalname || "").toLowerCase();
  return /\.(mp4|m4v|mov|webm|m3u8)$/i.test(name);
}
function isImageLikeFile(file) {
  const mt = (file.mimetype || "").toLowerCase();
  if (mt.startsWith("image/")) return true;
  const name = (file.filename || file.originalname || "").toLowerCase();
  return /\.(png|jpe?g|gif|webp)$/i.test(name);
}



/* ──────────────────────────────────────────────────────────────────────────
   Router factory
   ────────────────────────────────────────────────────────────────────────── */
module.exports = function mediaRoutes() {
  const router = express.Router();

  /* ────────────────────────────────────────────────────────────────────────
     Current user's media (AUTH) — normalized
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/user-videos", authenticateToken, async (req, res) => {
    try {
      const userId = req.user.id;

      const { rows } = await pool.query(
        `SELECT
           v.id, v.user_id, v.spot_name,
           v.hls_master_url, v.poster_url,
           v.video_url, v.image_url,
           v.upload_time,
           v.wave_height, v.weather, v.wind_direction, v.crowd_level,
           v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
           v.sport, v.activity, v.map_ctx,
           COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
           COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
         FROM videos v
         LEFT JOIN user_settings us ON us.user_id = v.user_id
         WHERE v.user_id = $1
         ORDER BY v.upload_time DESC, v.id DESC`,
        [userId]
      );
      res.json(rows.map(mergeNormalized));
    } catch (e) {
      console.error("❌ /api/user-videos:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* ────────────────────────────────────────────────────────────────────────
     Nearby media (alias)
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/media/nearby", async (req, res) => {
    try {
      const lat = parseFloat(req.query.lat);
      const lng = parseFloat(req.query.lng);
      const radiusKm = Math.max(1, Math.min(parseFloat(req.query.radius_km || "20") || 20, 200));
      let sport = String(req.query.sport || "").toLowerCase().trim();
      const mapCtx = String(req.query.map || req.query.map_ctx || "").toLowerCase().trim();
      let limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 24, 100));
      const cursor = req.query.cursor ? Number(req.query.cursor) : null;

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({ error: "lat/lng required" });
      }
      if (sport === "ski") sport = "snow";

      const where = [];
      const params = [];
      if (mapCtx) { params.push(mapCtx); where.push(`v.map_ctx = $${params.length}`); }
      if (sport && sport !== "all") { params.push(sport === "snow" ? "ski" : sport); where.push(`v.sport = $${params.length}::sport_t`); }
      if (Number.isFinite(cursor)) { params.push(cursor); where.push(`v.id < $${params.length}`); }

      params.push(limit * 6);
      const sql = `
        SELECT
          v.id, v.user_id, v.spot_name,
          v.hls_master_url, v.poster_url,
          v.video_url, v.image_url,
          v.upload_time,
          v.wave_height, v.weather, v.wind_direction, v.crowd_level,
          v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
          v.sport, v.activity, v.map_ctx,
          COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
          COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
        FROM videos v
        LEFT JOIN user_settings us ON us.user_id = v.user_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY v.id DESC
        LIMIT $${params.length}
      `;
      const { rows } = await pool.query(sql, params);

      const here = { lat, lng };
      const inRadius = rows
        .map(r => {
          const m = mergeNormalized(r);
          const ll = lookupLatLng(m.spot_name || m.metadata?.spotName, (m.map_ctx || mapCtx || "").toLowerCase());
          return ll ? { m, d: distKm(here, ll) } : null;
        })
        .filter(Boolean)
        .filter(x => x.d <= radiusKm)
        .sort((a, b) => (b.m.id ?? 0) - (a.m.id ?? 0))
        .slice(0, limit)
        .map(x => x.m);

      const nextCursor = inRadius.length ? inRadius[inRadius.length - 1].id : null;
      res.json({ items: inRadius, nextCursor });
    } catch (err) {
      console.error("GET /api/media/nearby error:", err);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* ────────────────────────────────────────────────────────────────────────
     Reels listing with cursor
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/reels", async (req, res) => {
    try {
      let { map, map_ctx, sport, activity, cursor, limit = 30, near, lat, lng, radius_km } = req.query;
      const mapFilter = (map_ctx || map || "").toString().trim().toLowerCase();
      limit = Math.max(1, Math.min(parseInt(limit, 10) || 30, 100));

      if (String(near) === "1") {
        const here = { lat: parseFloat(lat), lng: parseFloat(lng) };
        const radiusKm = Math.max(1, Math.min(parseFloat(radius_km || "20") || 20, 200));
        if (!Number.isFinite(here.lat) || !Number.isFinite(here.lng)) {
          return res.status(400).json({ error: "lat/lng required for nearby mode" });
        }

        const where = [];
        const params = [];

        if (mapFilter && mapFilter !== "all") {
          if (!VALID_MAPS.has(mapFilter)) return res.status(400).json({ error: "invalid map" });
          params.push(mapFilter);
          where.push(`v.map_ctx = $${params.length}`);
        }

        if (sport && sport !== "all") {
          const s = String(sport).toLowerCase().trim();
          if (!VALID_SPORTS_ENUM.has(s)) return res.status(400).json({ error: "invalid sport" });
          params.push(s);
          where.push(`v.sport = $${params.length}::sport_t`);
        }

        if (activity) {
          const a = String(activity).toLowerCase().trim();
          if (!VALID_ACTS.has(a)) return res.status(400).json({ error: "invalid activity" });
          params.push(a);
          where.push(`LOWER(v.activity) = $${params.length}`);
        }

        if (cursor) {
          const cid = Number(cursor);
          if (!Number.isFinite(cid)) return res.status(400).json({ error: "invalid cursor" });
          params.push(cid);
          where.push(`v.id < $${params.length}`);
        }

        params.push(limit * 6);
        const sql = `
          SELECT
            v.id, v.user_id, v.spot_name,
            v.hls_master_url, v.poster_url,
            v.video_url, v.image_url,
            v.upload_time,
            v.wave_height, v.weather, v.wind_direction, v.crowd_level,
            v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
            v.sport, v.activity, v.map_ctx,
            COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
            COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
          FROM videos v
          LEFT JOIN user_settings us ON us.user_id = v.user_id
          ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY v.id DESC
          LIMIT $${params.length}
        `;
        const { rows } = await pool.query(sql, params);

        const prelim = rows.map(mergeNormalized);
        const withDist = prelim
          .map(m => {
            const ll = lookupLatLng(m.spot_name || m.metadata?.spotName, (m.map_ctx || mapFilter || "").toLowerCase());
            return ll ? { m, d: distKm({ lat: here.lat, lng: here.lng }, ll) } : null;
          })
          .filter(Boolean)
          .filter(x => x.d <= radiusKm)
          .sort((a, b) => (b.m.id ?? 0) - (a.m.id ?? 0));

        const items = withDist.slice(0, limit).map(x => x.m);
        const nextCursor = items.length ? items[items.length - 1].id : null;
        return res.json({ items, nextCursor });
      }

      // regular feed
      const where = [];
      const params = [];

      if (mapFilter && mapFilter !== "all") {
        if (!VALID_MAPS.has(mapFilter)) return res.status(400).json({ error: "invalid map" });
        params.push(mapFilter);
        where.push(`v.map_ctx = $${params.length}`);
      }

      if (sport && sport !== "all") {
        const s = String(sport).toLowerCase().trim();
        if (!VALID_SPORTS_ENUM.has(s)) return res.status(400).json({ error: "invalid sport" });
        params.push(s);
        where.push(`v.sport = $${params.length}::sport_t`);
      }

      if (activity) {
        const a = String(activity).toLowerCase().trim();
        if (!VALID_ACTS.has(a)) return res.status(400).json({ error: "invalid activity" });
        params.push(a);
        where.push(`LOWER(v.activity) = $${params.length}`);
      }

      if (cursor) {
        const cid = Number(cursor);
        if (!Number.isFinite(cid)) return res.status(400).json({ error: "invalid cursor" });
        params.push(cid);
        where.push(`v.id < $${params.length}`);
      }

      const sql = `
        SELECT
          v.id, v.user_id, v.spot_name,
          v.hls_master_url, v.poster_url,
          v.video_url, v.image_url,
          v.upload_time,
          v.wave_height, v.weather, v.wind_direction, v.crowd_level,
          v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
          v.sport, v.activity, v.map_ctx,
          COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
          COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
        FROM videos v
        LEFT JOIN user_settings us ON us.user_id = v.user_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY v.id DESC
        LIMIT $${params.push(Math.min(limit, 100))}
      `;
      const { rows } = await pool.query(sql, params);
      const items = rows.map(mergeNormalized);
      const nextCursor = items.length ? items[items.length - 1].id : null;
      res.json({ items, nextCursor });
    } catch (err) {
      console.error("GET /api/reels error:", err);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* ────────────────────────────────────────────────────────────────────────
     Feed for SurfMap – simple array (no cursor)
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/media", async (req, res) => {
    try {
      let { map, map_ctx, sport, activity, limit = 30 } = req.query;
      const mapFilter = (map_ctx || map || "").toString().trim().toLowerCase();
      limit = Math.max(1, Math.min(parseInt(limit, 10) || 30, 100));

      const where = [];
      const params = [];

      if (mapFilter && mapFilter !== "all") {
        if (!VALID_MAPS.has(mapFilter)) return res.status(400).json({ error: "invalid map" });
        params.push(mapFilter);
        where.push(`v.map_ctx = $${params.length}`);
      }

      if (sport && sport !== "all") {
        const s = String(sport).toLowerCase().trim();
        if (!VALID_SPORTS_ENUM.has(s)) return res.status(400).json({ error: "invalid sport" });
        params.push(s);
        where.push(`v.sport = $${params.length}::sport_t`);
      }

      if (activity) {
        const a = String(activity).toLowerCase().trim();
        if (!VALID_ACTS.has(a)) return res.status(400).json({ error: "invalid activity" });
        params.push(a);
        where.push(`LOWER(v.activity) = $${params.length}`);
      }

      const sql = `
        SELECT
          v.id, v.user_id, v.spot_name,
          v.hls_master_url, v.poster_url,
          v.video_url, v.image_url,
          v.upload_time,
          v.wave_height, v.weather, v.wind_direction, v.crowd_level,
          v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
          v.sport, v.activity, v.map_ctx,
          COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
          COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
        FROM videos v
        LEFT JOIN user_settings us ON us.user_id = v.user_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY v.id DESC
        LIMIT $${params.push(limit)}
      `;
      const { rows } = await pool.query(sql, params);
      res.json(rows.map(mergeNormalized));
    } catch (err) {
      console.error("GET /api/media error:", err);
      res.status(500).json({ error: "server_error" });
    }
  });

    /* ────────────────────────────────────────────────────────────────────────
     Public list endpoint: /api/videos
     - supports ?id=<videoId> for deep-links (notifications, etc.)
     - returns an ARRAY so ReelViewer can consume it
     ──────────────────────────────────────────────────────────────────────── */
     router.get("/videos", async (req, res) => {
      try {
        const idRaw = req.query.id;
        const limitRaw = req.query.limit;
        const sportRaw = (req.query.sport || "").toString().toLowerCase();
  
        const limit = Math.min(Math.max(parseInt(limitRaw, 10) || 24, 1), 100);
  
        // 1) Deep-link / notification case: /api/videos?id=123
        if (idRaw != null) {
          const videoId = parseInt(idRaw, 10);
          if (!Number.isFinite(videoId)) {
            return res.status(400).json({ error: "Invalid id parameter" });
          }
  
          const { rows } = await pool.query(
            `SELECT
                v.id, v.user_id, v.spot_name,
                v.hls_master_url, v.poster_url,
                v.video_url, v.image_url,
                v.upload_time,
                v.wave_height, v.weather, v.wind_direction, v.crowd_level,
                v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
                v.sport, v.activity, v.map_ctx,
                COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
                COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
             FROM videos v
             LEFT JOIN user_settings us ON us.user_id = v.user_id
             WHERE v.id = $1`,
            [videoId]
          );
  
          // Return a LIST so the frontend can treat it exactly like any other feed
          return res.json(rows.map(mergeNormalized));

        }
  
        // 2) Simple global/sport feed fallback for other uses of /api/videos
        let params = [];
        let sportFilterSql = "";
  
        if (sportRaw === "surf" || sportRaw === "ski" || sportRaw === "snow") {
          const normalizedSport = sportRaw === "snow" ? "ski" : sportRaw;
          sportFilterSql = "WHERE v.sport = $1";
          params.push(normalizedSport);
        }
  
        params.push(limit);
  
        const { rows } = await pool.query(
          `SELECT
              v.id, v.user_id, v.spot_name,
              v.hls_master_url, v.poster_url,
              v.video_url, v.image_url,
              v.upload_time,
              v.wave_height, v.weather, v.wind_direction, v.crowd_level,
              v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
              v.sport, v.activity, v.map_ctx,
              COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
              COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
           FROM videos v
           LEFT JOIN user_settings us ON us.user_id = v.user_id
           ${sportFilterSql}
           ORDER BY v.upload_time DESC
           LIMIT $${params.length}`,
          params
        );
  
        return res.json(rows.map(mergeNormalized));
      } catch (e) {
        console.error("❌ /api/videos (list):", e);
        return res.status(500).json({ error: "Failed to fetch videos" });
      }
    });
  
  /* ────────────────────────────────────────────────────────────────────────
     Get single video (AUTH) — normalized
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/videos/:id", authenticateToken, async (req, res) => {
    try {
      const userId = req.user.id;
      const videoId = parseInt(req.params.id, 10);
      const result = await pool.query(
        `SELECT
            v.id, v.user_id, v.spot_name,
            v.hls_master_url, v.poster_url,
            v.video_url, v.image_url,
            v.upload_time,
            v.wave_height, v.weather, v.wind_direction, v.crowd_level,
            v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
            v.sport, v.activity, v.map_ctx,
            COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
            COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
         FROM videos v
         LEFT JOIN user_settings us ON us.user_id = v.user_id
         WHERE v.id = $1 AND v.user_id = $2`,
        [videoId, userId]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Video not found or unauthorized" });
      }
      res.json(mergeNormalized(result.rows[0]));
    } catch (e) {
      console.error("❌ /api/videos/:id:", e);
      res.status(500).json({ error: "Server error" });
    }
  });

  /* ────────────────────────────────────────────────────────────────────────
     Public videos by user — normalized
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/videos/user/:idOrSlug", async (req, res) => {
    try {
      const raw = String(req.params.idOrSlug || "").trim();
      if (!raw) return res.status(400).json({ error: "Missing user identifier" });

      let userId;
      if (/^\d+$/.test(raw)) {
        userId = parseInt(raw, 10);
      } else {
        const { rows: urows } = await pool.query(
          `SELECT id FROM users WHERE LOWER(username) = LOWER($1)`,
          [raw]
        );
        if (!urows.length) return res.status(404).json({ error: "User not found" });
        userId = urows[0].id;
      }

      const { rows } = await pool.query(
        `SELECT
           v.id, v.user_id, v.spot_name,
           v.hls_master_url, v.poster_url,
           v.video_url, v.image_url,
           v.upload_time,
           v.wave_height, v.weather, v.wind_direction, v.crowd_level,
           v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
           v.sport, v.activity, v.map_ctx,
           COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
           COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
         FROM videos v
         LEFT JOIN user_settings us ON us.user_id = v.user_id
         WHERE v.user_id = $1
         ORDER BY v.id DESC`,
        [userId]
      );
      res.json(rows.map(mergeNormalized));
    } catch (e) {
      console.error("❌ /api/videos/user/:idOrSlug:", e);
      res.status(500).json({ error: "Failed to fetch videos" });
    }
  });

    /* ────────────────────────────────────────────────────────────────────────
     Videos by spot — normalized, paginated
     - Normal mode: fetch all media for a spot name (v.spot_name)
     - Stories mode: mode=stories → drive from stories table using spot_key
       (used by StoriesFeed → ReelViewer)
     ──────────────────────────────────────────────────────────────────────── */
      /* ────────────────────────────────────────────────────────────────────────
     Videos by spot — normalized, paginated
     - Normal mode: match v.spot_name OR metadata spot_key/spotKey
     - Stories mode: mode=stories → join stories table using spot_key
  ──────────────────────────────────────────────────────────────────────── */
  router.get("/videos-by-spot", async (req, res) => {
    try {
      const modeRaw = String(req.query.mode || "").toLowerCase();
      const useStories =
        modeRaw === "stories" || modeRaw === "story" || modeRaw === "spot-stories";

      const spotParam =
        req.query.spotKey ||
        req.query.spot_key ||
        req.query.spot ||
        "";

      let { sport, activity, page = "1", limit = "24" } = req.query;

      if (!spotParam) {
        return res.status(400).json({
          error: useStories ? "Missing spot_key for stories mode" : "Missing spot",
        });
      }

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.max(1, Math.min(parseInt(limit, 10) || 24, 100));
      const offset = (pageNum - 1) * limitNum;

      /* ───────────── STORIES MODE: join stories → videos ───────────── */
      if (useStories) {
        const where = ["s.spot_key = $1", "s.expires_at > NOW()"];
        const params = [String(spotParam)];

        if (sport && sport !== "all") {
          const s = String(sport).toLowerCase();
          if (!VALID_SPORTS_ENUM.has(s)) {
            return res.status(400).json({ error: "invalid sport" });
          }
          params.push(s);
          where.push(`v.sport = $${params.length}::sport_t`);
        }

        if (activity) {
          const a = String(activity).toLowerCase();
          if (!VALID_ACTS.has(a)) {
            return res.status(400).json({ error: "invalid activity" });
          }
          params.push(a);
          where.push(`v.activity = $${params.length}`);
        }

        params.push(limitNum, offset);

        const { rows } = await pool.query(
          `SELECT
             v.id, v.user_id, v.spot_name,
             v.hls_master_url, v.poster_url,
             v.video_url, v.image_url,
             v.upload_time,
             v.wave_height, v.weather, v.wind_direction, v.crowd_level,
             v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
             v.sport, v.activity, v.map_ctx,
             COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
             COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
           FROM stories s
           JOIN videos v ON v.id = s.media_id
           LEFT JOIN user_settings us ON us.user_id = v.user_id
           WHERE ${where.join(" AND ")}
           ORDER BY s.created_at DESC, v.id DESC
           LIMIT $${params.length - 1} OFFSET $${params.length}`,
          params
        );

        return res.json(rows.map(mergeNormalized));
      }

      /* ───────────── NORMAL MODE: robust spot matching ───────────── */
      
      let spotKeyCandidate = String(spotParam || "").trim();

// For name-matching, safely remove trailing "_<lat>_<lng>" if present.
// This keeps full names like "stevens_pass_ski_area" (not just "stevens").
let spotNameCandidate = stripLatLngSuffix(spotKeyCandidate);


      // If it looks like "lat,lng", we *cannot* name-match; rely on metadata match
      const isCoordPair =
        /-?\d+(\.\d+)?[,\s]+-?\d+(\.\d+)?/.test(spotKeyCandidate);

      const where = [];
      const params = [];

      // Build (spot_name match OR metadata match)
      const spotOr = [];

      if (!isCoordPair && spotNameCandidate) {
        params.push(spotNameCandidate);
        spotOr.push(
          `LOWER(TRIM(v.spot_name)) = LOWER(TRIM($${params.length}))`
        );
      }

      params.push(spotKeyCandidate);
      spotOr.push(
        `(v.metadata->>'spot_key' = $${params.length} OR v.metadata->>'spotKey' = $${params.length})`
      );

      where.push(`(${spotOr.join(" OR ")})`);

      if (sport && sport !== "all") {
        const s = String(sport).toLowerCase();
        if (!VALID_SPORTS_ENUM.has(s)) {
          return res.status(400).json({ error: "invalid sport" });
        }
        params.push(s);
        where.push(`v.sport = $${params.length}::sport_t`);
      }

      if (activity) {
        const a = String(activity).toLowerCase();
        if (!VALID_ACTS.has(a)) {
          return res.status(400).json({ error: "invalid activity" });
        }
        params.push(a);
        where.push(`v.activity = $${params.length}`);
      }

      params.push(limitNum, offset);

      const { rows } = await pool.query(
        `SELECT
           v.id, v.user_id, v.spot_name,
           v.hls_master_url, v.poster_url,
           v.video_url, v.image_url,
           v.upload_time,
           v.wave_height, v.weather, v.wind_direction, v.crowd_level,
           v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
           v.sport, v.activity, v.map_ctx,
           COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
           COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
         FROM videos v
         LEFT JOIN user_settings us ON us.user_id = v.user_id
         WHERE ${where.join(" AND ")}
         ORDER BY v.upload_time DESC, v.id DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );

      return res.json(rows.map(mergeNormalized));
    } catch (e) {
      console.error("❌ /api/videos-by-spot:", e);
      return res.status(500).json({ error: "Server error" });
    }
  });

  

    // Deep merge helper so nested metadata edits don't wipe sibling keys
function isPlainObj(x) {
  return x && typeof x === "object" && !Array.isArray(x);
}
function deepMerge(a, b) {
  if (!isPlainObj(a)) a = {};
  if (!isPlainObj(b)) return a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (isPlainObj(v) && isPlainObj(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}

  /* ────────────────────────────────────────────────────────────────────────
     Update media (AUTH) — supports PATCH /api/media/:id from frontend
     (metadata-only edits, no file replacement)
     ──────────────────────────────────────────────────────────────────────── */
     router.patch("/media/:id", authenticateToken, async (req, res) => {
      try {
        const userId = req.user.id;
        const mediaId = parseInt(req.params.id, 10);
        if (!Number.isFinite(mediaId)) return res.status(400).json({ error: "invalid_id" });
  
        // Make sure this media belongs to the logged-in user
        const found = await pool.query(
          `SELECT * FROM videos WHERE id = $1 AND user_id = $2`,
          [mediaId, userId]
        );
        if (found.rowCount === 0) {
          return res.status(404).json({ error: "Media not found or unauthorized" });
        }
  
        const prev = found.rows[0];
        const prevMeta = safeParseMeta(prev.metadata) || {};
  
        // Accept common edit fields (add/remove as your UI needs)
        let {
          spot_name,
          spotName,
          caption,
          tags,
          filter_name,
          filter,
          music_uri,
          musicUri,
          metadata, // can be object or JSON string
          map_ctx,
          map,
          sport,
          activity,
        
          // NEW: accept common editor fields (we fold these into metadata)
          spot_key,
          spotKey,
          lat,
          lng,
          tagged_users,
          taggedUsers,
          tagged_user_ids,
          taggedUserIds,
        } = req.body || {};
        
  
        if (spot_name == null && spotName != null) spot_name = spotName;
        if (filter_name == null && filter != null) filter_name = filter;
        if (music_uri == null && musicUri != null) music_uri = musicUri;
  
        // Normalize tags -> text[]
        if (typeof tags === "string") {
          const raw = tags.trim();
          if (raw.startsWith("[") || raw.startsWith("{")) {
            try { tags = JSON.parse(raw); } catch { tags = raw.split(",").map(s => s.trim()).filter(Boolean); }
          } else {
            tags = raw.split(",").map(s => s.trim()).filter(Boolean);
          }
        }
        const tagsArr = Array.isArray(tags) ? tags : null;
  
       // Normalize incoming metadata (merge with existing) — DEEP merge to avoid wiping nested keys
const incomingMeta =
typeof metadata === "string"
  ? (safeParseMeta(metadata) || {})
  : (metadata || {});

// Fold common editor fields into metadata so they persist even if not DB columns
const folded = { ...incomingMeta };

// spot_key
const finalSpotKey =
spot_key ?? spotKey ?? incomingMeta.spot_key ?? incomingMeta.spotKey ?? null;
if (finalSpotKey != null) folded.spot_key = finalSpotKey;

// lat/lng
const latNum =
lat != null ? Number(lat) :
(incomingMeta.lat != null ? Number(incomingMeta.lat) : null);

const lngNum =
lng != null ? Number(lng) :
(incomingMeta.lng != null ? Number(incomingMeta.lng) : null);

if (Number.isFinite(latNum)) folded.lat = latNum;
if (Number.isFinite(lngNum)) folded.lng = lngNum;

// tagged users + ids
const tu = tagged_users ?? taggedUsers ?? incomingMeta.tagged_users ?? null;
if (Array.isArray(tu)) folded.tagged_users = tu;

const tui = tagged_user_ids ?? taggedUserIds ?? incomingMeta.tagged_user_ids ?? null;
if (Array.isArray(tui)) folded.tagged_user_ids = tui;

// Deep merge so partial nested edits don't wipe sibling metadata
const nextMeta = deepMerge(prevMeta, folded);

  
        // Optional: allow map_ctx/sport/activity updates (only if valid)
        let nextMap = String(map_ctx || map || prev.map_ctx || "").toLowerCase().trim();
        if (!VALID_MAPS.has(nextMap)) nextMap = prev.map_ctx;
  
        let nextSport = String(sport || prev.sport || "").toLowerCase().trim();
        if (!VALID_SPORTS_ENUM.has(nextSport)) nextSport = prev.sport;
  
        let nextAct = activity != null ? String(activity) : prev.activity;
  
        const updated = await pool.query(
          `UPDATE videos
              SET spot_name   = COALESCE($1, spot_name),
                  caption     = COALESCE($2, caption),
                  tags        = COALESCE($3, tags),
                  filter_name = COALESCE($4, filter_name),
                  music_uri   = COALESCE($5, music_uri),
                  metadata    = $6::jsonb,
                  map_ctx     = $7,
                  sport       = $8::sport_t,
                  activity    = $9
            WHERE id = $10 AND user_id = $11
            RETURNING
              id, user_id, spot_name,
              hls_master_url, poster_url,
              video_url, image_url,
              upload_time,
              wave_height, weather, wind_direction, crowd_level,
              metadata, caption, tags, filter_name, music_uri,
              sport, activity, map_ctx`,
          [
            spot_name ?? null,
            caption ?? null,
            tagsArr,
            filter_name ?? null,
            music_uri ?? null,
            JSON.stringify(nextMeta),
            nextMap,
            nextSport,
            nextAct,
            mediaId,
            userId,
          ]
        );
  
        return res.json({ success: true, media: mergeNormalized(updated.rows[0]) });
      } catch (e) {
        console.error("❌ PATCH /api/media/:id:", e);
        return res.status(500).json({ error: "server_error" });
      }
    });
  
  /* ────────────────────────────────────────────────────────────────────────
     Delete media (AUTH)
     ──────────────────────────────────────────────────────────────────────── */
  router.delete("/media/:id", authenticateToken, async (req, res) => {
    const { id } = req.params;
    try {
      const { rows } = await pool.query(
        `SELECT id, user_id, video_url, image_url, poster_url, hls_master_url, metadata
 FROM videos
 WHERE id=$1`,
        [id]
      );
      if (!rows.length) return res.status(404).send("Not found");
      if (rows[0].user_id !== req.user.id) return res.status(403).send("Forbidden");

      const row = rows[0];
const meta = safeParseMeta(row.metadata) || {};

// collect all possible upload-like rel paths
const rels = [
  toRelFromUploads(row.video_url),
  toRelFromUploads(row.image_url),
  toRelFromUploads(row.poster_url),
  toRelFromUploads(row.hls_master_url),
  toRelFromUploads(meta.thumbnailUrl),
  toRelFromUploads(meta.thumbnail_url),
].filter(Boolean);

// 1) delete local if present
rels.forEach((rel) => {
  const abs = absUploadsPath(rel);
  safeUnlink(abs);
});

// 2) delete from object storage too
if (USE_OBJECT_STORAGE) {
  try {
    for (const rel of rels) {
      const r = String(rel).replace(/^\/+/, "");

      // HLS: delete the whole prefix: hls/<id>/*
      if (r.startsWith("uploads/hls/")) {
        const parts = r.split("/");
        const hlsId = parts[2]; // uploads / hls / <id> / ...
        if (hlsId) {
          await deletePrefixFromObjectStorage(`hls/${hlsId}`);
        }
        continue;
      }

      // Regular uploads: bucket key is just filename (no "uploads/")
      if (r.startsWith("uploads/")) {
        await deleteFromObjectStorage(r.slice("uploads/".length));
      }
    }
  } catch (e) {
    console.warn(
      "[delete] object storage delete failed (non-fatal):",
      e?.message || e
    );
  }
}

await pool.query("DELETE FROM videos WHERE id=$1", [id]);
res.json({ ok: true });



    } catch (e) {
      console.error("❌ DELETE /api/media/:id:", e);
      res.status(500).send("Failed to delete media");
    }
  });

  /* ────────────────────────────────────────────────────────────────────────
     Upload media (images/videos/HLS)
     ──────────────────────────────────────────────────────────────────────── */
     router.post(
      ["/upload", "/media", "/videos"],
      authenticateToken,
      upload.any(),
      async (req, res) => {
    
   
        try {
          const f =
            (req.files || []).find((x) => x.fieldname === "media") ||
            req.files?.[0];
          if (!f) return res.status(400).json({ error: "No media file uploaded" });
    
          const userId = req.user.id;
    
                // Track the active file object as we potentially inspect / transcode.
      // NOTE: we no longer do server-side trimming to a *-trim1080p.mov file.
      // The file saved by Multer is the one we use everywhere.
      let fileNow = f;
      let trimMeta = null;

      // Respect the same force_video flag you already support.
      const forceVideo =
        req.body?.force_video === "1" || req.body?.force_video === "true";

      // Quick pre-check: only used for metadata and validation now.
      const looksVideoPre = isVideoLikeFile(fileNow, forceVideo);

      // Simple trim hints from the client (seconds). These are only stored
      // in metadata (and used on the client) – we are NOT physically trimming
      // the file on the server anymore.
      const trimStartRaw =
        req.body?.trim_start_s ??
        req.body?.trim_start ??
        req.body?.trimStart ??
        null;
      const trimEndRaw =
        req.body?.trim_end_s ??
        req.body?.trim_end ??
        req.body?.trimEnd ??
        null;

      // Normalize the trim values into numbers (seconds), if present.
      const trimStartSec =
        trimStartRaw != null && trimStartRaw !== ""
          ? Number(trimStartRaw)
          : null;
      const trimEndSec =
        trimEndRaw != null && trimEndRaw !== ""
          ? Number(trimEndRaw)
          : null;

      // If the client sent a trim window for a video, just store it as metadata.
      // We do NOT change fileNow or create any *-trim1080p.mov file here.
      if (
        looksVideoPre &&
        ((trimStartSec != null && Number.isFinite(trimStartSec)) ||
          (trimEndSec != null && Number.isFinite(trimEndSec)))
      ) {
        const safeStart =
          trimStartSec != null && Number.isFinite(trimStartSec)
            ? Math.max(0, trimStartSec)
            : 0;

        let clipSeconds = null;
        if (
          trimEndSec != null &&
          Number.isFinite(trimEndSec) &&
          trimEndSec > safeStart
        ) {
          clipSeconds = trimEndSec - safeStart;
        }

        trimMeta = {
          trim_start_sec: safeStart,
          trim_end_sec:
            trimEndSec != null && Number.isFinite(trimEndSec)
              ? trimEndSec
              : null,
          clip_seconds: clipSeconds,
        };
      }



                // Resolve an absolute path to the saved file, trying several possibilities.
      const candidates = [];

      if (fileNow.path) {
        const p = path.resolve(fileNow.path);
        candidates.push(p);

        // If path is relative to uploadsRoot, try those variants too
        candidates.push(path.resolve(uploadsRoot, fileNow.path));
        candidates.push(path.resolve(uploadsRoot, path.basename(fileNow.path)));
      }

      if (fileNow.filename) {
        candidates.push(path.join(uploadsRoot, fileNow.filename));
      }

      // Deduplicate and pick the first existing path
      let absPath = null;
      const seen = new Set();
      for (const c of candidates) {
        if (!c) continue;
        const norm = path.normalize(c);
        if (seen.has(norm)) continue;
        seen.add(norm);
        try {
          if (fs.existsSync(norm)) {
            absPath = norm;
            break;
          }
        } catch (e) {
          // ignore fs errors here; we'll fall back below
        }
      }

      // If nothing is found, still pick a best-guess path so ffprobe
      // has a string to work with and can surface a clearer error.
      if (!absPath) {
        absPath =
          (candidates.length ? candidates[0] : null) ||
          (fileNow.filename ? path.join(uploadsRoot, fileNow.filename) : null) ||
          fileNow.path ||
          "";
      }

      console.log("[upload] received", {
        cwd: process.cwd(),
        uploadsRoot,
        candidates,
        absPath,
        name: fileNow.originalname,
        savedAs: fileNow.filename,
        mimetype: fileNow.mimetype,
        size: fileNow.size,
        hasPath: !!fileNow.path,
        forceVideo,
      });

      // NOTE: we no longer hard-fail here. If the path is truly bad,
      // ffprobe/video handling below will throw a clearer error.

 


      const looksVideo = isVideoLikeFile(fileNow, forceVideo);
      const looksImage = isImageLikeFile(fileNow);

      if (!looksVideo && !looksImage) {
        return res.status(415).json({ error: `Unsupported type: ${fileNow.mimetype || fileNow.filename}` });
      }
     

            // duration guard for non-HLS videos
            let durationSec = null;
            const isHlsManifest = /\.m3u8$/i.test(fileNow.filename || "");
            if (looksVideo && !isHlsManifest) {
              try {
                durationSec = await getVideoDurationSeconds(absPath);
      
                if (!Number.isFinite(durationSec) || durationSec <= 0) {
                  // If ffprobe returns junk, just log and continue without a strict guard.
                  console.warn("[upload] ffprobe gave invalid duration:", durationSec);
                  durationSec = null;
                } else {
                  // Use trimmed clip length when available, otherwise the probed duration.
                  const effectiveDuration =
                    trimMeta && Number.isFinite(Number(trimMeta.clip_seconds))
                      ? Number(trimMeta.clip_seconds)
                      : durationSec;
      
                  const MAX_S = MAX_VIDEO_SECONDS || 60;
                  const EPS = 0.6; // tolerance for timing jitter
      
                  if (effectiveDuration > MAX_S + EPS) {
                    return res.status(400).json({
                      error: `Video must be ≤ ${MAX_S}s (got ${effectiveDuration.toFixed(
                        2
                      )}s).`,
                      maxSeconds: MAX_S,
                      duration: Math.round(effectiveDuration),
                    });
                  }
      
                  // From this point on, treat durationSec as the effective clip length.
                  durationSec = effectiveDuration;
                }
              } catch (e) {
                console.error("[upload] ffprobe error (non-fatal):", e);
                // Don’t reject the upload if ffprobe chokes – just skip duration guard.
                durationSec = null;
              }
            }
      

      

      const finalFilename = fileNow.filename;
      const ext = path.extname(finalFilename).toLowerCase();
      const base = path.basename(finalFilename, ext);
      const relPath = path.join("uploads", finalFilename).replace(/\\/g, "/");

// Try to make a thumbnail for videos
// Try to make a thumbnail for videos
let thumbnailRel = relPath;

if (looksVideo && !isHlsManifest) {
  try {
    const thumbName = `${base}-thumb.jpg`;
    const thumbRel = path.join("uploads", thumbName).replace(/\\/g, "/");
    const uploadDir = path.dirname(absPath);

    await new Promise((resolve, reject) => {
      ffmpeg(absPath)
        .on("end", resolve)
        .on("error", reject)
        .screenshots({
          count: 1,
          folder: uploadDir,  // write thumb next to the uploaded file
          filename: thumbName,
          size: "640x?",
        });
    });

    thumbnailRel = thumbRel;
  } catch (e) {
    console.warn("⚠️ Thumbnail generation failed:", e?.message || e);
  }
}


// ───── Mirror original upload + thumb to object storage (R2/S3) ─────
if (USE_OBJECT_STORAGE) {
  try {
    let mirroredMain = false;
    let mirroredThumb = false;

    // Main uploaded object key is just "<filename>"
    const mainKey = finalFilename;

    const mainType =
      fileNow.mimetype ||
      mime.lookup(absPath) ||
      "application/octet-stream";

    await putToObjectStorage({
      key: mainKey,
      filePath: absPath,
      contentType: mainType,
    });
    mirroredMain = true;

    // If we generated a separate video thumb, upload it too
    let thumbAbs = null;
    if (thumbnailRel && thumbnailRel !== relPath) {
      const thumbName = path.basename(thumbnailRel); // "<base>-thumb.jpg"
      thumbAbs = path.join(path.dirname(absPath), thumbName);


      if (fs.existsSync(thumbAbs)) {
        await putToObjectStorage({
          key: thumbName,
          filePath: thumbAbs,
          contentType: "image/jpeg",
        });
        mirroredThumb = true;
      }
    }

    
// IMPORTANT:
// - If a worker will build HLS, it NEEDS the local original file.
// - So only delete immediately for:
//   • images
//   • SIMPLE mode videos (SKIP_HEAVY_VIDEO)
//   • HLS manifest uploads (rare)
// ✅ If the upload is mirrored to R2, we can delete local immediately.
// The worker is designed to pull originals from PUBLIC_UPLOAD_BASE when needed.
const KEEP_LOCAL_ORIGINAL = envBool(process.env.KEEP_LOCAL_ORIGINAL);

const PUBLIC_UPLOAD_BASE = String(process.env.PUBLIC_UPLOAD_BASE || "")
  .trim()
  .replace(/\/+$/, "");
const HAS_PUBLIC_UPLOAD_BASE = !!PUBLIC_UPLOAD_BASE;

// Safe rule:
// Only delete local after mirror if we have a public base to re-fetch from R2/S3.
if (
  DO_DELETE_LOCAL_AFTER_MIRROR &&
  mirroredMain &&
  HAS_PUBLIC_UPLOAD_BASE &&
  !KEEP_LOCAL_ORIGINAL
) {
  safeUnlink(absPath);
  if (thumbAbs && mirroredThumb) safeUnlink(thumbAbs);
}





  } catch (e) {
    console.warn("[upload] R2/S3 mirror failed (non-fatal):", e?.message || e);
  }
}




      // Fields (accept aliases)
      const {
        spotName = "",
        caption = "",
        tags = "",
        filter = "",
        musicUri = "",
        date = "",
        weather = "",
        windDirection = "",
        crowd = "",
        waveHeight = "",
        sport: sportRaw = "",
        activity: activityRaw = "",

        // ski legacy/aliases
        snowDepth = "",
        snowfall24h = "",
        snowfall48h = "",
        surface = "",
        liftsOpen = "",
        runsOpen = "",
        avalanche = "",
        temperature = "",
        visibility = "",

        resort = "",
        resort_name = "",
        name = "",
        newSnow24h_cm = "",
        new_snow_24h_cm = "",
        snow24 = "",
        snow48 = "",
        baseDepth = "",
        tempC = "",
        wind = "",
        lat: latRaw = null,
        lng: lngRaw = null,
        spot_id: spotIdRaw = null,

        map_ctx: mapRaw = "",
        map: mapAlias = "",

        // NEW: client-provided trim and duration hints
        video_duration_s: videoDurationClient = null,
        trim_start_s: trimStartClient = null,
        trim_end_s: trimEndClient = null,
      } = req.body;


            // ───────── Tagged users (mentions) ─────────
            let taggedUserIds = [];
            let taggedUsersMeta = [];
      
            // tagged_user_ids: JSON-encoded array of user IDs, or direct array
            try {
              const raw = req.body.tagged_user_ids;
              if (raw != null) {
                const parsed =
                  typeof raw === "string"
                    ? JSON.parse(raw)
                    : raw;
                if (Array.isArray(parsed)) {
                  taggedUserIds = parsed
                    .map((v) => Number(v))
                    .filter((v) => Number.isInteger(v) && v > 0 && v !== userId);
                }
              }
            } catch (e) {
              console.warn("[upload] invalid tagged_user_ids:", e?.message || e);
              taggedUserIds = [];
            }
      
            // tagged_users: JSON-encoded [{ id, username }, ...] used for metadata display
            try {
              const rawUsers = req.body.tagged_users;
              if (rawUsers != null) {
                const parsed =
                  typeof rawUsers === "string"
                    ? JSON.parse(rawUsers)
                    : rawUsers;
                if (Array.isArray(parsed)) {
                  taggedUsersMeta = parsed
                    .map((u) => {
                      const id = Number(u.id);
                      const username =
                        typeof u.username === "string"
                          ? u.username.trim()
                          : null;
                      return {
                        id,
                        username,
                      };
                    })
                    .filter(
                      (u) =>
                        Number.isInteger(u.id) &&
                        u.id > 0 &&
                        u.id !== userId &&
                        u.username
                    );
                }
              }
            } catch (e) {
              console.warn("[upload] invalid tagged_users:", e?.message || e);
              taggedUsersMeta = [];
            }
      
            // If we only got taggedUsersMeta, derive IDs from it
            if (!taggedUserIds.length && taggedUsersMeta.length) {
              taggedUserIds = taggedUsersMeta.map((u) => u.id);
            }
      
            // De-duplicate IDs
            if (taggedUserIds.length) {
              taggedUserIds = Array.from(new Set(taggedUserIds));
            }

            // If IDs are still missing but we have usernames, resolve IDs from DB (for notifications)
if (!taggedUserIds.length && taggedUsersMeta.length) {
  const names = taggedUsersMeta
    .map((u) => String(u?.username || "").trim().toLowerCase())
    .filter(Boolean);

  if (names.length) {
    try {
      const { rows } = await pool.query(
        `SELECT id FROM users WHERE LOWER(username) = ANY($1::text[])`,
        [names]
      );

      taggedUserIds = rows
        .map((r) => r.id)
        .filter((n) => Number.isInteger(n));
    } catch (e) {
      console.warn("[upload] tag username lookup failed:", e?.message || e);
    }
  }
}

      

      // Normalize sport/activity/map_ctx
      let sport = String(sportRaw || "").toLowerCase().trim();
      if (!VALID_SPORTS_UPLOAD.has(sport)) {
        const ref = (req.get("referer") || "").toLowerCase();
        sport = (ref.includes("/skimap") || ref.includes("/snow") || ref.includes("/reels/snow")) ? "ski" : "surf";
      }

      let activity = String(activityRaw || "").toLowerCase().trim();
      if (!VALID_ACTIVITIES_UPLOAD.has(activity)) {
        activity = sport === "ski" ? "skiing" : "surfing";
      }

      let map_ctx = String(mapRaw || mapAlias || "").toLowerCase().trim();
      if (!VALID_MAPS.has(map_ctx)) map_ctx = inferMapCtx(req, sport);

      const act = (activity || "").toLowerCase();
      if (act === "skiing" || act === "snowboarding") {
        sport = "ski";
        map_ctx = "snow";
      } else if (sport === "surf") {
        map_ctx = "surf";
      }

      // tags -> TEXT[]
      const tagsArray = String(tags || "")
        .split(",")
        .map(t => t.trim())
        .filter(Boolean);

      // Spot/resort resolution & coords
      const spotNameResolved = (spotName || resort || resort_name || name || "").trim();
      const latNum = Number(latRaw);
      const lngNum = Number(lngRaw);
      const hasLatLng = Number.isFinite(latNum) && Number.isFinite(lngNum);
      const spotIdVal = spotIdRaw == null ? null : String(spotIdRaw).trim() || null;
      const windUnified = (wind || windDirection || "").toString().trim();
            // Parse client-provided metadata (for overlays, tag positions, etc.)
            const clientMeta = safeParseMeta(req.body?.metadata) || {};
            // Prefer explicit spot_key/spotKey if present (body OR clientMeta), otherwise build it
const bodySpotKey =
req.body?.story_spot_key ||
req.body?.spot_key ||
req.body?.spotKey ||
null;

const metaSpotKey =
clientMeta?.spot_key ||
clientMeta?.spotKey ||
null;

// If the client sent "lat,lng" as the key, convert it to your canonical key form
const coordDerivedKey =
(!bodySpotKey && !metaSpotKey)
  ? spotKeyFromCoordString(req.query?.spotKey || "", spotNameResolved) // optional
  : null;

const serverSpotKey =
bodySpotKey ||
metaSpotKey ||
coordDerivedKey ||
canonicalSpotKey({
  spotName: spotNameResolved || (sport === "ski" ? "mountain" : "spot"),
  lat: hasLatLng ? latNum : (clientMeta.lat ?? null),
  lng: hasLatLng ? lngNum : (clientMeta.lng ?? null),
});


            const overlaysFromClient = Array.isArray(clientMeta.overlays)
              ? clientMeta.overlays
              : [];
      
            const tagPositionsFromClient = Array.isArray(clientMeta.tagPositions)
              ? clientMeta.tagPositions
              : [];
      

                    // ───────── Trim window (normalized on server) ─────────
      let trimStartS = null;
      let trimEndS = null;

      if (looksVideo) {
        const totalDur =
          (Number.isFinite(durationSec) && durationSec > 0
            ? durationSec
            : null) ||
          (videoDurationClient != null
            ? Number(videoDurationClient)
            : null) ||
          null;

        const rawStart =
          trimStartClient ??
          clientMeta?.trim?.start_s ??
          clientMeta?.trim?.start ??
          null;
        const rawEnd =
          trimEndClient ??
          clientMeta?.trim?.end_s ??
          clientMeta?.trim?.end ??
          null;

        if (totalDur && rawStart != null && rawEnd != null) {
          let s = Number(rawStart);
          let e = Number(rawEnd);
          if (!Number.isFinite(s)) s = 0;
          if (!Number.isFinite(e)) e = totalDur;

          if (s < 0) s = 0;
          if (e < 0) e = 0;
          if (e < s) [s, e] = [e, s];

          if (Number.isFinite(totalDur)) {
            if (s > totalDur) s = totalDur;
            if (e > totalDur) e = totalDur;
          }

          // tiny epsilon to avoid zero-length clip
          if (e - s < 0.2) {
            e = Math.min(totalDur || e + 0.2, s + 0.2);
          }

          trimStartS = s;
          trimEndS = e;
        }
      }

            // If the trim helper returned normalized values, prefer those.
           // If the trim helper returned normalized values, prefer those.
if (trimMeta) {
  const ts = Number(trimMeta.trim_start_sec);
  const te = Number(trimMeta.trim_end_sec);

  if (Number.isFinite(ts)) {
    trimStartS = ts;
  }
  if (Number.isFinite(te)) {
    trimEndS = te;
  }
}

      


          // Base metadata (merge client-provided metadata + server-side fields)
          const baseMeta = {
            // start with whatever the client sent in metadata (if anything)
            ...clientMeta,
    
            date: date || clientMeta.date || new Date().toISOString(),
            description: caption || clientMeta.description || "",
            tags: tagsArray.length ? tagsArray : clientMeta.tags || [],
            filter: filter || clientMeta.filter || "none",
            musicUri: musicUri || clientMeta.musicUri || null,
            mediaType: looksVideo ? "video" : "image",
            thumbnailUrl: thumbnailRel || clientMeta.thumbnailUrl || null,
    
            // ✅ overlays + tag positions from EditMediaScreen
            overlays: overlaysFromClient,
            tagPositions: tagPositionsFromClient,
    
            // Effective duration of the stored file (post-trim)
            durationSec: looksVideo
              ? durationSec != null
                ? Math.round(durationSec)
                : (clientMeta.durationSec ?? null)
              : null,
    
            // NEW: normalized trim info for all clients (ReelViewer, etc.)
            trim:
              trimStartS != null && trimEndS != null
                ? {
                    start_s: trimStartS,
                    end_s: trimEndS,
                    clip_seconds: Number((trimEndS - trimStartS).toFixed(3)),
                  }
                : clientMeta.trim || undefined,
    
            // For convenience / easier querying if you ever want it
            trim_start_s:
              trimStartS != null
                ? trimStartS
                : clientMeta.trim_start_s ?? null,
            trim_end_s:
              trimEndS != null
                ? trimEndS
                : clientMeta.trim_end_s ?? null,
    
            weather: weather || clientMeta.weather || null,
            windDirection: windUnified || clientMeta.windDirection || null,
            wind: windUnified || clientMeta.wind || null,
            crowd: crowd || clientMeta.crowd || null,
    
            sport,
            activity,
            map_ctx,
    
            spotName: spotNameResolved || clientMeta.spotName || null,

            // ✅ canonical spot key used by StoriesFeed + future lookups
            spot_key: serverSpotKey,
            spotKey: serverSpotKey,


            resort:
              resort ||
              resort_name ||
              name ||
              clientMeta.resort ||
              null,
            spot_id: spotIdVal || clientMeta.spot_id || null,
            lat: hasLatLng ? latNum : (clientMeta.lat ?? null),
            lng: hasLatLng ? lngNum : (clientMeta.lng ?? null),
          };
    
    




          const newSnow24hVal =
            String(newSnow24h_cm || new_snow_24h_cm || snow24 || snowfall24h || "").trim();
          const newSnow48hVal = String(snow48 || snowfall48h || "").trim();
          const baseDepthVal   = String(baseDepth || snowDepth || "").trim();
          const tempCVal       = String(tempC || temperature || "").trim();
    
          const skiMeta = {
            newSnow24h_cm:
              newSnow24hVal || clientMeta.newSnow24h_cm || clientMeta.snow24 || null,
            snow24:
              newSnow24hVal || clientMeta.snow24 || null,
            snow48:
              newSnow48hVal || clientMeta.snow48 || null,
            baseDepth:
              baseDepthVal || clientMeta.baseDepth || null,
            tempC:
              tempCVal || clientMeta.tempC || null,
            surface:
              surface || clientMeta.surface || null,
            visibility:
              visibility || clientMeta.visibility || null,
            avalanche:
              avalanche || clientMeta.avalanche || null,
            wind: windUnified || clientMeta.wind || null,
    
            // legacy aliases / fallbacks
            snowDepth:
              baseDepthVal || clientMeta.snowDepth || null,
            snowfall24h:
              newSnow24hVal || clientMeta.snowfall24h || null,
            snowfall48h:
              newSnow48hVal || clientMeta.snowfall48h || null,
            temperature:
              tempCVal || clientMeta.temperature || null,
            liftsOpen:
              liftsOpen || clientMeta.liftsOpen || null,
            runsOpen:
              runsOpen || clientMeta.runsOpen || null,
          };
    
          let metadataObj =
            sport === "surf"
              ? { ...baseMeta, waveHeight: waveHeight || clientMeta.waveHeight || null }
              : { ...baseMeta, ...skiMeta };
    
        

    // Attach tagged users into metadata for frontend (ReelViewer/MetadataModal)
    if (taggedUserIds.length) {
      metadataObj.tagged_user_ids = taggedUserIds;
    }
    if (taggedUsersMeta.length) {
      metadataObj.tagged_users = taggedUsersMeta;
    }


    async function maybeCreateSpotStory(mediaId) {
      try {
        const body = req.body || {};
    
        const storySpotKey =
          body.story_spot_key ||
          body.spot_key ||
          body.spotKey ||
          clientMeta?.spot_key ||
          clientMeta?.spotKey ||
          metadataObj?.spot_key ||
          metadataObj?.spotKey ||
          serverSpotKey ||
          null;
    
        if (!storySpotKey) return;
    
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    
        await pool.query(
          `INSERT INTO stories (user_id, media_id, spot_key, expires_at)
           VALUES ($1, $2, $3, $4)`,
          [userId, mediaId, storySpotKey, expiresAt]
        );
      } catch (e) {
        console.warn("[upload] failed to create Spot Story:", e?.message || e);
      }
    }
    



      /* VIDEO branch: create placeholder, optional simple mode, HLS/worker */
      if (looksVideo) {
        const placeholder = await pool.query(
          `INSERT INTO videos (
             user_id, spot_name, video_url, image_url, metadata, caption, tags, filter_name, music_uri,
             hls_master_url, poster_url, sport, activity, map_ctx
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,NULL,$10::sport_t,$11,$12)
           RETURNING id`,
          [
            userId,
            spotNameResolved,
            relPath,
            null,
            JSON.stringify(metadataObj),
            caption,
            tagsArray,
            filter,
            musicUri,
            sport,
            activity,
            map_ctx,
          ]
        );
        
        const newId = placeholder.rows[0].id;

        // Save the quick thumb as poster_url immediately (worker may overwrite later)
try {
  if (thumbnailRel) {
    await pool.query(
      `UPDATE videos SET poster_url = COALESCE(poster_url, $1) WHERE id = $2`,
      [thumbnailRel, newId]
    );
  }
} catch (e) {
  console.warn("[upload] setting poster_url from thumb failed:", e?.message || e);
}

                // If this upload was marked as a Spot Story, create a stories row
                await maybeCreateSpotStory(newId);


        // Notify followers + tagged users that this user posted new media
        try {
          // 1) Who follows this user?
          const { rows: followerRows } = await pool.query(
            `SELECT requester_id AS follower_id
               FROM follow_requests
              WHERE target_id = $1
                AND status = 'accepted'`,
            [userId]
          );

          const followerIds = followerRows.map((r) => r.follower_id);

          // 2) Get uploader username for nicer copy
          const {
            rows: [actorRow],
          } = await pool.query(
            `SELECT username FROM users WHERE id = $1`,
            [userId]
          );
          const actorName = actorRow?.username || "Someone you follow";

          const spotLabel =
            spotNameResolved ||
            (sport === "ski" ? "a mountain" : "a surf spot");

          const mapForUrl = map_ctx === "snow" ? "snow" : "surf";
          const href = `/reels/${mapForUrl}?media=${newId}`;

          const basePayload = {
            actorId: userId,
            media_id: newId,
            sport,
            map_ctx,
            spot_name: spotNameResolved || null,
            href,
          };

          // 3) Notify followers (existing behavior)
          if (followerIds.length) {
            await pool.query(
              `INSERT INTO notifications (user_id, type, title, body, data, is_read, created_at)
               SELECT unnest($1::int[]), $2, $3, $4, $5, FALSE, NOW()`,
               
              [
                followerIds,
                "message", // buckets under "social" in alerts
                "New post",
                `${actorName} just posted from ${spotLabel}.`,
                JSON.stringify(basePayload),
              ]
              
            );
          }

          emitAlertToUsers(req, followerIds, {
            type: "message",
            title: "New post",
            body: `${actorName} just posted from ${spotLabel}.`,
            data: basePayload, // includes href
          });
          

         // 4) Notify tagged users (push + realtime)
if (Array.isArray(taggedUserIds) && taggedUserIds.length) {
  const tagRecipients = taggedUserIds
    .map((n) => Number(n))
    .filter((id) => Number.isInteger(id) && id > 0 && id !== userId);

  if (tagRecipients.length) {
    const tagPayload = { ...basePayload, reason: "tagged" };

    // ✅ DB + Socket + APNs push (this is what you were missing)
    await Promise.allSettled(
      tagRecipients.map((uid) =>
        createNotification(pool, getIoFromReq(req), {
          userId: uid,
          type: "message",
          title: "You were tagged in a post",
          body: `${actorName} tagged you in a post at ${spotLabel}.`,
          data: tagPayload,
        })
      )
    );

    // Keep your multi-event toast aliases for older builds
    emitAlertToUsers(req, tagRecipients, {
      type: "message",
      title: "You were tagged in a post",
      body: `${actorName} tagged you in a post at ${spotLabel}.`,
      data: tagPayload,
    });
  }
}



        } catch (e) {
          console.warn("[upload] notify followers/tagged failed:", e?.message || e);
        }



        // 🔹 SIMPLE MODE: skip heavy ffmpeg/HLS entirely when flagged
        if (SKIP_HEAVY_VIDEO) {
          console.log("[upload] SIMPLE mode, skipping ffmpeg for video id", newId);
          return res.json({
            success: true,
            id: newId,
            mediaType: "video",
            mediaUrl: toPublicUrl(relPath),                 // direct file URL
            thumbnailUrl: toPublicUrl(thumbnailRel),        // basic thumb (or file itself)
            durationSec: durationSec != null ? Math.round(durationSec) : null,
            maxVideoSeconds: MAX_VIDEO_SECONDS,
          });
        }

        // Offload heavy processing to worker when enabled
        if (WORKERS_ENABLED) {

          try {
            await enqueueUpload({ mediaId: newId });
          } catch (e) {
            // If enqueue fails, log it but don't crash the request.
            console.error("[upload] enqueueUpload failed:", e?.message || e);
          }

          // Respond immediately; client can poll video record or rely on UI to refresh
          return res.json({
            success: true,
            id: newId,
            mediaType: "video",
            status: "queued",
            thumbnailUrl: toPublicUrl(thumbnailRel),
            durationSec: durationSec != null ? Math.round(durationSec) : null,
            maxVideoSeconds: MAX_VIDEO_SECONDS,
          });
        }


        console.log("[upload] Workers disabled; serving raw video for id", newId);

        return res.json({
          success: true,
          id: newId,
          mediaType: "video",
          status: "ready",
          mediaUrl: toPublicUrl(relPath),          // serve the uploaded file directly
          thumbnailUrl: toPublicUrl(thumbnailRel), // thumb we generated (or same as relPath)
          durationSec: durationSec != null ? Math.round(durationSec) : null,
          maxVideoSeconds: MAX_VIDEO_SECONDS,
        });
        
      }

           /* IMAGE branch */
           const insert = await pool.query(
            `INSERT INTO videos (
              user_id, spot_name, video_url, image_url, metadata, caption, tags, filter_name, music_uri,
              sport, activity, map_ctx
            ) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9::sport_t,$10,$11)
            RETURNING id`,
            [
              userId,
              spotNameResolved,
              relPath,
              JSON.stringify(metadataObj),
              caption,
              tagsArray,
              filter,
              musicUri,
              sport,
              activity,
              map_ctx,
            ]
          );
    
          const newId = insert.rows[0].id;
    
          // If this upload was marked as a Spot Story, create a stories row
          await maybeCreateSpotStory(newId);
    
          // Notify followers + tagged users for image uploads as well
          try {
            const { rows: followerRows } = await pool.query(
              `SELECT requester_id AS follower_id
                 FROM follow_requests
                WHERE target_id = $1
                  AND status = 'accepted'`,
              [userId]
            );
    
            const followerIds = followerRows.map((r) => r.follower_id);
    
            const {
              rows: [actorRow],
            } = await pool.query(
              `SELECT username FROM users WHERE id = $1`,
              [userId]
            );
            const actorName = actorRow?.username || "Someone you follow";
    
            const spotLabel =
              spotNameResolved || (sport === "ski" ? "a mountain" : "a surf spot");
    
              const mapForUrl = map_ctx === "snow" ? "snow" : "surf";
              const href = `/reels/${mapForUrl}?media=${newId}`;
              
              const basePayload = {
                actorId: userId,
                media_id: newId,
                sport,
                map_ctx,
                spot_name: spotNameResolved || null,
                href,
              };
              
    
           // Followers (existing behavior)
if (followerIds.length) {
  await pool.query(
    `INSERT INTO notifications (user_id, type, title, body, data, is_read, created_at)
     SELECT unnest($1::int[]), $2, $3, $4, $5, FALSE, NOW()`,
    [
      followerIds,
      "message",
      "New post from someone you follow",
      `${actorName} just posted from ${spotLabel}.`,
      JSON.stringify(basePayload),
    ]
  );

  // ✅ REALTIME toast + bell refresh
  emitAlertToUsers(req, followerIds, {
    type: "message",
    title: "New post from someone you follow",
    body: `${actorName} just posted from ${spotLabel}.`,
    data: basePayload,
  });
}

    
// Tagged users (push + realtime)
if (Array.isArray(taggedUserIds) && taggedUserIds.length) {
  const tagRecipients = taggedUserIds
    .map((n) => Number(n))
    .filter((id) => Number.isInteger(id) && id > 0 && id !== userId);

  if (tagRecipients.length) {
    const tagPayload = { ...basePayload, reason: "tagged" };

    // ✅ DB + Socket + APNs push (this is what you were missing)
    await Promise.allSettled(
      tagRecipients.map((uid) =>
        createNotification(pool, getIoFromReq(req), {
          userId: uid,
          type: "message",
          title: "You were tagged in a post",
          body: `${actorName} tagged you in a post at ${spotLabel}.`,
          data: tagPayload,
        })
      )
    );

    // Keep your multi-event toast aliases for older builds
    emitAlertToUsers(req, tagRecipients, {
      type: "message",
      title: "You were tagged in a post",
      body: `${actorName} tagged you in a post at ${spotLabel}.`,
      data: tagPayload,
    });
  }
}


          } catch (e) {
            console.warn(
              "[upload] notify followers/tagged (image) failed:",
              e?.message || e
            );
          }
    
          return res.json({
            success: true,
            id: newId,
            mediaType: "image",
            mediaUrl: toPublicUrl(relPath),
            thumbnailUrl: toPublicUrl(thumbnailRel),
            durationSec: null,
            maxVideoSeconds: MAX_VIDEO_SECONDS,
          });
    
      

    } catch (err) {
      console.error("❌ Upload error:", err);
      const payload = { error: err.message || "Upload failed" };
      if (!IS_PROD) payload.stack = String(err.stack || "");
      return res.status(500).json(payload);
    }
  });

    /* ────────────────────────────────────────────────────────────────────────
     Edit video (metadata and/or new file) + tagging support
     ──────────────────────────────────────────────────────────────────────── */
     router.put(
      "/edit-video/:id",
      authenticateToken,
      upload.single("file"),
      async (req, res) => {
        try {
          const userId = req.user.id;
          const videoId = req.params.id;
  
          // fetch existing row
          const found = await pool.query(
            `SELECT
               v.id, v.user_id, v.spot_name,
               v.hls_master_url, v.poster_url,
               v.video_url, v.image_url,
               v.upload_time,
               v.wave_height, v.weather, v.wind_direction, v.crowd_level,
               v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
               v.sport, v.activity, v.map_ctx,
               COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
               COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
             FROM videos v
             LEFT JOIN user_settings us ON us.user_id = v.user_id
             WHERE v.id = $1 AND v.user_id = $2`,
            [videoId, userId]
          );
          if (found.rowCount === 0) {
            return res
              .status(404)
              .json({ error: "Video not found or unauthorized" });
          }
          const prev = found.rows[0];
  
          // top-level edits (now including tagged fields)
          let {
            spot_name,
            spotName,
            date,
            waveHeight,
            weather,
            windDirection,
            wind,
            crowd,
            caption,
            tags,
            filter_name,
            music_uri,
            overlays,
            surface,
            visibility,
            avalanche,
            tempC,
            temperature,
            newSnow24h_cm,
            new_snow_24h_cm,
            snow24,
            snowfall24h,
            snow48,
            snowfall48h,
            baseDepth,
            snowDepth,
            resort,
            resort_name,
            name,
            tagged_users,
            tagged_user_ids,
          } = req.body;
  
          if (spot_name == null && spotName != null) spot_name = spotName;
  
          // normalize tags
          if (typeof tags === "string") {
            const raw = tags.trim();
            if (raw.startsWith("[") || raw.startsWith("{")) {
              try {
                tags = JSON.parse(raw);
              } catch {
                tags = raw
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
              }
            } else {
              tags = raw
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean);
            }
          }
  
          if (typeof waveHeight === "string" && waveHeight.includes("-")) {
            waveHeight = toFloatOrNull(waveHeight.split("-")[0]);
          } else if (waveHeight !== undefined) {
            waveHeight = toFloatOrNull(waveHeight);
          }
  
          let overlaysArr = Array.isArray(overlays) ? overlays : [];
          if (!Array.isArray(overlaysArr) && typeof overlays === "string") {
            try {
              overlaysArr = JSON.parse(overlays);
            } catch {
              overlaysArr = [];
            }
          }
  
          const currentMeta = safeParseMeta(prev.metadata) || {};
          const tempCNorm =
            tempC != null
              ? toIntOrNull(tempC)
              : temperature != null
              ? toIntOrNull(temperature)
              : null;
          const snow24Norm =
            newSnow24h_cm ?? new_snow_24h_cm ?? snow24 ?? snowfall24h;
          const snow24Int =
            snow24Norm != null ? toIntOrNull(snow24Norm) : null;
          const snow48Norm = snow48 ?? snowfall48h;
          const snow48Int =
            snow48Norm != null ? toIntOrNull(snow48Norm) : null;
          const baseDepthNorm = baseDepth ?? snowDepth;
          const baseDepthInt =
            baseDepthNorm != null ? toIntOrNull(baseDepthNorm) : null;
          const windUnified =
            wind ??
            windDirection ??
            currentMeta.wind ??
            currentMeta.windDirection ??
            null;
  
          // ───────── NEW: parse tagged users from body ─────────
          let taggedIdsArr = [];
          let taggedUsersArr = [];
  
          const hasTaggedIdsField = Object.prototype.hasOwnProperty.call(
            req.body,
            "tagged_user_ids"
          );
          const hasTaggedUsersField = Object.prototype.hasOwnProperty.call(
            req.body,
            "tagged_users"
          );
  
          if (hasTaggedIdsField) {
            let rawIds = tagged_user_ids;
            try {
              if (typeof rawIds === "string") {
                rawIds = JSON.parse(rawIds);
              }
            } catch {
              rawIds = [];
            }
            if (Array.isArray(rawIds)) {
              taggedIdsArr = rawIds
                .map((v) => Number(v))
                .filter(
                  (v) => Number.isInteger(v) && v > 0 && v !== userId
                );
            }
          }
  
          if (hasTaggedUsersField) {
            let rawUsers = tagged_users;
            try {
              if (typeof rawUsers === "string") {
                rawUsers = JSON.parse(rawUsers);
              }
            } catch {
              rawUsers = [];
            }
            if (Array.isArray(rawUsers)) {
              taggedUsersArr = rawUsers
                .map((u) => {
                  if (!u) return null;
                  const idRaw =
                    u.id ?? u.user_id ?? u.owner_id ?? null;
                  const id =
                    idRaw != null && Number.isFinite(+idRaw)
                      ? +idRaw
                      : null;
                  const username =
                    typeof u.username === "string"
                      ? u.username.trim()
                      : "";
                  const nameVal =
                    (u.name ||
                      u.display_name ||
                      u.username ||
                      (id != null ? `user${id}` : "") ||
                      ""
                    ).toString();
  
                  if (!username && id == null) return null;
                  if (id === userId) return null; // don't tag self
  
                  return { id, username, name: nameVal };
                })
                .filter(Boolean);
            }
          }
  
          // If only taggedUsersArr has IDs, derive ids array from it
          if (!taggedIdsArr.length && taggedUsersArr.length) {
            taggedIdsArr = taggedUsersArr
              .map((u) => u.id)
              .filter((v) => Number.isInteger(v) && v > 0 && v !== userId);
          }
  
          // De-duplicate ids
          if (taggedIdsArr.length) {
            taggedIdsArr = Array.from(new Set(taggedIdsArr));
          }
  
          // ───────── Merge base metadata ─────────
          const newMetaBase = {
            ...currentMeta,
            date:
              date || currentMeta.date || new Date().toISOString(),
            description: currentMeta.description || "",
            overlays: overlaysArr.length
              ? overlaysArr
              : currentMeta.overlays || [],
            waveHeight:
              waveHeight ?? currentMeta.waveHeight ?? null,
            weather: weather ?? currentMeta.weather ?? null,
            windDirection:
              windDirection ??
              currentMeta.windDirection ??
              windUnified ??
              null,
            wind: windUnified ?? null,
            crowd:
              crowd ?? currentMeta.crowd ?? prev.crowd_level ?? null,
            spotName:
              (spot_name ?? spotName ?? currentMeta.spotName) ||
              null,
            resort:
              (resort ??
                resort_name ??
                name ??
                currentMeta.resort) || null,
            surface:
              (surface ?? currentMeta.surface) ?? null,
            visibility:
              (visibility ?? currentMeta.visibility) ?? null,
            avalanche:
              (avalanche ?? currentMeta.avalanche) ?? null,
            tempC:
              tempCNorm != null
                ? tempCNorm
                : currentMeta.tempC ?? null,
            newSnow24h_cm:
              snow24Int != null
                ? snow24Int
                : currentMeta.newSnow24h_cm ?? null,
            snow24:
              snow24Int != null
                ? snow24Int
                : currentMeta.snow24 ?? null,
            snow48:
              snow48Int != null
                ? snow48Int
                : currentMeta.snow48 ?? null,
            baseDepth:
              baseDepthInt != null
                ? baseDepthInt
                : currentMeta.baseDepth ?? null,
            snowfall24h:
              snow24Int != null
                ? snow24Int
                : currentMeta.snowfall24h ?? null,
            snowfall48h:
              snow48Int != null
                ? snow48Int
                : currentMeta.snowfall48h ?? null,
            snowDepth:
              baseDepthInt != null
                ? baseDepthInt
                : currentMeta.snowDepth ?? null,
            temperature:
              tempCNorm != null
                ? tempCNorm
                : currentMeta.temperature ?? null,
          };
  
          // Only touch tagging fields if the client actually sent them
          const newMeta = { ...newMetaBase };
          if (hasTaggedIdsField || hasTaggedUsersField) {
            newMeta.tagged_user_ids = taggedIdsArr;
            newMeta.tagged_users = taggedUsersArr;
          }
  
          // optional file replacement
          let video_url = toRelFromUploads(prev.video_url);
          let image_url = toRelFromUploads(prev.image_url);
  
          if (req.file) {
            const rel = path.join("uploads", req.file.filename);
            const isVid = isVideoLikeFile(req.file);
            const oldRel = isVid ? video_url : image_url;
          
            // delete old local (if present)
            if (oldRel && oldRel !== rel) {
              safeUnlink(absUploadsPath(oldRel));
            }
          
            // mirror new file to object storage + delete old object there too
            if (USE_OBJECT_STORAGE) {
              try {
                const newAbs = absUploadsPath(rel);
                const ct =
                  req.file.mimetype ||
                  mime.lookup(newAbs) ||
                  "application/octet-stream";
          
                if (newAbs && fs.existsSync(newAbs)) {
                  await putToObjectStorage({
                    key: path.basename(rel),
                    filePath: newAbs,
                    contentType: ct,
                  });
          
                  if (DO_DELETE_LOCAL_AFTER_MIRROR) safeUnlink(newAbs);
                }
          
                if (oldRel && String(oldRel).startsWith("uploads/")) {
                  await deleteFromObjectStorage(
                    String(oldRel).slice("uploads/".length)
                  );
                }
              } catch (e) {
                console.warn(
                  "[edit-video] object storage mirror/delete failed (non-fatal):",
                  e?.message || e
                );
              }
            }
          
            if (isVid) {
              video_url = rel;
              image_url = null;
            } else {
              image_url = rel;
              video_url = null;
            }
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
              RETURNING
                id, user_id, spot_name,
                hls_master_url, poster_url,
                video_url, image_url,
                upload_time,
                wave_height, weather, wind_direction, crowd_level,
                metadata, caption, tags, filter_name, music_uri,
                sport, activity, map_ctx`,
            [
              spot_name ?? null,
              waveHeight ?? null,
              weather ?? null,
              windDirection ?? null,
              crowd ?? null,
              caption ?? null,
              Array.isArray(tags) ? tags : tags ?? null,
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
          return res.json({ success: true, video: mergeNormalized(row) });
        } catch (e) {
          console.error("❌ PUT /api/edit-video/:id:", e);
          return res
            .status(500)
            .json({ error: "Server error", details: e.message });
        }
      }
    );
  
  /* ────────────────────────────────────────────────────────────────────────
     All media — normalized (paginated)
     ──────────────────────────────────────────────────────────────────────── */
  router.get("/all-media", async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 20, 100));
      const offset = (page - 1) * limit;

      const map = (req.query.map || req.query.map_ctx || "").toString().trim().toLowerCase();
      const sport = (req.query.sport || "").toString().trim().toLowerCase();
      const activity = (req.query.activity || "").toString().trim().toLowerCase();

      const where = [];
      const params = [];

      if (map && map !== "all") {
        if (!VALID_MAPS.has(map)) return res.status(400).json({ error: "invalid map" });
        params.push(map);
        where.push(`v.map_ctx = $${params.length}`);
      }

      if (sport && sport !== "all") {
        if (!VALID_SPORTS_ENUM.has(sport)) return res.status(400).json({ error: "invalid sport" });
        params.push(sport);
        where.push(`v.sport = $${params.length}::sport_t`);
      }

      if (activity) {
        if (!VALID_ACTS.has(activity)) return res.status(400).json({ error: "invalid activity" });
        params.push(activity);
        where.push(`LOWER(v.activity) = $${params.length}`);
      }

      params.push(limit, offset);

      const { rows } = await pool.query(
        `
          SELECT
            v.id, v.user_id, v.spot_name,
            v.hls_master_url, v.poster_url,
            v.video_url, v.image_url,
            v.upload_time,
            v.wave_height, v.weather, v.wind_direction, v.crowd_level,
            v.metadata, v.caption, v.tags, v.filter_name, v.music_uri,
            v.sport, v.activity, v.map_ctx,
            COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
            COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments
          FROM videos v
          LEFT JOIN user_settings us ON us.user_id = v.user_id
          ${where.length ? `WHERE ${where.join(" AND ")}` : ""}

          ORDER BY v.id DESC
          LIMIT $${params.length - 1} OFFSET $${params.length}
        `,
        params
      );
      res.json(rows.map(mergeNormalized));
    } catch (e) {
      console.error("❌ GET /api/all-media:", e);
      res.status(500).json({ error: "Failed to fetch media" });
    }
  });

  return router;
};
