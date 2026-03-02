"use strict";

/**
 * mediaWorker.js (Render Background Worker safe)
 * ------------------------------------------------------------
 * Optimized for:
 *  ✅ Better perceived quality (less “muddy” surf texture)
 *  ✅ Faster startup / faster first-segment loads (especially on iPhone)
 *  ✅ Stable ABR ladder (720p is “good default”, 1080p ramps when bandwidth allows)
 *  ✅ Clean timestamps (fixes ~1.45s offset you measured inside .ts segments)
 *
 * Key fixes vs prior:
 *  - Forces clean PTS starting at 0: -fflags +genpts -avoid_negative_ts make_zero -start_at_zero
 *  - Lowers mux latency: -muxpreload 0 -muxdelay 0
 *  - Uses one consistent GOP/keyframe strategy: -g / -keyint_min / scenecut=0
 *  - Forces exact 1920x1080 on top rung (no more 1922x1080 odd width)
 */

const path = require("path");
const fs = require("fs");
const fsPromises = require("fs/promises");
const os = require("os");
const { Worker } = require("bullmq");
const { spawn } = require("child_process");
const pino = require("pino");
const IORedis = require("ioredis");
const https = require("https");
const http = require("http");
const mime = require("mime-types");

/* Optional Sentry */
let Sentry = null;
try {
  Sentry = require("@sentry/node");
} catch {}

/* Optional AWS SDK v3 (R2) */
let S3Client, PutObjectCommand;
try {
  ({ S3Client, PutObjectCommand } = require("@aws-sdk/client-s3"));
} catch {}

let LibStorageUpload = null;
try {
  ({ Upload: LibStorageUpload } = require("@aws-sdk/lib-storage"));
} catch {}

/* ───────────────── config ───────────────── */
const QUEUE_NAME =
  process.env.MEDIA_QUEUE_NAME || process.env.QUEUE_NAME || "media-jobs";

const REDIS_URL = process.env.REDIS_URL;
if (!REDIS_URL) {
  console.error("[mediaWorker] Missing REDIS_URL");
  process.exit(1);
}
const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

/* Sentry init */
const hasSentry =
  !!process.env.SENTRY_DSN &&
  !/^\s*(YOUR_SENTRY_DSN|CHANGE_ME|placeholder)$/i.test(process.env.SENTRY_DSN);

if (hasSentry && Sentry) {
  try {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || "development",
      tracesSampleRate: 0,
    });
  } catch (e) {
    console.warn("⚠️  Sentry failed:", e.message);
  }
}

/* Logging */
const log = pino({
  name: "mediaWorker",
  level: process.env.LOG_LEVEL || "info",
});

/**
 * IMPORTANT FOR BACKGROUND WORKER:
 * Do NOT default to /mnt/snurfed-uploads, because that disk is NOT shared with the web service.
 * Use an ephemeral scratch directory by default.
 */
const DEFAULT_SCRATCH_ROOT =
  process.env.WORKER_SCRATCH_ROOT ||
  path.join(process.env.TMPDIR || "/tmp", "snurfed-worker");

const UPLOADS_ROOT =
  (process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()) ||
  path.join(DEFAULT_SCRATCH_ROOT, "uploads");

const HLS_ROOT =
  (process.env.HLS_DIR && process.env.HLS_DIR.trim())
    ? process.env.HLS_DIR.trim()
    : path.join(UPLOADS_ROOT, "hls");

/**
 * If set, worker can fetch missing local source files from public object storage
 * Example: https://<bucket>.<account>.r2.dev
 */
const PUBLIC_UPLOAD_BASE = String(process.env.PUBLIC_UPLOAD_BASE || "")
  .trim()
  .replace(/\/+$/, "");

/* R2 config (upload outputs) */
const R2_BUCKET = process.env.R2_BUCKET;
const R2_ENDPOINT = process.env.R2_ENDPOINT;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_REGION = process.env.R2_REGION || "auto";

const HAS_R2 =
  !!S3Client &&
  !!PutObjectCommand &&
  !!R2_BUCKET &&
  !!R2_ENDPOINT &&
  !!R2_ACCESS_KEY_ID &&
  !!R2_SECRET_ACCESS_KEY;

/**
 * Concurrency:
 * - Worker concurrency (jobs in parallel): default 1 for stability
 * - Upload concurrency (files in parallel): default 4
 */
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY || 1);
const UPLOAD_CONCURRENCY = Number(process.env.R2_UPLOAD_CONCURRENCY || 4);

/**
 * Cleanup:
 * - delete generated HLS + poster after successful upload to R2
 * - delete downloaded source after processing (safe on background worker scratch)
 */
const CLEANUP_LOCAL = String(process.env.WORKER_CLEANUP_LOCAL || "1") === "1";
const CLEANUP_SOURCE = String(process.env.WORKER_DELETE_SOURCE || "1") === "1";

/* ───────────────── ffmpeg/ffprobe discovery ───────────────── */
function pickBinary(candidate, ...alts) {
  const all = [candidate, ...alts];
  for (const v of all) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

let FFPROBE = process.env.FFPROBE || null;
let FFMPEG = process.env.FFMPEG || null;

try {
  const svc = require("../services/ffmpeg");
  const svcProbe = pickBinary(
    svc?.ffprobe,
    svc?.ffprobePath,
    svc?.ffprobeBin,
    svc?.probeBin
  );
  const svcFfmpeg = pickBinary(
    svc?.ffmpeg,
    svc?.ffmpegPath,
    svc?.ffmpegBin,
    svc?.encodeBin
  );

  if (!FFPROBE && typeof svcProbe === "string") FFPROBE = svcProbe;
  if (!FFMPEG && typeof svcFfmpeg === "string") FFMPEG = svcFfmpeg;
} catch {
  // optional
}

if (!FFPROBE) FFPROBE = "ffprobe";
if (!FFMPEG) FFMPEG = "ffmpeg";

/* Ensure dirs exist */
try {
  fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
  fs.mkdirSync(HLS_ROOT, { recursive: true });
} catch (e) {
  log.warn({ err: e?.message || e, UPLOADS_ROOT, HLS_ROOT }, "mkdir.failed");
}

/* Create R2 client (if configured) */
let r2 = null;
if (HAS_R2) {
  try {
    r2 = new S3Client({
      region: R2_REGION,
      endpoint: R2_ENDPOINT,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
      forcePathStyle: true,
    });
  } catch (e) {
    log.warn({ err: e?.message || e }, "r2.client.init.failed");
    r2 = null;
  }
}

log.info(
  {
    QUEUE_NAME,
    CONCURRENCY,
    UPLOAD_CONCURRENCY,
    REDIS_URL: REDIS_URL ? "[set]" : null,
    UPLOADS_ROOT,
    HLS_ROOT,
    PUBLIC_UPLOAD_BASE: PUBLIC_UPLOAD_BASE || null,
    HAS_R2: !!r2,
    R2_BUCKET: R2_BUCKET ? "[set]" : null,
    R2_ENDPOINT: R2_ENDPOINT ? "[set]" : null,
    CLEANUP_LOCAL,
    CLEANUP_SOURCE,
    FFMPEG,
    FFPROBE,
  },
  "worker.starting"
);

/* DB pool */
let pool;
try {
  pool = require("../db");
} catch (e) {
  log.warn({ err: e?.message || e }, "DB pool not found at ../db");
}

/* ───────────────── helpers ───────────────── */
function execCmd(cmd, args, opts = {}) {
  // ffmpeg can be *very* chatty; cap captured output to avoid OOM/crashes
  const CAP = Number(process.env.EXEC_LOG_CAP_BYTES || 300_000); // keep last ~300KB
  const capAppend = (cur, chunk) => {
    const next = cur + chunk;
    if (next.length <= CAP) return next;
    return next.slice(next.length - CAP);
  };

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });

    let out = "";
    let err = "";

    child.stdout.on("data", (d) => (out = capAppend(out, String(d))));
    child.stderr.on("data", (d) => (err = capAppend(err, String(d))));

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ out, err });
      else
        reject(
          Object.assign(new Error(`${cmd} exited ${code}: ${err}`), {
            code,
            out,
            err,
          })
        );
    });
  });
}

async function ffprobeJson(inputPath) {
  const { out } = await execCmd(FFPROBE, [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    inputPath,
  ]);
  return JSON.parse(out);
}

function parseFps(stream) {
  const pick = (v) => {
    if (!v) return 0;
    const s = String(v);
    if (s.includes("/")) {
      const [a, b] = s.split("/").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
      return 0;
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };

  const fps = pick(stream?.avg_frame_rate) || pick(stream?.r_frame_rate) || 0;
  if (!fps || fps < 10) return 30;
  if (fps > 120) return 60;
  return fps;
}

function gopForSegmentSeconds(fps, segSeconds) {
  const g = Math.round(fps * segSeconds);
  // keep sane minimum to avoid too-frequent IDRs on odd fps
  return Math.max(48, g);
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function makeHlsDir(videoId) {
  return path.join(HLS_ROOT, String(videoId));
}

/**
 * Convert absolute path under UPLOADS_ROOT into a DB-friendly "uploads/..." string.
 * Example: /tmp/.../uploads/hls/123/master.m3u8 -> uploads/hls/123/master.m3u8
 */
function relUploadsPath(abs) {
  const rel = path.relative(UPLOADS_ROOT, abs).replace(/\\/g, "/");
  return `uploads/${rel}`;
}

/* ───────────────── download helper (PUBLIC_UPLOAD_BASE fallback) ───────────────── */
function downloadToFile(url, destAbs) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(destAbs));
    const tmp = `${destAbs}.dl-${Date.now()}`;
    const out = fs.createWriteStream(tmp);

    const client = /^https:/i.test(url) ? https : http;

    const req = client.get(url, (res) => {
      // follow redirects
      if (
        res.statusCode &&
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location
      ) {
        out.close();
        fs.unlink(tmp, () => {});
        return resolve(downloadToFile(res.headers.location, destAbs));
      }

      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        out.close();
        fs.unlink(tmp, () => {});
        return reject(new Error(`download failed ${res.statusCode}: ${url}`));
      }

      res.pipe(out);
      out.on("finish", async () => {
        try {
          out.close();
          await fsPromises.rename(tmp, destAbs);
          resolve(destAbs);
        } catch (e) {
          try {
            fs.unlinkSync(tmp);
          } catch {}
          reject(e);
        }
      });
    });

    req.setTimeout(10 * 60 * 1000, () => {
      req.destroy(new Error("download timeout"));
    });

    req.on("error", (err) => {
      out.close();
      fs.unlink(tmp, () => {});
      reject(err);
    });
  });
}

/**
 * Accept:
 *  - "uploads/xxx.mov"
 *  - "/uploads/xxx.mov"
 *  - "http(s)://.../uploads/xxx.mov"
 * Return absolute local path under UPLOADS_ROOT (scratch for background worker)
 */
function localPathFromVideoUrl(urlOrPath) {
  if (!urlOrPath) return null;

  let rel = String(urlOrPath).trim();

  if (/^https?:\/\//i.test(rel)) {
    try {
      const u = new URL(rel);
      if (!/^\/?uploads\//i.test(u.pathname)) return null;
      rel = u.pathname.replace(/^\/+/, "");
    } catch {
      return null;
    }
  } else {
    rel = rel.replace(/^\/+/, "");
  }

  if (!/^uploads\//i.test(rel)) return null;

  const key = rel.replace(/^uploads\//i, "");
  return path.join(UPLOADS_ROOT, key);
}

/**
 * If source is missing locally but PUBLIC_UPLOAD_BASE is set,
 * download it into worker scratch so ffmpeg can process it.
 */
async function ensureLocalSource(absPath) {
  if (!absPath) throw new Error("Missing absPath");
  if (fs.existsSync(absPath)) return absPath;

  if (!PUBLIC_UPLOAD_BASE) {
    throw new Error(
      `Source file missing locally and PUBLIC_UPLOAD_BASE not set: ${absPath}`
    );
  }

  const rel = path.relative(UPLOADS_ROOT, absPath).replace(/\\/g, "/");
  const url = `${PUBLIC_UPLOAD_BASE}/${rel}`;

  log.warn({ absPath, url }, "source.missing_locally_downloading");
  await downloadToFile(url, absPath);

  if (!fs.existsSync(absPath)) {
    throw new Error(`Download completed but file still missing: ${absPath}`);
  }
  return absPath;
}

async function getOriginalPath(videoId) {
  if (!pool) throw new Error("DB pool not available");

  const { rows } = await pool.query(
    `SELECT id, video_url, image_url
       FROM videos
      WHERE id = $1`,
    [videoId]
  );

  const raw = rows[0]?.video_url || rows[0]?.image_url;
  const abs = localPathFromVideoUrl(raw);

  if (!abs) throw new Error(`Unusable uploads path for ${videoId}: ${raw}`);

  await ensureLocalSource(abs);
  return abs;
}

async function writeOutputsToVideos(videoId, masterAbs, posterAbs) {
  if (!pool) return;

  const relMaster = relUploadsPath(masterAbs);
  const relPoster = posterAbs ? relUploadsPath(posterAbs) : null;

  await pool.query(
    `UPDATE videos
        SET hls_master_url = $2,
            poster_url     = COALESCE($3, poster_url)
      WHERE id = $1`,
    [videoId, relMaster, relPoster]
  );
}

/* ───────────────── R2 upload helpers ───────────────── */
function guessContentType(filePath) {
  const t = mime.lookup(filePath);
  return t || "application/octet-stream";
}

async function uploadFileToR2(key, filePath) {
  if (!r2) throw new Error("R2 client not configured (missing R2_* env vars or aws-sdk)");
  const Body = fs.createReadStream(filePath);
  const ContentType = guessContentType(filePath);

  const CacheControl = "public, max-age=31536000, immutable";

  const size = (await fsPromises.stat(filePath)).size;
  const useMultipart = !!LibStorageUpload && size >= 16 * 1024 * 1024;

  if (useMultipart) {
    const up = new LibStorageUpload({
      client: r2,
      params: {
        Bucket: R2_BUCKET,
        Key: key,
        Body,
        ContentType,
        CacheControl,
      },
      queueSize: Math.max(1, Number(process.env.R2_MULTIPART_QUEUE_SIZE || 4)),
      partSize: Math.max(
        5 * 1024 * 1024,
        Number(process.env.R2_MULTIPART_PART_SIZE || 16 * 1024 * 1024)
      ),
      leavePartsOnError: false,
    });
    await up.done();
    return;
  }

  await r2.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      Body,
      ContentType,
      CacheControl,
    })
  );
}

async function listFilesRecursive(dirAbs) {
  const out = [];
  async function walk(cur) {
    const ents = await fsPromises.readdir(cur, { withFileTypes: true });
    for (const e of ents) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push(p);
    }
  }
  await walk(dirAbs);
  return out;
}

async function runWithLimit(items, limit, fn) {
  const results = [];
  let i = 0;
  const workers = new Array(Math.max(1, limit)).fill(0).map(async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

async function uploadDirToR2(dirAbs) {
  const files = await listFilesRecursive(dirAbs);
  await runWithLimit(files, UPLOAD_CONCURRENCY, async (abs) => {
    const rel = path.relative(UPLOADS_ROOT, abs).replace(/\\/g, "/");
    await uploadFileToR2(rel, abs);
  });
}

/* ───────────────── core transcode helpers ───────────────── */
/**
 * HLS ladder tuned for: fast start + good quality + stable ABR.
 *
 * Defaults can be overridden via env vars:
 *  HLS_SEG_SECONDS, HLS_CRF_*, HLS_PRESET, HLS_*_BPS, HLS_*_MAX, HLS_*_BUF
 */
async function transcodeHLS(srcPath, outDir, opts = {}) {
  ensureDir(outDir);

  const hasAudio = !!opts.hasAudio;
  const segSeconds = Number(opts.segSeconds || process.env.HLS_SEG_SECONDS || 4);
  const gop = Number(opts.gop || process.env.HLS_GOP || 120);

  // Quality control: CRF (lower = better quality)
  const CRF_360 = Number(process.env.HLS_CRF_360 || 22);
  const CRF_540 = Number(process.env.HLS_CRF_540 || 21);
  const CRF_720 = Number(process.env.HLS_CRF_720 || 20);
  const CRF_1080 = Number(process.env.HLS_CRF_1080 || 19);

  // Balanced ladder (bitrate caps) — optimized for faster initial loads
  const B360 = String(process.env.HLS_360_BPS || "900k");
  const M360 = String(process.env.HLS_360_MAX || "1200k");
  const U360 = String(process.env.HLS_360_BUF || "1800k");

  const B540 = String(process.env.HLS_540_BPS || "1800k");
  const M540 = String(process.env.HLS_540_MAX || "2400k");
  const U540 = String(process.env.HLS_540_BUF || "3600k");

  const B720 = String(process.env.HLS_720_BPS || "3200k");
  const M720 = String(process.env.HLS_720_MAX || "4200k");
  const U720 = String(process.env.HLS_720_BUF || "6400k");

  const B1080 = String(process.env.HLS_1080_BPS || "6000k");
  const M1080 = String(process.env.HLS_1080_MAX || "7800k");
  const U1080 = String(process.env.HLS_1080_BUF || "12000k");

  const preset = String(process.env.HLS_PRESET || "veryfast"); // good CPU balance on Render

  const segPattern = path.join(outDir, "v%v_%05d.ts");
  const outPattern = path.join(outDir, "v%v.m3u8");

  // IMPORTANT: Force top rung to EXACT 1920x1080 (no odd 1922 widths)
  // We use scale with force_original_aspect_ratio + pad to box.
  const filter =
    "[0:v]split=4[v360][v540][v720][v1080];" +
    // 360/540/720 keep aspect ratio and ensure even dims
    "[v360]scale=w=-2:h=360:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v360o];" +
    "[v540]scale=w=-2:h=540:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v540o];" +
    "[v720]scale=w=-2:h=720:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v720o];" +
    // 1080 box: fit inside 1920x1080 then pad to exact size
    "[v1080]scale=w=1920:h=1080:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=yuv420p," +
    "pad=1920:1080:(ow-iw)/2:(oh-ih)/2[v1080o]";

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "warning",
    "-nostats",

    // ✅ Timestamp normalization (fixes your ~1.45s offset inside TS)
    "-fflags",
    "+genpts",
    "-avoid_negative_ts",
    "make_zero",
    "-start_at_zero",
    "-muxpreload",
    "0",
    "-muxdelay",
    "0",

    "-i",
    srcPath,

    // Keep ffmpeg from doing CFR/VFR weirdness while we control GOP
    "-vsync",
    "0",

    "-filter_complex",
    filter,

    // Encode tuning
    "-preset",
    preset,

    // ✅ Clean, consistent keyframe/GOP strategy
    "-sc_threshold",
    "0",
    "-g",
    String(gop),
    "-keyint_min",
    String(gop),
    "-x264-params",
    "scenecut=0:open-gop=0",

    // Optional: easier decode on mobile
    "-tune",
    "fastdecode",

    // Maps (video + optional audio per rung)
    "-map",
    "[v360o]",
  ];

  if (hasAudio) args.push("-map", "0:a:0");
  args.push("-map", "[v540o]");
  if (hasAudio) args.push("-map", "0:a:0");
  args.push("-map", "[v720o]");
  if (hasAudio) args.push("-map", "0:a:0");
  args.push("-map", "[v1080o]");
  if (hasAudio) args.push("-map", "0:a:0");

  // Video encoders per rung (CRF + VBV caps)
  args.push(
    // 360p
    "-c:v:0",
    "libx264",
    "-profile:v:0",
    "baseline",
    "-level:v:0",
    "3.1",
    "-pix_fmt:v:0",
    "yuv420p",
    "-crf:v:0",
    String(CRF_360),
    "-b:v:0",
    B360,
    "-maxrate:v:0",
    M360,
    "-bufsize:v:0",
    U360,

    // 540p
    "-c:v:1",
    "libx264",
    "-profile:v:1",
    "main",
    "-level:v:1",
    "4.0",
    "-pix_fmt:v:1",
    "yuv420p",
    "-crf:v:1",
    String(CRF_540),
    "-b:v:1",
    B540,
    "-maxrate:v:1",
    M540,
    "-bufsize:v:1",
    U540,

    // 720p
    "-c:v:2",
    "libx264",
    "-profile:v:2",
    "high",
    "-level:v:2",
    "4.1",
    "-pix_fmt:v:2",
    "yuv420p",
    "-crf:v:2",
    String(CRF_720),
    "-b:v:2",
    B720,
    "-maxrate:v:2",
    M720,
    "-bufsize:v:2",
    U720,

    // 1080p
    "-c:v:3",
    "libx264",
    "-profile:v:3",
    "high",
    "-level:v:3",
    "4.2",
    "-pix_fmt:v:3",
    "yuv420p",
    "-crf:v:3",
    String(CRF_1080),
    "-b:v:3",
    B1080,
    "-maxrate:v:3",
    M1080,
    "-bufsize:v:3",
    U1080
  );

  if (hasAudio) {
    args.push(
      "-c:a",
      "aac",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-b:a:0",
      "96k",
      "-b:a:1",
      "96k",
      "-b:a:2",
      "128k",
      "-b:a:3",
      "160k"
    );
  }

  // HLS packaging
  args.push(
    "-f",
    "hls",
    "-hls_time",
    String(segSeconds),
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "mpegts",
    "-hls_flags",
    "independent_segments",
    "-hls_segment_filename",
    segPattern,
    "-master_pl_name",
    "master.m3u8",
    "-var_stream_map",
    hasAudio
      ? "v:0,a:0 v:1,a:1 v:2,a:2 v:3,a:3"
      : "v:0 v:1 v:2 v:3",
    outPattern
  );

  await execCmd(FFMPEG, args);
  return { master: path.join(outDir, "master.m3u8"), variant: "v0.m3u8" };
}

async function generatePoster(srcPath, videoId, atSeconds = 1) {
  const posterAbs = path.join(UPLOADS_ROOT, `v${videoId}-poster.jpg`);
  ensureDir(path.dirname(posterAbs));

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "warning",
    "-nostats",
    "-ss",
    String(atSeconds),
    "-i",
    srcPath,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    "-vf",
    "scale='min(1080,iw)':-2:flags=lanczos,format=yuv420p",
    posterAbs,
  ];

  await execCmd(FFMPEG, args);
  return posterAbs;
}

/* ───────────────── cleanup helpers ───────────────── */
async function rmSafe(p) {
  try {
    await fsPromises.rm(p, { recursive: true, force: true });
  } catch {}
}

/* ───────────────── core job ───────────────── */
async function processVideo(job) {
  const videoId = job.data?.mediaId;
  if (!Number.isFinite(Number(videoId))) throw new Error("Invalid mediaId for job");

  log.info({ videoId, jobId: job.id }, "process.start");

  try {
    if (hasSentry && Sentry) {
      Sentry.addBreadcrumb({
        category: "media",
        message: `process video ${videoId}`,
        level: "info",
      });
    }
  } catch {}

  // 1) locate / fetch source into scratch if needed
  const srcPath = await getOriginalPath(videoId);

  // 2) probe (fps/duration/audio)
  const probe = await ffprobeJson(srcPath);
  const vs = (probe.streams || []).find((s) => s.codec_type === "video") || {};
  const durationSec = Number.parseFloat(probe?.format?.duration || vs.duration) || 0;
  const hasAudio = (probe.streams || []).some((s) => s.codec_type === "audio");

  const fps = parseFps(vs);
  const segSeconds = Number(process.env.HLS_SEG_SECONDS || 4);
  const gop = gopForSegmentSeconds(fps, segSeconds);

  // 3) HLS (ladder)
  const hlsDir = makeHlsDir(videoId);
  const { master } = await transcodeHLS(srcPath, hlsDir, { hasAudio, segSeconds, gop });

  // 4) poster at ~1/3 duration
  const pickT =
    durationSec && Number.isFinite(durationSec)
      ? Math.max(1, Math.floor(durationSec / 3))
      : 1;

  let posterAbs = null;
  try {
    posterAbs = await generatePoster(srcPath, videoId, pickT);
  } catch (e) {
    log.warn({ videoId, err: e?.message || e }, "poster.failed");
  }

  // 5) Upload outputs to R2
  if (!r2) {
    log.warn(
      {
        HAS_R2,
        R2_BUCKET: !!R2_BUCKET,
        R2_ENDPOINT: !!R2_ENDPOINT,
        R2_ACCESS_KEY_ID: !!R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: !!R2_SECRET_ACCESS_KEY,
      },
      "r2.not_configured_outputs_will_only_exist_locally"
    );
  } else {
    log.info({ videoId, hlsDir }, "r2.upload.hls.start");
    await uploadDirToR2(hlsDir);
    log.info({ videoId }, "r2.upload.hls.ok");

    if (posterAbs && fs.existsSync(posterAbs)) {
      const posterKey = path.relative(UPLOADS_ROOT, posterAbs).replace(/\\/g, "/");
      log.info({ videoId, posterKey }, "r2.upload.poster.start");
      await uploadFileToR2(posterKey, posterAbs);
      log.info({ videoId, posterKey }, "r2.upload.poster.ok");
    }
  }

  // 6) write DB paths
  await writeOutputsToVideos(videoId, master, posterAbs);

  // 7) cleanup scratch
  if (CLEANUP_LOCAL) {
    await rmSafe(hlsDir);
    if (posterAbs) await rmSafe(posterAbs);

    if (CLEANUP_SOURCE) {
      const norm = path.resolve(srcPath);
      const root = path.resolve(UPLOADS_ROOT);
      if (norm.startsWith(root + path.sep)) {
        await rmSafe(srcPath);
      }
    }
  }

  log.info({ videoId, durationSec, srcPath, hasAudio, fps, segSeconds, gop }, "process.ok");
  return { durationSec };
}

/* ───────────────── worker ───────────────── */
const BULL_LOCK_MS = Number(process.env.BULLMQ_LOCK_DURATION_MS || 15 * 60_000);

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    if (job.name === "test") {
      log.info({ jobId: job.id, name: job.name, data: job.data }, "test.job");
      return { ok: true, kind: "test", at: Date.now() };
    }

    try {
      return await processVideo(job);
    } catch (err) {
      try {
        if (hasSentry && Sentry) {
          Sentry.captureException(err, {
            tags: { worker: "media", job: job.name || "upload" },
            extra: { mediaId: job.data?.mediaId, jobId: job.id },
          });
        }
      } catch {}
      log.error(
        { err: err?.message || err, mediaId: job.data?.mediaId, jobId: job.id },
        "job.failed"
      );
      throw err;
    }
  },
  {
    connection,
    concurrency: CONCURRENCY,
    lockDuration: BULL_LOCK_MS,
    maxStalledCount: Number(process.env.BULLMQ_MAX_STALLED_COUNT || 2),
    stalledInterval: Number(process.env.BULLMQ_STALLED_INTERVAL_MS || 30_000),
  }
);

worker.on("active", (job) => log.info({ jobId: job.id, name: job.name }, "job.active"));
worker.on("completed", (job, result) =>
  log.info({ jobId: job.id, name: job.name, result }, "job.completed")
);
worker.on("failed", (job, err) =>
  log.warn({ jobId: job?.id, name: job?.name, err: err?.message || err }, "job.failed")
);

/* Hardening */
process.on("unhandledRejection", (err) => {
  log.error({ err: err?.message || err }, "unhandledRejection");
  try {
    if (hasSentry && Sentry) Sentry.captureException(err);
  } catch {}
});

process.on("uncaughtException", (err) => {
  log.error({ err: err?.message || err }, "uncaughtException");
  try {
    if (hasSentry && Sentry) Sentry.captureException(err);
  } catch {}
});

/* Graceful shutdown */
async function shutdown() {
  log.info("Shutting down media worker...");
  try {
    await worker.close();
  } catch {}
  try {
    await connection.quit();
  } catch {}
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
