// backend/services/media.js
"use strict";

const { ABS_BASE } = require("../config/env");

/**
 * Normalize base to no trailing slash (so we can safely join).
 */
const BASE = String(ABS_BASE || "").replace(/\/+$/, "");

/**
 * Convert a relative path (e.g. "uploads/foo.jpg" or "/uploads/foo.jpg")
 * into an absolute public URL using ABS_BASE. Leaves http(s)/data/blob URLs unchanged.
 */
function toPublicUrl(u) {
  if (!u) return null;

  const s = String(u).trim();
  if (!s) return null;

  // Already absolute (http/https) or client-only schemes
  if (/^(https?:)?\/\//i.test(s)) {
    // If it starts with //, prefix protocol
    if (s.startsWith("//")) return `${BASE ? new URL(BASE).protocol : "https:"}${s}`;
    return s;
  }
  if (/^(data:|blob:)/i.test(s)) return s;

  // Relative -> absolute
  const rel = s.replace(/^\/+/, "");
  if (!BASE) return `/${rel}`; // fallback if ABS_BASE missing
  return `${BASE}/${rel}`;
}

/**
 * Safely parse a metadata JSON string or return an object as-is.
 * On failure, returns an empty object.
 */
function safeParseMeta(m) {
  try {
    return typeof m === "string" ? JSON.parse(m) : m || {};
  } catch {
    return {};
  }
}

/**
 * Pull extension from a URL/path (no query/hash).
 */
function extOf(u) {
  const s = String(u || "");
  const clean = s.split("?")[0].split("#")[0];
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

/**
 * Derive a likely thumbnail path from a media path.
 * Example:
 *   uploads/1762-foo.mov  -> uploads/1762-foo-thumb.jpg
 *   /uploads/1762-foo.mp4 -> uploads/1762-foo-thumb.jpg
 */
function deriveThumbFromMediaPath(u) {
  if (!u) return null;
  const s = String(u).trim();
  if (!s) return null;

  // Keep it relative (your DB stores uploads/...)
  const rel = s.replace(/^\/+/, "");
  const clean = rel.split("?")[0].split("#")[0];

  // If it's already a thumb, keep it
  if (/-thumb\.(jpe?g|png|webp|gif)$/i.test(clean)) return rel;

  // Replace extension with -thumb.jpg for common video formats
  const ext = extOf(clean);
  const isVideo = /^(mp4|mov|webm|m4v|m3u8|ts)$/i.test(ext);
  if (!isVideo) return null;

  const withoutExt = clean.slice(0, -(ext.length + 1));
  return `${withoutExt}-thumb.jpg`;
}

/**
 * Merge a DB video row into a unified media shape used by the frontend.
 * - Normalizes URLs to absolute
 * - Harmonizes metadata (thumbnailUrl, mediaType, spotName, conditions, etc.)
 * - Exposes feed-critical fields (hls_master_url, poster_url, sport, activity, map_ctx)
 */
function mergeNormalized(row) {
  const meta = safeParseMeta(row?.metadata);

  const toAbs = (u) => (u ? toPublicUrl(u) : null);

  // Accept a few legacy column names if they exist
  const rawVideo = row.video_url || null;
  const rawImage = row.image_url || null;

  // Some schemas store a thumbnail_url separately
  const rawThumbCol = row.thumbnail_url || row.thumb_url || null;

  // Best-effort poster/thumbnail fallback chain:
  // 1) poster_url column
  // 2) thumbnail_url column
  // 3) metadata.thumbnailUrl
  // 4) derived "-thumb.jpg" from video_url
  // 5) image itself if this is an image post
  const derivedThumbRel =
    deriveThumbFromMediaPath(rawVideo) ||
    deriveThumbFromMediaPath(row.hls_master_url);

  const rawPoster =
    row.poster_url ||
    rawThumbCol ||
    meta.thumbnailUrl ||
    derivedThumbRel ||
    null;

  // Prefer image if present, otherwise video, otherwise meta thumb
  const primaryRel =
    rawImage || rawVideo || row.hls_master_url || rawThumbCol || meta.thumbnailUrl || "";
  const primaryAbs = toAbs(primaryRel);

  const mediaTypeHint = String(meta.mediaType || "").toLowerCase();
  const ext = extOf(primaryAbs);

  const isImageByExt = /^(jpe?g|png|webp|gif|heic|heif|jfif|avif)$/i.test(ext);
  const isVideoByExt = /^(mp4|mov|webm|m4v|m3u8|ts)$/i.test(ext);

  const isImage = mediaTypeHint === "image" || (!mediaTypeHint && isImageByExt);
  const isVideo = mediaTypeHint === "video" || (!mediaTypeHint && isVideoByExt);

  // If there is an HLS master and video_url is empty, many frontends still look at video_url.
  const effectiveVideo = rawVideo || row.hls_master_url || null;

  const mergedMeta = {
    ...meta,

    // Consistent naming
    spotName: row.spot_name || meta.spotName || "Unknown Spot",

    date:
      meta.date ||
      (row.upload_time
        ? new Date(row.upload_time).toISOString().split("T")[0]
        : ""),

    // Conditions (prefer DB columns, then metadata)
    waveHeight: row.wave_height ?? meta.waveHeight ?? "",
    weather: row.weather ?? meta.weather ?? "",
    windDirection: row.wind_direction ?? meta.windDirection ?? "",
    crowd: row.crowd_level ?? meta.crowd ?? "",

    description: meta.description || row.caption || "",

    // Always an array
    overlays: Array.isArray(meta.overlays) ? meta.overlays : [],

    // Absolute thumbnailUrl:
    // - for images, thumbnail can just be the image itself
    // - for videos, use poster/thumb chain
    thumbnailUrl: isImage
      ? toAbs(rawImage) || toAbs(meta.thumbnailUrl) || null
      : toAbs(rawPoster) || toAbs(meta.thumbnailUrl) || null,

    // Make mediaType explicit
    mediaType: isImage ? "image" : isVideo ? "video" : mediaTypeHint || "",
  };

  return {
    id: row.id,
    user_id: row.user_id,
    spot_name: row.spot_name,

    // Feed-critical fields
    hls_master_url: toAbs(row.hls_master_url) || null,
    poster_url: toAbs(rawPoster) || (isImage ? toAbs(rawImage) : null),

    map_ctx: row.map_ctx || null,
    sport: row.sport || null,
    activity: row.activity || null,

    // Primary media URLs normalized
    video_url: toAbs(effectiveVideo),
    image_url: toAbs(rawImage),

    // Helpful legacy aliases (some frontends still look for these)
    thumbnail_url: mergedMeta.thumbnailUrl || null,

    // Timestamps
    upload_time: row.upload_time || null,
    updated_at: row.updated_at || row.upload_time || null,
    created_at: row.created_at || row.upload_time || null,

    // Descriptive fields
    caption: row.caption,
    tags: row.tags,
    filter_name: row.filter_name,
    music_uri: row.music_uri,

    // Final merged metadata
    metadata: mergedMeta,
  };
}

module.exports = { toPublicUrl, safeParseMeta, mergeNormalized };

