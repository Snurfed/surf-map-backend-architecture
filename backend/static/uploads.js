// backend/static/uploads.js
"use strict";

const path = require("path");
const fs = require("fs");
const express = require("express");
const mime = require("mime-types");

/**
 * ✅ IMPORTANT (Render + R2 redirect compatibility)
 *
 * This module is used by app.js/createApp() and may mount "/uploads"
 * BEFORE server.js gets a chance to define remote-first redirects.
 *
 * To avoid blocking server.js redirect logic:
 *   - If SERVER_JS_OWNS_UPLOADS=1 → DO NOT mount "/uploads" here.
 *     (server.js will handle /uploads + remote-first redirects)
 *
 * In local dev, you can leave SERVER_JS_OWNS_UPLOADS unset and this
 * module will mount /uploads as a normal static route.
 */

/**
 * Unified UPLOADS_ROOT — MUST match:
 *  - backend/server.js
 *  - backend/routes/messages.js
 *  - backend/middleware/uploads.js
 *
 * Logic:
 *   If UPLOADS_ROOT env is set → use it.
 *   Else → use ../uploads (local default)
 */
const UPLOADS_ROOT =
  process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()
    ? process.env.UPLOADS_ROOT.trim()
    : path.join(__dirname, "..", "uploads");

/**
 * Public object storage base (R2/S3) used for redirect fallback.
 * Example: https://pub-xxxx.r2.dev
 *
 * NOTE: We do NOT preflight with HEAD because HLS causes a lot of
 * requests and preflighting adds latency. If the object is missing,
 * the CDN will respond 404.
 */
const PUBLIC_UPLOAD_BASE = String(process.env.PUBLIC_UPLOAD_BASE || "")
  .trim()
  .replace(/\/+$/, "");

const HAS_PUBLIC_UPLOAD_BASE = !!PUBLIC_UPLOAD_BASE;

function toPublicUrl(key) {
  const encoded = String(key || "")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${PUBLIC_UPLOAD_BASE}/${encoded}`;
}

/**
 * Mount /uploads with:
 * - Byte-range support (seek/scrub)
 * - Cross-origin headers
 * - Long-term caching
 * - Correct MIME types
 * - Optional remote-first redirect for big video files (mp4/mov)
 *
 * Usage:
 *   const mountUploads = require("./static/uploads");
 *   mountUploads(app);
 */
module.exports = function mountUploads(app, opts = {}) {
  // ✅ Critical: do NOT mount /uploads here if server.js owns uploads
  if (String(process.env.SERVER_JS_OWNS_UPLOADS || "") === "1") {
    console.log("ℹ️  [static/uploads] skipped (SERVER_JS_OWNS_UPLOADS=1)");
    return;
  }

  const uploadsRoot = UPLOADS_ROOT;

  // Ensure directory exists (helps local dev)
  try {
    fs.mkdirSync(uploadsRoot, { recursive: true });
  } catch {}

  // Optional: remote-first redirect for MP4/MOV to R2 to avoid large streaming via app server
  // Enabled when:
  //  - PUBLIC_UPLOAD_BASE is set
  //  - opts.remoteFirstVideo !== false
  const remoteFirstVideo =
    typeof opts.remoteFirstVideo === "boolean" ? opts.remoteFirstVideo : true;

  if (remoteFirstVideo && HAS_PUBLIC_UPLOAD_BASE) {
    app.use("/uploads", (req, res, next) => {
      // Only for GET/HEAD
      if (req.method !== "GET" && req.method !== "HEAD") return next();

      // req.path is the part after "/uploads"
      // e.g. "/1766...mp4" or "/hls/600/master.m3u8"
      const p = String(req.path || "");
      if (!/\.(mp4|mov)$/i.test(p)) return next();

      const key = p.replace(/^\/+/, "");
      return res.redirect(302, toPublicUrl(key));
    });
  }

  const addHeaders = (req, res, next) => {
    // Allow video scrubbing
    res.setHeader("Accept-Ranges", "bytes");

    // Allow frontend on any origin (Netlify, iOS, local, etc.)
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Range,Accept-Ranges,Content-Length"
    );
    res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");

    // OPTIONS quick return
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  };

  app.use(
    "/uploads",
    addHeaders,
    express.static(uploadsRoot, {
      fallthrough: true,
      setHeaders(res, filePath) {
        // Cache forever (files are content-hashed by name)
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");

        // Prefer mime-types library, but keep explicit overrides for HLS + MOV
        const lower = String(filePath || "").toLowerCase();

        // HLS
        if (lower.endsWith(".m3u8")) {
          res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
          return;
        }
        if (lower.endsWith(".ts")) {
          res.setHeader("Content-Type", "video/mp2t");
          return;
        }

        // QuickTime
        if (lower.endsWith(".mov")) {
          res.setHeader("Content-Type", "video/quicktime");
          return;
        }

        // Fallback guess
        const guessed = mime.lookup(filePath);
        if (guessed) res.setHeader("Content-Type", guessed);
      },
    })
  );

  // Final fallback: if not found locally, redirect to PUBLIC_UPLOAD_BASE (if set)
  // This helps migration when older objects live only on R2.
  if (HAS_PUBLIC_UPLOAD_BASE) {
    app.all("/uploads/*", (req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return res.status(404).send("upload not found");
      }
      const key = String(req.params[0] || "").replace(/^\/+/, "");
      return res.redirect(302, toPublicUrl(key));
    });
  }

  console.log("✅ [static/uploads] mounted /uploads from", uploadsRoot, {
    remoteFirstVideo: remoteFirstVideo && HAS_PUBLIC_UPLOAD_BASE,
    publicUploadBase: HAS_PUBLIC_UPLOAD_BASE ? PUBLIC_UPLOAD_BASE : "(unset)",
  });
};
