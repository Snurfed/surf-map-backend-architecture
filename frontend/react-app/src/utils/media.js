// src/utils/media.js

/**
 * Normalizes a reel/media record into a consistent shape and picks
 * the best playable source.
 *
 * Key fix:
 *  - Your API base may include "/api" (e.g. https://host.com/api)
 *  - But uploaded files live at "/uploads/..." (NOT "/api/uploads/...")
 * So we ALWAYS resolve uploads against the ORIGIN (host) or an explicit UPLOADS base.
 *
 * NEW SPEED FIX:
 *  - If REACT_APP_R2_PUBLIC_BASE is set, we rewrite direct MP4/MOV/etc uploads
 *    to R2/CDN URLs to avoid the /uploads → 302 redirect hop entirely.
 */

// 1) Raw API base can include "/api"
const RAW_API_BASE = (
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  ""
).replace(/\/+$/, "");

// 2) Origin is always just scheme + host (+port)
let API_ORIGIN = "";
try {
  if (RAW_API_BASE && /^https?:\/\//i.test(RAW_API_BASE)) {
    API_ORIGIN = new URL(RAW_API_BASE).origin;
  }
} catch {}
if (!API_ORIGIN && typeof window !== "undefined") API_ORIGIN = window.location.origin;

// 3) Uploads base (override if you ever host uploads on a different domain/CDN)
const UPLOADS_BASE =
  (process.env.REACT_APP_UPLOADS_BASE || "").replace(/\/+$/, "") ||
  API_ORIGIN ||
  "";

// 4) Optional public CDN base for uploads (R2) — used to skip server redirects
const R2_PUBLIC_BASE = (process.env.REACT_APP_R2_PUBLIC_BASE || "")
  .trim()
  .replace(/\/+$/, "");

/** True for URLs we should not touch */
function isSpecialUrl(s) {
  return /^(https?:|blob:|data:)/i.test(String(s || ""));
}

function isHlsUrl(s) {
  return /\.m3u8(\?|#|$)/i.test(String(s || ""));
}

function isDirectVideoPathOrUrl(s) {
  return /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(String(s || ""));
}

function normalizeUploadsKeyFromPathname(pathname) {
  // pathname like:
  //  - /uploads/1766.mp4
  //  - /uploads/hls/123/master.m3u8
  //  - /uploads/chat/file.jpg
  const p = String(pathname || "");
  const idx = p.indexOf("/uploads/");
  if (idx < 0) return "";
  return p.slice(idx + "/uploads/".length).replace(/^\/+/, "");
}

function toR2UrlFromUploadsKey(key) {
  if (!R2_PUBLIC_BASE) return "";
  const encoded = String(key || "")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${R2_PUBLIC_BASE}/${encoded}`;
}

/**
 * If a url points to /uploads/... and it's a direct video file,
 * rewrite it to the CDN base (R2) to avoid /uploads redirects.
 * We DO NOT rewrite HLS playlists here (AdaptiveVideo already does special HLS handling),
 * but it is safe if you ever want to — for now we keep behavior conservative.
 */
export function maybeRewriteDirectUploadToR2(urlLike) {
  if (!R2_PUBLIC_BASE) return "";
  if (!urlLike) return "";

  const raw = String(urlLike).trim();
  if (!raw) return "";

  // Relative uploads paths
  if (raw.startsWith("uploads/") || raw.startsWith("/uploads/")) {
    const key = raw.replace(/^\/?uploads\//, "").replace(/^\/+/, "");
    if (!isDirectVideoPathOrUrl(key)) return "";
    return toR2UrlFromUploadsKey(key);
  }

  // Absolute URL
  if (isSpecialUrl(raw)) {
    try {
      const u = new URL(raw);
      if (!u.pathname.includes("/uploads/")) return "";
      const key = normalizeUploadsKeyFromPathname(u.pathname);
      if (!key) return "";
      if (!isDirectVideoPathOrUrl(key)) return "";
      return toR2UrlFromUploadsKey(key);
    } catch {
      return "";
    }
  }

  return "";
}

/**
 * Normalize a URL-like value into an absolute URL:
 * - absolute http(s)/blob/data stays as-is
 * - "uploads/..." and "/uploads/..." always go to UPLOADS_BASE
 * - other relative paths go to API_ORIGIN
 */
export function toAbs(urlLike) {
  if (!urlLike) return "";
  const s = String(urlLike).trim();
  if (!s) return "";
  if (isSpecialUrl(s)) return s;

  // Normalize leading slash
  if (s.startsWith("uploads/")) return `${UPLOADS_BASE}/${s}`;
  if (s.startsWith("/uploads/")) return `${UPLOADS_BASE}${s}`;

  // Generic absolute-from-origin for other relative paths
  if (s.startsWith("/")) return `${API_ORIGIN}${s}`;
  return `${API_ORIGIN}/${s}`;
}

/**
 * Rewrite any absolute URL to the current API_ORIGIN/UPLOADS_BASE when needed.
 * Also fixes the "/api/uploads" mistake by collapsing it back to "/uploads".
 *
 * NEW: if it's a direct video under /uploads and R2 base exists, rewrite to R2.
 */
export function rewriteToApiOrigin(urlLike) {
  if (!urlLike) return "";
  const raw = String(urlLike).trim();
  if (!raw) return "";

  // If it's a direct upload video, prefer R2/CDN (skips redirects entirely)
  const r2 = maybeRewriteDirectUploadToR2(raw);
  if (r2) return r2;

  if (!isSpecialUrl(raw)) {
    // relative
    // Fix accidental "api/uploads" relative paths if they ever appear
    if (/^api\/uploads\//i.test(raw)) return toAbs(raw.replace(/^api\//i, ""));
    if (/^\/api\/uploads\//i.test(raw)) return toAbs(raw.replace(/^\/api/i, ""));
    return toAbs(raw);
  }

  try {
    const u = new URL(raw);

    // If it's an uploads path, force to UPLOADS_BASE (origin may differ in older data)
    if (u.pathname.startsWith("/uploads/")) {
      const fixed = new URL(UPLOADS_BASE);
      fixed.pathname = u.pathname;
      fixed.search = u.search;
      fixed.hash = u.hash;
      return fixed.toString();
    }

    // Fix the classic bad path: /api/uploads/... -> /uploads/...
    if (u.pathname.startsWith("/api/uploads/")) {
      const fixed = new URL(UPLOADS_BASE);
      fixed.pathname = u.pathname.replace(/^\/api/, "");
      fixed.search = u.search;
      fixed.hash = u.hash;
      return fixed.toString();
    }

    // Otherwise: keep path, rewrite origin to current API_ORIGIN if host differs
    const base = new URL(
      API_ORIGIN ||
        (typeof window !== "undefined" ? window.location.origin : u.origin)
    );
    if (u.host !== base.host || u.protocol !== base.protocol) {
      u.protocol = base.protocol;
      u.host = base.host;
      return u.toString();
    }
    return u.toString();
  } catch {
    return toAbs(raw);
  }
}

/** sport → canonical */
export function canonicalSport(s) {
  const v = String(s || "").trim().toLowerCase();
  if (v === "ski" || v === "snowboard" || v === "snow") return "snow";
  if (v === "surf") return "surf";
  return v || "surf";
}

/**
 * Normalize record into consistent shape the UI can rely on.
 * Adds absolute URLs for:
 *  - hls_master_url
 *  - video_url
 *  - image_url
 *  - poster_url (or metadata.thumbnailUrl fallback)
 */
export function normalizeItem(row) {
  if (!row || typeof row !== "object") return {};

  const meta = row.metadata || {};
  const cond = meta.conditions || {};

  const sport = canonicalSport(row.sport || meta.sport || cond.sport);
  const mapCtx = (row.map_ctx || meta.map_ctx || sport || "surf").toLowerCase();

  // Poster / thumbnail
  const posterRaw =
    row.poster_url || meta.thumbnailUrl || row.image_url || meta.image_url || null;

  const poster = posterRaw ? rewriteToApiOrigin(posterRaw) : "";

  // HLS
  const hls = row.hls_master_url ? rewriteToApiOrigin(row.hls_master_url) : "";

  // Video/image urls (note: backend returns "uploads/..." without leading slash)
  const videoRaw =
    row.video_url ||
    meta.video_url ||
    row.original_url ||
    row.original_path ||
    row.file_url ||
    row.path ||
    "";

  const imageRaw = row.image_url || meta.image_url || "";

  // ✅ Direct videos under /uploads get rewritten to R2 if configured (via rewriteToApiOrigin)
  const video = videoRaw ? rewriteToApiOrigin(videoRaw) : "";
  const image = imageRaw ? rewriteToApiOrigin(imageRaw) : "";

  const spotName =
    row.spot_name || row.spotName || meta.spotName || cond.spotName || "";

  const lat = Number.isFinite(+row.lat)
    ? +row.lat
    : Number.isFinite(+meta.lat)
      ? +meta.lat
      : undefined;
  const lng = Number.isFinite(+row.lng)
    ? +row.lng
    : Number.isFinite(+meta.lng)
      ? +meta.lng
      : undefined;

  const spotId =
    row.spot_id ?? row.spotId ?? meta.spot_id ?? meta.spotId ?? undefined;

  const ski = {
    newSnow24h_cm:
      cond.newSnow24h_cm ?? meta.newSnow24h_cm ?? row.newSnow24h_cm ?? undefined,
    newSnow48h_cm:
      cond.newSnow48h_cm ?? meta.newSnow48h_cm ?? row.newSnow48h_cm ?? undefined,
    baseDepth_cm:
      cond.baseDepth_cm ?? meta.baseDepth_cm ?? row.baseDepth_cm ?? undefined,
    surface: cond.surface ?? meta.surface ?? row.surface ?? undefined,
    wind: cond.wind ?? meta.wind ?? row.wind ?? undefined,
    visibility:
      cond.visibility ?? meta.visibility ?? row.visibility ?? undefined,
    avalanche: cond.avalanche ?? meta.avalanche ?? row.avalanche ?? undefined,
    tempC:
      cond.tempC ??
      meta.tempC ??
      row.tempC ??
      row.temperature_c ??
      undefined,
    trailsOpen:
      cond.trailsOpen ?? meta.trailsOpen ?? row.trailsOpen ?? undefined,
    trailsTotal:
      cond.trailsTotal ?? meta.trailsTotal ?? row.trailsTotal ?? undefined,
    liftsOpen: cond.liftsOpen ?? meta.liftsOpen ?? row.liftsOpen ?? undefined,
    liftsTotal:
      cond.liftsTotal ?? meta.liftsTotal ?? row.liftsTotal ?? undefined,
  };

  const surf = {
    waveHeight:
      row.waveHeight ?? meta.waveHeight ?? cond.waveHeight ?? row.wave_height ?? undefined,
    windDirection:
      row.windDirection ??
      meta.windDirection ??
      cond.windDirection ??
      row.wind_direction ??
      undefined,
    weather:
      row.weather ?? meta.weather ?? cond.weather ?? cond.conditions ?? undefined,
    crowd:
      row.crowd ??
      meta.crowd ??
      cond.crowd ??
      row.crowd_level ??
      undefined,
  };

  return {
    ...row,
    sport,
    map_ctx: mapCtx,

    poster_url: poster || null,
    hls_master_url: hls || null,
    video_url: video || null,
    image_url: image || null,

    spot_name: spotName,
    spotId,
    lat,
    lng,

    _surf: surf,
    _snow: ski,
  };
}

/**
 * Pick best source:
 *  - HLS if present
 *  - else direct video
 *  - else image / thumbnail
 */
export function pickMediaSources(originalRow) {
  const row = normalizeItem(originalRow);

  // Prefer HLS
  let hls = row.hls_master_url || row.hls || row.hls_url || "";
  if (!hls && row.video_url && isHlsUrl(row.video_url)) {
    hls = row.video_url;
  }
  if (hls) {
    return {
      kind: "hls",
      src: rewriteToApiOrigin(hls),
      poster: row.poster_url || "",
    };
  }

  // Direct video
  const directVideoSrc =
    row.video_url ||
    row.original_url ||
    row.original_path ||
    row.file_url ||
    row.path ||
    "";

  if (directVideoSrc && isDirectVideoPathOrUrl(directVideoSrc)) {
    // ✅ rewriteToApiOrigin will upgrade /uploads/*.mp4 to R2 when configured
    return {
      kind: "video",
      src: rewriteToApiOrigin(directVideoSrc),
      poster: row.poster_url || row.image_url || "",
    };
  }

  // Image fallback
  if (row.image_url) {
    return {
      kind: "image",
      src: rewriteToApiOrigin(row.image_url),
      poster: row.poster_url || "",
    };
  }

  // Thumbnail fallback
  const thumb = originalRow?.metadata?.thumbnailUrl || "";
  if (thumb) {
    return {
      kind: "image",
      src: rewriteToApiOrigin(thumb),
      poster: row.poster_url || "",
    };
  }

  return { kind: "image", src: "", poster: "" };
}
