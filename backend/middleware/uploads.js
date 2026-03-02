// backend/middleware/uploads.js
"use strict";

const path = require("path");
const fs = require("fs");
const fsPromises = require("fs/promises");
const multer = require("multer");
const sharp = require("sharp");
const mime = require("mime-types");
const { ffmpeg } = require("../services/ffmpeg");

/* ────────────────────────────────────────────────────────────────────────────
   Dirs
   ──────────────────────────────────────────────────────────────────────────── */

const rootDir = path.join(__dirname, "..");

// Prefer persistent disk (UPLOADS_ROOT) if set, otherwise fall back to ./uploads
const uploadsRoot =
  process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()
    ? process.env.UPLOADS_ROOT.trim()
    : path.join(rootDir, "uploads");

/**
 * When moving to R2/S3, you typically want Multer to write to a TEMP dir first,
 * then your route uploads the temp file to R2 and deletes it.
 *
 * Turn on temp-first writes by setting ONE of:
 *   - STORAGE_MODE=r2
 *   - UPLOADS_USE_TMP=1
 *
 * Temp root is controlled by:
 *   - UPLOADS_TMP_ROOT=/tmp/snurfed-upload-tmp   (recommended on Render)
 */
const STORAGE_MODE = String(process.env.STORAGE_MODE || "local")
  .trim()
  .toLowerCase();

const USE_TMP_WRITES =
  STORAGE_MODE === "r2" ||
  String(process.env.UPLOADS_USE_TMP || "0") === "1";

const uploadsTmpRoot =
  (process.env.UPLOADS_TMP_ROOT && process.env.UPLOADS_TMP_ROOT.trim()) ||
  path.join("/tmp", "snurfed-upload-tmp");

// Where Multer WRITES files (either persistent uploadsRoot or temp)
const uploadsWriteRoot = USE_TMP_WRITES ? uploadsTmpRoot : uploadsRoot;

// Persistent dirs (served by server.js)
const HLS_DIR = path.join(uploadsRoot, "hls");
const CHAT_DIR = path.join(uploadsRoot, "chat");
// ✅ IMPORTANT: align with server.js + routes/profile.js (they serve/use /profile)
const PROFILE_DIR = path.join(uploadsRoot, "profile");

// Write dirs (Multer destinations)
const HLS_WRITE_DIR = path.join(uploadsWriteRoot, "hls");
const CHAT_WRITE_DIR = path.join(uploadsWriteRoot, "chat");
const PROFILE_WRITE_DIR = path.join(uploadsWriteRoot, "profile");

// Ensure dirs exist
function ensureDirSync(dir) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    console.warn("[uploads] mkdir failed:", dir, e?.message || e);
  }
}

// Always ensure persistent dirs exist (safe even if unused in R2 mode)
[uploadsRoot, HLS_DIR, CHAT_DIR, PROFILE_DIR].forEach(ensureDirSync);

// Ensure write dirs exist (temp or persistent depending on mode)
[uploadsWriteRoot, HLS_WRITE_DIR, CHAT_WRITE_DIR, PROFILE_WRITE_DIR].forEach(
  ensureDirSync
);

/* ────────────────────────────────────────────────────────────────────────────
   Limits / Config
   ──────────────────────────────────────────────────────────────────────────── */

const MAX_TRIM_MB = parseInt(process.env.MAX_TRIM_MB || "300", 10); // max size we attempt to trim in-request
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB || "300", 10); // overall per-file upload cap

/* ────────────────────────────────────────────────────────────────────────────
   Helpers
   ──────────────────────────────────────────────────────────────────────────── */

const EXT_FROM_MIME = {
  // images
  "image/jpeg": ".jpg",
  "image/pjpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  // video
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  // HLS
  "application/x-mpegURL": ".m3u8",
  "application/vnd.apple.mpegurl": ".m3u8",
};

function safeBaseName(name) {
  const base = path.basename(name, path.extname(name)) || "upload";
  return base.replace(/[^\w.\-]+/g, "_");
}

function isHeicLike(file) {
  const oname = (file.originalname || "").toLowerCase();
  const mt = (file.mimetype || "").toLowerCase();
  return (
    oname.endsWith(".heic") ||
    oname.endsWith(".heif") ||
    mt === "image/heic" ||
    mt === "image/heif"
  );
}

function normalizeJpegExt(p) {
  return p.replace(/\.jpeg$/i, ".jpg");
}

async function convertHeicToJpg(absPath) {
  const outPath = normalizeJpegExt(absPath.replace(/\.(heic|heif)$/i, ".jpg"));
  await sharp(absPath, { failOn: "none" })
    .rotate()
    .jpeg({ quality: 90 })
    .toFile(outPath);
  try {
    fs.unlinkSync(absPath);
  } catch {}
  return outPath;
}

/** For images saved by multer: convert HEIC/HEIF → JPG, normalize .jpeg → .jpg */
async function postProcessImageFile(file) {
  if (!file || !file.path) return file;
  const lower = file.path.toLowerCase();
  let newPath = file.path;

  // Convert HEIC/HEIF to JPG
  if (/\.(heic|heif)$/i.test(lower)) {
    newPath = await convertHeicToJpg(file.path);
    file.mimetype = "image/jpeg";
    file.filename = path.basename(newPath);
    file.path = newPath;
  }

  // Normalize .jpeg → .jpg (no re-encode, just rename)
  if (/\.jpeg$/i.test(lower)) {
    const normalized = normalizeJpegExt(file.path);
    if (normalized !== file.path) {
      fs.renameSync(file.path, normalized);
      file.filename = path.basename(normalized);
      file.path = normalized;
      file.mimetype = "image/jpeg";
    }
  }

  // If the mimetype is generic or missing, infer from extension
  if (!file.mimetype || file.mimetype === "application/octet-stream") {
    file.mimetype =
      mime.lookup(file.filename) || file.mimetype || "application/octet-stream";
  }

  return file;
}

/** Run post-processing for all files in req.files (images only) */
async function postProcessFiles(files) {
  try {
    const tasks = [];
    for (const f of files || []) {
      const mt = (f.mimetype || "").toLowerCase();
      const looksImage =
        mt.startsWith("image/") ||
        /\.(png|jpg|jpeg|gif|webp|heic|heif)$/i.test(
          f.filename || f.originalname || ""
        );
      if (looksImage) tasks.push(postProcessImageFile(f));
    }
    await Promise.all(tasks);
  } catch (e) {
    console.error("[upload] postProcessFiles error:", e);
    throw e;
  }
}

/**
 * Optional helper: best-effort cleanup of temp files.
 * (Routes that upload to R2 should call this after success/failure.)
 */
async function safeUnlink(absPath) {
  if (!absPath) return;
  try {
    await fsPromises.unlink(absPath);
  } catch (_) {}
}

/* ────────────────────────────────────────────────────────────────────────────
   General uploads (images/videos/HLS)
   ──────────────────────────────────────────────────────────────────────────── */

const generalStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsWriteRoot),
  filename: (_req, file, cb) => {
    const rawBase = safeBaseName(file.originalname);
    let ext =
      EXT_FROM_MIME[file.mimetype] ||
      path.extname(file.originalname).toLowerCase();
    if (ext === ".jpeg") ext = ".jpg";
    cb(null, `${Date.now()}-${rawBase}${ext || ""}`);
  },
});

const generalFilter = (_req, file, cb) => {
  const mt = String(file.mimetype || "").toLowerCase();
  const n = String(file.originalname || "").toLowerCase();

  const isHlsMime =
    mt === "application/x-mpegurl" || mt === "application/vnd.apple.mpegurl";

  // filename-based fallbacks (important for iOS octet-stream)
  const looksVideo = /\.(mov|mp4|m4v|webm|avi|mkv)$/i.test(n);
  const looksImage = /\.(png|jpe?g|gif|webp|avif|heic|heif)$/i.test(n);
  const looksHlsExt = /\.(m3u8|ts|m4s|mp3|aac)$/i.test(n);

  const ok =
    mt.startsWith("video/") ||
    mt.startsWith("image/") ||
    isHlsMime ||
    // allow octet-stream when filename clearly indicates what it is
    (mt === "application/octet-stream" &&
      (looksVideo || looksImage || looksHlsExt));

  // Keep behavior: silently skip disallowed files
  if (ok) cb(null, true);
  else cb(null, false);
};

const generalMulter = multer({
  storage: generalStorage,
  fileFilter: generalFilter,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 }, // configurable cap (default 300 MB)
});

/** Wrap generalMulter to add post-processing but keep the same API shape */
const upload = {
  any: () => (req, res, next) => {
    generalMulter.any()(req, res, async (err) => {
      if (err) return next(err);
      try {
        await postProcessFiles(req.files);
        next();
      } catch (e) {
        next(e);
      }
    });
  },
  single: (field) => (req, res, next) => {
    generalMulter.single(field)(req, res, async (err) => {
      if (err) return next(err);
      try {
        if (req.file) await postProcessFiles([req.file]);
        next();
      } catch (e) {
        next(e);
      }
    });
  },
  array: (field, maxCount) => (req, res, next) => {
    generalMulter.array(field, maxCount)(req, res, async (err) => {
      if (err) return next(err);
      try {
        await postProcessFiles(req.files);
        next();
      } catch (e) {
        next(e);
      }
    });
  },
};

/* ────────────────────────────────────────────────────────────────────────────
   Profile pictures (JPG/PNG/HEIC supported → stored as JPG)
   ──────────────────────────────────────────────────────────────────────────── */

const profilePicStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, PROFILE_WRITE_DIR),
  filename: (_req, file, cb) => {
    let ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".jpeg") ext = ".jpg";
    if (!ext) {
      const guessed = mime.extension(file.mimetype);
      ext = guessed ? `.${guessed}` : ".jpg";
    }
    cb(null, `profile-${Date.now()}${ext}`);
  },
});

const profilePicFilter = (_req, file, cb) => {
  const mt = (file.mimetype || "").toLowerCase();
  const ok =
    mt === "image/jpeg" ||
    mt === "image/png" ||
    mt === "image/heic" ||
    mt === "image/heif";
  cb(
    ok ? null : new Error("Invalid file type. Only JPG, PNG, or HEIC allowed."),
    ok
  );
};

const profilePicMulter = multer({
  storage: profilePicStorage,
  fileFilter: profilePicFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

const uploadProfilePic = {
  single: (field) => (req, res, next) => {
    profilePicMulter.single(field)(req, res, async (err) => {
      if (err) return next(err);
      try {
        if (req.file) {
          // Convert HEIC/HEIF to JPG; also normalize .jpeg→.jpg
          if (
            isHeicLike(req.file) ||
            /\.jpe?g$/i.test(req.file.filename) ||
            /\.(heic|heif)$/i.test(req.file.filename)
          ) {
            await postProcessImageFile(req.file);

            // Ensure final jpg for profile pics
            if (!/\.jpg$/i.test(req.file.filename)) {
              const desired = req.file.path.replace(/\.[^.]+$/i, ".jpg");
              await sharp(req.file.path).jpeg({ quality: 90 }).toFile(desired);
              try {
                fs.unlinkSync(req.file.path);
              } catch {}
              req.file.path = desired;
              req.file.filename = path.basename(desired);
              req.file.mimetype = "image/jpeg";
            }
          }
        }
        next();
      } catch (e) {
        next(e);
      }
    });
  },
};

/* ────────────────────────────────────────────────────────────────────────────
   Chat media (images/audio/video, 50MB) — HEIC/HEIF → JPG
   ──────────────────────────────────────────────────────────────────────────── */

const chatStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, CHAT_WRITE_DIR),
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}-${safeBaseName(
      file.originalname
    )}${path.extname(file.originalname).toLowerCase()}`;
    cb(null, normalizeJpegExt(safe));
  },
});

const chatFilter = (_req, file, cb) => {
  const mt = (file.mimetype || "").toLowerCase();

  const ok =
    mt.startsWith("image/") ||
    mt.startsWith("audio/") ||
    mt.startsWith("video/") ||
    (mt === "application/octet-stream" &&
      /\.(mov|mp4|m4v|webm|jpg|jpeg|png|gif|webp|heic|heif|aac|m4a|mp3|wav)$/i.test(
        file.originalname || ""
      ));

  cb(
    ok ? null : new Error("Only image/audio/video files are allowed in chat."),
    ok
  );
};

const chatMulter = multer({
  storage: chatStorage,
  fileFilter: chatFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
});

const uploadChat = {
  single: (field) => (req, res, next) => {
    chatMulter.single(field)(req, res, async (err) => {
      if (err) return next(err);
      try {
        if (req.file && isHeicLike(req.file)) {
          await postProcessImageFile(req.file); // converts to JPG and renames
        }
        next();
      } catch (e) {
        next(e);
      }
    });
  },
  any: () => (req, res, next) => {
    chatMulter.any()(req, res, async (err) => {
      if (err) return next(err);
      try {
        await postProcessFiles(req.files);
        next();
      } catch (e) {
        next(e);
      }
    });
  },
};

/* ────────────────────────────────────────────────────────────────────────────
   Video trim + transcode helper (server-side)
   ──────────────────────────────────────────────────────────────────────────── */

function isVideoFile(file) {
  const mt = (file?.mimetype || "").toLowerCase();
  return mt.startsWith("video/");
}

async function trimAndTranscode1080p(inputPath, outputPath, startSec, endSec) {
  let ss = Number(startSec);
  let ee = Number(endSec);

  if (!Number.isFinite(ss) || ss < 0) ss = 0;
  if (!Number.isFinite(ee) || ee <= ss) {
    ee = null;
  }

  const args = [];

  if (ss > 0) {
    args.push("-ss", ss.toString());
  }

  args.push("-i", inputPath);

  if (ee != null) {
    const dur = Math.max(0.1, ee - ss);
    args.push("-t", dur.toString());
  }

  args.push(
    "-vf",
    "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-profile:v",
    "high",
    "-level:v",
    "4.1",
    "-crf",
    "22",
    "-maxrate",
    "5M",
    "-bufsize",
    "10M",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    "-y",
    outputPath
  );

  await ffmpeg(args, { label: "[trimAndTranscode1080p]" });
}

async function maybeTrimUploadedVideo(file, meta = {}) {
  try {
    if (!file || !file.path || !isVideoFile(file)) {
      return { file, trimMeta: null };
    }

    try {
      const st = await fsPromises.stat(file.path);
      const sizeMB = st.size / (1024 * 1024);
      if (sizeMB > MAX_TRIM_MB) {
        console.warn(
          "[maybeTrimUploadedVideo] skipping trim+transcode; file too large",
          {
            path: file.path,
            sizeMB: sizeMB.toFixed(1),
            MAX_TRIM_MB,
          }
        );
        return { file, trimMeta: null };
      }
    } catch (e) {
      console.warn(
        "[maybeTrimUploadedVideo] failed to stat file, skipping trim:",
        e?.message || e
      );
      return { file, trimMeta: null };
    }

    const startRaw =
      meta.trimStartSec ??
      meta.trim_start_s ??
      meta.startSec ??
      meta.start_sec ??
      meta.start;
    const endRaw =
      meta.trimEndSec ??
      meta.trim_end_s ??
      meta.endSec ??
      meta.end_sec ??
      meta.end;

    let startSec = Number(startRaw);
    let endSec = Number(endRaw);

    const hasStart = Number.isFinite(startSec) && startSec >= 0;
    const hasEnd = Number.isFinite(endSec) && endSec > 0;

    if (!hasStart && !hasEnd) {
      return { file, trimMeta: null };
    }

    if (!hasStart) startSec = 0;
    if (hasEnd && endSec <= startSec) {
      endSec = null;
    }

    const srcPath = file.path;
    const ext = path.extname(srcPath) || ".mp4";
    const base = path.basename(srcPath, ext);
    const outPath = path.join(
      path.dirname(srcPath),
      `${base}-trim1080p${ext || ".mp4"}`
    );

    console.log("[maybeTrimUploadedVideo] trim+transcode", {
      input: srcPath,
      output: outPath,
      startSec,
      endSec,
    });

    await trimAndTranscode1080p(srcPath, outPath, startSec, endSec);

    try {
      await fsPromises.unlink(srcPath).catch(() => {});
    } catch (_) {}

    file.path = outPath;
    file.filename = path.basename(outPath);
    try {
      const st2 = await fsPromises.stat(outPath);
      file.size = st2.size;
    } catch (_) {}

    const trimMeta = {};
    if (hasStart) trimMeta.startSec = startSec;
    if (hasEnd) {
      trimMeta.endSec = endSec;
      trimMeta.clip_seconds = endSec - (startSec || 0);
    }

    return { file, trimMeta };
  } catch (err) {
    console.error("[maybeTrimUploadedVideo] failed – keeping original:", err);
    return { file, trimMeta: null };
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Exports
   ──────────────────────────────────────────────────────────────────────────── */

module.exports = {
  // Persistent root (served by server.js)
  uploadsRoot,
  HLS_DIR,
  CHAT_DIR,
  PROFILE_DIR,

  // Where Multer wrote the file (temp-first in R2 mode)
  uploadsWriteRoot,
  HLS_WRITE_DIR,
  CHAT_WRITE_DIR,
  PROFILE_WRITE_DIR,
  USE_TMP_WRITES,

  // Multer wrappers
  upload,
  uploadProfilePic,
  uploadChat,

  // Helpers
  maybeTrimUploadedVideo,
  safeUnlink,
};
