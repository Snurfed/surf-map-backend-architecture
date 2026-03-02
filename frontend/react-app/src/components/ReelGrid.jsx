// ===============================
// src/components/ReelGrid.jsx
// ===============================
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import debounce from "lodash.debounce";
import { useLocation, useNavigate } from "react-router-dom";
import AdaptiveVideo from "./AdaptiveVideo";
import ReelViewer from "./ReelViewer";
import "./ReelGrid.css";
import { API_BASE as SHARED_API_BASE } from "../utils/apiBase";

/* ---------- config ---------- */
const API_BASE = String(SHARED_API_BASE || "http://localhost:3001").replace(/\/+$/,"");

/* ---------- tiny helpers ---------- */
const norm = (s) => String(s || "").trim().toLowerCase();
const extOf = (raw) =>
  (String(raw).split("?")[0].split("#")[0].split(".").pop() || "")
    .trim()
    .toLowerCase();

const getMediaUrl = (path) => {
  if (!path) return "";
  if (/^(https?:)?\/\//i.test(path)) return String(path).trim();
  const clean = String(path).trim().replace(/^\/+/, "");
  return `${API_BASE}/${clean}`.replace(/([^:]\/)\/+/g, "$1");
};

const buildImgFallbacks = (url) => {
  if (!url) return [];
  const ext = extOf(url);
  const list = [url];
  if (ext === "jpeg") list.push(url.replace(/\.jpeg(\?|#|$)/i, ".jpg$1"));
  if (ext === "jpg") list.push(url.replace(/\.jpg(\?|#|$)/i, ".jpeg$1"));
  if (ext === "heic" || ext === "heif") {
    list.push(
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".jpg$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".jpeg$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".png$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".webp$2")
    );
  }
  return Array.from(new Set(list));
};
/**
 * For the grid we want:
 * - A solid poster/thumbnail image (so iOS never shows a black box)
 * - An autoplaying video overlay when available
 *
 * So we keep video + image separate instead of a single "primary".
 */

/* ---------- IG-style preview gating helpers ---------- */
const prefersReducedMotion = () => {
  try {
    return (
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
};

const getNetHint = () => {
  try {
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const effectiveType = c?.effectiveType || ""; // "slow-2g" | "2g" | "3g" | "4g"
    const saveData = Boolean(c?.saveData);
    return { effectiveType, saveData };
  } catch {
    return { effectiveType: "", saveData: false };
  }
};

// Only preview lightweight formats (avoid MOV previews in grid)
// HLS previews are ok (ABR), MP4/WebM ok. MOV tends to be heavy / decode-y.
const canPreviewExt = (isHls, videoExt) => {
  if (isHls) return true;
  return ["mp4", "m4v", "webm"].includes(videoExt);
};

const pickBestUrls = (item) => {
  const hls = getMediaUrl(item?.hls_master_url);
  const mp4 = getMediaUrl(item?.video_url);
  const video = hls || mp4 || "";

  const image = getMediaUrl(item?.image_url);
  const poster = getMediaUrl(
    item?.poster_url || item?.thumbnail_url || item?.metadata?.thumbnailUrl
  );

  // Base image we can safely use as <img> / poster
  const thumb = image || poster || "";

  const imgFallbacks = thumb ? buildImgFallbacks(thumb) : [];

  return {
    video,        // HLS or MP4/MOV/WebM
    thumb,        // image/poster we can always paint
    imgFallbacks, // "jpg" <-> "jpeg" etc
    isHls: Boolean(hls),
  };
};



/* ---------------- geo helpers ---------------- */
const toRad = (d) => (d * Math.PI) / 180;
const distKm = (a, b) => {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const readLatLng = (m) => {
  const lat =
    m?.lat ??
    m?.latitude ??
    m?.spot_lat ??
    m?.resort_lat ??
    m?.geom?.lat ??
    m?.location?.lat ??
    m?.metadata?.lat ??
    m?.metadata?.latitude ??
    m?.metadata?.location?.lat;

  const lng =
    m?.lng ??
    m?.longitude ??
    m?.spot_lng ??
    m?.resort_lng ??
    m?.geom?.lng ??
    m?.location?.lng ??
    m?.metadata?.lng ??
    m?.metadata?.longitude ??
    m?.metadata?.location?.lng;

  const L = Number(lat), G = Number(lng);
  return Number.isFinite(L) && Number.isFinite(G) ? { lat: L, lng: G } : null;
};

/* ---- robust sport/map inference (string-only) ---- */
function inferMapCtxFromItem(m) {
  const candidates = [
    m?.map_ctx,
    m?.map,
    m?.sport,
    m?.sport_t,
    m?.activity,
    m?.metadata?.sport,
    m?.metadata?.activity,
  ].map(norm);
  const hit = (needle) => candidates.some((c) => c && c.includes(needle));
  if (hit("ski") || hit("snow") || hit("snowboard")) return "snow";
  if (hit("surf")) return "surf";
  if (hit("river")) return "river";
  if (hit("lake")) return "lake";
  return ""; // unknown
}

function getSpotNameFromFields(m) {
  const surfish =
    m?.spot_name || m?.spot || m?.metadata?.spotName || m?.metadata?.spot;
  if (surfish) return String(surfish);

  const skiish =
    m?.resort ||
    m?.resort_name ||
    m?.ski_resort ||
    m?.resortTitle ||
    m?.title ||
    m?.name ||
    m?.metadata?.resort ||
    m?.metadata?.resort_name ||
    m?.metadata?.name;
  if (skiish) return String(skiish);

  return "";
}

/** Build a map href that SurfMap/SkiMap will understand (UI only) */
const buildSpotHref = (mapCtx, m, spotName) => {
  const p = readLatLng(m);
  const spotId =
    m?.spot_id || m?.spotId || m?.metadata?.spot_id || m?.metadata?.spotId || "";

  const base =
    mapCtx === "snow"
      ? "/skimap"
      : mapCtx === "surf"
      ? "/surfmap"
      : mapCtx === "river"
      ? "/rivermap"
      : mapCtx === "lake"
      ? "/lakemap"
      : "/map";

  const qs = new URLSearchParams();
  if (spotId) qs.set("spotId", String(spotId));
  if (spotName) qs.set("spotName", String(spotName));
  if (p) { qs.set("lat", String(p.lat)); qs.set("lng", String(p.lng)); }
  if (mapCtx === "snow") qs.set("map", "ski");
  if (mapCtx === "surf") qs.set("map", "surf");
  return `${base}?${qs.toString()}`;
};

/* ---------- Single tile ---------- */
function MediaCard({
  item,
  index,
  onOpen,
  pageMapCtx,
  navigate,
  previewId,
  requestPreview,
  releasePreview,
}) {

  const containerRef = useRef(null);
  const videoRef = useRef(null);

  const [visible, setVisible] = useState(false);
  const [visRatio, setVisRatio] = useState(0); // 0..1

  const [loaded, setLoaded] = useState(false);
  const [vidFailed, setVidFailed] = useState(false);
  const [imgIdx, setImgIdx] = useState(0);

  const { video, thumb, imgFallbacks, isHls } = useMemo(
    () => pickBestUrls(item),
    [item]
  );

  const itemId = useMemo(() => {
    // stable enough for a “preview lock”
    return item?.id ?? `${video || ""}|${thumb || ""}|${index}`;

  }, [item, video, thumb, index]);


  const videoExt = extOf(video);
  const isVideo =
    Boolean(video) &&
    (isHls || ["mp4", "mov", "webm", "m4v"].includes(videoExt));



      // Base “eligible to preview” conditions (IG-like)
  const net = getNetHint();
  const previewEligible =
  isVideo &&
  loaded &&           // wait for poster to paint first
  !vidFailed &&
  visible &&
  visRatio >= 0.75 &&           // mostly on screen
    !prefersReducedMotion() &&
    !net.saveData &&
    canPreviewExt(isHls, videoExt);

  // One-at-a-time preview lock
  const canPreview =
    previewEligible && (previewId == null || previewId === itemId);


  // Acquire/release preview lock based on eligibility
  useEffect(() => {
    if (canPreview) {
      requestPreview?.(itemId);
      return;
    }
    // if we currently own the lock but no longer eligible, release it
    if (previewId === itemId) {
      releasePreview?.(itemId);
    }
  }, [canPreview, itemId, previewId, requestPreview, releasePreview]);

  // If we lose preview eligibility, pause direct video immediately
  useEffect(() => {
    if (canPreview) return;
    const el = videoRef.current;
    if (el && !el.paused) {
      try { el.pause(); } catch {}
    }
  }, [canPreview]);




  // Reset state when media changes
  useEffect(() => {
    setImgIdx(0);
    setLoaded(false);
    setVidFailed(false);
  
    // if this tile owned the lock, release it when media changes
    if (previewId === itemId) {
      releasePreview?.(itemId);
    }
  }, [video, thumb, previewId, itemId, releasePreview]);
  
  

  // Observe visibility: play only while tile is on screen
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const obs = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting);
        setVisRatio(entry.intersectionRatio || 0);
      },
      {
        rootMargin: "150px",
        threshold: [0, 0.25, 0.5, 0.75, 1],
      }
    );

    obs.observe(node);
    return () => obs.disconnect();
  }, []);


  // Nudge the video to play when visible (iOS often ignores autoPlay alone)
  useEffect(() => {
    if (!canPreview) return;
    const el = videoRef.current;
    if (!el) return;

    try {
      const p = el.play();
      if (p && p.catch) p.catch(() => {});
    } catch {}
  }, [canPreview, video]);


  // Spot label + link
  const spotName = useMemo(
    () => getSpotNameFromFields(item) || "Unknown Spot",
    [item]
  );

  const normalizeMapCtx = (v) => {
    const s = String(v || "").trim().toLowerCase();
    if (s === "ski" || s === "snow") return "snow";
    if (s === "surf") return "surf";
    if (s === "river") return "river";
    if (s === "lake") return "lake";
    return "";
  };

  // Prefer the item’s own context; otherwise use the page’s context (snow tab should win);
  // only fall back to surf when truly unknown.
  const effectiveCtx = useMemo(() => {
    const inferred = normalizeMapCtx(inferMapCtxFromItem(item));
    if (inferred) return inferred;

    const page = normalizeMapCtx(pageMapCtx);
    if (page && page !== "global") return page;

    return "surf";
  }, [item, pageMapCtx]);


  /* ───── media content: always an image, video overlaid when possible ───── */

  const bust = item?.updated_at || item?.upload_time || item?.created_at || "";
  const baseImg = imgFallbacks[imgIdx] || thumb || "";
  const baseImgWithBust =
    baseImg && bust
      ? `${baseImg}${baseImg.includes("?") ? "&" : "?"}v=${encodeURIComponent(
          bust
        )}`
      : baseImg;

  // 1) Base image / poster (never pure black)
  let imageLayer = (
    <div style={{ background: "#1a1a1a", width: "100%", height: "100%" }} />
  );

  if (baseImg) {
    imageLayer = (
      <img
        className="reel-image"
        src={baseImgWithBust}
        alt={item?.metadata?.description || "image"}
        loading="lazy"
        decoding="async"
        width={800}
        height={1000}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: "block",
        }}
        onLoad={() => setLoaded(true)}
        onError={() => {
          const next = imgIdx + 1;
          if (next < imgFallbacks.length) setImgIdx(next);
          else setLoaded(true);
        }}
      />
    );
  }

  // 2) Video overlay (autoplay while visible; falls back to image if it fails)
  let videoLayer = null;
  if (canPreview) {
    const posterSrc = baseImgWithBust || undefined;

    videoLayer = isHls ? (
      <AdaptiveVideo
        src={video}
        preload="metadata"
        muted
        loop
        autoPlay
        className="grid-video"
        poster={posterSrc}
        onLoaded={() => setLoaded(true)}
        onError={() => {
          setLoaded(true);
          setVidFailed(true);
        }}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
        }}
      />
    ) : (
      <video
        ref={videoRef}
        className="grid-video"
        src={video}
        poster={posterSrc}
        preload="metadata"
        muted
        loop
        playsInline
        autoPlay
        controls={false}
        onLoadedData={() => setLoaded(true)}
        onError={() => {
          setLoaded(true);
          setVidFailed(true);
        }}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
        }}
      />
    );
  }

  const content = (
    <>
      {imageLayer}
      {videoLayer}
    </>
  );
  const showPlayBadge = isVideo && !canPreview && !vidFailed;


  /* ───── interactions / nav ───── */
  const onTileClick = (e) => {
    if (e.defaultPrevented) return;
    if (e.target?.closest?.(".spot-tag")) return;
    onOpen(index);
  };

  const href = useMemo(
    () => buildSpotHref(effectiveCtx, item, spotName),
    [effectiveCtx, item, spotName]
  );



  const gotoSpot = (e) => {
    e.preventDefault();
    e.stopPropagation();

    const p = readLatLng(item);
    try {
      const spotId =
        item?.spot_id ||
        item?.spotId ||
        item?.metadata?.spot_id ||
        item?.metadata?.spotId ||
        "";
      if (spotId) localStorage.setItem("mapFocusSpotId", String(spotId));
      if (spotName) localStorage.setItem("mapFocusSpot", String(spotName));
      if (p) {
        localStorage.setItem("mapFocusLat", String(p.lat));
        localStorage.setItem("mapFocusLng", String(p.lng));
      }
      localStorage.setItem(
        "mapFocusSport",
        effectiveCtx === "snow" ? "ski" : effectiveCtx
      );
    } catch {}

    if (typeof navigate === "function") navigate(href);
    else window.location.assign(href);

  };

  const cancelEarly = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={containerRef}
      className={`media-card ${loaded ? "loaded" : "loading"}`}
      role="button"
      tabIndex={0}
      onClick={onTileClick}
      style={{
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: "pointer",
        position: "relative",
      }}
      aria-label={`Open item ${index}`}
    >
      {content}
      {showPlayBadge && (
        <div
          style={{
            position: "absolute",
            right: 10,
            top: 10,
            zIndex: 6,
            width: 28,
            height: 28,
            borderRadius: 999,
            background: "rgba(20,20,20,.60)",
            border: "1px solid rgba(255,255,255,.18)",
            display: "grid",
            placeItems: "center",
            pointerEvents: "none",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
          }}
          aria-hidden="true"
        >
          <span style={{ color: "#fff", fontSize: 14, lineHeight: 1 }}>
            ▶︎
          </span>
        </div>
      )}

      <a
        href={href}
        className="spot-tag"
        title={`Open ${spotName} on map`}
        onMouseDown={cancelEarly}
        onTouchStart={cancelEarly}
        onClick={gotoSpot}
        style={{
          position: "absolute",
          left: 10,
          bottom: 10,
          zIndex: 5,
          pointerEvents: "auto",
          textDecoration: "none",
          background: "rgba(20,20,20,.72)",
          color: "#fff",
          padding: "6px 10px",
          borderRadius: 12,
          border: "1px solid rgba(255,255,255,.15)",
          fontWeight: 700,
          fontSize: 12,
        }}
      >
        📍 {spotName}
      </a>
    </div>
  );
}




/* ---------- Grid + overlay viewer ---------- */
export default function ReelGrid(props) {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const navigate = useNavigate();

  // Map context from query or path (UI only)
  const mapQuery = norm(query.get("map"));
  const pathname = location.pathname.toLowerCase();
  const pathMap =
    pathname.includes("/snow") || pathname.includes("/skimap") || pathname.includes("/ski")
      ? "snow"
      : pathname.includes("/surf") || pathname.includes("/surfmap")
      ? "surf"
      : pathname.includes("/river") || pathname.includes("/rivermap")
      ? "river"
      : pathname.includes("/lake") || pathname.includes("/lakemap")
      ? "lake"
      : "global";

  const mapCtx = mapQuery || pathMap;

 // UI sport (keep actual sport values: "surf" | "ski" | "all")
 const sportRaw = norm(props?.sportPreset || query.get("sport") || "all");

 // If we're on /reels/snow, default to ski (unless explicitly set)
 const defaultSportForCtx = mapCtx === "snow" ? "ski" : mapCtx === "surf" ? "surf" : "all";
 const sportNorm = sportRaw === "all" ? defaultSportForCtx : sportRaw;
 


  // Backend scoping (only send real backend values)
const reelsMapCtx = mapCtx === "snow" ? "snow" : mapCtx === "surf" ? "surf" : "";
const reelsSport = sportNorm === "ski" ? "ski" : sportNorm === "surf" ? "surf" : "";


   // Nearby params
   const nearFlag = (query.get("near") || "").trim() === "1";
   const lat = Number(query.get("lat"));
   const lng = Number(query.get("lng"));
   const radiusKm = Number(query.get("radiusKm")) || 20;
   const haveLatLng = Number.isFinite(lat) && Number.isFinite(lng);
 
   // Mode + spot params from URL
   const modeParam = norm(query.get("mode") || "");
   const spotFromUrl = (query.get("spot") || query.get("spotName") || "").trim();
   const spotKey = (query.get("spotKey") || query.get("spot_key") || "").trim();
 
  
 

  const activity = norm(props?.activityPreset || query.get("activity") || "");
  const startIdxFromUrl = Number.isFinite(+query.get("start"))
    ? parseInt(query.get("start"), 10)
    : null;

  // Modes:
  // - stories: /reels/... ?mode=stories&spotKey=...
  // - spot: legacy ?spot=
  // - nearby: near=1 + lat/lng
  // - feed: global/map
  const mode =
    modeParam === "stories" && spotKey
      ? "stories"
      : spotFromUrl
      ? "spot"
      : nearFlag && haveLatLng
      ? "nearby"
      : "feed";

  const [media, setMedia] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [page, setPage] = useState(1); // spot mode
  const [cursor, setCursor] = useState(null); // feed/nearby mode
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);

  const [inputVal, setInputVal] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  const [showViewer, setShowViewer] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pendingStart, setPendingStart] = useState(startIdxFromUrl);

  // IG-style: allow only ONE grid tile to be “live preview” at a time
  const [previewId, setPreviewId] = useState(null);

    const requestPreview = useCallback((id) => {
      setPreviewId((prev) => (prev === id ? id : prev ?? id));

    }, []);
  
    const releasePreview = useCallback((id) => {
      setPreviewId((prev) => (prev === id ? null : prev));
    }, []);
  

  const loaderRef = useRef(null);
  const fetchedPagesRef = useRef(new Set());
  const loggedErrorRef = useRef(false);

  const debouncedSearch = useMemo(
    () => debounce((val) => setSearchTerm(val.trim().toLowerCase()), 300),
    []
  );
  useEffect(() => () => debouncedSearch.cancel(), [debouncedSearch]);

   // Reset when scope changes
   useEffect(() => {
    setMedia([]);
    setFiltered([]);
    setHasMore(true);
    setLoading(false);
    setPendingStart(startIdxFromUrl);
    if (mode === "spot" || mode === "stories") {
      setPage(1);
      fetchedPagesRef.current.clear();
    } else {
      setCursor(null);
    }
  }, [mode, spotFromUrl, spotKey, sportNorm, activity, mapCtx, startIdxFromUrl]);

  /* ---------------- Fetchers ---------------- */
  const token = useMemo(() => {
    try {
      return (
        localStorage.getItem("token") ||
        localStorage.getItem("authToken") ||
        localStorage.getItem("jwt") ||
        sessionStorage.getItem("token") ||
        sessionStorage.getItem("authToken") ||
        sessionStorage.getItem("jwt") ||
        null
      );
    } catch { return null; }
  }, []);
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;

  // normalize API responses
  const coerceItems = (data) => {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.items)) return data.items;
    if (data && Array.isArray(data.data)) return data.data;
    return [];
  };

  // Spot (do NOT send sport)
  const fetchSpotPage = useCallback(
    async (pageToGet) => {
      if (!spotFromUrl) return;
      setLoading(true);
      try {
        const params = new URLSearchParams({
          spot: spotFromUrl,
          page: String(pageToGet),
          limit: "24",
        });
        if (activity) params.set("activity", activity);
        

        const endpoint = `${API_BASE}/api/videos-by-spot?${params.toString()}`;
        const res = await fetch(endpoint, { headers: authHeaders });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        const items = coerceItems(data);
        setMedia((prev) => {
          const map = new Map(prev.map((i) => [i.id ?? `${i.video_url}|${i.image_url}`, i]));
          items.forEach((i) => map.set(i.id ?? `${i.video_url}|${i.image_url}`, i));
          return Array.from(map.values()).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
        });
        setHasMore(items.length > 0);
      } catch (e) {
        if (!loggedErrorRef.current) {
          console.error("fetchSpotPage error:", e);
          loggedErrorRef.current = true;
        }
        setHasMore(false);
      } finally {
        setLoading(false);
      }
    },
    [spotFromUrl, activity, authHeaders]
  );

  // Spot STORIES (24h mode) – use spotKey + mode=stories
  const fetchStoriesPage = useCallback(
    async () => {
      if (!spotKey) return;
      setLoading(true);
      try {
        const params = new URLSearchParams({
          mode: "stories",
          spot_key: spotKey, // ✅ match upload/backend
          limit: "24",
        });
        
        // optional compat (harmless): also send camelCase
        params.set("spotKey", spotKey);
        
        if (activity) params.set("activity", activity);

        const endpoint = `${API_BASE}/api/videos-by-spot?${params.toString()}`;
        const res = await fetch(endpoint, { headers: authHeaders });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const items = coerceItems(data);

        setMedia((prev) => {
          const map = new Map(
            prev.map((i) => [i.id ?? `${i.video_url}|${i.image_url}`, i])
          );
          items.forEach((i) =>
            map.set(i.id ?? `${i.video_url}|${i.image_url}`, i)
          );
          // stories are time-based; sort newest first if id exists
          return Array.from(map.values()).sort(
            (a, b) => (b.id ?? 0) - (a.id ?? 0)
          );
        });

        // Stories are 24h ephemeral, no infinite pagination for now
        setHasMore(false);
      } catch (e) {
        if (!loggedErrorRef.current) {
          console.error("fetchStoriesPage error:", e);
          loggedErrorRef.current = true;
        }
        setHasMore(false);
      } finally {
        setLoading(false);
      }
    },
    [spotKey, activity, authHeaders]
  );


  // Global feed (cursor/limit) – DO NOT send sport
  const fetchFeedPage = useCallback(
    async (cursorToUse) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "24" });
if (cursorToUse != null) params.set("cursor", String(cursorToUse));
if (activity) params.set("activity", activity);

// IMPORTANT: keep feed scoped to the tab
if (reelsMapCtx) params.set("map_ctx", reelsMapCtx);
if (reelsSport) params.set("sport", reelsSport);

const endpoint = `${API_BASE}/api/reels?${params.toString()}`;

        const res = await fetch(endpoint, { headers: authHeaders });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const items = coerceItems(data);

        setMedia((prev) => {
          const map = new Map(prev.map((i) => [i.id ?? `${i.video_url}|${i.image_url}`, i]));
          items.forEach((i) => map.set(i.id ?? `${i.video_url}|${i.image_url}`, i));
          return Array.from(map.values()).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
        });
        setCursor(data?.nextCursor ?? null);
        setHasMore(Boolean(data?.nextCursor) || items.length > 0);
      } catch (e) {
        if (!loggedErrorRef.current) {
          console.error("fetchFeedPage error:", e);
          loggedErrorRef.current = true;
        }
        setHasMore(false);
      } finally {
        setLoading(false);
      }
    },
    [activity, authHeaders, reelsMapCtx, reelsSport]

  );

  // Nearby feed – DO NOT send sport
  const fetchNearbyPage = useCallback(
    async (cursorToUse) => {
      if (!haveLatLng) return;
      setLoading(true);
      try {
        const url = `${API_BASE}/api/media/nearby?` +
          new URLSearchParams({
            lat: String(lat),
            lng: String(lng),
            radius_km: String(radiusKm),
            limit: "24",
            cursor: cursorToUse ?? "",
          }).toString();

        let data = null;
        try {
          const res = await fetch(url, { headers: authHeaders });
          if (res.ok) data = await res.json();
        } catch {}
        if (!data) {
          // fallback to /api/reels with near=1 (no sport)
          const p2 = new URLSearchParams({
            near: "1",
            lat: String(lat),
            lng: String(lng),
            radius_km: String(radiusKm),
            limit: "24",
          });
          if (cursorToUse != null) p2.set("cursor", String(cursorToUse));
          
          // keep nearby scoped too
          if (reelsMapCtx) p2.set("map_ctx", reelsMapCtx);
          if (reelsSport) p2.set("sport", reelsSport);
          
          const url2 = `${API_BASE}/api/reels?${p2.toString()}`;
          
          const res2 = await fetch(url2, { headers: authHeaders });
          if (res2.ok) data = await res2.json();
        }

        const items = coerceItems(data);
        setMedia((prev) => {
          const map = new Map(prev.map((i) => [i.id ?? `${i.video_url}|${i.image_url}`, i]));
          items.forEach((i) => map.set(i.id ?? `${i.video_url}|${i.image_url}`, i));
          return Array.from(map.values()).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
        });
        setCursor(data?.nextCursor ?? null);
        setHasMore(Boolean(data?.nextCursor) || items.length > 0);
      } catch (e) {
        if (!loggedErrorRef.current) {
          console.error("fetchNearbyPage error:", e);
          loggedErrorRef.current = true;
        }
        setHasMore(false);
      } finally {
        setLoading(false);
      }
    },
    [haveLatLng, lat, lng, radiusKm, authHeaders, reelsMapCtx, reelsSport]

  );

  // Kick off loads
  useEffect(() => {
    if (!hasMore) return;

    if (mode === "spot") {
      const scope = `SPOT:${spotFromUrl}:MAP:${mapCtx}`;
      const key = `${scope}:${page}`;
      if (fetchedPagesRef.current.has(key)) return;
      fetchedPagesRef.current.add(key);
      fetchSpotPage(page);
    } else if (mode === "stories") {
      // One-shot load for spot stories (Canoes, Kaisers, Queens, etc.)
      if (!loading && media.length === 0) {
        fetchStoriesPage();
      }
    } else if (mode === "nearby") {
      if (loading) return;
    
      // ✅ Prevent a stale cursor from firing once during scope changes
      if (media.length === 0 && cursor != null) return;
    
      if (media.length === 0 || cursor != null) {
        fetchNearbyPage(cursor);
      }
    } else {
      // "feed"
      if (loading) return;
    
      // ✅ Prevent a stale cursor from firing once during scope changes
      if (media.length === 0 && cursor != null) return;
    
      if (media.length === 0 || cursor != null) {
        fetchFeedPage(cursor);
      }
    }
    
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    page,
    spotFromUrl,
    spotKey,
    mapCtx,
    hasMore,
    fetchSpotPage,
    fetchStoriesPage,
    fetchFeedPage,
    fetchNearbyPage,
    cursor,
    loading,
  ]);

  // Infinite scroll
  useEffect(() => {
    const node = loaderRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || loading || !hasMore) return;
        if (mode === "spot") {
          setPage((p) => p + 1);
        } else if (mode === "nearby") {
          fetchNearbyPage(cursor);
        } else if (mode === "feed") {
          fetchFeedPage(cursor);
        }
        // mode === "stories" → no pagination for now
      },
      { rootMargin: "150px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [loading, hasMore, mode, fetchNearbyPage, fetchFeedPage, cursor]);


  /* ---------- Filtering (permissive) ---------- */
  useEffect(() => {
    const q = searchTerm;

    // 1) Soft map filter: only exclude **clear mismatches**.
    const listAfterMap = media.filter((m) => {
      const inferred = inferMapCtxFromItem(m); // "surf" | "snow" | "" ...
      if (mapCtx === "global") return true;
      if (!inferred) return true; // unknown stays visible on tabs
      return inferred === mapCtx;  // only drop obvious opposite-sport items
    });

    // 2) Optional sport chip (UI): again, only drop obvious mismatches
    const listAfterSport = listAfterMap.filter((m) => {
      if (sportNorm === "all") return true;
    
      const inferred = inferMapCtxFromItem(m); // "snow" | "surf" | "" ...
    
      // ✅ map ski <-> snow
      if (sportNorm === "ski") return !inferred || inferred === "snow";
      if (sportNorm === "surf") return !inferred || inferred === "surf";
    
      return true;
    });
    

    let list = listAfterSport;

    // 3) Nearby strict radius (if applicable)
    if (mode === "nearby" && haveLatLng) {
      const center = { lat, lng };
      const slack = 1.08;
      list = list.filter((m) => {
        const p = readLatLng(m);
        if (!p) return false;
        return distKm(center, p) <= radiusKm * slack;
      });
    }

    // 4) Text search
    if (q) {
      const qq = q.toLowerCase();
      list = list.filter((m) => {
        const name = (getSpotNameFromFields(m) || "").toLowerCase();
        const desc =
          m?.metadata?.description?.toLowerCase() ||
          m?.metadata?.caption?.toLowerCase() ||
          (m?.caption || "").toLowerCase() ||
          "";
        return name.includes(qq) || desc.includes(qq);
      });
    }

    setFiltered(list);
  }, [media, searchTerm, sportNorm, mapCtx, mode, haveLatLng, lat, lng, radiusKm]);

  // Auto-open viewer from ?start=
  useEffect(() => {
    if (pendingStart == null) return;
    if (filtered.length > pendingStart) {
      setCurrentIndex(pendingStart);
      setShowViewer(true);
      setPendingStart(null);
    }
  }, [filtered, pendingStart]);

  const handleSearch = (e) => setInputVal(e.target.value);
  useEffect(() => {
    debouncedSearch(inputVal);
  }, [inputVal, debouncedSearch]);

  const openViewer = (idx) => {
    setCurrentIndex(idx);
    setShowViewer(true);
  };
  const closeViewer = () => setShowViewer(false);
  const next = () => setCurrentIndex((i) => Math.min(i + 1, filtered.length - 1));
  const prev = () => setCurrentIndex((i) => Math.max(i - 1, 0));
  const joined = [mapCtx !== "global" ? mapCtx : "", sportNorm !== "all" ? sportNorm : ""]
    .filter(Boolean)
    .join(" • ");

  const storySpotLabel =
    (query.get("spotName") || query.get("spot") || "").trim() || spotKey;

  const scopeLabel =
    mode === "stories" && storySpotLabel
      ? `Stories • ${storySpotLabel} — search within…`
      : spotFromUrl
      ? `Showing: ${spotFromUrl} — search within…`
      : mode === "nearby"
      ? `Nearby • ${radiusKm}km${joined ? ` • ${joined}` : ""} — search within…`
      : `Reels${joined ? ` • ${joined}` : ""}${activity ? ` • ${activity}` : ""} — search within…`;

  const nothingToShow = !loading && filtered.length === 0;

  return (
    <div className="reel-grid-container">
      <div className="reel-search-bar">
      <input
  className="reel-search-input"
  placeholder={scopeLabel}
  value={inputVal}
  onChange={handleSearch}
/>


      </div>

      <div className="reel-grid">
        {filtered.map((item, i) => {
          const key =
            item?.id ??
            `${i}-${item?.hls_master_url || item?.video_url || item?.image_url || item?.poster_url || "item"}`;
          return (
            <MediaCard
  key={key}
  item={item}
  index={i}
  onOpen={openViewer}
  pageMapCtx={mapCtx}
  navigate={navigate}
  previewId={previewId}
  requestPreview={requestPreview}
  releasePreview={releasePreview}
/>

          );
        })}
      </div>

      {loading && (
        <div className="loader" style={{ opacity: 0.6 }}>
        Loading more…
      </div>
      
      )}

      {!loading && hasMore && (
        <div ref={loaderRef} className="loader">
          🔄 Loading more…
        </div>
      )}

      {nothingToShow && (
        <div className="loader" style={{ opacity: 0.7 }}>
          ✅ No more media
        </div>
      )}

      {/* ---------- Overlay viewer ---------- */}
      {showViewer && filtered[currentIndex] && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,.95)",
            zIndex: 1000,
          }}
        >
          <ReelViewer
            items={filtered}
            startIndex={currentIndex}
            onClose={closeViewer}
          />
          <div
            onClick={prev}
            style={{ position: "fixed", left: 0, top: 0, bottom: 0, width: "22%" }}
          />
          <div
            onClick={next}
            style={{ position: "fixed", right: 0, top: 0, bottom: 0, width: "22%" }}
          />
        </div>
      )}

      {/* Spacer so last row clears bottom nav */}
      <div style={{ height: "72px" }} />
    </div>
  );
}
