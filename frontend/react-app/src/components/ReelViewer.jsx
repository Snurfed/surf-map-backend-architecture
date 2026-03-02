

// src/components/ReelViewer.jsx
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useNavigate, useParams, useLocation } from "react-router-dom";
import api from "../api/axios";
import AdaptiveVideo from "./AdaptiveVideo";
import ReportSheet from "./ReportSheet";
import { pickMediaSources } from "../utils/media";

/* ───────────────────── predictive preloading (reels) ─────────────────────
   Goal:
   - Preload next 1–2 reels aggressively while the current plays
   - Warm first 1–3 seconds (buffer/segments) so swipe = buffer swap
   - Optionally background-fetch full MP4 (when reasonable) to warm HTTP cache
────────────────────────────────────────────────────────────────────────── */

const _hasConnection = () => typeof navigator !== "undefined" && navigator.connection;
const _effectiveType = () => (_hasConnection() ? navigator.connection.effectiveType : "");
const _saveData = () => (_hasConnection() ? !!navigator.connection.saveData : false);

const _canBackgroundFetch = () => {
  const et = String(_effectiveType() || "").toLowerCase();
  if (_saveData()) return false;
  // avoid heavy preloads on 2g/slow-2g
  if (et.includes("2g")) return false;
  return true;
};

const _isHls = (u) => /\.m3u8(\?|#|$)/i.test(String(u || ""));

/** Best-effort: master -> variant -> first segments fetch. Helps iOS/Safari a lot. */
async function _prefetchHlsFirstSegment(masterUrl, signal, policy = "low") {
  if (!masterUrl || !_isHls(masterUrl)) return;

  const txt = await fetch(masterUrl, {
    method: "GET",
    signal,
    credentials: "omit",
    cache: "force-cache",
  }).then((r) => r.text());

  const lines = txt
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // If it's a master, pick variant by policy
  let variantUrl = masterUrl;

  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^#EXT-X-STREAM-INF/i.test(l)) {
      const bw = Number((l.match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);
      const uri = lines.slice(i + 1).find((x) => x && !x.startsWith("#"));
      if (uri) variants.push({ bw: bw || Infinity, url: new URL(uri, masterUrl).toString() });
    }
  }

  const pickVariantUrl = (vars, p = "low") => {
    if (!Array.isArray(vars) || !vars.length) return null;
    const sorted = [...vars].sort((a, b) => (a.bw || Infinity) - (b.bw || Infinity));
    if (p === "high") return sorted[sorted.length - 1]?.url || null;
    if (p === "mid") return sorted[Math.floor(sorted.length * 0.6)]?.url || sorted[0]?.url || null;
    return sorted[0]?.url || null;
  };

  if (variants.length) {
    variantUrl = pickVariantUrl(variants, policy) || variantUrl;
  }

  const vtxt = await fetch(variantUrl, {
    method: "GET",
    signal,
    credentials: "omit",
    cache: "force-cache",
  }).then((r) => r.text());

  const vlines = vtxt
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const segs = vlines
    .filter((l) => l && !l.startsWith("#") && /\.(ts|m4s|mp4)(\?|#|$)/i.test(l))
    .slice(0, 3); // warm first 3 segments

  if (!segs.length) return;

  for (const s of segs) {
    const segUrl = new URL(s, variantUrl).toString();
    await fetch(segUrl, {
      method: "GET",
      signal,
      credentials: "omit",
      cache: "force-cache",
    }).then(() => {});
  }
}


/** Warm a <video> element so first frames are already decoded/buffered. */
async function _warmVideoEl(videoEl) {
  if (!videoEl) return;
  try {
    videoEl.preload = "auto";
    videoEl.playsInline = true;
    videoEl.muted = true; // needed for autoplay warmup
    videoEl.load?.();

    // Try to pull ~1–3 seconds into the buffer (best-effort)
    const p = videoEl.play?.();
    if (p && typeof p.then === "function") {
      await p.catch(() => {});
      // Let it run briefly; browser will fetch first fragments
      await new Promise((r) => setTimeout(r, 350));
      videoEl.pause?.();
      try {
        // Reset to 0 so real playback starts clean
        videoEl.currentTime = 0;
      } catch {}
    }
  } catch {}
}

/** Background fetch (bounded) to warm HTTP cache without downloading huge unknown files. */
/** Background fetch (bounded) to warm HTTP cache without downloading huge unknown files. */
async function _backgroundFetchFullFile(
  url,
  { signal, maxBytes = 25 * 1024 * 1024, rangeBytes = 2 * 1024 * 1024 } = {}
) {
  if (!url || _isHls(url)) return;
  if (!_canBackgroundFetch()) return;

  const wantRangeEnd = Math.max(0, Math.floor(rangeBytes) - 1);

  try {
    // Prefer a RANGE GET first (works even when HEAD/content-length is missing)
    const res = await fetch(url, {
      method: "GET",
      signal,
      credentials: "omit",
      cache: "force-cache",
      headers: { Range: `bytes=0-${wantRangeEnd}` },
    });

    // If server honors Range, we'll get 206 (Partial Content).
    // If it ignores Range, it might return 200 with full body. Guard against huge downloads.
    const cl = Number(res.headers.get("content-length") || "0");

    // If content-length is present and too big (and server ignored Range), bail early.
    // Note: for 206, content-length is just the partial size so it's safe.
    if (res.status === 200 && cl && cl > maxBytes) return;

    // Read the (partial) body to actually warm cache.
    await res.arrayBuffer();
    return;
  } catch {
    // fall through to HEAD+GET approach
  }

  try {
    // HEAD fallback to cap size (some servers block Range but allow HEAD)
    const head = await fetch(url, {
      method: "HEAD",
      signal,
      credentials: "omit",
      cache: "force-cache",
    });

    const len = Number(head.headers.get("content-length") || "0");
    if (len && len > maxBytes) return;

    // If we know length, try a bounded Range GET
    if (len) {
      const res = await fetch(url, {
        method: "GET",
        signal,
        credentials: "omit",
        cache: "force-cache",
        headers: { Range: `bytes=0-${Math.min(len - 1, wantRangeEnd)}` },
      });
      await res.arrayBuffer();
      return;
    }

    // Unknown size: do nothing further (avoid accidental huge download)
  } catch {}
}



const _rangeWarmBytes = () => {
  const et = String(_effectiveType() || "").toLowerCase();
  if (_saveData()) return 256 * 1024; // super conservative
  if (et.includes("2g")) return 256 * 1024;
  if (et.includes("3g")) return 768 * 1024;
  // 4g / wifi / unknown = warm enough to reach a decodable chunk
  return 2 * 1024 * 1024; // 2MB
};


/* ───────────────────── helpers / config ───────────────────── */

const RAW_API_BASE =
  (api?.defaults?.baseURL && api.defaults.baseURL.replace(/\/+$/, "")) ||
  (process.env.REACT_APP_API_URL || process.env.REACT_APP_API_BASE || "").replace(/\/+$/, "");

let API_ORIGIN = "";
try {
  if (RAW_API_BASE && /^https?:\/\//i.test(RAW_API_BASE)) {
    API_ORIGIN = new URL(RAW_API_BASE).origin;
  }
} catch {}
if (!API_ORIGIN && typeof window !== "undefined") API_ORIGIN = window.location.origin;

const UPLOADS_BASE =
  (process.env.REACT_APP_UPLOADS_BASE || "").replace(/\/+$/, "") || API_ORIGIN || "";

const isMobile = () => typeof window !== "undefined" && window.innerWidth < 768;

const HUD = {
  mobile: { TOP: 8, BOTTOM: 8 },
  desktop: { TOP: 8, BOTTOM: 8 },
};

const isAbsUrl = (u) =>
  /^(https?:|blob:|data:|capacitor:|ionic:)/i.test(String(u || "").trim());

const stripQH = (s) => String(s || "").split("#")[0].split("?")[0];

const getRowAbsCandidates = (row) => {
  const meta = safeJSON(row?.metadata) || row?.metadata || {};
  const cands = [
    row?.video_url,
    row?.hls_master_url,
    row?.image_url,
    row?.poster_url,
    row?.thumbnail_url,
    row?.thumb,
    meta?.thumbnailUrl,
    meta?.thumb,
    meta?.poster_url,
    meta?.posterUrl,
  ]
    .map((x) => (x == null ? "" : String(x).trim()))
    .filter(Boolean)
    .filter((x) => /^https?:\/\//i.test(x));
  return cands;
};

/**
 * Basic normalizer (good for avatars/comments/general)
 * - preserves absolute URLs
 * - maps /uploads and uploads/ to UPLOADS_BASE
 * - maps other /paths to API_ORIGIN
 */
const normalizeMediaUrl = (u) => {
  if (!u) return u;
  const s0 = String(u).trim();
  if (!s0) return s0;

  if (isAbsUrl(s0)) return s0;

  // ✅ If backend ever returns "/hls/..", "/thumbs/..", "/posters/.." etc
  // treat them as living under "/uploads/..."
  const s = s0.startsWith("/") ? s0 : `/${s0}`;
  const looksLikeUploadsChild =
    /^\/(hls|thumbs?|thumbnails?|posters?|images?|videos?)\//i.test(s);

  if (s0.startsWith("/uploads/")) return `${UPLOADS_BASE}${s0}`;
  if (s0.startsWith("uploads/")) return `${UPLOADS_BASE}/${s0}`;

  if (looksLikeUploadsChild) return `${UPLOADS_BASE}/uploads${s}`;

  // If we get a bare filename, assume it lives under /uploads/
  if (!s0.includes("/") && /\.[a-z0-9]{2,6}$/i.test(stripQH(s0))) {
    return `${UPLOADS_BASE}/uploads/${stripQH(s0)}`;
  }

  if (s0.startsWith("/")) return `${API_ORIGIN}${s0}`;
  return s0;
};


/**
 * Row-aware normalizer for ReelViewer media.
 * - If `u` is "/filename.ext" or "filename.ext" and the row contains an absolute R2 URL
 *   that ends with the same path/basename, use the R2 URL instead of API_ORIGIN.
 */
const normalizeMediaUrlForRow = (row, u) => {
  if (!u) return u;
  const s = String(u).trim();
  if (!s) return s;

  if (isAbsUrl(s)) return s;

  const abs = getRowAbsCandidates(row);
  const bare = stripQH(s);

  // Case A: pickMediaSources gave us "/filename.ext" (lost host)
  if (bare.startsWith("/") && !bare.startsWith("/uploads/")) {
    const hit = abs.find((a) => stripQH(a).endsWith(bare));
    if (hit) return hit;
  }

  // Case B: pickMediaSources gave us "filename.ext" (lost host and slash)
  if (!bare.includes("/") && /\.[a-z0-9]{2,6}$/i.test(bare)) {
    const hit = abs.find((a) => stripQH(a).endsWith("/" + bare));
    if (hit) return hit;

    // legacy fallback
    return `${UPLOADS_BASE}/uploads/${bare}`;
  }

  // otherwise use the basic logic (covers /uploads/..., uploads/..., /api paths, etc.)
  return normalizeMediaUrl(s);
};

const safeJSON = (x) => { try { return typeof x === "string" ? JSON.parse(x) : x; } catch { return null; } };
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pickFirst = (...vals) => {
  for (const v of vals) {
    if (v === 0) return 0;
    if (v === false || v == null) continue;
    const s = typeof v === "string" ? v.trim() : v;
    if (s !== "") return s;
  }
  return undefined;
};
const coalesce = (...vals) => vals.find((v) => v !== undefined && v !== null);

function getCaptionFrom(row) {
  const m = safeJSON(row?.metadata) || row?.metadata || {};
  return (
    pickFirst(
      row?.caption,
      row?.description,
      row?.text,
      m?.caption,
      m?.description,
      m?.text,
      m?.note
    ) || ""
  ).toString().trim();
}

function formatDateTimeCompact(input) {
  if (!input) return "";
  try {
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return String(input);

    const date = d.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const time = d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });

    return `${date} • ${time}`;
  } catch {
    return String(input);
  }
}


/* spot parsing */
function spotNameFrom(m) {
  return (
    m?.spot_name ||
    m?.spot ||
    m?.metadata?.spotName ||
    m?.metadata?.spot ||
    m?.resort ||
    m?.resort_name ||
    "Unknown Spot"
  );
}
function readLatLng(m) {
  const lat =
    m?.lat ?? m?.latitude ?? m?.metadata?.lat ?? m?.metadata?.latitude;
  const lng =
    m?.lng ?? m?.longitude ?? m?.metadata?.lng ?? m?.metadata?.longitude;
  const L = Number(lat), G = Number(lng);
  return Number.isFinite(L) && Number.isFinite(G) ? { lat: L, lng: G } : null;
}
function inferMapCtx(m) {
  const cands = [
    m?.map_ctx, m?.map, m?.sport, m?.metadata?.sport, m?.activity, m?.metadata?.activity,
  ].map((x) => String(x || "").toLowerCase());
  const hit = (n) => cands.some((c) => c.includes(n));
  if (hit("ski") || hit("snow")) return "snow";
  if (hit("surf")) return "surf";
  return "";
}
function buildSpotHref(mapCtx, m, spotName) {
  const p = readLatLng(m);
  const spotId =
    m?.spot_id || m?.spotId || m?.metadata?.spot_id || m?.metadata?.spotId || "";
  const base = mapCtx === "snow" ? "/skimap" : mapCtx === "surf" ? "/surfmap" : "/map";
  const qs = new URLSearchParams();
  if (spotId) qs.set("spotId", String(spotId));
  if (spotName) qs.set("spotName", String(spotName));
  if (p) {
    qs.set("lat", String(p.lat));
    qs.set("lng", String(p.lng));
  }
  if (mapCtx === "snow") qs.set("map", "ski");
  if (mapCtx === "surf") qs.set("map", "surf");
  return `${base}?${qs.toString()}`;
}

/* metadata → tiles */
function extractMetaTiles(data) {
  const m = safeJSON(data?.metadata) || {};
  const c = m?.conditions || {};
  const sport = String(pickFirst(data?.sport, m?.sport, c?.sport) || "").toLowerCase();
  const isSnow = sport === "ski" || sport === "snowboard" || sport === "snow";

  const add = (arr, key, icon, label, value) => {
    const v = pickFirst(value);
    if (v == null || v === "" || v === "Select…") return;
    if (!arr.some((t) => t.label === label)) arr.push({ key, icon, label, value: String(v) });
  };

  const out = [];
  add(
    out,
    "date",
    "📅",
    "Date",
    formatDateTimeCompact(pickFirst(m?.date, data?.date, data?.upload_time))
  );
  
  add(out, "caption", "📝", "Caption", pickFirst(data?.caption, m?.caption));

  if (isSnow) {
    const snow24 = pickFirst(
      data?.newSnow24h_cm, m?.newSnow24h_cm, c?.newSnow24h_cm,
      data?.new_snow_24h_cm, m?.new_snow_24h_cm, c?.new_snow_24h_cm
    );
    snow24 != null && add(out, "snow24", "❄️", "New Snow (24h)", `${snow24} cm`);
    add(out, "wind", "🌬️", "Wind", pickFirst(data?.wind, m?.wind, c?.wind, data?.windDirection, m?.windDirection, c?.windDirection));
    add(out, "surface", "⛷️", "Surface", pickFirst(data?.surface, m?.surface, c?.surface));
    add(out, "visibility", "👁️", "Visibility", pickFirst(data?.visibility, m?.visibility, c?.visibility));
    add(out, "avalanche", "⚠️", "Avalanche", pickFirst(data?.avalanche, m?.avalanche, c?.avalanche));
    add(out, "tempC", "🌡️", "Temp (°C)", pickFirst(data?.tempC, m?.tempC, c?.tempC, m?.temperature, c?.temperature));
  } else {
    add(out, "wave", "🌊", "Wave Height (ft)", pickFirst(m?.waveHeight, data?.wave_height));
    add(out, "weather", "⛅", "Weather", pickFirst(m?.weather, data?.weather));
    add(out, "wind", "🌬️", "Wind", pickFirst(m?.windDirection, data?.wind_direction));
    add(out, "crowd", "👥", "Crowd", pickFirst(m?.crowd, data?.crowd_level));
  }
// Tagging (from metadata.tagged_users / tagged_users / mentions)
const tagged = extractTaggedUsers(data);
if (tagged.length) {
  const handles = tagged
    .map((u) => (u.username || u.name || "").trim())
    .filter(Boolean);
  if (handles.length) {
    add(
      out,
      "tags",
      "🏷️",
      "Tagged",
      "@" + handles.join(" @")
    );
  }
}

  add(out, "spot", "📍", "Spot", spotNameFrom(data));
  return out;
}

function extractTaggedUsers(row) {
  const meta = safeJSON(row?.metadata) || row?.metadata || {};

  const source =
  (Array.isArray(meta.tagged_users) && meta.tagged_users) ||
  (Array.isArray(meta.mentions) && meta.mentions) ||
  (Array.isArray(meta.tagPositions) && meta.tagPositions) || // ✅ ADD THIS
  (Array.isArray(row?.tagged_users) && row.tagged_users) ||
  (Array.isArray(row?.mentions) && row.mentions) ||
  [];


  const out = [];
  const seen = new Set();

  for (const u of source) {
    if (!u) continue;
    const idRaw = u.id ?? u.user_id ?? u.owner_id ?? null;
    const id = Number.isFinite(+idRaw) ? +idRaw : null;
    const username =
      (u.username ||
        u.handle ||
        u.name ||
        u.display_name ||
        "").toString().trim();

    // skip completely empty
    if (!username && id == null) continue;

    const key = username || (id != null ? String(id) : null);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);

    out.push({
      id,
      username,
      name: username || (id != null ? `user${id}` : ""),
    });
  }

  return out;
}


/* NEW: read trim window (start/end in seconds) from metadata */
function getTrimWindow(row) {
  if (!row) return null;

  const meta = safeJSON(row.metadata) || row.metadata || {};
  const t = meta.trim || meta.clip || {};

  // Start seconds: support multiple key styles
  let start = Number(
    t.startSec ??
      t.start ??
      t.startTime ??
      t.start_seconds ??
      t.start_s ??
      meta.trim_start_s
  );

  // End seconds: support multiple key styles
  let end = Number(
    t.endSec ??
      t.end ??
      t.endTime ??
      t.end_seconds ??
      t.end_s ??
      meta.trim_end_s
  );

  // If end isn’t explicitly stored, try start + clip_seconds
  if (!Number.isFinite(end) && Number.isFinite(start)) {
    const clip = Number(t.clip_seconds ?? meta.clip_seconds);
    if (Number.isFinite(clip) && clip > 0) {
      end = start + clip;
    }
  }

  // Basic validation / clamping
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (!Number.isFinite(end) || end <= start) return null;

  return { startSec: start, endSec: end };
}





/* safe-area bottom offset */
function useBottomInset(extraBottom = 0) {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    // Guard for SSR / non-browser
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const measure = () => {
      let safe = 0;
      try {
        const probe = document.createElement("div");
        probe.style.position = "fixed";
        probe.style.height = "env(safe-area-inset-bottom)";
        probe.style.bottom = "0";
        probe.style.left = "0";
        probe.style.right = "0";
        probe.style.opacity = "0";
        probe.style.pointerEvents = "none";
        document.body.appendChild(probe);
        safe = parseFloat(getComputedStyle(probe).height) || 0;
        probe.remove();
      } catch {
        // ignore
      }

      const nav = Number(window.APP_BOTTOM_NAV_H || 0);
      const extra = Number(extraBottom || 0);
      setInset(Math.max(0, Math.round(safe + nav + extra)));
    };

    // initial + slight delayed re-measure
    measure();
    const t = setTimeout(measure, 60);

    const vv = window.visualViewport;
    vv && vv.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);

    return () => {
      vv && vv.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      clearTimeout(t);
    };
  }, [extraBottom]);

  return inset;
}



/* ───────────────────── styles ───────────────────── */
const rootBase = {
  position: "fixed",
  inset: 0,
  background: "#000",
  color: "#fff",
  zIndex: 1000,
  width: "100dvw",
  height: "var(--rvh, 100dvh)",
};

const feedBase = {
  height: "var(--rvh, 100dvh)",
  overflowY: "auto",
  scrollSnapType: "y mandatory",
  overscrollBehaviorY: "contain",
  WebkitOverflowScrolling: "touch",
};

const slideBase = {
  height: "var(--rvh, 100dvh)",
  width: "100dvw",
  position: "relative",
  scrollSnapStop: "always",
  background: "#000",
  scrollSnapAlign: "start",
  margin: 0,
  padding: 0,
};

const stageWindow = {
  position: "absolute",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  background: "#000",
  touchAction: "pan-y",
  zIndex: 1,         // <— stage layer
};

// Full-bleed media on phones, contain on desktop (but we’ll use cover in reels)
const mediaStyleForDevice = (fill = "cover") => ({
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: fill,
  objectPosition: "center",
  display: "block",
  WebkitBackfaceVisibility: "hidden",
  transform: "translateZ(0)",
});

/* Right action rail */
const fab = {
  width: 48,
  height: 48,
  borderRadius: 999,
  background: "rgba(18,18,18,.62)",
  color: "#fff",
  border: "1px solid rgba(255,255,255,.14)",
  cursor: "pointer",

  // ✅ iPad-safe centering (emoji/SVG/text)
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  lineHeight: 1,

  WebkitTapHighlightColor: "transparent",
  backdropFilter: "saturate(120%) blur(6px)",
  WebkitBackdropFilter: "saturate(120%) blur(6px)",
};


const creatorFab = {
  ...fab,
  padding: 0,
  border: "none",
  background: "transparent",
  overflow: "hidden",
  boxShadow: "none",
};

const railBase = {
  position: "absolute",
  right: "max(10px, env(safe-area-inset-right))",
  display: "grid",
  gap: 8,
  zIndex: 4,
};

const railCount = { fontSize: 11, marginTop: 3, opacity: 0.85 };

/* Close button (viewer) */
const closeBtn = {
  position: "fixed",
  top: "max(10px, env(safe-area-inset-top))",
  right: "max(10px, env(safe-area-inset-right))",
  width: 40,
  height: 40,
  borderRadius: 999, // match rail
  border: "1px solid rgba(255,255,255,.14)",
  background: "rgba(18,18,18,.62)",
  color: "#fff",
  cursor: "pointer",
  zIndex: 1500,
  pointerEvents: "auto",
  backdropFilter: "saturate(120%) blur(6px)",
  WebkitBackdropFilter: "saturate(120%) blur(6px)",
};


const modalHost = (z = 2600) => ({
  position: "fixed",
  inset: 0,
  zIndex: z,
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  paddingTop: "max(20px, env(safe-area-inset-top))",
paddingRight: "max(16px, env(safe-area-inset-right))",
paddingBottom: "max(20px, env(safe-area-inset-bottom))",
paddingLeft: "max(16px, env(safe-area-inset-left))",

  overscrollBehavior: "contain",
});

const modalInner = {
  width: "100%",
  maxWidth: 560,
  // ✅ don't force full height (this was breaking centering)
  height: "auto",
  maxHeight: "min(82vh, calc(100dvh - 120px))",
  margin: "0 auto",
  overflow: "auto",
  WebkitOverflowScrolling: "touch",
};



/* Bottom sheet */
const sheetWrap = (bottomOffset = 0) => ({
  position: "fixed",
  inset: 0,        // top:0, right:0, bottom:0, left:0
  zIndex: 2000,
  // optional: if you ever want to push the sheet up a bit:
  // paddingBottom: bottomOffset ? `${bottomOffset}px` : 0,
});



const sheetSurface = {
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  background: "rgba(20,20,22,.96)",
  color: "#fff",
  borderTopLeftRadius: 18,
  borderTopRightRadius: 18,
  boxShadow: "0 -8px 24px rgba(0,0,0,.45)",
  // ↓ give the panel its own safe-area padding; no separate spacer needed
  padding: "12px 12px calc(12px + env(safe-area-inset-bottom))",
  maxHeight: "78vh",
  overflow: "auto",
  WebkitOverflowScrolling: "touch",
};


const dragBar = { width: 64, height: 8, borderRadius: 999, background: "rgba(255,255,255,.28)", margin: "6px auto 12px" };
const tilesGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0,1fr))",
  gap: 10,
  padding: "6px 2px 0",
};

const tile = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  alignItems: "center",
  gap: 10,
  padding: 10,
  borderRadius: 14,
  background: "rgba(255,255,255,.055)",
  border: "1px solid rgba(255,255,255,.07)",
  fontSize: 13,
  lineHeight: 1.25,
};

const tileLabel = { opacity: 0.72, fontSize: 11 };
const tileValue = { fontWeight: 700 };

const toastBase = {
  position: "fixed", left: "50%", transform: "translateX(-50%)",
  background: "rgba(20,20,20,.9)", color: "#fff", padding: "10px 14px",
  borderRadius: 999, fontSize: 13, zIndex: 100,
};

/* ───────────────────── small components ───────────────────── */
function RailStack({ children }) {
  const isPhone = typeof window !== "undefined" && window.innerWidth < 768;
  const pos = isPhone
    ? { bottom: `calc(20px + env(safe-area-inset-bottom))` }
    : { top: "50%", transform: "translateY(-50%)" };
    return <div style={{ ...railBase, ...pos, alignItems: "center", gap: 10 }}>{children}</div>;

}

function RailBtn({ onClick, children, label, style }) {
  const stop = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (e?.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation();
  };
  const handle = (e) => { stop(e); onClick?.(e); };
  return (
    <button
      type="button"
      onClick={handle}
      onMouseDown={stop}
      onTouchStart={stop}
      style={{ ...fab, ...(style || {}) }}
      aria-label={label || "action"}
      title={label || undefined}
    >
      <span
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          lineHeight: 1,
          transform: "translateY(0px)",
        }}
      >
        {children}
      </span>
    </button>
  );

}

/* ───────── creator helpers ───────── */
function getAuthorInfo(m = {}) {
  const meta = safeJSON(m.metadata) || m.metadata || {};
  const candUsers = [
    m.user, m.owner, m.author, m.created_by, m.posted_by, m.u,
    meta.user, meta.owner
  ].filter(Boolean);
  const u = Object.assign({}, ...candUsers);

  const id = [
    m.user_id, m.owner_id, m.author_id, m.posted_by_id, m.created_by_id,
    m.userId, m.ownerId, m.authorId,
    meta.user_id, meta.owner_id,
    u.id, u.user_id, u.owner_id, u.author_id
  ].find((v) => v != null) ?? null;

  const username = [
    u.username, u.handle, u.display_name, u.name,
    m.username, m.owner_username, m.author_username,
    m.user_handle, m.owner_handle, m.author_handle,
    meta.username, meta.handle
  ].map((s) => (s ?? "").toString().trim()).find(Boolean) || "";

  const avatar = [
    u.profile_pic, u.avatar_url, u.photo_url, u.image_url,
    m.author_avatar, m.user_avatar, m.avatar_url, m.profile_pic,
    meta.avatar_url, meta.profile_pic
  ].map((s) => (s ? normalizeMediaUrl(s) : "")).find(Boolean) || "";

  return { id, username, avatar };
}
function useAuthorProfile(seedRow, isActive = true) {
  const seed = useMemo(() => getAuthorInfo(seedRow), [seedRow]);
  const [author, setAuthor] = useState(seed);

  // Keep local state in sync with incoming row
  useEffect(() => {
    setAuthor(seed);
  }, [seed]);

  useEffect(() => {
    let cancel = false;

    // Only fetch when this slide is active
    if (!isActive) return;
    if (!author?.id) return;
    if (author.username && author.avatar) return;

    (async () => {
      try {
        const { data } = await api.get(`/api/users/${author.id}`);
        const uname = (
          data?.username ||
          data?.handle ||
          data?.name ||
          data?.display_name ||
          ""
        )
          .toString()
          .trim();

        const pic = normalizeMediaUrl(
          data?.profile_pic ||
            data?.avatar_url ||
            data?.photo_url ||
            data?.image_url ||
            ""
        );

        if (cancel) return;

        setAuthor((cur) => ({
          id: cur?.id ?? author.id,
          username: uname || cur?.username || "",
          avatar: pic || cur?.avatar || "",
        }));
      } catch {
        if (!cancel) {
          // keep whatever we already had; no-op
          setAuthor((cur) => ({ ...cur }));
        }
      }
    })();

    return () => {
      cancel = true;
    };
  }, [author?.id, author?.username, author?.avatar, isActive]);

  return author;
}

/* ───────────────────── comments helpers ───────────────────── */
function getCommentText(obj) {
  return (
    pickFirst(
      obj?.text,
      obj?.comment,
      obj?.body,
      obj?.message,
      obj?.content,
      obj?.comment_text,
      obj?.payload?.text,
      obj?.data?.text
    ) ?? ""
  );
}

/* ───────────────────── BottomSheet + Details + Comments ───────────────────── */
/* ───────────────────── BottomSheet + Details + Comments ───────────────────── */

function BottomSheet({ open, onClose, bottomOffset = 0, title = "Details", children }) {
  const wrapRef = useRef(null);
  const startY = useRef(null);
  const curY = useRef(null);
  const lastT = useRef(0);
  const lastY = useRef(0);
  const THRESH = 90;
  const VEL = 0.5;

  useEffect(() => {
    if (!open) return;
    const el = wrapRef.current;
    if (!el) return;
    const surface = el.firstChild;

    const onTouchStart = (e) => {
      startY.current = e.touches[0].clientY;
      curY.current = startY.current;
      lastT.current = Date.now();
      lastY.current = startY.current;
    };

    const onTouchMove = (e) => {
      curY.current = e.touches[0].clientY;
      const dy = Math.max(0, curY.current - startY.current);
      surface.style.transform = `translateY(${dy}px)`;
      const now = Date.now();
      if (now - lastT.current > 16) {
        lastT.current = now;
        lastY.current = curY.current;
      }
    };

    const finish = () => {
      const dy = Math.max(0, (curY.current ?? 0) - (startY.current ?? 0));
      const dt = Math.max(1, Date.now() - lastT.current);
      const v = Math.abs((curY.current ?? 0) - lastY.current) / dt;
      if (dy > THRESH || v > VEL) onClose?.();
      else {
        surface.style.transition = "transform .18s ease";
        surface.style.transform = "translateY(0)";
        setTimeout(() => {
          if (surface) surface.style.transition = "";
        }, 200);
      }
      startY.current = curY.current = null;
    };

    surface.addEventListener("touchstart", onTouchStart, { passive: true });
    surface.addEventListener("touchmove", onTouchMove, { passive: true });
    surface.addEventListener("touchend", finish, { passive: true });
    surface.addEventListener("touchcancel", finish, { passive: true });

    return () => {
      surface.removeEventListener("touchstart", onTouchStart);
      surface.removeEventListener("touchmove", onTouchMove);
      surface.removeEventListener("touchend", finish);
      surface.removeEventListener("touchcancel", finish);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={wrapRef}
      style={{
        ...sheetWrap(bottomOffset),
        background: "rgba(0,0,0,.35)",
        pointerEvents: "auto",
      }}
      // ✅ Only close when clicking the *backdrop*, not inside content
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      // ✅ Block touch events from bubbling up to ReelViewer’s swipe handler
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      aria-modal="true"
      role="dialog"
    >
      <div
        style={sheetSurface}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button inside the sheet */}
        <button
          aria-label="Close"
          onClick={onClose}
          style={{
            position: "absolute",
            top: 6,
            right: 8,
            background: "transparent",
            border: "none",
            color: "#fff",
            fontSize: 18,
            lineHeight: 1,
            cursor: "pointer",
            zIndex: 3,
          }}
        >
          ✖
        </button>

        <div style={dragBar} />
        <div style={{ padding: "0 6px 8px", fontWeight: 700 }}>{title}</div>
        {children}
        
      </div>
    </div>
  );
}


function DetailsSheet({
  open,
  onClose,
  bottomOffset = 0,
  tiles = [],
  onOpenSpot,
  actionsNode,
}) {


  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleRef = useRef(null);
  useEffect(() => {
    if (!open || !handleRef.current) return;
    let lastTap = 0;
    const el = handleRef.current;
    const onTap = () => {
      const now = Date.now();
      if (now - lastTap < 300) onClose?.();
      lastTap = now;
    };
    el.addEventListener("click", onTap);
    return () => el.removeEventListener("click", onTap);
  }, [open, onClose]);

  return (
    <BottomSheet open={open} onClose={onClose} bottomOffset={bottomOffset} title="Details">
      <div style={{ position: "relative", paddingTop: 8 }}>
        <div
          ref={handleRef}
          aria-label="Drag handle"
          title="Drag down to close (double-tap to close)"
          style={{ width: 64, height: 6, borderRadius: 999, background: "rgba(255,255,255,.25)", margin: "0 auto 12px" }}
        />


<div style={tilesGrid}>
  {tiles.map((t) => {
    const isSpot = t.key === "spot";
    const canOpenSpot = isSpot && typeof onOpenSpot === "function";


    // For all normal tiles: render a normal div
    if (!canOpenSpot) {
      return (
        <div key={t.key} style={tile} aria-label={`${t.label} ${t.value}`}>
          <div style={{ fontSize: 20 }}>{t.icon}</div>
          <div>
            <div style={tileLabel}>{t.label}</div>
            <div style={tileValue}>{t.value}</div>
          </div>
        </div>
      );
    }

    // For Spot tile only: render as a tile-sized button
    return (
      <button
        key={t.key}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenSpot(e);

        }}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        style={{
          ...tile,
          cursor: "pointer",
          textAlign: "left",
          width: "100%",
          appearance: "none",
          WebkitAppearance: "none",
          background: tile.background,
          color: "inherit",
        }}
        aria-label={`Open spot on map: ${t.value}`}
        title="Open spot on map"
      >
        <div style={{ fontSize: 20 }}>{t.icon}</div>
        <div>
          <div style={tileLabel}>{t.label}</div>
          <div style={tileValue}>
            {t.value} {"↗"}
          </div>
        </div>
      </button>
    );
  })}
</div>

{actionsNode ? <div style={{ marginTop: 10 }}>{actionsNode}</div> : null}


      </div>
    </BottomSheet>
  );
}

function CommentsSheet({ open, onClose, videoId, bottomOffset = 0, disabled = false, onDisabled }) {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [items, setItems] = useState([]);
  const [text, setText] = useState("");
  const listRef = useRef(null);

  const token = localStorage.getItem("token");
  const auth = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

  useEffect(() => {
    if (disabled && open) onDisabled?.();
  }, [disabled, open, onDisabled]);

  const fmtTime = (d) => {
    try {
      const dt = new Date(d);
      const hh = dt.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit" });
      const mon = dt.toLocaleString(undefined, { month: "short" });
      const day = dt.toLocaleString(undefined, { day: "2-digit" });
      return `${mon} ${day}, ${hh}`;
    } catch {
      return "";
    }
  };

  function Avatar({ name = "", src, size = 44 }) {
    const [err, setErr] = useState(false);
    const initial =
      (name || "")
        .trim()
        .replace(/\s+/g, " ")
        .split(" ")
        .map((p) => p[0])
        .filter(Boolean)
        .join("")
        .slice(0, 1)
        .toUpperCase() || "•";
    const url = !err && src ? normalizeMediaUrl(src) : null;

    if (url) {
      return (
        <img
          src={url}
          alt=""
          width={size}
          height={size}
          onError={() => setErr(true)}
          style={{
            width: size, height: size, borderRadius: size, objectFit: "cover",
            border: "1px solid rgba(255,255,255,.18)", background: "#222", display: "block",
          }}
        />
      );
    }
    return (
      <div
        aria-hidden
        style={{
          width: size, height: size, borderRadius: size, display: "grid", placeItems: "center",
          background: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.12)", fontWeight: 800, color: "#fff",
        }}
      >
        {initial}
      </div>
    );
  }

  useEffect(() => {
    if (!open || !videoId || disabled) return;
    let cancel = false;
    (async () => {
      setLoading(true);
      try {
        const r = await api.get(`/api/videos/${videoId}/comments`, auth);
        if (cancel) return;
        const raw = Array.isArray(r.data) ? r.data : (r.data?.items || []);
        const normalized = raw.map((c) => {
          const user = c.user || c.author || {};
          const name =
            pickFirst(
              c.author_name,
              c.author_username,
              user.display_name,
              user.username,
              user.name,
              c.username,
              c.name,
              c.first_name && c.last_name ? `${c.first_name} ${c.last_name}` : null,
              user.first_name && user.last_name ? `${user.first_name} ${user.last_name}` : null
            ) || "User";
          const avatarRaw = pickFirst(
            c.author_avatar, user.avatar_url, user.photo_url, user.image_url, user.profile_image,
            user.profile_pic, c.avatar_url, c.photo_url, c.image_url, c.profile_pic
          );
          return {
            id: c.id ?? c._id ?? `${Date.now()}-${Math.random()}`,
            text: getCommentText(c),
            created_at: pickFirst(c.created_at, c.CreatedAt, c.timestamp) || null,
            author_name: name,
            author_avatar: avatarRaw ? normalizeMediaUrl(avatarRaw) : null,
          };
        });
        setItems(normalized);
      } catch (e) {
        console.error("GET /comments failed", e);
        setItems([]);
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, videoId, token, disabled]);

  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [items.length, open]);

  const send = async () => {
    if (disabled) { onDisabled?.(); return; }
    const body = text.trim();
    if (!body || submitting) return;
    if (!token) { alert("Please sign in to comment."); return; }

    const optimistic = {
      id: `tmp-${Date.now()}`,
      text: body,
      created_at: new Date().toISOString(),
      author_name:
        pickFirst(localStorage.getItem("display_name"), localStorage.getItem("username")) || "You",
      author_avatar: normalizeMediaUrl(
        pickFirst(localStorage.getItem("profile_pic"), localStorage.getItem("avatar_url")) || ""
      ),
      _optimistic: true,
    };
    setItems((cur) => [...cur, optimistic]);
    setText("");
    setSubmitting(true);

    try {
      const { data } = await api.post(`/api/videos/${videoId}/comments`, { text: body }, auth);
      setItems((cur) =>
        cur.map((c) =>
          c.id === optimistic.id
            ? {
                id: data?.id ?? c.id,
                text: getCommentText(data) || body,
                created_at: pickFirst(data?.created_at, data?.CreatedAt, data?.timestamp, c.created_at),
                author_name:
                  pickFirst(
                    data?.author_name,
                    data?.author_username,
                    data?.user?.display_name,
                    data?.user?.username
                  ) || c.author_name,
                author_avatar: normalizeMediaUrl(
                  pickFirst(
                    data?.author_avatar,
                    data?.user?.profile_pic,
                    data?.user?.avatar_url,
                    data?.user?.photo_url
                  ) || c.author_avatar
                ),
              }
            : c
        )
      );
    } catch (e) {
      console.error("POST /comments failed", e);
      const status = e?.response?.status;
      setItems((cur) => cur.filter((c) => c.id !== optimistic.id));
      setText(body);
      if (status === 401) alert("Please sign in to comment.");
      else if (status === 403) onDisabled?.();
      else if (status === 400) alert("Comment can’t be empty.");
      else alert("Couldn’t post your comment. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} bottomOffset={bottomOffset} title="Comments">
      <div style={{ padding: "0 8px 8px" }}>
        {disabled ? (
          <div style={{ opacity: 0.8, paddingTop: 8 }}>Comments are disabled by the owner.</div>
        ) : loading ? (
          <div style={{ opacity: 0.7, paddingTop: 8 }}>Loading…</div>
        ) : items.length === 0 ? (
          <div style={{ opacity: 0.7, paddingTop: 8 }}>No comments yet. Be the first!</div>
        ) : (
          <div
            ref={listRef}
            style={{ display: "grid", gap: 10, marginBottom: 8, maxHeight: 260, overflowY: "auto", paddingTop: 8 }}
          >
            {items.map((c) => (
              <div key={c.id} style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: 12 }}>
                <Avatar name={c.author_name} src={c.author_avatar} />
                <div
                  style={{
                    background: "rgba(255,255,255,.06)",
                    border: "1px solid rgba(255,255,255,.08)",
                    borderRadius: 12,
                    padding: "10px 12px",
                    opacity: c._optimistic ? 0.6 : 1,
                  }}
                >
                  <div style={{ display: "flex", gap: 8, alignItems: "baseline", marginBottom: 6 }}>
                    <div style={{ fontWeight: 800 }}>{c.author_name || "Someone"}</div>
                    {c.created_at && <div style={{ fontSize: 12, opacity: 0.7 }}>{fmtTime(c.created_at)}</div>}
                  </div>
                  <div style={{ fontSize: 14, lineHeight: 1.4 }}>{c.text}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Write a comment…"
            disabled={submitting}
            style={{
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,.18)",
              background: "rgba(255,255,255,.08)",
              color: "#fff",
              padding: "10px 12px",
              outline: "none",
            }}
          />
          <button
            onClick={send}
            disabled={submitting || !text.trim()}
            style={{
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,.18)",
              background: submitting ? "rgba(40,160,255,.5)" : "rgba(40,160,255,.9)",
              color: "#fff",
              padding: "10px 14px",
              fontWeight: 700,
            }}
          >
            {submitting ? "Sending…" : "Send"}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}

/* ───────────────────── misc UI ───────────────────── */

function SpotPill({ data, navigate, ctx }) {
  const mapCtx =
    ctx === "snow" ? "snow" : ctx === "surf" ? "surf" : inferMapCtx(data) || "surf";

  const name = spotNameFrom(data);
  const href = buildSpotHref(mapCtx, data, name);

  const goto = (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const p = readLatLng(data);
      const spotId =
        data?.spot_id || data?.spotId || data?.metadata?.spot_id || data?.metadata?.spotId || "";
      if (spotId) localStorage.setItem("mapFocusSpotId", String(spotId));
      if (name) localStorage.setItem("mapFocusSpot", String(name));
      if (p) {
        localStorage.setItem("mapFocusLat", String(p.lat));
        localStorage.setItem("mapFocusLng", String(p.lng));
      }
      localStorage.setItem("mapFocusSport", mapCtx === "snow" ? "ski" : "surf");
    } catch {}
    navigate(href);
  };

  return (
    <a
      href={href}
      onClick={goto}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        pointerEvents: "auto",
        textDecoration: "none",
        background: "rgba(20,20,20,.85)",
        color: "#fff",
        padding: "10px 14px",
        borderRadius: 16,
        border: "1px solid rgba(255,255,255,.18)",
        fontWeight: 800,
        fontSize: 14,
        boxShadow: "0 8px 20px rgba(0,0,0,.35)",
      }}
      title={`Open ${name} on map`}
    >
      📍 {name}
    </a>
  );
}

/* ───────────────────── main component ───────────────────── */

export default function ReelViewer({
  items,
  item,
  startIndex = 0,
  startId: startIdProp,
  onClose,
  extraBottom = 0,
  showClose = true,
  snapAlign = "center",
  onIndexChange,
}) {
  const { ctx } = useParams();
  const [search] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const fromSource = location.state?.from || search.get("source") || null;

  const rootRef = useRef(null);
  const bottomInset = useBottomInset(extraBottom);
  
  const handleClose = useCallback(() => {
    // If parent supplied an onClose, honor it
    if (onClose) {
      onClose();
      return;
    }

    // If this reel was opened from the alerts bell, don't rely on history.
    // Just go back to the main map appropriate for the context.
    if (fromSource === "alerts") {
      const baseFromAlerts = ctx === "snow" ? "/skimap" : "/surfmap";
      navigate(baseFromAlerts, { replace: true });
      return;
    }

    // Otherwise: normal behavior – go back in SPA history when possible
    if (
      typeof window !== "undefined" &&
      window.history &&
      window.history.length > 1
    ) {
      navigate(-1);
      return;
    }

    // Hard fallback: send them to the appropriate map
    const base = ctx === "snow" ? "/skimap" : "/surfmap";
    navigate(base, { replace: true });
  }, [onClose, navigate, ctx, fromSource]);



  // hide bottom nav while open
  useEffect(() => {
    const nav =
      document.querySelector("[data-bottom-nav]") ||
      document.querySelector(".bottom-nav") ||
      document.querySelector("#bottom-nav") ||
      document.querySelector("#bottomNav");

         // Save and zero-out the app's bottom-nav height while the reel is open
   const prevNavH = Number(window.APP_BOTTOM_NAV_H || 0);
   window.APP_BOTTOM_NAV_H = 0;
   // If you use a CSS variable elsewhere, zero that too
   const prevCssNavH = getComputedStyle(document.documentElement).getPropertyValue("--app-bottom-nav");
   document.documentElement.style.setProperty("--app-bottom-nav", "0px");


    if (nav) {
      nav.dataset.prevStyle = nav.getAttribute("style") || "";
      nav.style.transform = "translateY(110%)";
      nav.style.opacity = "0";
      nav.style.pointerEvents = "none";
      nav.style.transition = "transform 160ms ease, opacity 160ms ease";
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("reel-open");

       // Recompute insets now that nav height is zeroed
   try { window.dispatchEvent(new Event("resize")); } catch {}


    return () => {
      if (nav) {
        nav.setAttribute("style", nav.dataset.prevStyle || "");
        delete nav.dataset.prevStyle;
      }
      document.body.style.overflow = prevOverflow;
      document.body.classList.remove("reel-open");
           // Restore previous bottom-nav height and CSS var
           window.APP_BOTTOM_NAV_H = prevNavH;
           if (prevCssNavH != null) {
             document.documentElement.style.setProperty("--app-bottom-nav", prevCssNavH.trim() || "0px");
           }
           try { window.dispatchEvent(new Event("resize")); } catch {}

    };
  }, []);

   // lock a reliable viewport height for iOS (don’t shrink on keyboard)
   useEffect(() => {
    let initial = null;

    const applyVH = () => {
      const current =
        (window.visualViewport?.height) ||
        window.innerHeight ||
        document.documentElement.clientHeight;

      if (initial == null) {
        // first measurement becomes our baseline
        initial = current;
      }

      const h = Math.max(initial, current);
      document.documentElement.style.setProperty("--rvh", `${Math.round(h)}px`);
      requestAnimationFrame(() => {
        // keep the current slide perfectly aligned when the viewport shifts
        try {
          if (feedRef.current) {
            // inline snap (no dependency on snapToIndex being defined yet)
            const el = feedRef.current;
            const child = el.children?.[activeIndex];
            if (child) el.scrollTo({ top: child.offsetTop, behavior: "auto" });
          }
        } catch {}
      });
      
    };

    applyVH();
    window.visualViewport?.addEventListener("resize", applyVH);
    window.addEventListener("resize", applyVH);

    return () => {
      window.visualViewport?.removeEventListener("resize", applyVH);
      window.removeEventListener("resize", applyVH);
    };
  }, []);


  // Remember profile origin
  useEffect(() => {
    try {
      const ref = document.referrer || "";
      if (/(\/u\/|\/users\/|\/profile\/|\/me)(\/|$)/i.test(ref)) {
        const url = new URL(ref, window.location.origin);
        sessionStorage.setItem("profile_href", url.pathname + url.search + url.hash);
      }
    } catch {}
  }, []);

  // Post-edit redirect
  useEffect(() => {
    const refreshId = search.get("refreshId");
    if (!refreshId) return;
    const explicit = location.state?.profileHref;
    const saved = (() => {
      try { return sessionStorage.getItem("profile_href") || null; } catch { return null; }
    })();
    const FALLBACK_PROFILE = "/me";
    const target = explicit || saved || FALLBACK_PROFILE;
    navigate(target, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // Settings (likes/comments visibility)
    // Settings (likes/comments visibility)
    const [userSettings, setUserSettings] = useState(() => {
      // Initialize from a simple global cache if present
      if (typeof window !== "undefined" && window.__snurfedUserSettings) {
        return window.__snurfedUserSettings;
      }
      return null;
    });
  
    useEffect(() => {
      let cancel = false;
  
      // Don't hit /api/settings/me if user isn't logged in
      const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
      if (!token) {
        setUserSettings(null);
        return;
      }
  
      // If we already fetched settings in this session, reuse them
      if (typeof window !== "undefined" && window.__snurfedUserSettings) {
        setUserSettings(window.__snurfedUserSettings);
        return;
      }
  
      (async () => {
        try {
          const { data } = await api.get("/api/settings/me", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (cancel) return;
          const val = data || null;
          setUserSettings(val);
          if (typeof window !== "undefined") {
            window.__snurfedUserSettings = val;
          }
        } catch {
          if (!cancel) setUserSettings(null);
        }
      })();
  
      return () => {
        cancel = true;
      };
    }, []);
  

  // Accept list via props OR navigation state
  const stateList = Array.isArray(location.state?.list) ? location.state.list : null;
  const stateIndexRaw = location.state?.index;
  const stateIndex = Number.isFinite(+stateIndexRaw) ? +stateIndexRaw : null;
  const stateStartId = location.state?.startId || location.state?.id || null;

  const [slides, setSlides] = useState(() =>
    (Array.isArray(items) && items.length ? items : null) ||
    (stateList && stateList.length ? stateList : null) ||
    (item ? [item] : [])
  );

  const initialIndexPref = stateIndex != null ? stateIndex : startIndex;
  const [initialIndex, setInitialIndex] = useState(initialIndexPref);

  const feedRef = useRef(null);
  const [toast, setToast] = useState("");
  const [activeIndex, setActiveIndex] = useState(initialIndexPref || 0);

  // ───────── Sound policy (iOS): autoplay muted, unmute only after a user gesture ─────────
const [soundOn, setSoundOn] = useState(() => {
  try {
    const v = localStorage.getItem("rv_sound_on");
    return v == null ? true : v === "1";
  } catch {
    return true;
  }
});

// “Unlocked” means the user has performed a gesture inside the viewer (tap 🔊 or tap the stage).
// Only then can we reliably enable audio on iOS/iPadOS.
const [audioUnlocked, setAudioUnlocked] = useState(false);

useEffect(() => {
  try {
    localStorage.setItem("rv_sound_on", soundOn ? "1" : "0");
  } catch {}
}, [soundOn]);


  // ───── Predictive preloading pool (hidden videos) ─────
  const debugPreload = useMemo(() => (search.get("debugPreload") || "") === "1", [search]);
  const preARef = useRef(null);
  const preBRef = useRef(null);
  const preloadAbortRef = useRef({ a: null, b: null, full: null });

  const nextPreloadItems = useMemo(() => {
    const list = Array.isArray(slides) ? slides : [];
    const a = list[activeIndex + 1] || null;
    const b = list[activeIndex + 2] || null;
  
    const norm = (row) => {
      if (!row) return null;
      const p = pickMediaSources(row);
      const src = normalizeMediaUrlForRow(row, p?.src);
      const poster = normalizeMediaUrlForRow(row, p?.poster);
      return { row, kind: p?.kind, src, poster };
    };
  
    return { a: norm(a), b: norm(b) };
  }, [slides, activeIndex]);
  
  // Kick predictive preloading on each activeIndex change
  useEffect(() => {
    // abort any in-flight prefetches
    try { preloadAbortRef.current.a?.abort?.(); } catch {}
    try { preloadAbortRef.current.b?.abort?.(); } catch {}
    try { preloadAbortRef.current.full?.abort?.(); } catch {}

    const acA = new AbortController();
    const acB = new AbortController();
    const acFull = new AbortController();
    preloadAbortRef.current = { a: acA, b: acB, full: acFull };

    const preA = preARef.current;
    const preB = preBRef.current;

    const clearEl = (el) => {
      if (!el) return;
      try { el.pause?.(); } catch {}
      try { el.removeAttribute("src"); } catch {}
      try { el.load?.(); } catch {}
    };

    const primeEl = (el, url, mode = "auto") => {
      if (!el || !url) return;
      try {
        // ✅ set crossOrigin BEFORE src for best iOS/Safari behavior
        try { el.crossOrigin = "anonymous"; } catch {}
        el.preload = mode;
        el.muted = true;
        el.playsInline = true;
    
        if (el.src !== url) el.src = url;
        el.load?.();
      } catch {}
    };
    

    const schedule = (fn) => {
      const ric = typeof window !== "undefined" ? window.requestIdleCallback : null;
      if (typeof ric === "function") return { kind: "ric", id: ric(fn, { timeout: 700 }) };
      return { kind: "to", id: setTimeout(fn, 0) };
    };
    const cancel = (h) => {
      if (!h) return;
      if (h.kind === "ric" && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(h.id);
      if (h.kind === "to") clearTimeout(h.id);
    };

    const A = nextPreloadItems?.a;
    const B = nextPreloadItems?.b;

    if (debugPreload) {
      console.log("[preload] activeIndex", activeIndex, {
        a: A ? { kind: A.kind, src: A.src } : null,
        b: B ? { kind: B.kind, src: B.src } : null,
        effectiveType: (typeof navigator !== "undefined" && navigator.connection?.effectiveType) || "",
        saveData: (typeof navigator !== "undefined" && navigator.connection?.saveData) || false,
      });
    }

    // If next item is HLS, don’t keep old MP4 in hidden preloaders
    if (A?.src && _isHls(A.src)) clearEl(preA);
    if (B?.src && _isHls(B.src)) clearEl(preB);

    const hA = schedule(async () => {
      if (!A?.src) return;

      // ✅ avoid competing with current reel startup
      await new Promise((r) => setTimeout(r, isMobile() ? 350 : 220));


      // ✅ cheap poster warm
      if (A?.poster) {
        try { const img = new Image(); img.src = A.poster; } catch {}
      }

      if (_isHls(A.src)) {
        _prefetchHlsFirstSegment(A.src, acA.signal).catch(() => {});
        return;
      }

      // MP4/MOV: preload element + warm tiny range (first ~0.5MB) for “first seconds”
      primeEl(preA, A.src, "auto");
      _warmVideoEl(preA).catch(() => {});
      _backgroundFetchFullFile(A.src, {
        signal: acFull.signal,
        rangeBytes: _rangeWarmBytes(),
      }).catch(() => {});      
    });

    const hB = schedule(async () => {
      if (!B?.src) return;

      if (_isHls(B.src)) {
        _prefetchHlsFirstSegment(B.src, acB.signal).catch(() => {});
        return;
      }

      // second-next: metadata only (light)
      primeEl(preB, B.src, "metadata");
    });

    return () => {
      cancel(hA);
      cancel(hB);
      try { acA.abort(); } catch {}
      try { acB.abort(); } catch {}
      try { acFull.abort(); } catch {}
    };
  }, [activeIndex, nextPreloadItems, debugPreload]);


  const toastTimerRef = useRef(null);

const showToast = useCallback((msg) => {
  setToast(msg);
  if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  toastTimerRef.current = setTimeout(() => setToast(""), 1400);
}, []);

useEffect(() => {
  return () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  };
}, []);


  // Anchor keep-opened id
  const anchorIdRef = useRef(null);
  const setAnchorId = (id) => {
    anchorIdRef.current = id;
    try { sessionStorage.setItem("reel_anchor_id", String(id)); } catch {}
  };
  const getAnchorId = () => {
    const fromState = stateStartId;
    if (fromState) return String(fromState);
    try { return sessionStorage.getItem("reel_anchor_id"); } catch { return null; }
  };

  const feedKey = useMemo(() => {
    const toNum = (v) => (Number.isFinite(+v) ? +v : null);
    const near = (search.get("near") || "").toLowerCase() === "1";
    const mode = (search.get("mode") || "").toLowerCase();
    const radiusKm = toNum(search.get("radiusKm")) ?? null;
    const spotId = search.get("spotId") || search.get("spot_id") || null;
    const spotKey = search.get("spotKey") || search.get("spot_key") || null;
    const lat = toNum(search.get("lat"));
    const lng = toNum(search.get("lng"));
    const sportQuery = (search.get("sport") || "").toLowerCase();
    const sportFromPath = ctx === "snow" ? "ski" : ctx === "surf" ? "surf" : "";
    const sport = (sportQuery || sportFromPath || "").toLowerCase();
    const source = (search.get("source") || "").toLowerCase();

    // include spotKey so each spot's stories get their own feed
    return JSON.stringify({
      ctx,
      near,
      mode,
      radiusKm,
      spotId,
      spotKey,
      lat,
      lng,
      sport,
      source,
    });
  }, [search, ctx]);

 
    // Fetch list if needed (deep-link aware: /api/videos?id=… first)
    useEffect(() => {
      // If we already have items from props/state, don't fetch
      if (
        (Array.isArray(items) && items.length) ||
        (stateList && stateList.length) ||
        slides?.length
      ) {
        return;
      }
  
      let cancelled = false;
  
      const toNum = (v) => (Number.isFinite(+v) ? +v : null);
      const nearFlag = (search.get("near") || "").toLowerCase() === "1";
      const modeParam = (search.get("mode") || "").toLowerCase();
      const radiusKm = toNum(search.get("radiusKm")) ?? 20;
      const spotId = search.get("spotId") || search.get("spot_id") || null;
      const spotKey = search.get("spotKey") || search.get("spot_key") || null;
      const lat = toNum(search.get("lat"));
      const lng = toNum(search.get("lng"));
      const sportQuery = (search.get("sport") || "").toLowerCase();
      const sportFromPath =
        ctx === "snow" ? "ski" : ctx === "surf" ? "surf" : "";
      const sport = (sportQuery || sportFromPath || "").toLowerCase();
      const source = (search.get("source") || "").toLowerCase();
  
      // 🔹 unified id for deep links
      const startIdQ = search.get("startId");
      const idFromQuery =
        search.get("id") ||
        search.get("vid") ||
        search.get("media") ||
        startIdQ ||
        null;
  
      const haveLatLng = Number.isFinite(lat) && Number.isFinite(lng);
  
      // NEW: stories mode from StoriesFeed (e.g. /reels/surf?mode=stories&spotKey=...)
      const storiesMode = modeParam === "stories" && !!spotKey;
  
      const spotMode =
        !storiesMode &&
        (Boolean(spotId) || (haveLatLng && modeParam === "spot"));
  
      const nearbyMode =
        !storiesMode &&
        (nearFlag || modeParam === "nearby" || (!spotMode && haveLatLng));
  
      const paramsBase = { limit: 24 };
      if (sport && sport !== "all") paramsBase.sport = sport;
  
      const tryList = async (attempts) => {
        for (const a of attempts) {
          try {
            const r = await api.get(a.url, {
              params: a.params,
              headers: a.headers,
            });
            const json = r.data;
            const arr = Array.isArray(json?.items)
              ? json.items
              : Array.isArray(json?.results)
              ? json.results
              : Array.isArray(json)
              ? json
              : [];
            if (arr.length) return arr;
          } catch {
            // ignore and try next
          }
        }
        return [];
      };
  
      (async () => {
        let data = [];
  
        // 1) Deep-link / notification case first: ?startId= / ?media= / ?vid= / ?id=
        if (idFromQuery) {
          data = await tryList([
            {
              url: "/api/videos",
              params: { id: idFromQuery },
            },
          ]);
        } else if (source === "saved") {
          // 2) Saved media feed
          const token = localStorage.getItem("token") || "";
          const headers = token
            ? { Authorization: `Bearer ${token}` }
            : undefined;
  
          data = await tryList([
            { url: "/api/saved-media", params: {}, headers },
            { url: "/api/saved", params: {}, headers },
            { url: "/api/bookmarks", params: {}, headers },
          ]);
        } else if (storiesMode && spotKey) {
          // 3) Spot-based STORY reels (from StoriesFeed)
          const attempts = [
            {
              url: "/api/videos-by-spot",
              params: { ...paramsBase, mode: "stories", spotKey },
            },
            {
              // fallback: same endpoint without mode flag, just in case
              url: "/api/videos-by-spot",
              params: { ...paramsBase, spotKey },
            },
          ];
          data = await tryList(attempts);
        } else if (spotMode) {
          // 4) Spot-based reels (non-story)
          const attempts = [];
          if (spotId) {
            attempts.push(
              {
                url: "/api/media/by-spot",
                params: { ...paramsBase, spotId },
              },
              {
                url: "/api/videos",
                params: { ...paramsBase, spot_id: spotId },
              }
            );
          } else if (haveLatLng) {
            attempts.push({
              url: "/api/media/at",
              params: { ...paramsBase, lat, lng, exact: 1 },
            });
          }
          data = await tryList(attempts);
        } else if (nearbyMode) {
          // 5) Nearby mode
          data = await tryList([
            {
              url: "/api/media/nearby",
              params: { ...paramsBase, lat, lng, radius_km: radiusKm },
            },
          ]);
        } else {
          // 6) Generic fallback feed
          data = await tryList([
            {
              url: "/api/videos",
              params: paramsBase,
            },
          ]);
        }
  
        if (cancelled) return;
  
        const norm = (row) => ({
          ...row,
          id: row.id ?? row.media_id ?? row.post_id ?? row.item_id,
          image_url: row.image_url ?? row.image,
          video_url: row.video_url ?? row.media_url ?? row.video,
          thumbnail_url:
            row.thumbnail_url ?? row.thumb ?? row?.metadata?.thumbnailUrl,
        });
  
        const list = data
          .map(norm)
          .filter((x) => x.id || x.image_url || x.video_url);
  
        // If we still got nothing, keep "No media available"
        if (!list.length) {
          setSlides([]);
          setInitialIndex(0);
          return;
        }
  
        // Try to position on requested id (deep link)
        const urlStart =
          startIdQ ||
          search.get("vid") ||
          search.get("media") ||
          search.get("id") ||
          null;
  
        let idx = 0;
        if (urlStart) {
          const byId = list.findIndex(
            (d) => d.id != null && String(d.id) === String(urlStart)
          );
          if (byId >= 0) idx = byId;
        }
  
        setSlides(list);
        setInitialIndex(idx);
        if (list[idx]?.id != null) setAnchorId(list[idx].id);
      })();
  
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [feedKey, items, stateList, slides?.length, ctx, search]);
  


  // Use provided list & anchor by id
  useEffect(() => {
    const input =
      (Array.isArray(items) && items.length ? items : null) ||
      (stateList && stateList.length ? stateList : null) ||
      (item ? [item] : null);

    if (!input) return;

    const list = input.map((row) => ({
      ...row,
      id: row.id ?? row.media_id ?? row.post_id ?? row.item_id,
      image_url: row.image_url ?? row.image,
      video_url: row.video_url ?? row.media_url ?? row.video,
      thumbnail_url: row.thumbnail_url ?? row.thumb ?? row?.metadata?.thumbnailUrl,
    }));

    const urlStart = search.get("startId") || search.get("vid") || null;
    const desiredId =
      stateStartId ??
      startIdProp ??
      urlStart ??
      anchorIdRef.current ??
      list[(stateIndex != null ? stateIndex : startIndex)]?.id ??
      null;

    let idx = 0;
    if (desiredId != null) {
      const j = list.findIndex((d) => String(d.id) === String(desiredId));
      idx = j >= 0 ? j : clamp(stateIndex != null ? stateIndex : startIndex, 0, Math.max(0, list.length - 1));
    } else {
      idx = clamp(stateIndex != null ? stateIndex : startIndex, 0, Math.max(0, list.length - 1));
    }

    setSlides(list);
    setInitialIndex(idx);
    setActiveIndex(idx); // ⬅️ new
    if (list[idx]?.id != null) setAnchorId(list[idx].id);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, item, stateList, stateIndex, startIndex, startIdProp, stateStartId, search]);

// ---- snap helpers (robust on iOS) ----
const getSnapTopForChild = useCallback((el, child) => {
  if (!el || !child) return 0;
  const align = snapAlign === "end" ? "end" : snapAlign === "start" ? "start" : "center";
  const extra =
    align === "center"
      ? (el.clientHeight - child.clientHeight) / 2
      : align === "end"
      ? (el.clientHeight - child.clientHeight)
      : 0;
  return child.offsetTop - Math.max(0, extra);
}, [snapAlign]);

const findNearestIndex = useCallback((el) => {
  if (!el) return 0;
  const kids = el.children;
  const n = kids.length || 0;
  if (!n) return 0;

  const centerY = el.scrollTop + el.clientHeight / 2;

  let best = 0;
  let bestDist = Infinity;

  for (let i = 0; i < n; i++) {
    const c = kids[i];
    const cCenter = c.offsetTop + c.clientHeight / 2;
    const d = Math.abs(cCenter - centerY);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}, []);

const snapToIndex = useCallback((idx, behavior = "auto") => {
  const el = feedRef.current;
  if (!el) return;
  const child = el.children?.[idx];
  if (!child) return;
  const top = getSnapTopForChild(el, child);
  el.scrollTo({ top, behavior });
}, [getSnapTopForChild]);


  // First-paint align to target slide
  const didAlignRef = useRef(false);
  useLayoutEffect(() => {
    if (didAlignRef.current) return;
    const el = feedRef.current;
    if (!el || !slides?.length) return;

    const alignToChild = (idx) => {
      const child = el.children[idx];
      if (!child) return false;
      const top = getSnapTopForChild(el, child);
      el.scrollTo({ top, behavior: "auto" });
      return true;
    };
    const idx = clamp(initialIndex, 0, slides.length - 1);
    if (alignToChild(idx)) {
      didAlignRef.current = true;
      return;
    }
    let tries = 0;
    const loop = () => {
      tries += 1;
      if (alignToChild(idx) || tries >= 10) {
        didAlignRef.current = true;
        return;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, [slides, initialIndex, getSnapTopForChild]);

  // Track centered slide (robust on iOS/TestFlight) — uses shared helpers above
useEffect(() => {
  const el = feedRef.current;
  if (!el) return;

  let raf = 0;
  let snapTimer = 0;

  const update = () => {
    raf = 0;

    const idx = clamp(
      findNearestIndex(el),
      0,
      Math.max(0, (slides?.length || 1) - 1)
    );

    const id = slides?.[idx]?.id;
    if (id != null) setAnchorId(id);

    setActiveIndex((cur) => (cur === idx ? cur : idx));
    onIndexChange?.(idx);

    clearTimeout(snapTimer);
    snapTimer = window.setTimeout(() => {
      const child = el.children?.[idx];
      if (!child) return;

      const want = getSnapTopForChild(el, child);
      const off = Math.abs(el.scrollTop - want);

      if (off > 2) {
        el.scrollTo({ top: want, behavior: "auto" });
      }
    }, 110);
  };

  const onScroll = () => {
    if (!raf) raf = requestAnimationFrame(update);
  };

  el.addEventListener("scroll", onScroll, { passive: true });
  update();

  return () => {
    el.removeEventListener("scroll", onScroll);
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(snapTimer);
  };
}, [slides, onIndexChange, findNearestIndex, getSnapTopForChild]);


// swipe down → close
const y0 = useRef(null);
const onTouchStartViewer = (e) => (y0.current = e.touches?.[0]?.clientY ?? null);
const onTouchEndViewer = (e) => {
  const s = y0.current;
  y0.current = null;
  if (s == null) return;
  const end = e.changedTouches?.[0]?.clientY ?? s;
  if (end - s > 140) handleClose();
};

useEffect(() => {
  const onKey = (e) => {
    if (e.key === "Escape") handleClose();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, [handleClose]);


  const feedDyn = { ...feedBase, scrollPaddingTop: "0px", scrollPaddingBottom: "0px" };
  const rootDyn = { ...rootBase };
  const toastDyn = { ...toastBase, bottom: 24 + bottomInset };

  const allowLikesGlobal = userSettings?.interactions?.allowLikes !== false;
  const allowCommentsGlobal = userSettings?.interactions?.allowComments !== false;

  const resolveCanLike = (data) => {
    const ownerFlag = coalesce(
      data?.owner_allow_likes,
      data?.owner?.interactions_allow_likes,
      data?.owner?.allow_likes
    );
    if (ownerFlag !== undefined && ownerFlag !== null) return !!ownerFlag;
    return allowLikesGlobal;
  };
  const resolveCanComment = (data) => {
    const ownerFlag = coalesce(
      data?.owner_allow_comments,
      data?.owner?.interactions_allow_comments,
      data?.owner?.allow_comments
    );
    if (ownerFlag !== undefined && ownerFlag !== null) return !!ownerFlag;
    return allowCommentsGlobal;
  };

  if (!slides?.length) {
    return (
      <div ref={rootRef} style={rootDyn} onTouchStart={onTouchStartViewer} onTouchEnd={onTouchEndViewer}>
                     {showClose && (
          <button
          style={{ ...closeBtn, pointerEvents: "auto" }}
          onClick={handleClose}
          aria-label="Close"
        >
            ✕
          </button>
        )}


        <div style={{ ...stageWindow, color: "#bbb" }}>No media available</div>
      </div>
    );
  }

  return (
    <div ref={rootRef} style={rootDyn} onTouchStart={onTouchStartViewer} onTouchEnd={onTouchEndViewer}>
        {showClose && (
          <button style={closeBtn} onClick={handleClose} aria-label="Close">
            ✕
          </button>
        )}
  
  <div
  ref={feedRef}
  style={feedDyn}   // or style={{ ...feedDyn }}
  role="list"
  aria-label="Reel feed"
>
{slides.map((data, index) => {
  const isActive = index === activeIndex;
  const isNearActive = index === activeIndex; // only active slide renders a real player



// active + prev/next

  return (
    <Slide
  key={data.id ?? `${data.video_url ?? data.image_url ?? "row"}`}
  data={data}
  navigate={navigate}
  uiBottomInset={bottomInset}
  showToast={showToast}
  canLike={resolveCanLike(data)}
  canComment={resolveCanComment(data)}
  isActive={isActive}
  isNearActive={isNearActive}
  ctx={ctx}
  snapAlign={snapAlign}

  // ✅ sound controls (persisted + iOS-safe)
  soundOn={soundOn}
  setSoundOn={setSoundOn}
  audioUnlocked={audioUnlocked}
  setAudioUnlocked={setAudioUnlocked}
/>

  );
})}

</div>

{/* ───────── Hidden predictive preloaders (do not display) ───────── */}
<div
  aria-hidden="true"
  style={{
    position: "fixed",
    width: 1,
    height: 1,
    overflow: "hidden",
    opacity: 0,
    pointerEvents: "none",
    left: -9999,
    top: -9999,
  }}
>
<video ref={preARef} preload="auto" muted playsInline crossOrigin="anonymous" />
<video ref={preBRef} preload="metadata" muted playsInline crossOrigin="anonymous" />


</div>



      {toast && <div style={toastDyn}>{toast}</div>}
    </div>
  );
}

/* ───────────────────── slide ───────────────────── */
function Slide({
  data,
  navigate,
  uiBottomInset,
  showToast,
  isActive,
  isNearActive = false,
  canLike,
  canComment,
  ctx,
  snapAlign = "center",

  // ✅ sound controls from parent
  soundOn,
  setSoundOn,
  audioUnlocked,
  setAudioUnlocked,
}) {


  const picked = useMemo(() => {
    const p = pickMediaSources(data);
  
    const srcFixed = normalizeMediaUrlForRow(data, p.src);
    const posterFixed = normalizeMediaUrlForRow(data, p.poster);
  
    return { ...p, src: srcFixed, poster: posterFixed };
  }, [data]);
  

  const { kind, src, poster } = picked;

  const posterOrFallback =
  poster ||
  normalizeMediaUrlForRow(data, data?.poster_url) ||
  normalizeMediaUrlForRow(data, data?.image_url) || // often higher-res than thumb
  normalizeMediaUrlForRow(data, data?.thumbnail_url) ||
  normalizeMediaUrlForRow(data, (safeJSON(data?.metadata) || {})?.thumbnailUrl) ||
  "";




  useEffect(() => {
    try {
      window.__lastReelSlide = data;
    } catch {}
  }, [data]);

const videoRef = useRef(null);
const [mediaOk, setMediaOk] = useState(true);
const hlsRef = useRef(null);
const [forcePoster, setForcePoster] = useState(false);

// Per-slide refs (must live inside Slide because Slide uses them)
const kickTimerRef = useRef(null);
const hasMetaRef = useRef(false);


// ✅ iOS-safe mute logic:
// - autoplay always starts muted
// - audio can only turn on AFTER a user gesture in the viewer
const muted = !(soundOn && audioUnlocked);

useEffect(() => {
  const v = videoRef.current;
  if (!v) return;

  // ✅ When this slide becomes inactive, HARD-STOP its audio/playback.
  if (!isActive) {
    try {
      v.pause?.();
      v.muted = true;
      v.setAttribute("muted", "");
      try { v.volume = 0; } catch {}
      // Reset playback head so it doesn't keep a "playing" pipeline
      try { v.currentTime = 0; } catch {}
    } catch {}
    return;
  }

  // Active slide: apply mute/unmute policy
  try {
    v.muted = !!muted;
    if (!muted) {
      v.removeAttribute("muted");
      try { v.volume = 1; } catch {}
      v.play?.().catch(() => {});
    } else {
      v.setAttribute("muted", "");
      try { v.volume = 0; } catch {}
    }
  } catch {}
}, [isActive, muted]);


useEffect(() => {
  // ✅ If this slide is HLS and becomes inactive, try to force-stop the inner video.
  if (isActive) return;
  const host = hlsRef.current;
  if (!host) return;

  try {
    const inner = host.querySelector?.("video");
    if (inner) {
      inner.pause?.();
      inner.muted = true;
      inner.setAttribute("muted", "");
      try { inner.volume = 0; } catch {}
      try { inner.currentTime = 0; } catch {}
    }
  } catch {}
}, [isActive]);




const safePlay = useCallback(async (v) => {
  if (!v) return;
  try {
    // iOS autoplay safety: ensure these are set BEFORE play()
    v.playsInline = true;
    v.setAttribute("playsinline", "true");
    v.setAttribute("webkit-playsinline", "true");

    v.muted = !!muted;
    if (muted) v.setAttribute("muted", "");
    else {
      v.removeAttribute("muted");
      try { v.volume = 1; } catch {}
    }
    
    

    const p = v.play?.();
    if (p && typeof p.then === "function") await p;
  } catch {}
}, [muted]);

useEffect(() => {
  hasMetaRef.current = false;
  if (kickTimerRef.current) {
    clearTimeout(kickTimerRef.current);
    kickTimerRef.current = null;
  }
}, [src, data?.id]);

useEffect(() => {
  if (!isActive) return;
  if (kind !== "video") return;
  if (forcePoster) return;

  const v = videoRef.current;
  if (!v) return;

  // If metadata already loaded (near-preload case), kick playback on activation
  if (v.readyState >= 1) {
    if (kickTimerRef.current) clearTimeout(kickTimerRef.current);
    kickTimerRef.current = setTimeout(() => {
      safePlay(v).catch(() => {});
    }, 80);
  }
}, [isActive, kind, forcePoster, safePlay]);


useEffect(() => {
  if (!isActive) return;
  if (kind !== "video") return;

  const v = videoRef.current;
  if (!v) return;

  // ✅ Don't force play here; let safePlay/autoPlay handle it.
  if (audioUnlocked && soundOn) {
    try {
      v.muted = false;
      v.removeAttribute("muted");
      try { v.volume = 1; } catch {}
    } catch {}
  }
}, [isActive, kind, audioUnlocked, soundOn]);



  useEffect(() => {
    return () => {
      if (kickTimerRef.current) {
        clearTimeout(kickTimerRef.current);
        kickTimerRef.current = null;
      }
    };
  }, []);
  
  

  // Counts / user state
  const [likes, setLikes] = useState(() =>
    Number(coalesce(data?.like_count, data?.likes, data?.likeCount, 0))
  );
  const [liked, setLiked] = useState(() =>
    Boolean(coalesce(data?.liked, data?.liked_by_me, data?.user_liked, false))
  );
  const [saved, setSaved] = useState(() =>
    Boolean(coalesce(data?.saved, data?.saved_by_me, data?.is_saved, data?.bookmarked, false))
  );

  // Publisher policy (visibility)
  const [allowLikes, setAllowLikes] = useState(
       typeof canLike === "boolean"
         ? canLike
         : typeof data?.owner_allow_likes === "boolean"
         ? data.owner_allow_likes
         : null
     );
     const [allowComments, setAllowComments] = useState(
     typeof canComment === "boolean"
       ? canComment
         : typeof data?.owner_allow_comments === "boolean"
         ? data.owner_allow_comments
         : null
     );

      useEffect(() => {
       if (typeof canLike === "boolean") setAllowLikes(canLike);
         if (typeof canComment === "boolean") setAllowComments(canComment);
       }, [canLike, canComment]);
      
  // Fetch per-video interaction policy when needed
  useEffect(() => {
    let cancel = false;
    if (!isActive) return; // only when slide is active
    if (!data?.id) return;

    const missing = allowLikes === null || allowComments === null;
    if (!missing) return;

    (async () => {
      try {
        const { data: pol } = await api.get(`/api/videos/${data.id}/policy`);
        if (cancel) return;

        if (typeof pol?.allow_likes === "boolean") {
          setAllowLikes(pol.allow_likes);
        }
        if (typeof pol?.allow_comments === "boolean") {
          setAllowComments(pol.allow_comments);
        }
      } catch {
        // On error, just leave existing flags as-is
      }
    })();

    return () => {
      cancel = true;
    };
  }, [data?.id, isActive, allowLikes, allowComments]);

  // Hydrate like count / liked-by-me
  useEffect(() => {
    let cancel = false;
    if (!data?.id) return;
    const token = localStorage.getItem("token");
    const auth = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
    (async () => {
      try {
        const { data: resp } = await api.get(`/api/videos/${data.id}/likes`, auth);
        if (cancel) return;
        if (typeof resp?.count === "number") setLikes(resp.count);
        if (typeof resp?.liked === "boolean") setLiked(resp.liked);
      } catch {}
    })();
    return () => {
      cancel = true;
    };
  }, [data?.id]);

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const overlayOpen = commentsOpen || detailsOpen || reportOpen;

  const tiles = useMemo(() => extractMetaTiles(data), [data]);
  const taggedUsers = useMemo(() => extractTaggedUsers(data), [data]);

  // Enable virtual trim based on metadata.trim / clip
  const trimWindow = useMemo(() => getTrimWindow(data), [data]);

  const rawMeta = safeJSON(data?.metadata) || data?.metadata || {};
  const overlays = Array.isArray(rawMeta.overlays) ? rawMeta.overlays : [];

  const captionText = useMemo(() => getCaptionFrom(data), [data]);

  const [captionExpanded, setCaptionExpanded] = useState(false);
useEffect(() => setCaptionExpanded(false), [data?.id]); // reset per reel


  // NOTE: We intentionally ignore rawMeta.tagPositions in the viewer now.
  // Tags will always render as bottom-left pills so they don't overlap.

  const handleTagClick = useCallback(
    (u) => {
      if (!u) return;
      if (u.id != null) {
        navigate(`/users/${encodeURIComponent(String(u.id))}`);
        return;
      }
      if (u.username) {
        navigate(`/u/${encodeURIComponent(u.username)}`);
        return;
      }
      showToast?.("Profile not available.");
    },
    [navigate, showToast]
  );

  // Videos should fill the screen; photos should fit fully in view
  const mediaStyle =
    kind === "image" ? mediaStyleForDevice("contain") : mediaStyleForDevice("cover");

  const token = localStorage.getItem("token");
  const auth = token ? { headers: { Authorization: `Bearer ${token}` } } : {};

  const toggleLike = async () => {
    if (!allowLikes) {
      showToast?.("Likes are disabled by the owner.");
      return;
    }
    if (data?.id == null) return;

    const prevLiked = liked;
    const delta = prevLiked ? -1 : 1;
    setLiked(!prevLiked);
    setLikes((c) => Math.max(0, c + delta));

    try {
      const { data: resp } = await api.post(
        `/api/videos/${data.id}/toggle-like`,
        null,
        auth
      );
      if (typeof resp?.count === "number") setLikes(resp.count);
      if (typeof resp?.liked === "boolean") setLiked(resp.liked);
    } catch (e) {
      setLiked(prevLiked);
      setLikes((c) => Math.max(0, c - delta));
      const status = e?.response?.status;
      if (status === 401) alert("Please sign in to like videos.");
      else if (status === 403) {
        setAllowLikes(false);
        showToast?.("Likes are disabled by the owner.");
      } else showToast?.("Couldn’t update like.");
    }
  };

  const openComments = () => {
    setCommentsOpen(true);
  };
  

  const toggleSave = async () => {
    if (!data?.id) return;
    if (!token) {
      alert("Please sign in to save media.");
      return;
    }
    try {
      if (saved) {
        await api.delete(`/api/saved-media/${data.id}`, auth);
        setSaved(false);
        showToast?.("Removed from saved");
      } else {
        await api.post(`/api/saved-media/${data.id}`, null, auth);
        setSaved(true);
        showToast?.("Saved");
      }
    } catch (e) {
      const status = e?.response?.status;
      if (status === 404) showToast?.("Saving not available.");
      else if (status === 401) alert("Please sign in to save media.");
      else showToast?.("Action failed");
    }
  };

  

  
  useEffect(() => {
    if (!isActive) return;
    if (!trimWindow) return;
  
    // Avoid seek-looping HLS; it commonly causes waiting/rebuffer on mobile.
    if (kind !== "video") return;
  
    const node = videoRef.current;
    if (!node) return;
  
    let { startSec, endSec } = trimWindow;
  
    const onMeta = () => {
      try {
        const dur = node.duration;
        if (!Number.isFinite(dur) || dur <= 0) return;
  
        startSec = Math.max(0, Number(startSec) || 0);
        endSec = Math.min(dur, Number(endSec) || dur);
  
        if (endSec <= startSec + 0.3) return;
  
        // seek to start once
        if (node.currentTime < startSec || node.currentTime > endSec) {
          node.currentTime = startSec;
        }
      } catch {}
    };
  
    const onTime = () => {
      if (!Number.isFinite(node.currentTime)) return;
      if (node.currentTime >= endSec - 0.05) {
        // Loop within the trim window (Instagram-style)
        node.currentTime = startSec;
        const p = node.play?.();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
      
    };
  
    node.addEventListener("loadedmetadata", onMeta);
    node.addEventListener("timeupdate", onTime);
  
    if (node.readyState >= 1) onMeta();
  
    return () => {
      node.removeEventListener("loadedmetadata", onMeta);
      node.removeEventListener("timeupdate", onTime);
    };
  }, [trimWindow, kind, isActive]);
  
  
    // ✅ Quality bump for HLS: warm MID rendition segments for the ACTIVE reel.
  // This keeps your preload fast (low), but helps the active reel become sharp quickly.
  useEffect(() => {
    if (!isActive) return;
    if (!src || !_isHls(src)) return;

    const ac = new AbortController();

    (async () => {
      try {
        // Warm mid-quality (first 2 segments)
        await _prefetchHlsFirstSegment(src, ac.signal, "mid");
      } catch {}
    })();

    return () => {
      try { ac.abort(); } catch {}
    };
  }, [isActive, src]);



  const handleMediaError = () => {
    const thumb =
      posterOrFallback ||
      normalizeMediaUrlForRow(data, data?.poster_url) ||
      normalizeMediaUrlForRow(data, (safeJSON(data?.metadata) || {})?.thumbnailUrl) ||
      normalizeMediaUrlForRow(data, data?.image_url) ||
      normalizeMediaUrlForRow(data, data?.thumbnail_url) ||
      "";
  
    // ✅ Always fall back to poster UI instead of leaving a black <video> frame
    if (thumb) {
      setForcePoster(true);
      setMediaOk(true);
      return;
    }
  
    setMediaOk(false);
    showToast?.("Media not available");
  };
  
  
  useEffect(() => {
    if (!isActive) return;
    if (forcePoster) return;
    if (!src) return;
  
    // If we don't get metadata/loaded within a short window, show poster instead of black.
    const t = setTimeout(() => {
      if (!hasMetaRef.current) {
        if (posterOrFallback) setForcePoster(true);
      }
    }, 1800);
  
    return () => clearTimeout(t);
  }, [isActive, src, forcePoster, posterOrFallback]);



  const openMap = useCallback(() => {
       const ctxFromViewer = ctx === "snow" ? "snow" : ctx === "surf" ? "surf" : "";
       const mapCtx = ctxFromViewer || inferMapCtx(data) || "surf";
       const href = buildSpotHref(mapCtx, data, spotNameFrom(data));
       navigate(href);
     }, [data, navigate, ctx]);

  const author = useAuthorProfile(data, isActive);

  const openAuthor = useCallback(
    async (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const uname = (author?.username || "").trim();
      const uid = author?.id;
      if (uid != null) {
        navigate(`/users/${encodeURIComponent(String(uid))}`);
        return;
      }
      if (uname) {
        try {
          await api.get(`/api/users/by-handle/${encodeURIComponent(uname)}`);
          navigate(`/u/${encodeURIComponent(uname)}`);
          return;
        } catch {}
        showToast?.("Creator profile not available.");
        return;
      }
      showToast?.("Creator profile not available.");
    },
    [author?.id, author?.username, navigate, showToast]
  );

  // ── Toggle sound (iOS-safe) ──
const toggleSound = useCallback(
  (forceNext /* optional boolean */) => {
    // WKWebView/iOS requires a user gesture; this handler IS the gesture.
    setAudioUnlocked(true);

    const next = typeof forceNext === "boolean" ? forceNext : !soundOn;
    setSoundOn(next);

    // Apply immediately to the active native <video> (MP4/MOV)
    const v = videoRef.current;
    if (v) {
      try {
        const shouldBeMuted = !next; // next=true => sound ON => muted=false
        v.muted = shouldBeMuted;

        if (!shouldBeMuted) {
          v.removeAttribute("muted");
          try { v.volume = 1; } catch {}
          v.play?.().catch(() => {});
        } else {
          v.setAttribute("muted", "");
        }
      } catch {}
    }

    return next;
  },
  [soundOn, setSoundOn, setAudioUnlocked]
);

// ── Instagram-style sound HUD (shows briefly then fades) ──
const [soundHud, setSoundHud] = useState({ visible: false, muted: true });
const soundHudTimerRef = useRef(null);

const flashSoundHud = useCallback((nextSoundOn) => {
  const nextMuted = !nextSoundOn;
  setSoundHud({ visible: true, muted: nextMuted });

  if (soundHudTimerRef.current) clearTimeout(soundHudTimerRef.current);
  soundHudTimerRef.current = setTimeout(() => {
    setSoundHud((cur) => ({ ...cur, visible: false }));
  }, 650);
}, []);

useEffect(() => {
  return () => {
    if (soundHudTimerRef.current) clearTimeout(soundHudTimerRef.current);
  };
}, []);

// ── Tap behavior: single tap toggles sound + HUD, double tap likes ──
const lastTapRef = useRef(0);
const singleTapTimerRef = useRef(null);

const onStageTap = useCallback(() => {
  const now = Date.now();

  // Double tap?
  if (now - lastTapRef.current < 280) {
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    lastTapRef.current = 0;

    if (allowLikes) toggleLike();
    return;
  }

  // Potential single tap — delay slightly so we can cancel if a 2nd tap comes in
  lastTapRef.current = now;

  if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
  singleTapTimerRef.current = setTimeout(() => {
    singleTapTimerRef.current = null;

    // (Optional) only toggle sound on actual video types:
if (kind === "video" || kind === "hls") {
  // ✅ First interaction should UNLOCK and TURN SOUND ON (not toggle to off)
  const nextSoundOn = audioUnlocked ? toggleSound() : toggleSound(true);
  flashSoundHud(nextSoundOn);
}

  }, 220);
}, [allowLikes, toggleLike, kind, toggleSound, flashSoundHud]);

useEffect(() => {
  return () => {
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
  };
}, []);



  
  

  const rail = !overlayOpen ? (
    <div style={{ pointerEvents: "auto" }}>
      <RailStack>
        {allowLikes === true && (
          <RailBtn label={liked ? "Unlike" : "Like"} onClick={toggleLike}>
            <div style={{ fontSize: 22, lineHeight: 1 }}>{liked ? "❤️" : "🤍"}</div>
            {Number(likes) > 0 ? <div style={railCount}>{likes}</div> : null}

          </RailBtn>
        )}

<RailBtn
  label="Comments"
  onClick={() => {
    if (allowComments === false) {
      showToast?.("Comments are disabled by the owner.");
      return;
    }
    setCommentsOpen(true);
  }}
  style={allowComments === false ? { opacity: 0.55 } : undefined}
>
  <div style={{ fontSize: 22, lineHeight: 1 }}>💬</div>
</RailBtn>


<RailBtn label={saved ? "Unsave" : "Save"} onClick={toggleSave}>
  <div style={{ fontSize: 22, lineHeight: 1 }}>{saved ? "✅" : "🔖"}</div>
</RailBtn>






<RailBtn label="Details" onClick={() => setDetailsOpen(true)}>
  <div style={{ fontSize: 22, lineHeight: 1 }}>ℹ️</div>
</RailBtn>



        {/* Avatar button preserved exactly */}
        {(() => {
          const stopAll = (e) => {
            e?.preventDefault?.();
            e?.stopPropagation?.();
            if (e?.nativeEvent?.stopImmediatePropagation)
              e.nativeEvent.stopImmediatePropagation();
          };
          const handleOpenAuthor = async (e) => {
            stopAll(e);
            try {
              await openAuthor(e);
            } catch {}
          };
          return (
            <button
              type="button"
              onClick={handleOpenAuthor}
              onMouseDown={stopAll}
              onTouchStart={stopAll}
              className="reel-rail-avatar"
              data-role="avatar-button"
              style={creatorFab}
              aria-label="Open creator profile"
              title={
                author?.username
                  ? `@${author.username}`
                  : "Open creator profile"
              }
            >
              {author?.avatar ? (
                <img
                  src={author.avatar}
                  alt={author?.username || ""}
                  width="48"
                  height="48"
                  style={{
                  width: 48,
                  height: 48,
                    borderRadius: 999,
                    objectFit: "cover",
                    display: "block",
                    border: "1px solid rgba(255,255,255,.18)",
                  }}
                  onError={(e) => {
                    e.currentTarget.style.visibility = "hidden";
                  }}
                  onClick={(e) => {
                    stopAll(e);
                    handleOpenAuthor(e);
                  }}
                />
              ) : (
                <div
                  style={{
                    ...fab,
                    width: 44,
                    height: 44,
                    borderRadius: 999,
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 800,
                    lineHeight: 1,
                  }}
                >
                  {(author?.username || "•").slice(0, 1).toUpperCase()}
                </div>
              )}
            </button>
          );
        })()}
      </RailStack>
    </div>
  ) : null;

  const snapVal = snapAlign === "end" ? "end" : snapAlign === "start" ? "start" : "center";
 return (
   <section style={{ ...slideBase, scrollSnapAlign: snapVal }} role="listitem" aria-label="reel">
     
     <div
  style={{ ...stageWindow, pointerEvents: "auto" }}
  onPointerUp={
    isActive
      ? (e) => {
          const t = e.target;

          // Ignore taps on interactive UI (rail buttons, tags, sheet, close, etc.)
          if (
            t &&
            typeof t.closest === "function" &&
            t.closest(
              "button,a,input,textarea,select,[role='dialog'],[data-no-reel-tap]"
            )
          ) {
            return;
          }

          onStageTap?.();

        }
      : undefined
  }
>
  {/* Base media (video / image / HLS) */}
  <div style={{ position: "absolute", inset: 0 }}>
    {!src || !mediaOk ? (
      <div
        style={{
          position: "absolute",
          inset: 0,
          display: "grid",
          placeItems: "center",
          color: "#bbb",
          textAlign: "center",
          padding: 20,
        }}
      >
        Processing media…
      </div>
    ) : kind === "video" ? (
      forcePoster ? (
        <img
          src={posterOrFallback || ""}
          alt=""
          style={mediaStyle}
          onError={handleMediaError}
          onLoad={() => setMediaOk(true)}
        />
      ) : isNearActive ? (
        <div ref={hlsRef} style={{ position: "absolute", inset: 0 }}>
          <AdaptiveVideo
            key={`${src || data?.id}-${muted ? "m" : "u"}`}
            src={src}
            fallbackSrc={
              (data?.video_url && normalizeMediaUrlForRow(data, data.video_url)) ||
              (data?.image_url && normalizeMediaUrlForRow(data, data.image_url)) ||
              (posterOrFallback && normalizeMediaUrlForRow(data, posterOrFallback)) ||
              undefined
            }
            poster={posterOrFallback || undefined}
            muted={muted}
            autoPlay={isActive}
            preload={isNearActive ? "auto" : "metadata"}
            onLoaded={() => {
              hasMetaRef.current = true;
              setMediaOk(true);
              clearTimeout(kickTimerRef.current);
              kickTimerRef.current = null;
            }}
            onError={handleMediaError}
            style={mediaStyle}
          />
        </div>
      ) : (
      

        <img
          src={posterOrFallback || ""}
          alt=""
          style={mediaStyle}
          onError={handleMediaError}
          onLoad={() => setMediaOk(true)}
        />
      )
    ) : kind === "hls" ? (
      forcePoster ? (
        <img
          src={posterOrFallback || ""}
          alt=""
          style={mediaStyle}
          onError={handleMediaError}
          onLoad={() => setMediaOk(true)}
        />
      ) : isNearActive ? (
        <AdaptiveVideo
  ref={hlsRef}
  key={`${src || data?.id}-${muted ? "m" : "u"}`}
  src={src}

          fallbackSrc={
            (data?.video_url && normalizeMediaUrlForRow(data, data.video_url)) ||
            (data?.image_url && normalizeMediaUrlForRow(data, data.image_url)) ||
            (posterOrFallback && normalizeMediaUrlForRow(data, posterOrFallback)) ||
            undefined
          }
          poster={posterOrFallback || undefined}
          muted={muted}
          autoPlay={isActive}
          preload={isNearActive ? "auto" : "metadata"}
          onLoaded={() => {
            hasMetaRef.current = true;
            setMediaOk(true);
            clearTimeout(kickTimerRef.current);
            kickTimerRef.current = null;
          }}
          onError={handleMediaError}
          style={mediaStyle}
        />
      ) : (
        <img
          src={posterOrFallback || ""}
          alt=""
          style={mediaStyle}
          onError={handleMediaError}
          onLoad={() => setMediaOk(true)}
        />
      )
    ) : (
      <img
        src={src}
        alt=""
        style={mediaStyle}
        onError={handleMediaError}
        onLoad={() => setMediaOk(true)}
      />
    )}
  </div>

  

  {/* ✅ Overlay layer for text overlays */}
  <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
    {overlays.map((ov, idx) => {
      if (!ov || !ov.text) return null;
      const x = ov.x ?? 80;
      const y = ov.y ?? 120;
      const scale = ov.scale || 1;

      return (
        <div
          key={ov.id || `ov-${data.id ?? data.media_id ?? idx}`}
          style={{
            position: "absolute",
            left: x,
            top: y,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            color: "#fff",
            fontSize: 28,
            fontWeight: 700,
            letterSpacing: 0.4,
            textShadow: "0 0 14px rgba(0,0,0,0.9)",
            maxWidth: "80%",
            whiteSpace: "pre-wrap",
          }}
        >
          {ov.text}
        </div>
      );
    })}
  </div>

  {/* Bottom readability gradient */}
  <div
    aria-hidden="true"
    style={{
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      height: 170,
      background:
        "linear-gradient(to top, rgba(0,0,0,.55), rgba(0,0,0,.18), rgba(0,0,0,0))",
      pointerEvents: "none",
      zIndex: 4,
    }}
  />

  {/* Bottom-left info stack (tags + caption) */}
  {(captionText || taggedUsers.length > 0) ? (
    <div
      style={{
        position: "absolute",
        left: 12,
        bottom: `calc(12px + env(safe-area-inset-bottom))`,
        maxWidth: "calc(100% - 96px)", // keep clear of right rail
        pointerEvents: "auto",
        zIndex: 5,
        display: "grid",
        gap: 8,
        alignItems: "flex-start",
      }}
      onTouchStart={(e) => e.stopPropagation()}
      data-no-reel-tap
    >
      {/* Tags */}
      {taggedUsers.length > 0 ? (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            maxWidth: "100%",
            alignItems: "center",
          }}
        >
          {taggedUsers.map((u, idx) => (
            <button
              key={u.id || u.username || idx}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.nativeEvent?.stopImmediatePropagation)
                  e.nativeEvent.stopImmediatePropagation();
                handleTagClick(u);
              }}
              style={{
                borderRadius: 999,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 800,
                border: "1px solid rgba(255,255,255,.35)",
                background: "rgba(0,0,0,.62)",
                color: "#fff",
                whiteSpace: "nowrap",
                backdropFilter: "blur(6px)",
                WebkitBackdropFilter: "blur(6px)",
                boxShadow: "0 8px 18px rgba(0,0,0,.28)",
              }}
            >
              @{u.username || u.name || `user${u.id}`}
            </button>
          ))}
        </div>
      ) : null}

      {/* Caption */}
      {captionText ? (
        <div
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.nativeEvent?.stopImmediatePropagation)
              e.nativeEvent.stopImmediatePropagation();
            setCaptionExpanded((v) => !v);
          }}
          style={{ maxWidth: "100%" }}
        >
          <div
            style={{
              fontSize: 14,
              lineHeight: 1.25,
              fontWeight: 700,
              textShadow: "0 0 12px rgba(0,0,0,0.85)",
              background: "rgba(0,0,0,.22)",
              border: "1px solid rgba(255,255,255,.12)",
              padding: "8px 10px",
              borderRadius: 14,
              backdropFilter: "blur(6px)",
              WebkitBackdropFilter: "blur(6px)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              display: captionExpanded ? "block" : "-webkit-box",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: captionExpanded ? "unset" : 2,
              overflow: "hidden",
              maxWidth: "100%",
            }}
          >
            {captionText}
          </div>

          <div
            style={{
              marginTop: 6,
              fontSize: 12,
              opacity: 0.85,
              textShadow: "0 0 10px rgba(0,0,0,.9)",
            }}
          >
            {captionExpanded ? "Less ▲" : "More ▼"}
          </div>
        </div>
      ) : null}
    </div>
  ) : null}


{/* Instagram-style sound HUD */}
<div
  aria-hidden="true"
  style={{
    position: "absolute",
    inset: 0,
    display: "grid",
    placeItems: "center",
    pointerEvents: "none",
    zIndex: 6,
    opacity: soundHud.visible ? 1 : 0,
    transform: soundHud.visible ? "scale(1)" : "scale(0.96)",
    transition: "opacity 180ms ease, transform 180ms ease",
  }}
>
  <div
    style={{
      width: 78,
      height: 78,
      borderRadius: 999,
      background: "rgba(0,0,0,.55)",
      border: "1px solid rgba(255,255,255,.16)",
      display: "grid",
      placeItems: "center",
      fontSize: 34,
      backdropFilter: "blur(8px)",
      WebkitBackdropFilter: "blur(8px)",
      boxShadow: "0 14px 34px rgba(0,0,0,.45)",
    }}
  >
    {soundHud.muted ? "🔇" : "🔊"}
  </div>
</div>

  {rail}
</div>

<DetailsSheet
  open={detailsOpen}
  onClose={() => setDetailsOpen(false)}
  bottomOffset={uiBottomInset}
  tiles={tiles}
  onOpenSpot={() => {
    setDetailsOpen(false);
    setTimeout(() => openMap(), 0);
  }}
  actionsNode={
    <div style={tilesGrid}>
      <button
        type="button"
        onClick={() => {
          setDetailsOpen(false);
          setTimeout(() => setReportOpen(true), 0);
        }}
        style={{
          ...tile,
          cursor: "pointer",
          width: "100%",
          textAlign: "left",
          appearance: "none",
          WebkitAppearance: "none",
          background: "rgba(255,80,80,.12)",
          border: "1px solid rgba(255,80,80,.22)",
          color: "#fff",
        }}
        aria-label="Report"
        title="Report"
      >
        <div style={{ fontSize: 20 }}>🚩</div>
        <div>
          <div style={tileLabel}>Safety</div>
          <div style={tileValue}>Report</div>
        </div>
      </button>
    </div>
  }
/>




<CommentsSheet
  open={commentsOpen}
  onClose={() => setCommentsOpen(false)}
  videoId={data?.id}
  bottomOffset={uiBottomInset}
  disabled={allowComments === false}
  onDisabled={() => {
    setCommentsOpen(false);
    setAllowComments(false);
    showToast?.("Comments are disabled by the owner.");
  }}
/>


{reportOpen &&
  typeof document !== "undefined" &&
  createPortal(
    <div
      style={modalHost(2600)}
      onClick={(e) => {
        if (e.target === e.currentTarget) setReportOpen(false);
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <div style={modalInner} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            width: "100%",
            borderRadius: 18,
            border: "1px solid rgba(255,255,255,.12)",
            background: "rgba(20,20,22,.96)",
            boxShadow: "0 18px 40px rgba(0,0,0,.55)",
            overflow: "hidden",
          }}
        >
          <ReportSheet
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            reportedMediaId={data?.id}
            reportedUserId={author?.id ?? data?.user_id ?? data?.owner_id ?? null}
            reportedUsername={(author?.username || data?.username || "").trim()}
            onSubmitted={() => {
              setReportOpen(false);
              showToast?.("Report submitted. Thank you.");
            }}
            bottomOffset={uiBottomInset}
          />
        </div>
      </div>
    </div>,
    document.body
  )}


    </section>
  );
}

