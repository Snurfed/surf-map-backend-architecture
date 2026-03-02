// src/components/UploadScreen.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import SearchBar from "./SearchBar";
import "./UploadScreen.css";

/* ───────────────── config ───────────────── */

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

const http = axios.create({
  baseURL: API_BASE,
  timeout: 10 * 60 * 1000,
});

/* ───────────────── helpers ───────────────── */

const getMediaUrl = (path) => {
  if (!path) return "";
  if (/^(blob:|data:|https?:)/i.test(path)) return path.trim();
  const clean = String(path).trim().replace(/^\/+/, "");
  return `${API_BASE}/${clean}`.replace(/([^:]\/)\/+/g, "$1");
};

const isVideoLike = (fileOrUrl) => {
  if (!fileOrUrl) return false;
  if (typeof fileOrUrl === "string") {
    return /\.(mp4|mov|webm|m4v|mkv|m3u8)(\?|#|$)/i.test(fileOrUrl);
  }
  return Boolean(fileOrUrl?.type?.startsWith?.("video/"));
};

// Format seconds as M:SS
const fmtDur = (s) => {
  if (!Number.isFinite(s) || s <= 0) return "";
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
};

// Client-side soft limit (keep in sync with backend MAX_VIDEO_SECONDS)
const CLIENT_MAX_VIDEO_SECONDS = parseInt(
  process.env.REACT_APP_MAX_VIDEO_SECONDS || "60",
  10
);

/* UI sport values */
const SURF = "surf";
const SKI = "ski";
const SNOWBOARD = "snowboard";

/* Server mapping */
const sportForServer = (ui) => (ui === SURF ? "surf" : "ski");
const mapCtxForServer = (ui) => (ui === SURF ? "surf" : "snow");
const activityForUiSport = (ui) =>
  ui === SKI ? "skiing" : ui === SNOWBOARD ? "snowboarding" : "";

/* ───────────────── dropdown options ───────────────── */

// Surf
const SURF_WAVE_FT = ["Flat", "0–1", "1–2", "2–3", "3–4", "4–6", "6–8", "8–10", "10–12", "12–15", "15+"];
const SURF_WEATHER = ["Sunny", "Partly Cloudy", "Overcast", "Rain", "Stormy"];
const SURF_WIND = ["Calm", "Light offshore", "Offshore", "Cross-shore", "Onshore", "Strong onshore"];
const CROWD = ["Empty", "Light", "Medium", "Heavy", "Packed"];

// Ski / Snowboard
const NEW_SNOW_CM = [0, 3, 6, 9, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100];
const SKI_WIND = ["Calm", "Light", "Moderate", "Strong"];
const SKI_SURFACE = ["Powder", "Packed Powder", "Machine Groomed", "Spring", "Icy", "Variable"];
const SKI_VISIBILITY = ["Good", "Fair", "Poor", "Whiteout"];
const SKI_AVALANCHE = ["Low", "Moderate", "Considerable", "High", "Extreme"];

/* ───────────────── component ───────────────── */

export default function UploadScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const token = localStorage.getItem("token") || "";

  const state = location.state || {};
  const qs = new URLSearchParams(location.search);

  // Where did we come from (profile vs map/etc.)?
  const from =
    state.from ||
    state.source ||
    qs.get("from") ||
    null;

  const returnTo =
    state.returnTo ||
    qs.get("returnTo") ||
    (from && from.startsWith("profile") ? "/profile" : null);

  // Optional map context
  const ctxLat = Number(state.lat ?? qs.get("lat"));

  const ctxLng = Number(state.lng ?? qs.get("lng"));
  const ctxSpotId = state.spotId ?? qs.get("spotId") ?? qs.get("spot_id") ?? null;
  const hasCtxLatLng = Number.isFinite(ctxLat) && Number.isFinite(ctxLng);

  const explicitEdit =
  state.mode === "edit" ||
  state.edit === true ||
  state.editMode === true ||
  qs.get("edit") === "1";

const existingId = explicitEdit
  ? state.existingId || state.id || qs.get("id") || null
  : null;

const autoOpen = !explicitEdit && (state.autoOpen || qs.get("auto") === "1");

// Did we come here from EditMediaScreen?
const cameFromEditor = !!state.fromEditor;
const overlayTextFromEditor = state.overlayText || "";
const locationLabelFromEditor = state.locationLabel || "";

// media & UI state (respect editor state if present)
const [mediaUri, setMediaUri] = useState(() => state.mediaUri || "");
const [mediaFile, setMediaFile] = useState(() => state.mediaFile || null);


  // ── Stronger inference for sport/map side ────────────────────────────────
  const inferredUiSport = (() => {
    // Highest priority: explicit state
    const s1 =
      (state.uiSport || state.sport || state.type || "").toLowerCase();
    if (s1 === "ski") return SKI;
    if (s1 === "snowboard") return SNOWBOARD;
    if (s1 === "surf") return SURF;

    // URL query hints
    const s2 = (qs.get("sport") || qs.get("type") || qs.get("side") || "").toLowerCase();
    if (s2 === "ski") return SKI;
    if (s2 === "snowboard") return SNOWBOARD;
    if (s2 === "surf") return SURF;

    // Map context hints
    const ctx = (state.mapCtx || qs.get("map_ctx") || qs.get("map") || qs.get("ctx") || "").toLowerCase();
    if (ctx === "snow") return SKI;
    if (ctx === "surf") return SURF;

    // Fallback
    return SURF;
  })();
  const [uiSport, setUiSport] = useState(inferredUiSport);

  // Spot selection (auto-filled from map; otherwise chosen with SearchBar)
  const initialSpotName =
    state.spotName || state.resort || state.name || qs.get("spotName") || "";
  const [spotName, setSpotName] = useState(initialSpotName);
  const [spotMeta, setSpotMeta] = useState(() => {
    const lat = hasCtxLatLng ? ctxLat : state.lat;
    const lng = hasCtxLatLng ? ctxLng : state.lng;
    const spot_id = ctxSpotId ?? state.spotId ?? state.id;
    const meta = {};
    if (Number.isFinite(lat)) meta.lat = lat;
    if (Number.isFinite(lng)) meta.lng = lng;
    if (spot_id != null) meta.spot_id = spot_id;
    return meta;
  });

  // common fields
  const [caption, setCaption] = useState(() =>
    explicitEdit ? "" : state.captionFromEditor || ""
  );

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));

  // surf-only
  const [waveHeight, setWaveHeight] = useState("");
  const [weather, setWeather] = useState("");
  const [surfWind, setSurfWind] = useState("");
  const [crowd, setCrowd] = useState("");

  // snow-only
  const [newSnow24h, setNewSnow24h] = useState("");
  const [skiWind, setSkiWind] = useState("");
  const [surface, setSurface] = useState("");
  const [visibility, setVisibility] = useState("");
  const [avalanche, setAvalanche] = useState("");
  const [tempC, setTempC] = useState("");

  
  

  // misc ui
  const [loadingExisting, setLoadingExisting] = useState(explicitEdit);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [videoDuration, setVideoDuration] = useState(null); // seconds (number)
  const [maxLimit, setMaxLimit] = useState(CLIENT_MAX_VIDEO_SECONDS);
  // Spot Stories are now automatic for all new uploads (no per-upload toggle)


  // tagged users (forwarded from EditMediaScreen via location.state)
  const [taggedUsers, setTaggedUsers] = useState(() => {
    const fromState = state.taggedUsers;
    return Array.isArray(fromState) ? fromState : [];
  });
  const [tagInput, setTagInput] = useState("");

  // live search results for tagging
  const [tagResults, setTagResults] = useState([]);
  const [tagLoading, setTagLoading] = useState(false);

  // helper to identify a tag uniquely
  const tagKey = (u) => {
    const name = (u.username || u.name || u.handle || "").toLowerCase();
    const id = u.id ?? u.user_id ?? null;
    return name || (id != null ? String(id) : "");
  };

  // search users when typing in the tag box
  useEffect(() => {
    const raw = tagInput.trim().replace(/^@+/, "");
    setTagResults([]);
    setTagLoading(false);

    if (!raw || raw.length < 2) return; // ignore super short queries

    let cancelled = false;
    setTagLoading(true);

    const timeout = setTimeout(async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const { data } = await http.get("/api/users/search", {
          params: { q: raw, limit: 12 },
          headers,
        });

        if (cancelled) return;

        const users = Array.isArray(data?.users)
          ? data.users
          : Array.isArray(data)
          ? data
          : [];

        setTagResults(users);
      } catch (err) {
        if (cancelled) return;
        console.warn("[UploadScreen] tag search failed", err);
        setTagResults([]);
      } finally {
        if (!cancelled) setTagLoading(false);
      }
    }, 220); // debounce a bit

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [tagInput, token]);

  const handleSelectTaggedUser = (user) => {
    if (!user) return;

    const entry = {
      id: user.id ?? user.user_id ?? null,
      username: user.username || user.handle || user.name || "",
      name: user.name || user.username || "",
      avatar: user.profile_pic || user.avatar_url || user.photo_url || "",
    };

    const key = tagKey(entry);
    if (!key) return;

    if (taggedUsers.some((u) => tagKey(u) === key)) {
      setTagInput("");
      return;
    }

    setTaggedUsers((prev) => [...prev, entry]);
    setTagInput("");
  };

  // manual add if they just type and press Add / Enter
  const handleAddTag = () => {
    const raw = tagInput.trim();
    if (!raw) return;

    const username = raw.replace(/^@+/, "");
    if (!username) return;

    const lower = username.toLowerCase();
    if (
      taggedUsers.some(
        (u) => (u.username || u.name || "").toLowerCase() === lower
      )
    ) {
      setTagInput("");
      return;
    }

    setTaggedUsers((prev) => [...prev, { id: null, username }]);
    setTagInput("");
  };

  const handleRemoveTag = (user) => {
    const target = (user.username || user.name || "").toLowerCase();
    setTaggedUsers((prev) =>
      prev.filter(
        (u) => (u.username || u.name || "").toLowerCase() !== target
      )
    );
  };




  const previewIsVideo = useMemo(
    () => (mediaFile ? mediaFile.type.startsWith("video/") : isVideoLike(mediaUri)),
    [mediaFile, mediaUri]
  );

// Trim UI state (seconds)
const [showTrim, setShowTrim] = useState(false);
const [trimStart, setTrimStart] = useState(0);
const [trimEnd, setTrimEnd] = useState(null); // null until we know duration

// Open trim when needed
useEffect(() => {
  if (previewIsVideo && Number.isFinite(videoDuration) && videoDuration > maxLimit) {
    setTrimStart(0);
    setTrimEnd(Math.min(videoDuration, maxLimit));
    setShowTrim(true);
  } else {
    setShowTrim(false);
  }
}, [previewIsVideo, videoDuration, maxLimit]);


// Trim state helpers
const hasValidTrim =
  previewIsVideo &&
  Number.isFinite(trimStart) &&
  Number.isFinite(trimEnd) &&
  (trimEnd - trimStart) > 0;

const previewSrc = hasValidTrim
  ? `${mediaUri}#t=${Math.max(0, Math.floor(trimStart))},${Math.floor(trimEnd)}`
  : mediaUri;

// Track current time within the trim window for overlay "mm:ss / mm:ss"
const [clipNow, setClipNow] = useState(0);
const clipLen = hasValidTrim
  ? Math.max(0, Math.floor(trimEnd - trimStart))
  : Math.floor(videoDuration || 0);

const fmt = (s) => {
  s = Math.max(0, Math.floor(s));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, "0")}`;
};

// ───────── Thumbnail strip generation for long videos ─────────
const [stripUrls, setStripUrls] = useState([]);   // data URLs for thumbnails
const [stripReady, setStripReady] = useState(false);

/**
 * Capture N evenly spaced frames as data URLs.
 * Uses an off-DOM <video> + <canvas>. Works on Safari/iOS.
 */
useEffect(() => {
  let cancelled = false;
  setStripReady(false);
  setStripUrls([]);

  const shouldMakeStrip =
    showTrim &&
    previewIsVideo &&
    Number.isFinite(videoDuration) &&
    videoDuration > maxLimit &&
    mediaUri;

  if (!shouldMakeStrip) return;

  const frames = Math.min(18, Math.max(8, Math.ceil(videoDuration / 8))); // 8–18 thumbs
  const capture = async () => {
    try {
      const v = document.createElement("video");
      v.crossOrigin = "anonymous";
      v.preload = "auto";
      v.src = mediaUri;
      v.muted = true;           // iOS requires muted to allow programmatic play/seek
      v.playsInline = true;

      await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error("metadata timeout")), 12000);
        v.onloadedmetadata = () => { clearTimeout(to); res(); };
        v.onerror = () => { clearTimeout(to); rej(new Error("video error")); };
      });

      const w = Math.min(320, Math.max(160, Math.floor((v.videoWidth || 320) / 4)));
      const h = Math.floor(w * (v.videoHeight || 180) / (v.videoWidth || 320));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });

      const step = videoDuration / frames;
      const urls = [];

      // Safari needs a tiny play/pause nudge before first seek for some containers
      try { await v.play(); v.pause(); } catch {}

      for (let i = 0; i < frames; i++) {
        const t = Math.min(videoDuration - 0.05, Math.max(0, i * step));
        await new Promise((res) => {
          const onSeeked = () => {
            ctx.drawImage(v, 0, 0, w, h);
            urls.push(c.toDataURL("image/jpeg", 0.7));
            v.removeEventListener("seeked", onSeeked);
            res();
          };
          v.addEventListener("seeked", onSeeked, { once: true });
          try { v.currentTime = t; } catch { onSeeked(); }
        });
        if (cancelled) return;
      }

      if (!cancelled) {
        setStripUrls(urls);
        setStripReady(true);
      }
    } catch (e) {
      console.warn("[trim] strip generation failed:", e);
      if (!cancelled) setStripReady(false);
    }
  };

  capture();

  return () => { cancelled = true; };
}, [showTrim, previewIsVideo, videoDuration, mediaUri, maxLimit]);



  // Convert HEIC/HEIF to JPEG in-browser so uploads are universally viewable
async function maybeConvertHeic(file) {
  if (!file) return file;
  const name = (file.name || "").toLowerCase();
  const mt   = (file.type || "").toLowerCase();
  const looksHeic =
    name.endsWith(".heic") || name.endsWith(".heif") ||
    mt === "image/heic" || mt === "image/heif" ||
    (!mt && /\.(heic|heif)$/i.test(name));

  if (!looksHeic) return file;

  try {
    const { default: heic2any } = await import("heic2any");
    const blob = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
    return new File([blob], name.replace(/\.(heic|heif)$/i, ".jpg"), { type: "image/jpeg" });
  } catch (e) {
    console.error("[heic] client-side convert failed:", e);
    // Fall back to original; server may handle it if supported
    return file;
  }
}

  /* ─────────── load catalogs for SearchBar ─────────── */
  const [surfCatalog, setSurfCatalog] = useState([]);
  const [skiCatalog, setSkiCatalog] = useState([]);


  // Surf catalog
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = (await import("../data/surfspots.json")).default || [];
        if (!cancelled) setSurfCatalog(data);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, []);



  // Ski catalog – mirror SkiMap fallback paths
  const SKI_CANDIDATE_PATHS = ["/data/ski_resorts.json", "/backend/data/ski_resorts.json", "/backend/backend/data/ski_resorts.json"];
  async function fetchFirstAvailable(base, paths) {
    for (const p of paths) {
      try {
        const res = await fetch(`${base}${p}`);
        if (res.ok) {
          const json = await res.json();
          return Array.isArray(json) ? json : [];
        }
      } catch {}
    }
    return [];
  }
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list =
        (await fetchFirstAvailable(API_BASE, SKI_CANDIDATE_PATHS)).map((x) => ({
          id: x.id || `${x.lat},${x.lng}`,
          name: String(x.name ?? "").trim(),
          country: String(x.country || "").trim(),
          lat: Number(x.lat),
          lng: Number(x.lng),
        })).filter((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lng));
      if (!cancelled) setSkiCatalog(list);
    })();
    return () => { cancelled = true; };
  }, []); // paths/base are stable constants

  const activeCatalog = uiSport === SURF ? surfCatalog : skiCatalog;

  /* ─────────── edit hydrate (if any) ─────────── */
  useEffect(() => {
    if (!explicitEdit) return;

    const hydrateFrom = (item) => {
      if (!item) return;

      // preview
      const url = getMediaUrl(item.video_url || item.image_url || item?.metadata?.thumbnailUrl || "");
      setMediaUri(url);
      setVideoDuration(Number(item?.metadata?.durationSec) || null);

      // sport/activity (server → UI)
      const meta = item?.metadata || {};
      const cond = meta?.conditions || {};

      // tagged users from metadata (if present)
      if (Array.isArray(meta.tagged_users)) {
        setTaggedUsers(meta.tagged_users);
      } else if (Array.isArray(state.taggedUsers)) {
        setTaggedUsers(state.taggedUsers);
      }
      const s = (item.sport || cond.sport || SURF).toLowerCase();
      const a = (item.activity || cond.activity || "").toLowerCase();
      setUiSport(
        s === "snow" || a === "skiing" || a === "snowboarding"
          ? (a === "snowboarding" ? SNOWBOARD : SKI)
          : SURF
      );

      const picked = item.spot_name || item.spotName || meta.resort || meta.resort_name || "";
      setSpotName(picked);
      setCaption(item.caption || "");

      const dt =
        meta.date ||
        item.date ||
        (item.upload_time && new Date(item.upload_time).toISOString()) ||
        new Date().toISOString();
      setDate(String(dt).slice(0, 10));

      // surf
      setWaveHeight(meta.waveHeight ?? item.wave_height ?? "");
      setWeather(meta.weather ?? item.weather ?? "");
      setSurfWind(meta.windDirection ?? item.wind_direction ?? "");
      setCrowd(meta.crowd ?? item.crowd_level ?? "");

      // snow
      setNewSnow24h(cond.newSnow24h_cm ?? meta.newSnow24h_cm ?? "");
      setSkiWind(cond.wind ?? meta.wind ?? "");
      setSurface(cond.surface ?? meta.surface ?? "");
      setVisibility(cond.visibility ?? meta.visibility ?? "");
      setAvalanche(cond.avalanche ?? meta.avalanche ?? "");
      setTempC(cond.tempC ?? meta.tempC ?? "");
    };

    (async () => {
      try {
        if (state.item) {
          hydrateFrom(state.item);
        } else if (existingId) {
          const headers = { Authorization: `Bearer ${token}` };
          const r = await fetch(`${API_BASE}/api/videos/${existingId}`, { headers });
          if (r.ok) hydrateFrom(await r.json());
          else setError("Failed to load post for editing.");
        }
      } catch {
        setError("Failed to load post for editing.");
      } finally {
        setLoadingExisting(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explicitEdit, existingId]);

    /* ─────────── media picker + auto-open ─────────── */
    const autoOpenedRef = useRef(false);
    const fileInputRef = useRef(null);
    const objectUrlRef = useRef(null);
  
    const handleFileChange = (e) => {
      const f = e.target.files?.[0];
      console.log("[UploadScreen] handleFileChange file:", f);
      if (!f) return;
  
      // Clean up old object URL if present
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
  
      const objectUrl = URL.createObjectURL(f);
      objectUrlRef.current = objectUrl;
  
      setMediaFile(f);
      setMediaUri(objectUrl);
      setVideoDuration(null);
  
      if (f.type?.startsWith?.("video/")) {
        // Read duration via a transient <video> element
        const probe = document.createElement("video");
        probe.preload = "metadata";
        probe.src = objectUrl;
        probe.onloadedmetadata = () => {
          const dur = Number(probe.duration);
          console.log("[UploadScreen] probed video duration:", dur);
          if (Number.isFinite(dur)) setVideoDuration(dur);
          // Cleanup for Safari oddities
          probe.removeAttribute("src");
          probe.load();
        };
        probe.onerror = () => {
          console.warn("[UploadScreen] probe video metadata failed");
          setVideoDuration(null);
        };
      }
    };
  
    // iOS/WKWebView-friendly: trigger the hidden input that exists in the DOM
    const pickFile = () => {
      console.log("[UploadScreen] pickFile called");
      if (!fileInputRef.current) return;
      // reset so selecting the same file twice still fires onchange
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    };
  
    // Revoke object URL on unmount
    useEffect(() => {
      return () => {
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
      };
    }, []);
  
    useEffect(() => {
      if (!explicitEdit && autoOpen && !autoOpenedRef.current && !mediaFile && !mediaUri) {
        autoOpenedRef.current = true;
        setTimeout(() => pickFile(), 0);
      }
    }, [explicitEdit, autoOpen, mediaFile, mediaUri]);
  

  /* ─────────── payload builders ─────────── */

  const appendCommonFields = (fd) => {
    const sport = sportForServer(uiSport);
    const activity = activityForUiSport(uiSport);
    const map_ctx = mapCtxForServer(uiSport);

    fd.append("sport", sport);          // "surf" | "ski"
    fd.append("map_ctx", map_ctx);      // "surf" | "snow"
    if (activity) fd.append("activity", activity);

    // spot / resort aliases
    const spot = (spotName || "").trim();
    fd.append("spot_name", spot);
    fd.append("spotName", spot);
    fd.append("resort", spot);
    fd.append("resort_name", spot);

    // optional context from map/search
    const lat = spotMeta?.lat ?? (hasCtxLatLng ? ctxLat : undefined);
    const lng = spotMeta?.lng ?? (hasCtxLatLng ? ctxLng : undefined);
    const spot_id = spotMeta?.spot_id ?? ctxSpotId ?? undefined;
    if (lat != null) fd.append("lat", String(lat));
    if (lng != null) fd.append("lng", String(lng));
    if (spot_id != null) fd.append("spot_id", String(spot_id));

    // ── tagged users (mentions) ───────────────────────────────
    if (Array.isArray(taggedUsers) && taggedUsers.length) {
      // IDs used for server-side notifications
      const ids = taggedUsers
        .map((u) => Number(u.id))
        .filter((id) => Number.isInteger(id) && id > 0);
      if (ids.length) {
        fd.append("tagged_user_ids", JSON.stringify(ids));
      }

      // Metadata for display: allow username-only entries
      const usersMeta = taggedUsers
        .map((u) => {
          const rawId = u.id != null ? Number(u.id) : null;
          const username = (u.username || u.name || "").trim();
          return {
            id: Number.isInteger(rawId) && rawId > 0 ? rawId : null,
            username,
          };
        })
        .filter((u) => u.username);

      if (usersMeta.length) {
        fd.append("tagged_users", JSON.stringify(usersMeta));
      }
    }

    // ── overlay metadata from EditMediaScreen ─────────────────
    if (overlayTextFromEditor) {
      fd.append("overlay_text", overlayTextFromEditor);
    }
    if (locationLabelFromEditor) {
      fd.append("overlay_location", locationLabelFromEditor);
    }

    // ── caption / date ────────────────────────────────────────
    fd.append("caption", caption || "");
    fd.append("date", date || "");

    // media hints
    if (mediaFile) {
      fd.append("media_type", mediaFile.type || "");
      fd.append("is_video", String(mediaFile.type?.startsWith?.("video/")));
      fd.append(
        "kind",
        mediaFile.type?.startsWith?.("video/") ? "video" : "image"
      );
    }
  };



  const appendSurfFields = (fd) => {
    if (waveHeight) fd.append("waveHeight", waveHeight);
    if (weather) fd.append("weather", weather);
    if (surfWind) fd.append("windDirection", surfWind);
    if (crowd) fd.append("crowd", crowd);
  };

  const appendSnowFields = (fd) => {
    if (newSnow24h !== "") fd.append("newSnow24h_cm", String(newSnow24h));
    if (skiWind) fd.append("wind", skiWind);
    if (surface) fd.append("surface", surface);
    if (visibility) fd.append("visibility", visibility);
    if (avalanche) fd.append("avalanche", avalanche);
    if (tempC !== "") fd.append("tempC", String(tempC));
  };

  // Try several server endpoints/field names if the primary fails
  const tryUpload = async (fdPrimary, isVideo) => {
    const headers = { Authorization: `Bearer ${token}` };
    const attempts = [
      { url: "/api/upload", method: "post", fd: fdPrimary },
      { url: "/api/upload", method: "post", fd: cloneFD(fdPrimary, [["media", "file"]]) },
      { url: "/api/videos", method: "post", fd: cloneFD(fdPrimary, [["media", isVideo ? "video" : "image"]]) },
      { url: "/api/media", method: "post", fd: fdPrimary },
    ];
    for (const a of attempts) {
      try {
        const { data } = await http[a.method](a.url, a.fd, {
          headers,
          onUploadProgress: (evt) => {
            if (!evt.total) return;
            const p = Math.round((evt.loaded / evt.total) * 100);
            setProgress(p);
          },
        });
        return data;
      } catch {}
    }
    throw new Error("Upload failed on all endpoints.");
  };

  function cloneFD(fd, renamePairs = []) {
    const out = new FormData();
    const ren = new Map(renamePairs);
    for (const [k, v] of fd.entries()) {
      out.append(ren.get(k) || k, v);
    }
    return out;
  }
  
  // Derive a spot_key for stories: prefer precise spot_id, else fall back to spot name
  const resolveSpotKey = () => {
    const sid = spotMeta?.spot_id ?? ctxSpotId;
    if (sid != null) return String(sid);
    const trimmed = (spotName || "").trim();
    return trimmed || null;
  };

  async function createPost() {
    if (!mediaFile) {
      throw new Error("Please choose a photo or video.");
    }
    if (!spotName.trim()) {
      throw new Error("Please choose a surf spot or resort before uploading.");
    }

    const fd = new FormData();

    // Convert HEIC/HEIF if needed
    const uploadFile = await maybeConvertHeic(mediaFile);
    fd.append("media", uploadFile);

    // Decide if this is a video based on the actual upload file
    const isVideo = uploadFile.type?.startsWith?.("video/");
    if (isVideo) {
      fd.append("force_video", "1");
    }

    // Common + sport-specific fields (includes tagged users)
    appendCommonFields(fd);
    if (uiSport === SURF) {
      appendSurfFields(fd);
    } else {
      appendSnowFields(fd);
    }

    // Optional trim window, only for videos
    if (
      isVideo &&
      previewIsVideo &&
      Number.isFinite(videoDuration) &&
      Number.isFinite(trimStart) &&
      Number.isFinite(trimEnd)
    ) {
      const len = Math.max(0, trimEnd - trimStart);
      if (len > 0 && len <= maxLimit) {
        fd.append("trim_start", String(Math.max(0, Math.floor(trimStart))));
        fd.append("trim_end", String(Math.floor(trimEnd)));
      }
    }

    // Try the various upload endpoints
    const created = await tryUpload(fd, isVideo);

       // 🔹 Spot Story hook: always create a story for new uploads
       try {
        const spotKey = resolveSpotKey();
        // Try to infer the media id from common response shapes
        const mediaId =
          created?.id ??
          created?.media_id ??
          created?.video_id ??
          created?.media?.id ??
          created?.video?.id ??
          null;
  
        if (mediaId && spotKey) {
          const headers = token ? { Authorization: `Bearer ${token}` } : {};
          await http.post(
            "/api/stories",
            { media_id: mediaId, spot_key: spotKey },
            { headers }
          );
        } else {
          console.warn(
            "[UploadScreen] auto-story: missing mediaId or spotKey",
            { created, spotKey }
          );
        }
      } catch (err) {
        console.warn("[UploadScreen] auto-story creation failed", err);
        // Don't block the main upload if story creation fails
      }
  
      return created;
    }
  



  async function updatePost() {
    if (!existingId) throw new Error("Missing id for update.");
    if (!spotName.trim()) {
      throw new Error("Please choose a surf spot or resort before saving.");
    }

    const headers = { Authorization: `Bearer ${token}` };

    if (mediaFile) {
      const fd = new FormData();

      // 🔹 Convert HEIC/HEIF on edit as well
      const uploadFile = await maybeConvertHeic(mediaFile);
      fd.append("file", uploadFile);

      appendCommonFields(fd);
      if (uiSport === SURF) appendSurfFields(fd);
      else appendSnowFields(fd);

      // Trim window (if valid and under maxLimit)
      if (
        previewIsVideo &&
        Number.isFinite(videoDuration) &&
        Number.isFinite(trimStart) &&
        Number.isFinite(trimEnd)
      ) {
        const len = Math.max(0, trimEnd - trimStart);
        if (len > 0 && len <= maxLimit) {
          fd.append("trim_start", String(Math.max(0, Math.floor(trimStart))));
          fd.append("trim_end", String(Math.floor(trimEnd)));
        }
      }

      // Force video flag based on the *actual* upload file
      if (uploadFile.type?.startsWith?.("video/")) {
        fd.append("force_video", "1");
      }

      const { data } = await http.put(`/api/edit-video/${existingId}`, fd, {
        headers,
        onUploadProgress: (evt) => {
          if (!evt.total) return;
          setProgress(Math.round((evt.loaded / evt.total) * 100));
        },
      });
      return data;
    } else {
      // JSON-only metadata edit
      const body = {
        sport: sportForServer(uiSport),
        map_ctx: mapCtxForServer(uiSport),
        activity: activityForUiSport(uiSport) || undefined,

        // spot aliases
        spot_name: spotName || "",
        spotName: spotName || "",
        resort: spotName || "",
        resort_name: spotName || "",

        // optional map/search context
        lat: spotMeta?.lat ?? (hasCtxLatLng ? ctxLat : undefined),
        lng: spotMeta?.lng ?? (hasCtxLatLng ? ctxLng : undefined),
        spot_id: spotMeta?.spot_id ?? (ctxSpotId || undefined),
        caption,
        date,

        // optional overlays from editor
        overlay_text: overlayTextFromEditor || undefined,
        overlay_location: locationLabelFromEditor || undefined,

        // surf
        waveHeight: uiSport === SURF ? waveHeight || undefined : undefined,
        weather: uiSport === SURF ? weather || undefined : undefined,
        windDirection: uiSport === SURF ? surfWind || undefined : undefined,
        crowd: uiSport === SURF ? crowd || undefined : undefined,

        // snow
        newSnow24h_cm:
          uiSport !== SURF
            ? (newSnow24h !== "" ? String(newSnow24h) : undefined)
            : undefined,
        wind: uiSport !== SURF ? skiWind || undefined : undefined,
        surface: uiSport !== SURF ? surface || undefined : undefined,
        visibility: uiSport !== SURF ? visibility || undefined : undefined,
        avalanche: uiSport !== SURF ? avalanche || undefined : undefined,
        tempC:
          uiSport !== SURF
            ? (tempC !== "" ? String(tempC) : undefined)
            : undefined,
      };


      // Include tagged users on JSON-only edits as well
           // Include tagged users on JSON-only edits as well
           if (Array.isArray(taggedUsers) && taggedUsers.length) {
            const ids = taggedUsers
              .map((u) => Number(u.id))
              .filter((id) => Number.isInteger(id) && id > 0);
            if (ids.length) {
              body.tagged_user_ids = ids;
            }
    
            const usersMeta = taggedUsers
              .map((u) => {
                const rawId = u.id != null ? Number(u.id) : null;
                const username = (u.username || u.name || "").trim();
                return {
                  id:
                    Number.isInteger(rawId) && rawId > 0
                      ? rawId
                      : null,
                  username,
                };
              })
              .filter((u) => u.username);
    
            if (usersMeta.length) {
              body.tagged_users = usersMeta;
            }
          }
    

      const { data } = await http.put(`/api/edit-video/${existingId}`, body, {
        headers: { ...headers, "Content-Type": "application/json" },
      });
      return data;
    }
  }


  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");

    // Hard guard: require spot/resort
    if (!spotName.trim()) {
      setError(`Please select a ${uiSport === SURF ? "surf spot" : "resort/area"} before uploading.`);
      return;
    }

    // Soft client guard – server still enforces the hard limit
if (mediaFile?.type?.startsWith?.("video/") && Number.isFinite(videoDuration)) {
  const hasValidTrim =
    Number.isFinite(trimStart) &&
    Number.isFinite(trimEnd) &&
    (trimEnd - trimStart) <= maxLimit &&
    (trimEnd - trimStart) > 0;

  if (videoDuration > maxLimit && !hasValidTrim) {
    setError(`Video is too long (${fmtDur(videoDuration)}). Maximum is ${fmtDur(maxLimit)}.`);
    return;
  }
}


    setSaving(true);
    setProgress(0);
    try {
      if (explicitEdit) {
        await updatePost();

        // Prefer returnTo (e.g. came from profile grid), else default to /profile
        const dest = returnTo || "/profile";
        navigate(dest, { replace: true });
      } else {
        await createPost();

        // Default for fresh uploads: surf/snow reels
        const reelsPath =
          mapCtxForServer(uiSport) === "snow" ? "/reels/snow" : "/reels/surf";

        // If caller specified a returnTo (e.g. profile-menu), respect that
        const dest = returnTo || `${reelsPath}?start=0`;
        navigate(dest, { replace: true });
      }

      

    } catch (err) {
      const status = err?.response?.status;
      const data = err?.response?.data || {};
      if (status === 413) {
        if (Number.isFinite(data.maxSeconds)) setMaxLimit(Number(data.maxSeconds));
        if (Number.isFinite(data.duration)) setVideoDuration(Number(data.duration));
        setError(
          data.error ||
            `Video too long. Maximum is ${fmtDur(Number(data.maxSeconds) || maxLimit)}.`
        );
      } else {
        const msg =
          data.error || data.message || err?.message || "Failed to save";
        setError(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  /* ───────────────── render ───────────────── */
  const isSnow = uiSport !== SURF;
  const hasMedia = Boolean(mediaFile || mediaUri);


  return (
    <div className="us-root us-compact">
     
     <div className="us-card">
        {/* Hidden real file input so iOS/WKWebView handles selection correctly */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*,.heic,.heif,.mov,.mp4,.webm,.m4v"
          style={{ display: "none" }}
          onChange={handleFileChange}
        />

        <header className="us-header">

          <h1 className="us-title">{explicitEdit ? "Edit Post" : "Upload"}</h1>
          {mediaFile ? (
            <span className="us-filemeta">
              {mediaFile.type.startsWith("video/") ? "Video" : "Image"} ·{" "}
              {Math.ceil((mediaFile.size || 0) / 1024 / 1024)} MB
              {mediaFile.type.startsWith("video/") && (
                <> · {Number.isFinite(videoDuration) ? `Duration ${fmtDur(videoDuration)}` : "Reading duration…"} · max {fmtDur(maxLimit)}</>
              )}
            </span>
          ) : null}
          {!mediaFile && isVideoLike(mediaUri) && Number.isFinite(videoDuration) && (
            <div className="us-filemeta" style={{ marginTop: 4 }}>
              Existing video · Duration {fmtDur(videoDuration)} · max {fmtDur(maxLimit)}
            </div>
          )}
        </header>

        {/* Dropzone */}
        <div
          className={`us-dropzone ${loadingExisting ? "us-dropzone--disabled" : ""}`}
          onClick={!loadingExisting ? () => { if (!saving) pickFile(); } : undefined}
          role="button"
          aria-label="Tap to select media"
        >
          📷{" "}
          {hasMedia
            ? "Tap to replace media"
            : `Tap or drop media here to ${
                explicitEdit ? "replace media (optional)" : "upload"
              }`}
        </div>

        <div style={{ marginTop: 6, color: "var(--us-muted)", fontSize: 12 }}>
          Videos up to {fmtDur(maxLimit)} are allowed.
        </div>

        {/* SPORT selector */}
        <div className="us-grid us-grid--padded" style={{ marginTop: 12 }}>
          <div className="us-field">
            <label className="us-label">Sport</label>
            <select
              className="us-select"
              value={uiSport}
              onChange={(e) => setUiSport(e.target.value)}
            >
              <option value={SURF}>Surf</option>
              <option value={SKI}>Ski</option>
              <option value={SNOWBOARD}>Snowboard</option>
            </select>
          </div>
          <div />
        </div>
{/* Preview */}
{(loadingExisting || mediaUri) && (
  <div className="us-stage">
    {loadingExisting ? (
      <div style={{ padding: 16, color: "var(--us-muted)" }}>Loading post…</div>
    ) : previewIsVideo ? (
      // Hide the original player while the trim sheet is open to avoid two players
      showTrim ? null : (
        <div className="us-media-wrap">
          <video
            key={hasValidTrim ? `clip-${Math.floor(trimStart)}-${Math.floor(trimEnd)}` : "full"}
            src={previewSrc}
            controls
            playsInline
            className={`us-media ${hasValidTrim ? "us-hide-native-time" : ""}`}
            onLoadedMetadata={(ev) => {
              if (hasValidTrim) {
                try { ev.currentTarget.currentTime = Math.max(0, trimStart); } catch {}
                setClipNow(0);
              }
            }}
            onTimeUpdate={(ev) => {
              if (!hasValidTrim) return;
              const v = ev.currentTarget;
              const start = Math.max(0, trimStart);
              const end = Math.max(start + 0.1, trimEnd);
              // loop inside window
              if (v.currentTime < start || v.currentTime > end) {
                try { v.currentTime = start; } catch {}
                setClipNow(0);
                return;
              }
              // overlay shows time relative to the clip start
              setClipNow(Math.max(0, Math.floor(v.currentTime - start)));
            }}
          />
          {/* Our trim-aware timer overlays the native one */}
          {hasValidTrim && (
            <div className="us-clip-timer">
              {fmt(clipNow)} / {fmt(clipLen)}
            </div>
          )}
        </div>
      )
    ) : (
      <img src={mediaUri} alt="preview" className="us-media" />
    )}

    {/* keep your existing 'too long' warning but gate on !hasValidTrim */}
    {previewIsVideo &&
      Number.isFinite(videoDuration) &&
      videoDuration > maxLimit &&
      !hasValidTrim && (
        <div style={{ color: "#b91c1c", marginTop: 8, fontSize: 13 }}>
          Selected video is {fmtDur(videoDuration)} (max {fmtDur(maxLimit)}). Please trim and reselect.
        </div>
      )}
  </div>
)}




        {/* Trim modal/sheet */}
        {showTrim && previewIsVideo && Number.isFinite(videoDuration) && (
          <div className="us-trim">
            <div className="us-trim-head">
              <div className="us-trim-title">Trim to under {fmtDur(maxLimit)}</div>
              <div className="us-trim-meta">
                {fmtDur(Math.max(0, Math.floor(trimStart)))} – {fmtDur(Math.max(0, Math.floor(trimEnd || 0)))}
                {" "}· clip {fmtDur(Math.max(0, Math.floor((trimEnd || 0) - trimStart)))}
              </div>
            </div>

            {/* Timeline strip (only on > maxLimit videos) */}
{stripReady && stripUrls.length > 0 && (
  <div className="us-timeline" aria-label="Video timeline">
    <div className="us-timeline-row">
      {stripUrls.map((u, i) => (
        <img key={i} className="us-timeline-img" src={u} alt="" />
      ))}
    </div>

    {/* Selection overlay mirrors trimStart/trimEnd */}
    <div className="us-timeline-overlay">
      {Number.isFinite(videoDuration) && Number.isFinite(trimStart) && Number.isFinite(trimEnd) && (
        <>
          {/* Left shaded region */}
          <div
            className="us-tl-mask"
            style={{ left: 0, width: `${(Math.max(0, trimStart) / videoDuration) * 100}%` }}
          />
          {/* Selected window */}
          <div
            className="us-tl-window"
            style={{
              left: `${(Math.max(0, trimStart) / videoDuration) * 100}%`,
              width: `${(Math.max(0, trimEnd - trimStart) / videoDuration) * 100}%`,
            }}
          />
          {/* Right shaded region */}
          <div
            className="us-tl-mask"
            style={{
              left: `${(Math.max(0, trimEnd) / videoDuration) * 100}%`,
              right: 0,
            }}
          />
        </>
      )}
    </div>

    {/* Optional minute ticks */}
    {Number.isFinite(videoDuration) && videoDuration >= 30 && (
      <div className="us-tl-ruler">
        {Array.from({ length: Math.floor(videoDuration / 10) }).map((_, i) => (
          <div key={i} className="us-tl-tick" />
        ))}
      </div>
    )}
  </div>
)}


            {/* Range sliders (start / end) */}
            <div className="us-trim-sliders">
              {/* Start */}
              <input
                type="range"
                min={0}
                max={Math.floor(videoDuration)}
                step={1}
                value={Math.floor(trimStart)}
                onChange={(e) => {
                  const s = Math.min(Math.max(0, Number(e.target.value)), (trimEnd ?? videoDuration) - 1);
                  const len = (trimEnd ?? videoDuration) - s;
                  if (len > maxLimit) {
                    setTrimStart((trimEnd ?? videoDuration) - maxLimit);
                  } else {
                    setTrimStart(s);
                  }
                }}
              />
              {/* End */}
              <input
                type="range"
                min={1}
                max={Math.floor(videoDuration)}
                step={1}
                value={Math.floor(trimEnd ?? maxLimit)}
                onChange={(e) => {
                  const eSec = Math.max(Number(e.target.value), (trimStart + 1));
                  const len = eSec - trimStart;
                  setTrimEnd(len > maxLimit ? trimStart + maxLimit : eSec);
                }}
              />
            </div>

            {/* Quick preview scrubber */}
            <video
              src={mediaUri}
              className="us-trim-preview"
              controls
              muted
              playsInline
              onLoadedMetadata={(ev) => {
                try { ev.currentTarget.currentTime = trimStart || 0; } catch {}
              }}
              onTimeUpdate={(ev) => {
                const ct = ev.currentTarget.currentTime;
                if (ct < trimStart || ct > (trimEnd ?? videoDuration)) {
                  try { ev.currentTarget.currentTime = trimStart || 0; } catch {}
                }
              }}
            />

            <div className="us-trim-actions">
              <button type="button" className="us-pill" onClick={() => setShowTrim(false)}>Cancel</button>
              <button
                type="button"
                className="us-pill us-primary"
                onClick={() => setShowTrim(false)}
                disabled={!Number.isFinite(trimStart) || !Number.isFinite(trimEnd) || (trimEnd - trimStart) > maxLimit}
                title="Use selected clip"
              >
                Use {fmtDur(Math.max(0, Math.floor((trimEnd || 0) - trimStart)))} clip
              </button>
            </div>
          </div>
        )}


        {/* Form */}
        <form className="us-form" onSubmit={onSubmit}>
          {/* Spot / Resort (required) */}
          <div className={`us-field us-required ${!spotName.trim() ? "us-invalid" : ""}`}>
            <label className="us-label">{isSnow ? "Resort / Area" : "Surf Spot"}</label>

            {/* If map preselected something, keep editable input; else use SearchBar */}
            {spotName ? (
              <input
                className="us-input"
                value={spotName}
                onChange={(e) => {
                  setSpotName(e.target.value);
                  // freeform edit clears precise meta; user can re-pick from SearchBar
                  setSpotMeta((m) => ({ ...m, spot_id: undefined, lat: undefined, lng: undefined }));
                }}
                placeholder={isSnow ? "e.g., Snowbird" : "e.g., In Betweens"}
                inputMode="text"
                autoCapitalize="words"
              />
            ) : (
              <div className="us-searchwrap">
                <SearchBar
                  spots={activeCatalog}
                  // Ski: show country; Surf: default label
                  getLabel={
                    uiSport === SURF
                      ? undefined
                      : (r) => `${r.name}${r.country ? " — " + r.country : ""}`
                  }
                  placeholder={isSnow ? "Search resorts…" : "Search surf spots…"}
                  onSelect={(s) => {
                    if (!s) return;
                    setSpotName(s.name || s.spot_name || s.title || "");
                    setSpotMeta({
                      spot_id: s.id ?? s.spot_id,
                      lat: s.lat, lng: s.lng,
                    });
                  }}
                />
              </div>
            )}

            {!spotName.trim() && (
              <div className="us-help">Select a {isSnow ? "resort" : "surf spot"} to continue.</div>
            )}
          </div>

          <div className="us-field">
            <label className="us-label">Caption</label>
            <textarea
              className="us-input"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write a caption…"
              rows={2}
            />
          </div>

          {cameFromEditor && (overlayTextFromEditor || locationLabelFromEditor) && (
            <div className="us-help">
              <strong>From editor:</strong>{" "}
              {locationLabelFromEditor && (
                <span>Location tag “{locationLabelFromEditor}”</span>
              )}
              {locationLabelFromEditor && overlayTextFromEditor && <span> · </span>}
              {overlayTextFromEditor && (
                <span>Overlay text “{overlayTextFromEditor}”</span>
              )}
            </div>
          )}


          {/* Tag users (optional) */}
          <div className="us-field">
            <label className="us-label">Tag users (optional)</label>

            {/* Input row */}
            <div className="us-tagrow">
              <input
                className="us-input us-taginput"
                placeholder="Type a username, e.g. @jason…"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
              />
              <button
                type="button"
                className="us-pill us-tagbtn"
                onClick={handleAddTag}
                disabled={!tagInput.trim()}
              >
                Add
              </button>
            </div>
                      
        


            {/* IG-style horizontal strip of user thumbnails */}
            {(tagLoading || tagResults.length > 0) && (
              <div className="us-tagstrip">
                {tagLoading && (
                  <div className="us-tagstrip-loading">Searching…</div>
                )}

                {!tagLoading &&
                  tagResults.map((u) => {
                    const already =
                      taggedUsers &&
                      taggedUsers.some(
                        (tu) =>
                          (tu.id && tu.id === (u.id ?? u.user_id)) ||
                          (tu.username || tu.name) ===
                            (u.username || u.name || u.handle)
                      );

                    return (
                      <button
                        key={u.id || u.user_id || u.username}
                        type="button"
                        className="us-tagthumb"
                        onClick={() => handleSelectTaggedUser(u)}
                        disabled={already}
                      >
                        <img
                          className="us-tagthumb-img"
                          src={
                            u.profile_pic ||
                            u.avatar_url ||
                            u.photo_url ||
                            "/default-avatar.svg"
                          }
                          alt=""
                        />
                        <span className="us-tagthumb-name">
                          @{u.username || u.handle || u.name || "user"}
                        </span>
                      </button>
                    );
                  })}
              </div>
            )}

            {/* Pills of selected tags */}
            {taggedUsers.length === 0 ? (
              <div className="us-help">
                No one tagged yet. Add usernames here to show them as tags on
                your post.
              </div>
            ) : (
              <>
                <div className="us-tagchips">
                  {taggedUsers.map((u, idx) => {
                    const label = u.username || u.name || `user${u.id ?? idx}`;
                    return (
                      <button
                        key={u.id || label || idx}
                        type="button"
                        className="us-tagchip"
                        onClick={() => handleRemoveTag(u)}
                      >
                        @{label}
                        <span className="us-tagchip-x">×</span>
                      </button>
                    );
                  })}
                </div>
                <div className="us-help">Tap a name to remove it.</div>
              </>
            )}
          </div>




          <div className="us-divider" />
          <div className="us-details-title">Details</div>

          {/* Common row */}
          <div className="us-grid us-grid--padded">
            <div className="us-field">
              <label className="us-label">Date</label>
              <input
                type="date"
                className="us-input"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            {/* Wind varies by sport */}
            <div className="us-field">
              <label className="us-label">Wind</label>
              {uiSport !== SURF ? (
                <select
                  className="us-select"
                  value={skiWind}
                  onChange={(e) => setSkiWind(e.target.value)}
                >
                  <option value="">Select…</option>
                  {SKI_WIND.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              ) : (
                <select
                  className="us-select"
                  value={surfWind}
                  onChange={(e) => setSurfWind(e.target.value)}
                >
                  <option value="">Select…</option>
                  {SURF_WIND.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Surf-only fields */}
          {uiSport === SURF && (
            <div className="us-grid us-grid--padded">
              <div className="us-field">
                <label className="us-label">Wave Height (ft)</label>
                <select
                  className="us-select"
                  value={waveHeight}
                  onChange={(e) => setWaveHeight(e.target.value)}
                >
                  <option value="">Select…</option>
                  {SURF_WAVE_FT.map((h) => (
                    <option key={h} value={h}>
                      {h} {/\d/.test(h) ? "ft" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="us-field">
                <label className="us-label">Weather</label>
                <select
                  className="us-select"
                  value={weather}
                  onChange={(e) => setWeather(e.target.value)}
                >
                  <option value="">Select…</option>
                  {SURF_WEATHER.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              </div>

              <div className="us-field">
                <label className="us-label">Crowd</label>
                <select
                  className="us-select"
                  value={crowd}
                  onChange={(e) => setCrowd(e.target.value)}
                >
                  <option value="">Select…</option>
                  {CROWD.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Snow-only fields */}
          {uiSport !== SURF && (
            <>
              <div className="us-grid us-grid--padded">
                <div className="us-field">
                  <label className="us-label">New Snow (24h, cm)</label>
                  <select
                    className="us-select"
                    value={newSnow24h}
                    onChange={(e) => setNewSnow24h(e.target.value)}
                  >
                    <option value="">Select…</option>
                    {NEW_SNOW_CM.map((n) => (
                      <option key={n} value={String(n)}>{n} cm</option>
                    ))}
                  </select>
                </div>

                <div className="us-field">
                  <label className="us-label">Surface</label>
                  <select
                    className="us-select"
                    value={surface}
                    onChange={(e) => setSurface(e.target.value)}
                  >
                    <option value="">Select…</option>
                    {SKI_SURFACE.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div className="us-field">
                  <label className="us-label">Visibility</label>
                  <select
                    className="us-select"
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value)}
                  >
                    <option value="">Select…</option>
                    {SKI_VISIBILITY.map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                </div>

                <div className="us-field">
                  <label className="us-label">Avalanche</label>
                  <select
                    className="us-select"
                    value={avalanche}
                    onChange={(e) => setAvalanche(e.target.value)}
                  >
                    <option value="">Select…</option>
                    {SKI_AVALANCHE.map((a) => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                </div>

                <div className="us-field">
                  <label className="us-label">Temperature (°C)</label>
                  <input
                    className="us-input"
                    value={tempC}
                    onChange={(e) => setTempC(e.target.value)}
                    placeholder="e.g., -6"
                    inputMode="numeric"
                  />
                </div>
              </div>
            </>
          )}






          {/* Progress */}
          {saving && (
            <div className="us-progress" aria-live="polite">
              <div className="us-progress-bar" style={{ width: `${progress}%` }} />
              <div className="us-progress-label">Uploading… {progress}%</div>
            </div>
          )}

          {error && <div className="us-error">{error}</div>}

          {previewIsVideo &&
  Number.isFinite(videoDuration) &&
  videoDuration > maxLimit &&
  !hasValidTrim && (
    <div className="us-alert us-alert-warn">
      Video is too long ({fmtDur(videoDuration)}). Maximum is {fmtDur(maxLimit)}.
    </div>
  )}


          {/* Actions */}
          <div className="us-actions">
            <button
              type="button"
              className="us-pill"
              onClick={() => navigate(-1)}
              disabled={saving}
            >
              ← Back
            </button>
            <button
              type="submit"
              className="us-pill us-primary"
              disabled={
                saving ||
                !spotName.trim() ||
                (
                  mediaFile?.type?.startsWith?.("video/") &&
                  Number.isFinite(videoDuration) &&
                  videoDuration > maxLimit &&
                  !(
                    Number.isFinite(trimStart) &&
                    Number.isFinite(trimEnd) &&
                    (trimEnd - trimStart) <= maxLimit
                  )
                )
              }
              
              title={!spotName.trim() ? "Pick a surf spot or resort to continue" : undefined}
            >
              🚀 {explicitEdit ? "Save" : "Upload"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
