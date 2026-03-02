// backend/static/hls.js
const path = require("path");
const fs = require("fs");
const express = require("express");
const { HLS_DIR } = require("../middleware/uploads");

/**
 * Mount HLS with correct headers and a few compatibility rewrites:
 * - Serve from both /hls/* and /uploads/hls/*.
 * - If a client requests /.../hls/<id>/seg_XXXXX.ts but segments live in
 *   /.../hls/<id>/0/seg_XXXXX.ts (or /v0/...), rewrite to the existing file.
 * - If /.../hls/<id>/index.m3u8 is requested but only master.m3u8 exists,
 *   serve master.m3u8.
 */
module.exports = function mountHls(app) {
  const addHeaders = (req, res, next) => {
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    // Cache VOD assets aggressively
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    next();
  };

  const setMime = (res, filePath) => {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const map = {
      m3u8: "application/vnd.apple.mpegurl",
      ts:   "video/mp2t",
      mp4:  "video/mp4",
      m4s:  "video/mp4",
      mp3:  "audio/mpeg",
      aac:  "audio/aac",
    };
    if (map[ext]) res.type(map[ext]);
  };

  // ── Compat: /hls/<id>/index.m3u8 → serve master.m3u8 if that's what exists
  const playlistCompat = (req, res, next) => {
    const m = req.path.match(/^\/(?:uploads\/)?hls\/(\d+)\/index\.m3u8$/i);
    if (!m) return next();

    const id = m[1];
    const indexAbs  = path.join(HLS_DIR, id, "index.m3u8");
    const masterAbs = path.join(HLS_DIR, id, "master.m3u8");

    try {
      if (fs.existsSync(indexAbs)) {
        setMime(res, indexAbs);
        return res.sendFile(indexAbs);
      }
      if (fs.existsSync(masterAbs)) {
        setMime(res, masterAbs);
        return res.sendFile(masterAbs);
      }
    } catch {}
    return next();
  };

  // ── Compat: /hls/<id>/seg_XXXXX.ts → try /hls/<id>/0/seg_XXXXX.ts or /v0/…
  const segmentCompat = (req, res, next) => {
    const m = req.path.match(/^\/(?:uploads\/)?hls\/(\d+)\/(seg_\d+\.ts)$/i);
    if (!m) return next();

    const id = m[1];
    const seg = m[2];
    const candidates = [
      path.join(HLS_DIR, id, seg),        // old layout (if it exists)
      path.join(HLS_DIR, id, "0", seg),   // new layout variant 0
      path.join(HLS_DIR, id, "v0", seg),  // some ffmpeg templates use v0
    ];

    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) {
          setMime(res, p);
          return res.sendFile(p);
        }
      } catch {}
    }
    return next();
  };

  // Mount both prefixes with the same behavior
  const staticOpts = {
    fallthrough: true,
    setHeaders: (res, filePath) => setMime(res, filePath),
  };

  // Order matters: compat handlers before static servers
  app.use("/hls", addHeaders, playlistCompat, segmentCompat);
  app.use("/uploads/hls", addHeaders, playlistCompat, segmentCompat);

  app.use("/hls", express.static(HLS_DIR, staticOpts));
  app.use("/uploads/hls", express.static(HLS_DIR, staticOpts));
};