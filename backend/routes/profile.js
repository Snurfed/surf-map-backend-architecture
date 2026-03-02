// backend/routes/profile.js
"use strict";

const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");

const pool = require("../db");
const authenticateToken = require("../middleware/authMiddleware");
const { upload, uploadsRoot } = require("../middleware/uploads");

/* ───────────────── Optional: R2/S3 client ───────────────── */
let S3Client = null;
let PutObjectCommand = null;
try {
  ({ S3Client, PutObjectCommand } = require("@aws-sdk/client-s3"));
} catch {}

/**
 * R2 env (recommended):
 *  - ENABLE_R2_UPLOADS=1
 *  - R2_ENDPOINT=https://<accountid>.r2.cloudflarestorage.com
 *  - R2_ACCESS_KEY_ID=...
 *  - R2_SECRET_ACCESS_KEY=...
 *  - R2_BUCKET=snurfed-uploads
 * Optional:
 *  - R2_PUBLIC_UPLOAD_BASE=https://<public-domain>   (your bucket public base)
 *    (If not set, server.js fallback redirect uses PUBLIC_UPLOAD_BASE instead.)
 *
 * Note: This route will store profile_pic as your backend URL:
 *   ${PUBLIC_BASE_URL}/uploads/profile/<filename>
 * If the file isn't on disk, server.js will redirect to object storage.
 */
const ENABLE_R2 =
  String(process.env.ENABLE_R2_UPLOADS || process.env.ENABLE_OBJECT_STORAGE || "0") ===
  "1";

const R2_ENDPOINT = String(process.env.R2_ENDPOINT || "").trim();
const R2_ACCESS_KEY_ID = String(process.env.R2_ACCESS_KEY_ID || "").trim();
const R2_SECRET_ACCESS_KEY = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();
const R2_BUCKET = String(process.env.R2_BUCKET || "").trim();

// Optional direct public base (if you want to return direct URLs later)
const R2_PUBLIC_UPLOAD_BASE = String(process.env.R2_PUBLIC_UPLOAD_BASE || "")
  .trim()
  .replace(/\/+$/, "");

function canUseR2() {
  return (
    ENABLE_R2 &&
    !!S3Client &&
    !!PutObjectCommand &&
    !!R2_ENDPOINT &&
    !!R2_ACCESS_KEY_ID &&
    !!R2_SECRET_ACCESS_KEY &&
    !!R2_BUCKET
  );
}

let _r2Client = null;
function getR2Client() {
  if (!canUseR2()) return null;
  if (_r2Client) return _r2Client;

  _r2Client = new S3Client({
    region: "auto",
    endpoint: R2_ENDPOINT,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
  });

  return _r2Client;
}

async function putFileToR2({ localPath, key, contentType }) {
  const client = getR2Client();
  if (!client) throw new Error("R2_NOT_CONFIGURED");

  const body = fs.createReadStream(localPath);

  // Long cache is fine because filenames are unique (timestamp-based).
  // If you ever reuse the same filename, reduce max-age.
  const cmd = new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType || "application/octet-stream",
    CacheControl: "public, max-age=31536000, immutable",
  });

  await client.send(cmd);
  return { ok: true, key };
}

/* ──────────────────────────────────────────────────────────
   Helpers
   ────────────────────────────────────────────────────────── */
function ensureDirSync(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * Multer uploader. Field name MUST be "profilePic" from the client.
 * We accept only image/* mimetypes.
 */
const profilePicUpload = upload.single("profilePic");

/* ──────────────────────────────────────────────────────────
   GET /api/user-profile
   Returns a plain user object (no { ok, user } wrapper)
   ────────────────────────────────────────────────────────── */
router.get("/user-profile", authenticateToken, async (req, res) => {
  try {
    const { userId } = req.user;

    const { rows } = await pool.query(
      `SELECT
         id,
         username,
         bio,
         email,
         profile_pic,
         home_spot,
         home_spot_key,
         home_surf_spot,
         home_surf_spot_key,
         home_snow_spot,
         home_snow_spot_key,
         latitude,
         longitude
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (!rows.length) {
      return res.status(404).json({ ok: false, error: "USER_NOT_FOUND" });
    }

    return res.json(rows[0]);
  } catch (err) {
    console.error("[GET /api/user-profile]", err);
    return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
  }
});

/* ──────────────────────────────────────────────────────────
   PUT /api/update-profile
   Returns the same plain user object as GET.
   ────────────────────────────────────────────────────────── */
router.put("/update-profile", authenticateToken, async (req, res) => {
  try {
    const { userId } = req.user;

    let {
      username,
      bio,
      home_spot,
      home_spot_key,
      home_surf_spot,
      home_surf_spot_key,
      home_snow_spot,
      home_snow_spot_key,
    } = req.body || {};

    if (typeof username === "string") username = username.trim();
    if (typeof bio === "string") bio = bio.trim();
    if (typeof home_spot === "string") home_spot = home_spot.trim();
    if (typeof home_spot_key === "string") home_spot_key = home_spot_key.trim();
    if (typeof home_surf_spot === "string") home_surf_spot = home_surf_spot.trim();
    if (typeof home_surf_spot_key === "string")
      home_surf_spot_key = home_surf_spot_key.trim();
    if (typeof home_snow_spot === "string") home_snow_spot = home_snow_spot.trim();
    if (typeof home_snow_spot_key === "string")
      home_snow_spot_key = home_snow_spot_key.trim();

    const sets = [];
    const vals = [];
    let i = 1;

    let hasGenericHomeSpot = false;
    let hasGenericHomeKey = false;

    if (username !== undefined) {
      if (username && username.length > 32) {
        return res.status(400).json({ ok: false, error: "USERNAME_TOO_LONG" });
      }
      sets.push(`username = $${i++}`);
      vals.push(username || null);
    }

    if (bio !== undefined) {
      if (bio && bio.length > 500) {
        return res.status(400).json({ ok: false, error: "BIO_TOO_LONG" });
      }
      sets.push(`bio = $${i++}`);
      vals.push(bio || null);
    }

    if (
      home_spot !== undefined &&
      home_surf_spot === undefined &&
      home_snow_spot === undefined
    ) {
      sets.push(`home_spot = $${i++}`);
      vals.push(home_spot || null);
      hasGenericHomeSpot = true;
    }

    if (
      home_spot_key !== undefined &&
      home_surf_spot_key === undefined &&
      home_snow_spot_key === undefined
    ) {
      sets.push(`home_spot_key = $${i++}`);
      vals.push(home_spot_key || null);
      hasGenericHomeKey = true;
    }

    if (home_surf_spot !== undefined) {
      sets.push(`home_surf_spot = $${i++}`);
      vals.push(home_surf_spot || null);

      if (!hasGenericHomeSpot) {
        sets.push(`home_spot = $${i++}`);
        vals.push(home_surf_spot || null);
        hasGenericHomeSpot = true;
      }
    }

    if (home_surf_spot_key !== undefined) {
      sets.push(`home_surf_spot_key = $${i++}`);
      vals.push(home_surf_spot_key || null);

      if (!hasGenericHomeKey) {
        sets.push(`home_spot_key = $${i++}`);
        vals.push(home_surf_spot_key || null);
        hasGenericHomeKey = true;
      }
    }

    if (home_snow_spot !== undefined) {
      sets.push(`home_snow_spot = $${i++}`);
      vals.push(home_snow_spot || null);

      if (!hasGenericHomeSpot) {
        sets.push(`home_spot = $${i++}`);
        vals.push(home_snow_spot || null);
        hasGenericHomeSpot = true;
      }
    }

    if (home_snow_spot_key !== undefined) {
      sets.push(`home_snow_spot_key = $${i++}`);
      vals.push(home_snow_spot_key || null);

      if (!hasGenericHomeKey) {
        sets.push(`home_spot_key = $${i++}`);
        vals.push(home_snow_spot_key || null);
        hasGenericHomeKey = true;
      }
    }

    if (!sets.length) {
      return res.status(400).json({ ok: false, error: "NO_FIELDS_TO_UPDATE" });
    }

    const sql = `
      UPDATE users
         SET ${sets.join(", ")}, updated_at = NOW()
       WHERE id = $${i}
   RETURNING
     id,
     username,
     bio,
     email,
     profile_pic,
     home_spot,
     home_spot_key,
     home_surf_spot,
     home_surf_spot_key,
     home_snow_spot,
     home_snow_spot_key,
     latitude,
     longitude
    `;
    vals.push(userId);

    let updated;
    try {
      const { rows } = await pool.query(sql, vals);
      updated = rows[0];
    } catch (err) {
      if (err && err.code === "23505") {
        return res.status(409).json({ ok: false, error: "USERNAME_TAKEN" });
      }
      throw err;
    }

    return res.json(updated);
  } catch (err) {
    console.error("[PUT /api/update-profile]", err);
    return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
  }
});

/* ──────────────────────────────────────────────────────────
   POST /api/upload-profile-pic
   Body: multipart/form-data with field "profilePic"
   Auth: Bearer token
   Behavior:
     - Accept only image/* files
     - If R2 enabled: upload to R2 key profile/<filename> then delete local temp
     - Else: store under /uploads/profile/<filename> on disk
     - Update users.profile_pic with backend URL /uploads/profile/<filename>
     - Return { ok: true, url }
   ────────────────────────────────────────────────────────── */
router.post("/upload-profile-pic", authenticateToken, (req, res) => {
  profilePicUpload(req, res, async (err) => {
    try {
      if (err) {
        console.error("[upload-profile-pic] multer error:", err);
        return res
          .status(400)
          .json({ ok: false, error: String(err.message || err) });
      }

      if (!req.file) {
        return res.status(400).json({ ok: false, error: "NO_FILE" });
      }

      if (!req.file.mimetype || !req.file.mimetype.startsWith("image/")) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
        return res.status(400).json({ ok: false, error: "ONLY_IMAGES_ALLOWED" });
      }

      const { userId } = req.user;

      // Where multer saved it
      const currentAbsPath = req.file.path;
      const filename = req.file.filename;

      // Always return the backend URL so server.js can serve locally OR redirect to R2.
      const webBase = String(
        process.env.PUBLIC_BASE_URL ||
          process.env.PUBLIC_BASE ||
          "https://snurfed-backend.onrender.com"
      )
        .trim()
        .replace(/\/+$/, "");

      const backendUrl = `${webBase}/uploads/profile/${encodeURIComponent(filename)}`;

      // ── If R2 is configured, upload to R2 and delete local file ──
      if (canUseR2()) {
        const key = `profile/${filename}`;

        try {
          await putFileToR2({
            localPath: currentAbsPath,
            key,
            contentType: req.file.mimetype,
          });

          // Delete local temp to save Render disk
          try {
            fs.unlinkSync(currentAbsPath);
          } catch {}

          // (Optional) If you want to return direct R2 url instead, you can:
          // const direct = (R2_PUBLIC_UPLOAD_BASE || process.env.PUBLIC_UPLOAD_BASE || "").replace(/\/+$/, "");
          // const url = direct ? `${direct}/${key}` : backendUrl;

          await pool.query(
            `UPDATE users
                SET profile_pic = $1, updated_at = NOW()
              WHERE id = $2`,
            [backendUrl, userId]
          );

          return res.json({ ok: true, url: backendUrl });
        } catch (e) {
          console.error("[upload-profile-pic] R2 upload failed:", e?.message || e);
          // fall back to local disk behavior below
        }
      }

      // ── Local disk behavior (no R2) ──
      const targetDir = path.join(uploadsRoot, "profile");
      ensureDirSync(targetDir);

      const targetAbsPath = path.join(targetDir, filename);

      if (path.dirname(currentAbsPath) !== targetDir) {
        try {
          fs.renameSync(currentAbsPath, targetAbsPath);
        } catch (moveErr) {
          console.error("[upload-profile-pic] move error:", moveErr);
          return res.status(500).json({ ok: false, error: "STORE_FAILED" });
        }
      }

      await pool.query(
        `UPDATE users
            SET profile_pic = $1, updated_at = NOW()
          WHERE id = $2`,
        [backendUrl, userId]
      );

      return res.json({ ok: true, url: backendUrl });
    } catch (e) {
      console.error("[upload-profile-pic] error:", e);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });
});

module.exports = router;
