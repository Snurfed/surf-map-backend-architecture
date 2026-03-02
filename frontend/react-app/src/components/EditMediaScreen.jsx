
// ===============================
// EditMediaScreen.jsx  (FULL FILE)
// ===============================

import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import SearchBar from "./SearchBar";
import "./EditMediaScreen.css";

import surfSpots from "../data/surfspots.json";
import skiResorts from "../data/ski_resorts.json";

// ───────────────── constants ─────────────────

import { Capacitor } from "@capacitor/core";
import { VideoCompressor, isNativePlatform } from "../native/VideoCompressor";


const MAX_CLIP_SECONDS = 60;
const MAX_UPLOAD_MB = 600; // hard cap for file size we’re willing to try
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;





// Surf
const SURF_WAVE_FT = [
  "Flat",
  "0–1",
  "1–2",
  "2–3",
  "3–4",
  "4–6",
  "6–8",
  "8–10",
  "10–12",
  "12–15",
  "15+",
];
const SURF_WEATHER = ["Sunny", "Partly Cloudy", "Overcast", "Rain", "Stormy"];
const SURF_WIND = [
  "Calm",
  "Light offshore",
  "Offshore",
  "Cross-shore",
  "Onshore",
  "Strong onshore",
];
const CROWD = ["Empty", "Light", "Medium", "Heavy", "Packed"];

// Snow (ski/snowboard)
const NEW_SNOW_CM = [0, 3, 6, 9, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100];
const SKI_WIND = ["Calm", "Light", "Moderate", "Strong"];
const SKI_SURFACE = [
  "Powder",
  "Packed Powder",
  "Machine Groomed",
  "Spring",
  "Icy",
  "Variable",
];
const SKI_VISIBILITY = ["Good", "Fair", "Poor", "Whiteout"];
const SKI_AVALANCHE = ["Low", "Moderate", "Considerable", "High", "Extreme"];

// IMPORTANT:
// - API_ORIGIN is just https://host (NO /api)
// - API_API_BASE is https://host/api (used for API calls)
const RAW_API_BASE =
  (process.env.REACT_APP_API_URL ||
    process.env.REACT_APP_API_BASE ||
    "http://localhost:3001").replace(/\/+$/, "");

let API_ORIGIN = RAW_API_BASE;
try {
  if (/^https?:\/\//i.test(RAW_API_BASE)) API_ORIGIN = new URL(RAW_API_BASE).origin;
} catch {}

const API_API_BASE = `${API_ORIGIN}/api`;
/* ───────────────── UI sport model (NOW 2-state) ───────────────── */
const SURF = "surf";
const SNOW = "snow"; // UI label (covers ski + snowboard on the server)

// Normalize anything we might receive (old values, DB values, nav state)
function normalizeUiSport(raw) {
  const s = String(raw || "").toLowerCase().trim();

  // if anything indicates snow, treat as SNOW
  if (
    s === "snow" ||
    s === "ski" ||
    s === "snowboard" ||
    s === "board" ||
    s === "skiing" ||
    s === "snowboarding"
  ) {
    return SNOW;
  }

  return SURF;
}

// Server mapping (DO NOT CHANGE these outputs)
const sportForServer = (ui) => (ui === SURF ? "surf" : "ski");   // server expects surf|ski
const mapCtxForServer = (ui) => (ui === SURF ? "surf" : "snow"); // context expects surf|snow



function formatTime(totalSeconds) {
  if (!Number.isFinite(totalSeconds)) return "0:00";
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// main upload helper – IMPROVED: safer fields, better video hints, optional progress, no duplicate keys
async function uploadMedia(data, opts = {}) {
  if (!data?.file) throw new Error("Missing media file");

  const {
    onProgress, // optional: (pct:number)=>void  (works via XHR)
    signal,     // optional AbortController.signal
    timeoutMs = 10 * 60 * 1000, // 10 min
  } = opts;

  const file = data.file;
  const fileType = String(file?.type || "").toLowerCase();
  const isVideo = fileType.startsWith("video/");

  const form = new FormData();

  // ✅ Use ONE binary field name and stick to it (your backend expects "media")
  form.append("media", file, file?.name || "upload");

  // ✅ Normalize sport/map_ctx once
  const uiSport = normalizeUiSport(data.sport || SURF);
  const serverSport = sportForServer(uiSport);  // surf | ski
  const mapCtx = mapCtxForServer(uiSport);      // surf | snow
  form.append("sport", serverSport);
  form.append("map_ctx", mapCtx);

  // ✅ If video, send consistent hints (but don’t spam duplicates)
  if (isVideo) {
    form.append("is_video", "true");
    form.append("kind", "video");
    form.append("media_type", fileType || "video");
    form.append("force_video", "1");
  } else {
    form.append("is_video", "false");
    form.append("kind", "image");
  }

  // Optional activity
  if (data.activity) form.append("activity", String(data.activity));

  // ✅ Caption (your payload includes it, but FormData wasn't sending it)
const captionStr = String(data.caption ?? data.description ?? "").trim();
if (captionStr) {
  form.append("caption", captionStr);        // canonical
  form.append("description", captionStr);    // legacy fallback (if backend uses this)
}


  // ✅ Spot linkage (keep canonical + a couple legacy keys; avoid excessive duplication)
  const spotName = String(data.spotName || "").trim();
  const spotKey = data.spotKey != null ? String(data.spotKey).trim() : "";

  if (spotName) {
    form.append("spot_name", spotName); // canonical
    form.append("spot", spotName);      // legacy
    // keep resort_name only if you still rely on it somewhere
    form.append("resort_name", spotName);
  }
  if (spotKey) form.append("spot_key", spotKey);

  // Coordinates
  const latNum = data.lat != null ? Number(data.lat) : null;
  const lngNum = data.lng != null ? Number(data.lng) : null;
  if (Number.isFinite(latNum)) form.append("lat", String(latNum));
  if (Number.isFinite(lngNum)) form.append("lng", String(lngNum));

  // ✅ Trimming info (send only if it’s valid)
  const hasDuration =
    typeof data.videoDuration === "number" &&
    Number.isFinite(data.videoDuration) &&
    data.videoDuration > 0;

  if (isVideo && hasDuration) {
    form.append("video_duration_s", String(Math.round(data.videoDuration)));

    const MAX_SERVER_SECONDS = parseInt(
      process.env.REACT_APP_MAX_VIDEO_SECONDS || "60",
      10
    );

    const startRaw = typeof data.trimStart === "number" ? data.trimStart : 0;
    const endRaw = typeof data.trimEnd === "number" ? data.trimEnd : data.videoDuration;

    let safeStart = Math.max(0, Math.min(startRaw, data.videoDuration));
    let safeEnd = Math.max(0, Math.min(endRaw, data.videoDuration));

    // ensure start < end
    if (safeEnd < safeStart) [safeStart, safeEnd] = [safeEnd, safeStart];

    // enforce max server length
    if (safeEnd - safeStart > MAX_SERVER_SECONDS) {
      safeEnd = safeStart + MAX_SERVER_SECONDS;
    }

    // only send if it’s a meaningful window
    if (safeEnd > safeStart + 0.05) {
      // "pretty" metadata (optional, but handy)
      form.append("trim_start_s", String(safeStart));
      form.append("trim_end_s", String(safeEnd));

      // backend-friendly integer seconds
      form.append("trim_start", String(Math.floor(safeStart)));
      form.append("trim_end", String(Math.floor(safeEnd)));
    }
  }

  // ✅ Surf metadata
  if (uiSport === SURF) {
    if (data.waveHeight) form.append("waveHeight", String(data.waveHeight));
    if (data.weather) form.append("weather", String(data.weather));
    if (data.surfWind) form.append("windDirection", String(data.surfWind));
    if (data.crowd) form.append("crowd", String(data.crowd));
  } else {
    // ✅ Snow metadata
    if (data.newSnow24h !== "" && data.newSnow24h != null)
      form.append("newSnow24h_cm", String(data.newSnow24h));
    if (data.surface) form.append("surface", String(data.surface));
    if (data.visibility) form.append("visibility", String(data.visibility));
    if (data.avalanche) form.append("avalanche", String(data.avalanche));
    if (data.skiWind) form.append("wind", String(data.skiWind));
    if (data.tempC !== "" && data.tempC != null) form.append("tempC", String(data.tempC));
  }

  // ✅ Tagging (ids + objects)
  const taggedUsers = (data.tags || [])
    .map((t) => ({
      id: t?.id != null ? Number(t.id) : null,
      username: String(t?.username || "").trim(),
    }))
    .filter((t) => t.username);

  const taggedIds = taggedUsers
    .map((t) => t.id)
    .filter((id) => Number.isInteger(id) && id > 0);

  if (taggedIds.length) form.append("tagged_user_ids", JSON.stringify(taggedIds));
  if (taggedUsers.length) form.append("tagged_users", JSON.stringify(taggedUsers));

  form.append("create_spot_story", "true");

  if (data.metadata) {
    try {
      form.append("metadata", JSON.stringify(data.metadata));
    } catch {
      /* ignore */
    }
  }

  const token =
    localStorage.getItem("token") || localStorage.getItem("authToken") || "";
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  // ✅ If caller wants progress, use XHR; otherwise use fetch
  const doRequestWithFetch = async () => {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeoutMs);

    // if a signal was provided, forward cancellation
    const abortListener = () => controller.abort();
    if (signal) signal.addEventListener("abort", abortListener, { once: true });

    try {
      const res = await fetch(`${API_API_BASE}/upload`, {
        method: "POST",
        headers,
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        let errMsg = `Upload failed (status ${res.status})`;
        try {
          const errData = await res.json();
          if (res.status === 413) {
            const maxSec = errData?.maxSeconds || MAX_CLIP_SECONDS;
            errMsg =
              errData?.error ||
              `Video is too long for the server. Please trim to ${maxSec} seconds or less.`;
          } else if (errData?.error) {
            errMsg = errData.error;
          }
        } catch {
          if (res.status === 413) {
            errMsg =
              "Video is too large/long for the server. Please trim it shorter and try again.";
          }
        }
        throw new Error(errMsg);
      }

      return await res.json();
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", abortListener);
    }
  };

  const doRequestWithXHR = () =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_API_BASE}/upload`, true);

      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

      xhr.upload.onprogress = (e) => {
        if (!onProgress) return;
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };

      xhr.onerror = () => reject(new Error("Upload failed (network error)"));
      xhr.ontimeout = () => reject(new Error("Upload failed (timeout)"));
      xhr.timeout = timeoutMs;

      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          let errMsg = `Upload failed (status ${xhr.status})`;
          try {
            const errData = JSON.parse(xhr.responseText || "{}");
            if (xhr.status === 413) {
              const maxSec = errData?.maxSeconds || MAX_CLIP_SECONDS;
              errMsg =
                errData?.error ||
                `Video is too long for the server. Please trim to ${maxSec} seconds or less.`;
            } else if (errData?.error) {
              errMsg = errData.error;
            }
          } catch {
            if (xhr.status === 413) {
              errMsg =
                "Video is too large/long for the server. Please trim it shorter and try again.";
            }
          }
          reject(new Error(errMsg));
          return;
        }

        try {
          resolve(JSON.parse(xhr.responseText || "{}"));
        } catch {
          reject(new Error("Upload succeeded but response was not JSON"));
        }
      };

      if (signal) {
        const onAbort = () => {
          try { xhr.abort(); } catch {}
          reject(new Error("Upload aborted"));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      }

      xhr.send(form);
    });

  return typeof onProgress === "function" ? doRequestWithXHR() : doRequestWithFetch();
}






function buildAvatarUrl(url) {
  if (!url) return "/default-avatar.png";
  const s = String(url);

  // absolute / blob / data
  if (/^(https?:|blob:|data:)/i.test(s)) return s;

  // uploads MUST be served from /uploads (NOT /api/uploads)
  if (s.startsWith("uploads/")) return `${API_ORIGIN}/${s}`;
  if (s.startsWith("/uploads/")) return `${API_ORIGIN}${s}`;

  // other relative paths (rare)
  if (s.startsWith("/")) return `${API_ORIGIN}${s}`;
  return `${API_ORIGIN}/${s}`;
}


function buildMediaUrl(url) {
  if (!url) return "";
  const s = String(url);

  // absolute / blob / data
  if (/^(https?:|blob:|data:)/i.test(s)) return s;

  // normalize leading slash
  if (s.startsWith("uploads/")) return `${API_ORIGIN}/${s}`;
  if (s.startsWith("/uploads/")) return `${API_ORIGIN}${s}`;

  // other relative paths
  if (s.startsWith("/")) return `${API_ORIGIN}${s}`;
  return `${API_ORIGIN}/${s}`;
}



/* ------------------------------------------------------------------
   Tag Users Modal
------------------------------------------------------------------ */
function TagUsersModal({ open, onClose, selected, toggle }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  // ✅ iOS fix: blur focused input before closing modal (prevents stuck zoom/viewport)
  const closeAndBlur = () => {
    try {
      if (typeof document !== "undefined" && document.activeElement) {
        document.activeElement.blur?.();
      }
    } catch {}
    onClose?.();
  };


  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      return;
    }

    let cancelled = false;

    (async () => {
      if (!query.trim()) {
        setResults([]);
        return;
      }
      try {
        setLoading(true);
        const token =
  localStorage.getItem("token") || localStorage.getItem("authToken") || "";
const headers = token ? { Authorization: `Bearer ${token}` } : {};

const res = await fetch(
  `${API_API_BASE}/users/search?q=${encodeURIComponent(query.trim())}`,
  { headers }
);

        
        if (!res.ok) return;
        const arr = await res.json();
        if (!cancelled) setResults(arr || []);
      } catch (err) {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9000,
      }}
      onClick={closeAndBlur}

    >
      <div
        style={{
          width: "90%",
          maxWidth: 380,
          maxHeight: "70vh",
          background: "#fff",
          borderRadius: 18,
          padding: "16px 18px 14px",
          boxShadow: "0 18px 45px rgba(15,23,42,0.35)",
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            marginBottom: 10,
          }}
        >
          <div
            style={{
              flex: 1,
              fontSize: 18,
              fontWeight: 700,
              color: "#0f172a",
            }}
          >
            Tag Users
          </div>
          <button
            onClick={closeAndBlur}
            style={{
              width: 28,
              height: 28,
              borderRadius: "999px",
              border: "none",
              background: "#e5e7eb",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              fontSize: 18,
            }}
          >
            ✕
          </button>
        </div>

        <input
          autoFocus
          placeholder="Search by username…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            width: "100%",
            padding: "10px 12px",
            borderRadius: 999,
            border: "1px solid #d1d5db",
            fontSize: 16,
            marginBottom: 10,
            boxSizing: "border-box",
          }}
        />

        <div
          style={{
            flex: 1,
            overflowY: "auto",
            paddingRight: 2,
            marginBottom: 8,
          }}
        >
          {loading && (
            <div
              style={{
                fontSize: 13,
                color: "#6b7280",
                padding: "6px 2px",
              }}
            >
              Searching…
            </div>
          )}

          {!loading && query && results.length === 0 && (
            <div
              style={{
                fontSize: 13,
                color: "#9ca3af",
                padding: "6px 2px",
              }}
            >
              No users found.
            </div>
          )}

{results.map((u) => {
  const uidRaw = u?.id ?? u?.user_id ?? u?.userId ?? null;
  const uid = uidRaw != null && uidRaw !== "" ? Number(uidRaw) : null;
  const uname = String(u?.username || u?.handle || u?.name || "").trim();

  const isSelected = selected.some((t) => {
    if (uid != null && Number.isFinite(uid)) return Number(t.id) === uid;
    return String(t.username || "").trim() === uname;
  });

  const avatar = buildAvatarUrl(
    u.profile_pic || u.avatar_url || u.photo_url || ""
  );

  const displayName = uname || "user";

  return (
    <div
      key={uid != null && Number.isFinite(uid) ? uid : displayName}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "8px 4px",
        borderBottom: "1px solid #f3f4f6",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <img
          src={avatar}
          alt={displayName}
          style={{
            width: 32,
            height: 32,
            borderRadius: "50%",
            objectFit: "cover",
            background: "#e5e7eb",
          }}
        />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            fontSize: 14,
          }}
        >
          <span
            style={{
              fontWeight: 600,
              color: "#111827",
            }}
          >
            {displayName}
          </span>
          {u.home_spot_name && (
            <span
              style={{
                fontSize: 12,
                color: "#6b7280",
              }}
            >
              {u.home_spot_name}
            </span>
          )}
        </div>
      </div>

      <button
        onClick={() => toggle({ id: uid, username: displayName })}
        style={{
          padding: "6px 10px",
          borderRadius: 999,
          border: "none",
          cursor: "pointer",
          fontSize: 13,
          fontWeight: 600,
          background: isSelected ? "#fee2e2" : "#2563eb",
          color: isSelected ? "#b91c1c" : "#fff",
        }}
      >
        {isSelected ? "Remove" : "Tag"}
      </button>
    </div>
  );
})}


        </div>

        {selected.length > 0 && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              marginBottom: 8,
            }}
          >
            {selected.map((t) => (
              <span
                key={t.id}
                style={{
                  padding: "4px 8px",
                  borderRadius: 999,
                  background: "#eef2ff",
                  color: "#3730a3",
                  fontSize: 12,
                }}
              >
                @{t.username}
              </span>
            ))}
          </div>
        )}

        <button
         onClick={closeAndBlur}
          style={{
            width: "100%",
            padding: "10px 0",
            borderRadius: 999,
            border: "none",
            background: "#111827",
            color: "#fff",
            fontSize: 15,
            fontWeight: 600,
            cursor: "pointer",
            marginTop: 4,
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------
   Video trim strip with draggable handles + thumbnails
------------------------------------------------------------------ */
function VideoTrimStrip({
  duration,
  trimStart,
  trimEnd,
  maxSeconds,
  onChange,
  thumbnails,
}) {
  const barRef = useRef(null);
  const dragState = useRef({ which: null });

  const safeDuration = Math.max(0.001, Number(duration) || 0.001);
  const startPct = (trimStart / safeDuration) * 100;
  const endPct = (trimEnd / safeDuration) * 100;
  

  const beginDrag = (which, e) => {
    e.stopPropagation();
    dragState.current = { which };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", endDrag);
  };

  const onMove = (e) => {
    const bar = barRef.current;
    if (!bar) return;
    const { which } = dragState.current;
    if (!which) return;

    const rect = bar.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    let time = pct * duration;
    time = Math.max(0, Math.min(duration, time));

    if (which === "start") {
      onChange(time, trimEnd);
    } else if (which === "end") {
      onChange(trimStart, time);
    }
  };

  const endDrag = () => {
    dragState.current = { which: null };
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", endDrag);
  };

  const clipLen = trimEnd - trimStart;
  const maxDisplay = Math.min(duration, maxSeconds);

  return (
    <div
      style={{
        width: "100%",
        padding: "8px 12px 10px",
        background:
          "linear-gradient(to top, rgba(0,0,0,0.8), rgba(0,0,0,0.0))",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 12,
          color: "#f9fafb",
          marginBottom: 4,
        }}
      >
        <span>Trim (max {formatTime(maxSeconds)})</span>
        <span>
          {formatTime(clipLen)} / {formatTime(maxDisplay)}
        </span>
      </div>

      <div
        ref={barRef}
        style={{
          position: "relative",
          width: "100%",
          height: 54,
          borderRadius: 8,
          overflow: "hidden",
          background: "#111827",
        }}
      >
        {/* filmstrip thumbnails */}
        <div
          style={{
            display: "flex",
            width: "100%",
            height: "100%",
          }}
        >
          {thumbnails && thumbnails.length > 0 ? (
            thumbnails.map((src, idx) => (
              <div
                key={idx}
                style={{
                  flex: 1,
                  backgroundImage: `url(${src})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
              />
            ))
          ) : (
            <div
              style={{
                flex: 1,
                background:
                  "repeating-linear-gradient(-45deg,#191f2a,#191f2a 6px,#1f2933 6px,#1f2933 12px)",
              }}
            />
          )}
        </div>

        {/* selected region highlight */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: `${startPct}%`,
            width: `${endPct - startPct}%`,
            height: "100%",
            boxShadow: "0 0 0 2px #fbbf24 inset",
            background:
              "linear-gradient(to top, rgba(0,0,0,0.25), rgba(0,0,0,0.0))",
            pointerEvents: "none",
          }}
        />

        {/* left / right handles */}
        <div
          onPointerDown={(e) => beginDrag("start", e)}
          style={{
            position: "absolute",
            top: 0,
            left: `${startPct}%`,
            transform: "translateX(-50%)",
            width: 14,
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "ew-resize",
            touchAction: "none",
          }}
        >
          <div
            style={{
              width: 3,
              height: 28,
              borderRadius: 999,
              background: "#fbbf24",
              boxShadow: "0 0 0 1px rgba(0,0,0,0.4)",
            }}
          />
        </div>

        <div
          onPointerDown={(e) => beginDrag("end", e)}
          style={{
            position: "absolute",
            top: 0,
            left: `${endPct}%`,
            transform: "translateX(-50%)",
            width: 14,
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "ew-resize",
            touchAction: "none",
          }}
        >
          <div
            style={{
              width: 3,
              height: 28,
              borderRadius: 999,
              background: "#fbbf24",
              boxShadow: "0 0 0 1px rgba(0,0,0,0.4)",
            }}
          />
        </div>
      </div>
    </div>
  );
}

/* ==================================================================
   MAIN COMPONENT
================================================================== */
export default function EditMediaScreen() {
  const nav = useNavigate();
  const location = useLocation();

  const navState = location.state || {};

  const qs = new URLSearchParams(location.search);
  const isEditMode =
    navState.mode === "edit" ||
    navState.edit === true ||
    navState.editMode === true ||
    qs.get("edit") === "1";
  
  const existingItem = navState.item || null;
  const existingId =
    navState.existingId ||
    existingItem?.id ||
    qs.get("id") ||
    null;
  
  // New upload flow uses a File
  const mediaFile = navState.mediaFile || navState.file || null;
  
  // Edit-from-profile flow often uses URLs stored on the item
  const mediaUriFromState =
    navState.mediaUri ||
    navState.uri ||
    existingItem?.video_url ||
    existingItem?.image_url ||
    null;
  
  const mediaTypeFromState =
    navState.mediaType ||
    navState.type ||
    (existingItem?.video_url ? "video" : existingItem?.image_url ? "image" : "");
  

  useEffect(() => {
    console.log("[EditMediaScreen] navState:", navState);
    console.log("[EditMediaScreen] mediaFile:", mediaFile);
    console.log("[EditMediaScreen] mediaUriFromState:", mediaUriFromState);
    console.log("[EditMediaScreen] mediaTypeFromState:", mediaTypeFromState);
  }, [navState, mediaFile, mediaUriFromState, mediaTypeFromState]);

  const [objectUrl, setObjectUrl] = useState(null);

  useEffect(() => {
    if (mediaUriFromState) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        setObjectUrl(null);
      }
      return;
    }

    if (mediaFile) {
      const url = URL.createObjectURL(mediaFile);
      setObjectUrl(url);
      return () => {
        URL.revokeObjectURL(url);
      };
    }

    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      setObjectUrl(null);
    }
  }, [mediaFile, mediaUriFromState]); // eslint-disable-line react-hooks/exhaustive-deps

  const mediaSrc = (mediaUriFromState ? buildMediaUrl(mediaUriFromState) : "") || objectUrl || "";


  const mediaType =
    mediaTypeFromState ||
    (mediaFile?.type?.includes("video") ? "video" : "image");

    useEffect(() => {
      // Hide both top header and bottom nav while editing
      document.body.classList.add("ems-active", "hide-top-nav", "hide-bottom-nav");
      return () => {
        document.body.classList.remove("hide-top-nav", "hide-bottom-nav");
      };
    }, []);
    

    useEffect(() => {
      if (!mediaFile && !mediaUriFromState) {
        console.warn("[EditMediaScreen] No media detected; returning to launcher");
        const timer = setTimeout(() => {
          nav("/launch-upload");
        }, 1200);
        return () => clearTimeout(timer);
      }
    }, [mediaFile, mediaUriFromState, nav, isEditMode]);
    

    const [caption, setCaption] = useState(
      navState.caption ||
        existingItem?.caption ||
        existingItem?.description ||
        ""
    );
    

  // Prefer sport/uiSport passed from the previous screen (map/profile/etc.)
  const navMapCtx =
  navState.map_ctx ||
  navState.mapCtx ||
  navState.map ||
  qs.get("map_ctx") ||
  qs.get("mapCtx") ||
  existingItem?.map_ctx ||
  existingItem?.mapCtx ||
  "";

// Prefer explicit map_ctx if provided
const initialUiSport = normalizeUiSport(
  navMapCtx || navState.uiSport || navState.sport || navState.type || existingItem?.sport || SURF
);

  
  const [sport, setSport] = useState(initialUiSport); // keep variable name if you want, now it's UI sport
  
  const didInitSportRef = useRef(false);

  // If user switches Surf <-> Snow, force re-selecting a spot
useEffect(() => {
  if (isEditMode) return;

  // ✅ On first mount, KEEP any spot passed via navigation state
  if (!didInitSportRef.current) {
    didInitSportRef.current = true;
    return;
  }

  // ✅ Only clear if the user actually changes sport while on this screen
  setSpotName("");
  setSpotKey("");
  setLat(null);
  setLng(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [sport, isEditMode]);

  


  const [isPosting, setIsPosting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [spotName, setSpotName] = useState(
    navState.spotName ||
      existingItem?.spot_name ||
      existingItem?.spotName ||
      ""
  );
  
  const [spotKey, setSpotKey] = useState(
    navState.spotKey ||
      navState.spotId ||
      existingItem?.spot_key ||
      existingItem?.spotKey ||
      ""
  );
  
  const [lat, setLat] = useState(() => {
    const v = navState.lat ?? existingItem?.lat ?? existingItem?.latitude ?? null;
    return typeof v === "number" ? v : v != null ? Number(v) : null;
  });
  const [lng, setLng] = useState(() => {
    const v = navState.lng ?? existingItem?.lng ?? existingItem?.longitude ?? null;
    return typeof v === "number" ? v : v != null ? Number(v) : null;
  });
  

  const [metadata, setMetadata] = useState({
    // surf (canonical keys)
    waveHeight: "",
    windDirection: "",
    weather: "",
    crowd: "",
  
    // backwards-compat keys (some old posts used these)
    wave: "",
    wind: "",
  
    // snow
    newSnow24h: "",
    surface: "",
    visibility: "",
    avalanche: "",
    skiWind: "",
    tempC: "",
  });

  useEffect(() => {
    if (!isEditMode || !existingItem) return;
  
    const m = existingItem.metadata || {};
  
    // Pull surf conditions from best available sources:
    // 1) metadata canonical keys
    // 2) metadata legacy keys
    // 3) DB columns if present on the item
    const waveHeight =
      m.waveHeight || m.wave || existingItem.wave_height || existingItem.waveHeight || "";
    const windDirection =
      m.windDirection || m.wind || existingItem.wind_direction || existingItem.windDirection || "";
    const weather =
      m.weather || existingItem.weather || "";
    const crowd =
      m.crowd || existingItem.crowd_level || existingItem.crowd || "";
  
    setMetadata((prev) => ({
      ...prev,
  
      // canonical
      waveHeight: String(waveHeight || ""),
      windDirection: String(windDirection || ""),
      weather: String(weather || ""),
      crowd: String(crowd || ""),
  
      // legacy mirror (so UI bound to old keys still shows correctly if any remains)
      wave: String(m.wave || waveHeight || ""),
      wind: String(m.wind || windDirection || ""),
    }));
  }, [isEditMode, existingItem]);
  
  
  const [tags, setTags] = useState(() => {
    const t = existingItem?.tagged_users || existingItem?.tags || [];
    if (!Array.isArray(t)) return [];
    return t
      .map((x) => ({
        id: x.id ?? x.user_id ?? null,
        username: x.username || x.handle || "",
      }))
      .filter((x) => x.username);
  });
  
  
  const [showTagModal, setShowTagModal] = useState(false);
  const [activeTagId, setActiveTagId] = useState(null);
  const [spotSheetOpen, setSpotSheetOpen] = useState(false);
  const [conditionsSheetOpen, setConditionsSheetOpen] = useState(false);
  
  

  const videoRef = useRef(null);
  const mediaAreaRef = useRef(null);

  // video duration + trimming state
  const [videoDuration, setVideoDuration] = useState(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(null);
  const [thumbnails, setThumbnails] = useState([]);

  // NEW: explicit trim mode toggle (so user can choose when to see trim UI)
  const [isTrimMode, setIsTrimMode] = useState(false);

  // choose dataset based on sport
  const spotsForSport = sport === SURF ? surfSpots : skiResorts;

  
    // Spot is required for every upload
    const hasSpot = String(spotName || "").trim() !== "";



  



const toggleTag = (u) => {
  const uidRaw = u?.id ?? u?.user_id ?? u?.userId ?? null;
  const uid = uidRaw != null && uidRaw !== "" ? Number(uidRaw) : null;
  const uname = String(u?.username || u?.handle || u?.name || "").trim();

  if (!uname) return; // don't add empty tags

  setTags((prev) => {
    const exists = prev.some((p) => {
      if (uid != null && Number.isFinite(uid)) return Number(p.id) === uid;
      return String(p.username || "").trim() === uname;
    });

    if (exists) {
      return prev.filter((p) => {
        if (uid != null && Number.isFinite(uid)) return Number(p.id) !== uid;
        return String(p.username || "").trim() !== uname;
      });
    }

    return [
      ...prev,
      {
        id: uid != null && Number.isFinite(uid) ? uid : null,
        username: uname,
      },
    ];
  });
};

  
  
const handleSpotSelect = (spot) => {
  const name = (spot?.name || spot?.title || "").trim();
  const key = spot?.id ?? spot?.key ?? spot?.spot_id ?? "";

  setSpotName(name);
  setSpotKey(key ? String(key) : "");
  setLat(typeof spot?.lat === "number" ? spot.lat : null);
  setLng(typeof spot?.lng === "number" ? spot.lng : null);

  // ✅ Close spot sheet after selecting a spot
  setSpotSheetOpen(false);
};



  const handleMediaPointerDown = () => {
    setActiveTagId(null);
  };

  
  
  // when metadata loads, capture duration + initialize trim range
  const handleLoadedMetadata = (e) => {
    const dur = e?.target?.duration || 0;
    if (!dur || !Number.isFinite(dur)) return;
    setVideoDuration(dur);

    // For long videos, auto-enable trim mode so users immediately see trim UI
    if (dur > MAX_CLIP_SECONDS) {
      setIsTrimMode(true);
    }
  };

  useEffect(() => {
    if (!videoDuration || !mediaType.startsWith("video")) return;

    setTrimStart(0);
    setTrimEnd((prev) => {
      if (prev != null && prev <= MAX_CLIP_SECONDS && prev <= videoDuration) {
        return prev;
      }
      return Math.min(videoDuration, MAX_CLIP_SECONDS);
    });
  }, [videoDuration, mediaType]);

  // whenever trimStart & duration are known, seek to trimStart so playback
  // begins from the trimmed region
  useEffect(() => {
    if (
      !videoRef.current ||
      !mediaType.startsWith("video") ||
      trimStart == null ||
      !Number.isFinite(trimStart)
    ) {
      return;
    }
    try {
      videoRef.current.currentTime = trimStart;
    } catch {
      // ignore seek errors
    }
  }, [trimStart, mediaType, videoDuration]);

  // generate simple thumbnails by sampling the video
  // NOTE: to improve performance, only do this when trim mode is ON
  useEffect(() => {
    if (
      !isTrimMode ||
      !videoRef.current ||
      !videoDuration ||
      !mediaType.startsWith("video")
    )
      return;

    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = 160;
    canvas.height = 90;

    // slightly fewer thumbnails to reduce seeking overhead
    const captureCount = 6;
    let cancelled = false;

    const makeThumbs = async () => {
      const newThumbs = [];

      const wasPaused = video.paused;
      try {
        for (let i = 0; i < captureCount; i += 1) {
          if (cancelled) break;
          const t =
            captureCount === 1
              ? videoDuration / 2
              : (videoDuration * i) / (captureCount - 1);
          video.currentTime = t;

          await new Promise((resolve) => {
            const handler = () => {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const url = canvas.toDataURL("image/jpeg", 0.6);
              newThumbs.push(url);
              video.removeEventListener("seeked", handler);
              resolve();
            };
            video.addEventListener("seeked", handler);
          });
        }
      } catch {
        // ignore thumbnail errors
      } finally {
        if (!cancelled && !wasPaused) {
          video.play().catch(() => {});
        }
      }

      if (!cancelled && newThumbs.length) {
        setThumbnails(newThumbs);
      }
    };

    makeThumbs();

    return () => {
      cancelled = true;
    };
  }, [videoDuration, mediaType, isTrimMode]);

  const handleTrimChange = (start, end) => {
    if (!videoDuration) return;

    let s = Math.max(0, Math.min(start, videoDuration));
    let e = Math.max(0, Math.min(end, videoDuration));

    // ensure start <= end
    if (e < s) {
      [s, e] = [e, s];
    }

    // enforce max clip length
    const span = e - s;
    if (span > MAX_CLIP_SECONDS) {
      const prevSpan = (trimEnd ?? e) - (trimStart ?? s);
      if (!Number.isFinite(prevSpan) || prevSpan <= 0) {
        e = s + MAX_CLIP_SECONDS;
      } else {
        const moveStart = Math.abs(s - (trimStart ?? s));
        const moveEnd = Math.abs(e - (trimEnd ?? e));
        if (moveStart > moveEnd) {
          s = e - MAX_CLIP_SECONDS;
        } else {
          e = s + MAX_CLIP_SECONDS;
        }
      }
    }

    // ensure non-zero length
    if (e - s < 0.2) {
      e = Math.min(videoDuration, s + 0.2);
    }

    console.log("[TRIM] duration:", videoDuration, "start:", s, "end:", e);

    setTrimStart(s);
    setTrimEnd(e);

    // seek preview to new trim start
    if (videoRef.current && mediaType.startsWith("video")) {
      try {
        videoRef.current.currentTime = s;
      } catch {
        // ignore seek errors
      }
    }
  };

  // true whenever we actually have a non-zero trim window
  const hasTrimRange =
    mediaType.startsWith("video") &&
    videoDuration != null &&
    trimEnd != null &&
    trimEnd > trimStart + 0.1;

  // only used to ENFORCE the "max 60s" rule on posting
  const requiresTrim =
    mediaType.startsWith("video") &&
    videoDuration != null &&
    videoDuration > MAX_CLIP_SECONDS;


  // keep playback inside [trimStart, trimEnd] so user sees trimmed clip
 
  const handleTimeUpdate = (e) => {
    if (!hasTrimRange) return;

    const v = e.target;
    const start = Math.max(0, trimStart || 0);
    const rawEnd =
      trimEnd != null
        ? trimEnd
        : videoDuration != null
        ? videoDuration
        : start + 0.1;

    const end =
      videoDuration != null ? Math.min(rawEnd, videoDuration) : rawEnd;

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      return;
    }

    // Keep playback inside [start, end]
    if (v.currentTime < start - 0.05) {
      v.currentTime = start;
    } else if (v.currentTime > end + 0.02) {
      v.currentTime = start;
    }
  };


  async function updateExistingPost() {
    if (!existingId) {
      alert("Missing post id.");
      return;
    }
  
    // still enforce spot linkage
    if (!hasSpot) {
      setSpotSheetOpen(true);
      alert("Pick a spot (📍) before saving.");
      return;
    }
  
    const token =
      localStorage.getItem("token") || localStorage.getItem("authToken") || "";
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  
    // Build a metadata-only patch (no file replacement)
    const taggedUsers = (tags || []).map((t) => ({
      id: t.id,
      username: t.username,
    }));
  
    const uiSport = normalizeUiSport(sport);
    const isSnow = uiSport !== SURF;
    const serverSport = sportForServer(uiSport);   // surf | ski
    const mapCtx = mapCtxForServer(uiSport);       // surf | snow
    

  
    // canonical surf values with legacy fallback
    const waveVal = isSnow ? "" : (metadata.waveHeight || metadata.wave || "");
    const windVal = isSnow ? "" : (metadata.windDirection || metadata.wind || "");
    const weatherVal = isSnow ? "" : (metadata.weather || "");
    const crowdVal = isSnow ? "" : (metadata.crowd || "");
  
    const body = {
      // common / top-level
      caption,
      spot_name: spotName,
      sport: serverSport,
      map_ctx: mapCtx,

  
      // ✅ TOP-LEVEL: use snake_case to match DB columns / backend expectations
      wave_height: waveVal,
      weather: weatherVal,
      wind_direction: windVal,
      crowd: crowdVal,
  
      // IMPORTANT: persist inside metadata too (canonical + legacy mirrors)
      metadata: {
        ...metadata,
  
        // ✅ ensure canonical keys always exist in metadata
        waveHeight: String(waveVal || ""),
        windDirection: String(windVal || ""),
  
        // ✅ keep legacy mirrors (older UI / older posts)
        wave: String(metadata.wave || waveVal || ""),
        wind: String(metadata.wind || windVal || ""),
  
        // spot linkage + coordinates
        spot_key: spotKey || null,
        lat: typeof lat === "number" ? lat : lat != null ? Number(lat) : null,
        lng: typeof lng === "number" ? lng : lng != null ? Number(lng) : null,
  
        // tagging
        tagged_users: taggedUsers,
        tagged_user_ids: taggedUsers.map((u) => u.id).filter(Boolean),
        tagPositions: taggedUsers.map(({ id, username }) => ({
          user_id: id,
          username,
        })),
      },
    };
  
    // try PATCH then PUT (covers most backends)
    let res = await fetch(`${API_API_BASE}/media/${existingId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });
  
    if (res.status === 404 || res.status === 405) {
      res = await fetch(`${API_API_BASE}/media/${existingId}`, {
        method: "PUT",
        headers,
        body: JSON.stringify(body),
      });
    }
  
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error(`Save failed (${res.status}). ${t}`);
    }
  
    alert("Saved.");
    nav("/profile");
  }
  




  const handlePost = async () => {
    // Edit-from-profile: metadata update only (no File required)
    if (isEditMode) {
      try {
        setIsPosting(true);
        await updateExistingPost();
      } catch (err) {
        alert("Save failed: " + (err?.message || String(err)));
      } finally {
        setIsPosting(false);
      }
      return;
    }
  
    // New upload: requires a File
    if (!mediaFile) {
      alert("No media file.");
      return;
    }
  

        // ✅ REQUIRE: a spot must be selected before upload
        if (!hasSpot) {
          // Open the sheet so they can pick a spot immediately
          setSpotSheetOpen(true);
          alert(
            "Please link this upload to a spot before posting.\n\nTap 📍 and choose a surf spot / ski resort."
          );
          return;
        }
    
    // 🔹 Hard size guard so we don't even TRY to upload insane files
    if (
      typeof mediaFile.size === "number" &&
      mediaFile.size > MAX_UPLOAD_BYTES
    ) {
      const mb = (mediaFile.size / (1024 * 1024)).toFixed(1);
      alert(
        `This file is ${mb} MB.\n\n` +
          `The current limit is ${MAX_UPLOAD_MB} MB. ` +
          "Please trim or compress your clip first and then try again."
      );
      return;
    }


    // If the video is longer than MAX_CLIP_SECONDS and the user hasn't
    // opened trim mode yet, force them into trim mode so they understand
    // why posting is blocked.
    if (requiresTrim && !isTrimMode) {
      setIsTrimMode(true);
      alert(
        "This video is longer than 60 seconds.\n\nUse the trim strip below to choose up to a 60-second clip before posting."
      );
      return;
    }

    if (isPosting) return;

    // if this is a long video, make sure trimming is initialized
    if (
      requiresTrim &&
      (trimEnd == null || trimEnd - trimStart > MAX_CLIP_SECONDS + 0.01)
    ) {
      alert("Please trim your clip to 60 seconds or less.");
      return;
    }

    setIsPosting(true);

    
    try {
      const uiSport = normalizeUiSport(sport);
      const isSnow = uiSport !== SURF;
      


      // ─────────────────────────────────────────────
      // Decide what actual file we will upload
      // ─────────────────────────────────────────────
      let fileToUpload = mediaFile;

      // Only attempt native compression when:
      // - running as a native Capacitor app
      // - and this media is a video
      if (isNativePlatform() && mediaType.startsWith("video")) {
        try {
          // Use a native file path if we have one (file://...).
          // On device, mediaUriFromState should be a file:// URL from the picker.
          const nativePath =
            mediaUriFromState &&
            mediaUriFromState.startsWith("file:")
              ? mediaUriFromState
              : null;

          if (nativePath) {
            // Effective trim range for compression
            const start = trimStart || 0;
            const end =
              trimEnd != null
                ? trimEnd
                : Math.min(
                    videoDuration || MAX_CLIP_SECONDS,
                    MAX_CLIP_SECONDS
                  );

            const targetWidth = 1280; // ~720p
            const bitrateMbps = 4.0;  // ~4 Mbps

            setUploadProgress(20);

            const result = await VideoCompressor.compress({
              path: nativePath,
              start,
              end,
              targetWidth,
              bitrateMbps,
            });

            console.log("[EditMediaScreen] Native compressed video:", result);

            // Convert native file path -> http(s) URL we can fetch as a Blob
            const httpUrl = Capacitor.convertFileSrc(result.path);
            const resp = await fetch(httpUrl);
            const blob = await resp.blob();

            const baseName =
              mediaFile.name?.replace(/\.\w+$/, "") || "snurfed-upload";

            fileToUpload = new File(
              [blob],
              `${baseName}-compressed.mp4`,
              { type: "video/mp4" }
            );

            setUploadProgress(40);
          } else {
            console.warn(
              "[EditMediaScreen] No native file path; skipping native compression"
            );
          }
        } catch (err) {
          console.error(
            "[EditMediaScreen] Native compression failed; using original file",
            err
          );
        }
      }

     // ─────────────────────────────────────────────
// Build payload using fileToUpload (compressed OR original)
// ─────────────────────────────────────────────

// compute trim end once (avoids nested ternary bugs)
const safeTrimEnd =
  typeof trimEnd === "number" && Number.isFinite(trimEnd)
    ? trimEnd
    : typeof videoDuration === "number" && Number.isFinite(videoDuration)
    ? Math.min(videoDuration, MAX_CLIP_SECONDS)
    : null;


const payload = {
file: fileToUpload,
caption,
sport, // UI sport (surf|snow) — uploadMedia() maps to server sport/map_ctx
spotName,
spotKey,
lat,
lng,
tags,

// Surf metadata
waveHeight: !isSnow ? (metadata.waveHeight || metadata.wave || "") : "",
weather: !isSnow ? (metadata.weather || "") : "",
surfWind: !isSnow ? (metadata.windDirection || metadata.wind || "") : "",
crowd: !isSnow ? (metadata.crowd || "") : "",

// Snow metadata
newSnow24h: isSnow ? (metadata.newSnow24h || "") : "",
surface: isSnow ? (metadata.surface || "") : "",
visibility: isSnow ? (metadata.visibility || "") : "",
avalanche: isSnow ? (metadata.avalanche || "") : "",
skiWind: isSnow ? (metadata.skiWind || "") : "",
tempC: isSnow ? (metadata.tempC || "") : "",

// trimming info
videoDuration: videoDuration || null,
trimStart: typeof trimStart === "number" ? trimStart : 0,
trimEnd: safeTrimEnd,


metadata: {
  ...metadata,

  // ✅ keep caption in metadata too (so older reads still show it)
  caption: String(caption || "").trim(),
  description: String(caption || "").trim(),


  // ✅ mirror caption into metadata as well (covers older backend paths)
  caption: String(caption || "").trim(),
  description: String(caption || "").trim(),

  tagPositions: (tags || []).map(({ id, username }) => ({
    user_id: id,
    username,
  })),
  trim: {
    start_s: trimStart || 0,
    end_s: safeTrimEnd,
  },
},

};

setUploadProgress(0);
const result = await uploadMedia(payload, {
  onProgress: (p) => setUploadProgress(p),
});
setUploadProgress(98); // “finalizing…”


      setUploadProgress(95);

      if (result?.id) {
        setUploadProgress(100);

        const uiSport = normalizeUiSport(sport);
        const mapCtx = mapCtxForServer(uiSport); // surf | snow
        const reelsPath = mapCtx === "surf" ? "/reels/surf" : "/reels/snow";
        nav(`${reelsPath}?start=0&focus=${result.id}`);
        
      } else {
        alert("Upload succeeded but no ID returned.");
      }


      
    } catch (err) {
      alert("Upload failed: " + err.message);
    } finally {
      

      setTimeout(() => {
        setIsPosting(false);
        setUploadProgress(0);
      }, 400);
    }
  };




  
  const canTrimThisMedia =
    mediaType.startsWith("video") && (videoDuration == null || videoDuration > 0);

    return (
      <div
        className="ems-root"
        style={{
          position: "fixed",
          inset: 0,
          backgroundColor: "#000",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          zIndex: 99999, // make sure we sit above BottomNav
        }}
      >
    
      <div
  className="ems-media-area"
  ref={mediaAreaRef}
  onPointerDown={handleMediaPointerDown}
  style={{
    position: "relative",
    flex: "1 1 auto",
    width: "100%",
    height: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  }}
>
  {/* Back button in the top-left corner */}
  <button
    type="button"
    className="ems-back-btn"
    onClick={(e) => {
      e.stopPropagation();
      nav(-1); // go back to previous screen (map/profile/etc.)
    }}
  >
    ←
  </button>

  {mediaSrc ? (
    mediaType.startsWith("video") ? (
      <video
        ref={videoRef}
        src={mediaSrc}
        autoPlay
        muted
        playsInline
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        className="ems-media"
        style={{
          width: "100%",
          height: "100%",
          maxWidth: "100%",
          maxHeight: "100%",
          objectFit: "contain",
          backgroundColor: "#000",
        }}
      />


          ) : (
            <img
              src={mediaSrc}
              alt=""
              className="ems-media"
              style={{
                width: "100%",
                height: "100%",
                maxWidth: "100%",
                maxHeight: "100%",
                objectFit: "contain",
                backgroundColor: "#000",
              }}
            />
          )
        ) : (
          <div className="ems-media-placeholder">
            No media loaded. Returning to picker…
          </div>
        )}

{tags.length > 0 && (
  <div className="ems-tag-floating">
    {tags.map((t) => (
      <div
        key={t.id}
        className="ems-tag-badge"
        onClick={(e) => {
          e.stopPropagation();
          setActiveTagId((prev) => (prev === t.id ? null : t.id));
        }}
      >
        @{t.username}
        {activeTagId === t.id && (
          <div
            className="ems-tag-popover"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                // "Edit" = remove this tag, then reopen tag modal to pick a new user
                setTags((prev) => prev.filter((p) => p.id !== t.id));
                setActiveTagId(null);
                setShowTagModal(true);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => {
                // Remove tag
                setTags((prev) => prev.filter((p) => p.id !== t.id));
                setActiveTagId(null);
              }}
            >
              Remove
            </button>
          </div>
        )}
      </div>
    ))}
  </div>
)}



      </div>


      {/* Simple caption field directly under the media */}
      <div
        className="ems-caption-bar"
        style={{
          padding: "8px 12px 10px",
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.9), rgba(0,0,0,1))",
          boxSizing: "border-box",
        }}
      >
        <textarea
          className="ems-caption-input"
          rows={2}
          placeholder="Write a caption…"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          style={{
            width: "100%",
            resize: "none",
            borderRadius: 12,
            border: "none",
            padding: "8px 10px",
            fontSize: 14,
            color: "#f9fafb",
            backgroundColor: "rgba(15,23,42,0.95)",
          }}
        />
      </div>

      {/* ───────── video trim strip (visible when trim mode is ON) ───────── */}
      {isTrimMode &&
        mediaType.startsWith("video") &&
        videoDuration &&
        trimEnd != null && (
          <VideoTrimStrip
            duration={videoDuration}
            trimStart={trimStart}
            trimEnd={trimEnd}
            maxSeconds={MAX_CLIP_SECONDS}
            thumbnails={thumbnails}
            onChange={handleTrimChange}
          />
        )}


      {isPosting && (
        <div className="ems-upload-bar-wrapper">
          <div className="ems-upload-bar">
            <div
              className="ems-upload-bar-fill"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
          <span className="ems-upload-bar-text">
            Posting… {uploadProgress}%
          </span>
        </div>
      )}

      <div className="ems-rail">
        {/* NEW: trim button (✂️) */}
        {canTrimThisMedia && (
          <button
            className="ems-rail-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsTrimMode((prev) => !prev);
            }}
          >
            {isTrimMode ? "✅" : "✂️"}
          </button>
        )}

       

        <button
          className="ems-rail-btn"
          onClick={(e) => {
            e.stopPropagation();
            setShowTagModal(true);
          }}
        >
          🏷️
        </button>

        <button
  className="ems-rail-btn"
  onClick={(e) => {
    e.stopPropagation();
    setConditionsSheetOpen(false); // close conditions if open
    setSpotSheetOpen(true);        // open spot picker
  }}
>
  📍
</button>

<button
  className="ems-rail-btn"
  onClick={(e) => {
    e.stopPropagation();
    setSpotSheetOpen(false);       // close spot if open
    setConditionsSheetOpen(true);  // open conditions
  }}
  title="Conditions"
>
  📋
</button>




<button
  className="ems-rail-btn-post"
  aria-label={isEditMode ? "Save" : "Post"}
  title={isEditMode ? "Save" : "Post"}
  disabled={
    isPosting ||
    (requiresTrim &&
      trimEnd != null &&
      trimEnd - trimStart > MAX_CLIP_SECONDS + 0.01)
  }
  onClick={(e) => {
    e.stopPropagation();

    if (!hasSpot) {
      setSpotSheetOpen(true);
      // If you want NO alert, remove the next line too
      // alert("Pick a spot (📍) before posting.");
      return;
    }

    handlePost();
  }}
>
  {/* icon-only */}
  {isPosting ? "⏳" : "⬆️"}
</button>



      </div>

      <TagUsersModal
        open={showTagModal}
        onClose={() => setShowTagModal(false)}
        selected={tags}
        toggle={toggleTag}
      />

{/* SPOT SHEET (Spot selection only) */}
<div
  className="ems-sheet"
  style={{ bottom: spotSheetOpen ? "0" : "-85%" }}
  onClick={(e) => e.stopPropagation()}
>
  <div
    className="ems-sheet-handle"
    onClick={() => setSpotSheetOpen(false)}
  />

  <div className="ems-field">
    <label className="ems-label">Sport</label>
    <select
      value={sport}
      onChange={(e) => setSport(e.target.value)}
      className="ems-input"
    >
      <option value={SURF}>Surf</option>
      <option value={SNOW}>Snow</option>
    </select>
  </div>

  <div className="ems-field">
    <label className="ems-label">Spot</label>

    <SearchBar
      spots={spotsForSport}
      placeholder={sport === SURF ? "Search surf spot…" : "Search ski resort…"}
      onSelect={handleSpotSelect}
      enablePlaceSearch={true}
    />

    {!hasSpot && (
      <div className="ems-spot-required">
        * Tag the spot
      </div>
    )}

    {spotName && <div className="ems-selected-spot">📍 {spotName}</div>}
  </div>


  <button className="ems-btn-dark" onClick={() => setSpotSheetOpen(false)}>
    Done
  </button>
</div>






{/* CONDITIONS SHEET (Conditions only) */}
<div
  className="ems-sheet"
  style={{ bottom: conditionsSheetOpen ? "0" : "-85%" }}
  onClick={(e) => e.stopPropagation()}
>
  <div
    className="ems-sheet-handle"
    onClick={() => setConditionsSheetOpen(false)}
  />

  <div className="ems-field">
    <label className="ems-label">
      Conditions ({sport === SURF ? "Surf" : "Snow"})
    </label>
  </div>

  {/* ───── Surf metadata dropdowns ───── */}
  {sport === SURF && (
    <>
      <div className="ems-field">
        <label className="ems-label">Wave height (ft)</label>
        <select
          className="ems-input"
          value={metadata.waveHeight || metadata.wave || ""}
          onChange={(e) =>
            setMetadata((m) => ({
              ...m,
              waveHeight: e.target.value,
              wave: e.target.value,
            }))
          }
        >
          <option value="">Select…</option>
          {SURF_WAVE_FT.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Weather</label>
        <select
          className="ems-input"
          value={metadata.weather || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, weather: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {SURF_WEATHER.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Wind</label>
        <select
          className="ems-input"
          value={metadata.windDirection || metadata.wind || ""}
          onChange={(e) =>
            setMetadata((m) => ({
              ...m,
              windDirection: e.target.value,
              wind: e.target.value,
            }))
          }
        >
          <option value="">Select…</option>
          {SURF_WIND.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Crowd</label>
        <select
          className="ems-input"
          value={metadata.crowd || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, crowd: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {CROWD.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>
    </>
  )}

  {/* ───── Snow metadata dropdowns ───── */}
  {sport !== SURF && (
    <>
      <div className="ems-field">
        <label className="ems-label">New snow (24h)</label>
        <select
          className="ems-input"
          value={metadata.newSnow24h || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, newSnow24h: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {NEW_SNOW_CM.map((n) => (
            <option key={n} value={String(n)}>
              {n} cm
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Surface</label>
        <select
          className="ems-input"
          value={metadata.surface || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, surface: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {SKI_SURFACE.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Visibility</label>
        <select
          className="ems-input"
          value={metadata.visibility || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, visibility: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {SKI_VISIBILITY.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Avalanche risk</label>
        <select
          className="ems-input"
          value={metadata.avalanche || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, avalanche: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {SKI_AVALANCHE.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Wind</label>
        <select
          className="ems-input"
          value={metadata.skiWind || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, skiWind: e.target.value }))
          }
        >
          <option value="">Select…</option>
          {SKI_WIND.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="ems-field">
        <label className="ems-label">Temperature (°C)</label>
        <input
          className="ems-input"
          placeholder="e.g., -6"
          value={metadata.tempC || ""}
          onChange={(e) =>
            setMetadata((m) => ({ ...m, tempC: e.target.value }))
          }
          inputMode="numeric"
        />
      </div>
    </>
  )}

  <button className="ems-btn-dark" onClick={() => setConditionsSheetOpen(false)}>
    Done
  </button>
</div>

</div>
);
}

     

/* ==============================================================
   END OF FILE
============================================================= */





