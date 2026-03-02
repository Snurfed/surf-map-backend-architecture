// backend/static/data.js
"use strict";

const path = require("path");
const fs = require("fs");
const express = require("express");
const mime = require("mime-types");

const { uploadsRoot, HLS_DIR } = require("../middleware/uploads");

/**
 * ✅ IMPORTANT (avoid duplicate /uploads mounts)
 *
 * You currently have multiple places that can mount "/uploads":
 *  - server.js (your newest remote-first logic)
 *  - static/uploads.js
 *  - THIS FILE (static/data.js)
 *
 * If server.js is handling uploads + remote redirects, do NOT mount /uploads here.
 * Set: SERVER_JS_OWNS_UPLOADS=1
 *
 * This file will still mount:
 *  - /hls
 *  - /data
 *
 * Optional:
 *  - If you WANT /hls to also redirect to R2, set PUBLIC_HLS_BASE (or reuse PUBLIC_UPLOAD_BASE)
 *    and enable HLS_REMOTE_FIRST=1.
 */

/**
 * Mounts static assets:
 * - /hls      → HLS manifests & segments (byte-range + correct MIME + long cache)
 * - /uploads  → Uploaded media (byte-range + MIME map + long cache)  (skippable)
 * - /data     → Reference JSON (public cache)
 *
 * Usage:
 *   const mountStatic = require("./static/data");
 *   mountStatic(app);
 */
module.exports = function mountStatic(app) {
  const PUBLIC_UPLOAD_BASE = String(process.env.PUBLIC_UPLOAD_BASE || "")
    .trim()
    .replace(/\/+$/, "");

  // Optional: you can point HLS to a different base if you want.
  // If not provided, we'll use PUBLIC_UPLOAD_BASE for /hls redirects.
  const PUBLIC_HLS_BASE = String(
    process.env.PUBLIC_HLS_BASE || process.env.PUBLIC_UPLOAD_BASE || ""
  )
    .trim()
    .replace(/\/+$/, "");

  const HAS_PUBLIC_HLS_BASE = !!PUBLIC_HLS_BASE;

  const HLS_REMOTE_FIRST =
    String(process.env.HLS_REMOTE_FIRST || "0") === "1" && HAS_PUBLIC_HLS_BASE;

  function toPublicUrl(base, key) {
    const encoded = String(key || "")
      .replace(/^\/+/, "")
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");
    return `${base}/${encoded}`;
  }

  // Ensure dirs exist (helps local dev)
  try {
    fs.mkdirSync(String(HLS_DIR || ""), { recursive: true });
  } catch {}
  try {
    fs.mkdirSync(String(uploadsRoot || ""), { recursive: true });
  } catch {}

  // ─────────────────────────────────────────────────────────
  // /hls (HLS manifests & segments)
  // ─────────────────────────────────────────────────────────

  // Optional remote-first for /hls (if you mirror HLS to R2)
  if (HLS_REMOTE_FIRST) {
    // Redirect GET/HEAD to R2 for .m3u8 / .ts / .m4s / .mp4
    app.use("/hls", (req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();

      const p = String(req.path || "");
      if (!/\.(m3u8|ts|m4s|mp4|mp3|aac)$/i.test(p)) return next();

      const key = p.replace(/^\/+/, "");
      return res.redirect(302, toPublicUrl(PUBLIC_HLS_BASE, key));
    });
  }

  app.use(
    "/hls",
    (req, res, next) => {
      // Enable byte-range requests (some players use them)
      res.setHeader("Accept-Ranges", "bytes");

      // CORS + CORP for media delivery
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader(
        "Access-Control-Expose-Headers",
        "Content-Range,Accept-Ranges,Content-Length"
      );
      res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");

      if (req.method === "OPTIONS") return res.sendStatus(204);
      next();
    },
    express.static(HLS_DIR, {
      fallthrough: true,
      setHeaders(res, filePath) {
        // Long cache for immutable segment/playlist URLs (VOD use-case)
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");

        // Correct MIME types for HLS
        const lower = String(filePath || "").toLowerCase();
        if (lower.endsWith(".m3u8")) {
          res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
          return;
        }
        if (lower.endsWith(".ts")) {
          res.setHeader("Content-Type", "video/mp2t");
          return;
        }

        // Fallback guess (mp4/m4s/mp3/aac, etc.)
        const guessed = mime.lookup(filePath);
        if (guessed) res.setHeader("Content-Type", guessed);
      },
    })
  );

  // If /hls file not found locally and remote base exists, redirect as final fallback
  if (HAS_PUBLIC_HLS_BASE) {
    app.all("/hls/*", (req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return res.status(404).send("hls asset not found");
      }
      const key = String(req.params[0] || "").replace(/^\/+/, "");
      return res.redirect(302, toPublicUrl(PUBLIC_HLS_BASE, key));
    });
  }

  // ─────────────────────────────────────────────────────────
  // /uploads (media & images)  — SKIP if server.js owns uploads
  // ─────────────────────────────────────────────────────────
  if (String(process.env.SERVER_JS_OWNS_UPLOADS || "") === "1") {
    console.log("ℹ️  [static/data] skipped mounting /uploads (SERVER_JS_OWNS_UPLOADS=1)");
  } else {
    app.use(
      "/uploads",
      (req, res, next) => {
        // Allow scrubbing
        res.setHeader("Accept-Ranges", "bytes");

        // CORS + CORP
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader(
          "Access-Control-Expose-Headers",
          "Content-Range,Accept-Ranges,Content-Length"
        );
        res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");

        // Normalize .jpeg → .jpg
        if (/\.jpeg(\b|$)/i.test(req.url)) {
          req.url = req.url.replace(/\.jpeg(\b|$)/i, ".jpg");
        }

        if (req.method === "OPTIONS") return res.sendStatus(204);
        next();
      },
      express.static(uploadsRoot, {
        fallthrough: true,
        setHeaders(res, filePath) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");

          // Explicit overrides for HLS + MOV (just in case)
          const lower = String(filePath || "").toLowerCase();
          if (lower.endsWith(".m3u8")) {
            res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
            return;
          }
          if (lower.endsWith(".ts")) {
            res.setHeader("Content-Type", "video/mp2t");
            return;
          }
          if (lower.endsWith(".mov")) {
            res.setHeader("Content-Type", "video/quicktime");
            return;
          }

          const guessed = mime.lookup(filePath);
          if (guessed) res.setHeader("Content-Type", guessed);
        },
      })
    );

    // If /uploads not found locally and PUBLIC_UPLOAD_BASE exists, redirect as final fallback
    if (PUBLIC_UPLOAD_BASE) {
      app.all("/uploads/*", (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") {
          return res.status(404).send("upload not found");
        }
        const key = String(req.params[0] || "").replace(/^\/+/, "");
        return res.redirect(302, toPublicUrl(PUBLIC_UPLOAD_BASE, key));
      });
    }
  }

  // ─────────────────────────────────────────────────────────
  // /data (reference JSON like surfspots/resorts)
  // ─────────────────────────────────────────────────────────
  const dataDir = path.join(__dirname, "..", "data");
  app.use(
    "/data",
    express.static(dataDir, {
      setHeaders(res, filePath) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        // Cache moderately; bump if files change rarely
        res.setHeader("Cache-Control", "public, max-age=3600");
        if (String(filePath || "").toLowerCase().endsWith(".json")) {
          res.setHeader("Content-Type", "application/json");
        } else {
          const guessed = mime.lookup(filePath);
          if (guessed) res.setHeader("Content-Type", guessed);
        }
      },
    })
  );

  console.log("✅ [static/data] mounted", {
    hlsDir: HLS_DIR,
    uploadsMounted: String(process.env.SERVER_JS_OWNS_UPLOADS || "") !== "1",
    hlsRemoteFirst: HLS_REMOTE_FIRST,
    publicHlsBase: HAS_PUBLIC_HLS_BASE ? PUBLIC_HLS_BASE : "(unset)",
  });
};
