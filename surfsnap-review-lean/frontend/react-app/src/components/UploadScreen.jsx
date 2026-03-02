// src/components/UploadScreen.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/* ---------- helpers ---------- */
const getMediaUrl = (path) => {
  if (!path) return "";
  if (/^(blob:|data:|https?:)/i.test(path)) return path;
  const clean = String(path).replace(/^\/+/, "");
  return `${API_BASE}/${clean}`;
};

const isVideoUrlOrType = (v) =>
  typeof v === "string"
    ? /\.(mp4|mov|webm|m4v|mkv|m3u8)(\?|#|$)/i.test(v)
    : typeof v === "object" && v?.type?.startsWith?.("video/");

const WEATHER = ["Sunny", "Partly Cloudy", "Overcast", "Rain", "Stormy"];
const WIND = ["Calm", "Light offshore", "Offshore", "Cross-shore", "Onshore", "Strong onshore"];
const CROWD = ["Empty", "Light", "Medium", "Heavy", "Packed"];

export default function UploadScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const token = localStorage.getItem("token") || "";

  // ────────────────────────────────────────────────────────────────────────────
  // Edit mode: **explicit only**
  //   - state.mode === 'edit' OR ?edit=1
  //   - If not explicit, we ignore any localStorage draft/id so "Upload" is fresh.
  // ────────────────────────────────────────────────────────────────────────────
  const state = location.state || {};
  const qs = new URLSearchParams(location.search);
  const explicitEdit =
    state.mode === "edit" ||
    state.edit === true ||
    state.editMode === true ||
    qs.get("edit") === "1";

  const existingId = explicitEdit
    ? state.existingId || state.id || qs.get("id") || null
    : null;

  // allow autolaunch of picker for new uploads
  const autoOpen = !explicitEdit && (state.autoOpen || qs.get("auto") === "1");

  // If this is NOT explicit edit, nuke any stray draft that might force an edit.
  useEffect(() => {
    if (!explicitEdit) {
      try { localStorage.removeItem("editDraft"); } catch {}
    }
  }, [explicitEdit]);

  // ---------- form state ----------
  const [mediaUri, setMediaUri] = useState("");
  const [mediaFile, setMediaFile] = useState(null);
  const [spotName, setSpotName] = useState(state.spotName || ""); // prefill from map state
  const [caption, setCaption] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [waveHeight, setWaveHeight] = useState("");
  const [weather, setWeather] = useState("");
  const [windDirection, setWindDirection] = useState("");
  const [crowd, setCrowd] = useState("");

  const [loadingExisting, setLoadingExisting] = useState(explicitEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const previewIsVideo = useMemo(
    () => (mediaFile ? mediaFile.type.startsWith("video/") : isVideoUrlOrType(mediaUri)),
    [mediaFile, mediaUri]
  );

  // Hydrate edit form (only when explicitEdit is true)
  useEffect(() => {
    if (!explicitEdit) return;

    const hydrateFrom = (item) => {
      if (!item) return;
      const url = getMediaUrl(item.video_url || item.image_url || "");
      setMediaUri(url);
      setSpotName(item.spot_name || item.spotName || "");
      setCaption(item.caption || "");
      const meta = item.metadata || item.meta || {};
      const dt =
        meta.date ||
        item.date ||
        (item.upload_time && new Date(item.upload_time).toISOString()) ||
        new Date().toISOString();
      setDate(dt.slice(0, 10));
      setWaveHeight(meta.waveHeight ?? item.wave_height ?? "");
      setWeather(meta.weather ?? item.weather ?? "");
      setWindDirection(meta.windDirection ?? item.wind_direction ?? "");
      setCrowd(meta.crowd ?? item.crowd_level ?? "");
    };

    (async () => {
      try {
        // If a full item was passed via state (admin/profile “edit”), use it.
        if (state.item) {
          hydrateFrom(state.item);
          return;
        }
        // Otherwise fetch by id
        if (existingId) {
          const headers = { Authorization: `Bearer ${token}` };
          const r = await fetch(`${API_BASE}/api/videos/${existingId}`, { headers });
          if (r.ok) {
            const row = await r.json();
            hydrateFrom(row);
          } else {
            setError("Failed to load post for editing.");
          }
        }
      } finally {
        setLoadingExisting(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explicitEdit, existingId]);

  // --------- file picker (and auto-open once for new uploads) ----------
  const autoOpenedRef = useRef(false);

  const pickFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,video/*";
    input.onchange = (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      setMediaFile(f);
      setMediaUri(URL.createObjectURL(f));
    };
    input.click();
  };

  useEffect(() => {
    if (!explicitEdit && autoOpen && !autoOpenedRef.current && !mediaFile && !mediaUri) {
      autoOpenedRef.current = true;
      setTimeout(() => pickFile(), 0);
    }
  }, [explicitEdit, autoOpen, mediaFile, mediaUri]);

  // -------- submit handlers --------
  async function createPost() {
    if (!mediaFile) throw new Error("Please choose a photo or video.");

    const fd = new FormData();
    // Use "media" to match backend (upload.any() looks for 'media' first)
    fd.append("media", mediaFile);
    fd.append("spot_name", spotName);
    fd.append("spotName", spotName); // dual key for server compatibility
    fd.append("caption", caption);
    fd.append("date", date);
    fd.append("waveHeight", waveHeight);
    fd.append("weather", weather);
    fd.append("windDirection", windDirection);
    fd.append("crowd", crowd);

    await axios.post(`${API_BASE}/api/upload`, fd, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async function updatePost() {
    if (!existingId) throw new Error("Missing id for update.");

    if (mediaFile) {
      const fd = new FormData();
      // For edit endpoint we can still send "file"; server handles both JSON & multipart
      fd.append("file", mediaFile);
      fd.append("spot_name", spotName);
      fd.append("spotName", spotName);
      fd.append("caption", caption);
      fd.append("date", date);
      fd.append("waveHeight", waveHeight);
      fd.append("weather", weather);
      fd.append("windDirection", windDirection);
      fd.append("crowd", crowd);

      await axios.put(`${API_BASE}/api/edit-video/${existingId}`, fd, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } else {
      await axios.put(
        `${API_BASE}/api/edit-video/${existingId}`,
        {
          spot_name: spotName,
          spotName: spotName,
          caption,
          date,
          waveHeight,
          weather,
          windDirection,
          crowd,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );
    }
  }

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      if (explicitEdit) {
        await updatePost();
        try { localStorage.removeItem("editDraft"); } catch {}
      } else {
        await createPost();
      }
      navigate("/profile");
    } catch (err) {
      console.error(err);
      setError(err?.response?.data?.error || err.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const title = explicitEdit ? "Edit Post" : "Upload";

  return (
    <div style={{ maxWidth: 900, margin: "0 auto", padding: 16 }}>
      <h1 style={{ marginBottom: 16 }}>{title}</h1>

      {/* Preview / Dropzone */}
      <div
        onClick={pickFile}
        style={{
          border: "2px dashed #cbd5e1",
          borderRadius: 12,
          padding: 12,
          marginBottom: 16,
          cursor: "pointer",
          background: "#f9fafb",
        }}
      >
        {loadingExisting ? (
          <div style={{ padding: 20, color: "#6b7280" }}>Loading post…</div>
        ) : mediaUri ? (
          previewIsVideo ? (
            <video
              src={mediaUri}
              controls
              playsInline
              style={{ width: "100%", display: "block", borderRadius: 8 }}
            />
          ) : (
            <img
              src={mediaUri}
              alt="preview"
              style={{ width: "100%", display: "block", borderRadius: 8 }}
            />
          )
        ) : (
          <div style={{ color: "#475569" }}>
            📷 Tap or drop media here to {explicitEdit ? "replace media (optional)" : "upload"}
          </div>
        )}
      </div>

      <form onSubmit={onSubmit}>
        {/* Spot */}
        <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
          Surf Spot
        </label>
        <input
          value={spotName}
          onChange={(e) => setSpotName(e.target.value)}
          placeholder="e.g., In Betweens"
          style={{
            width: "100%",
            padding: "12px 14px",
            borderRadius: 12,
            border: "1px solid #e5e7eb",
            marginBottom: 14,
          }}
        />

        {/* Caption */}
        <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
          Caption
        </label>
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Write a caption…"
          rows={3}
          style={{
            width: "100%",
            padding: "12px 14px",
            borderRadius: 12,
            border: "1px solid #e5e7eb",
            marginBottom: 16,
          }}
        />

        <h3 style={{ marginTop: 18 }}>Details</h3>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 12,
            marginTop: 8,
          }}
        >
          {/* Date */}
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
              }}
            />
          </div>

          {/* Wave Height */}
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
              Wave Height (ft)
            </label>
            <input
              value={waveHeight}
              onChange={(e) => setWaveHeight(e.target.value)}
              placeholder="e.g. 2-3"
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
              }}
            />
          </div>

          {/* Weather */}
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
              Weather
            </label>
            <select
              value={weather}
              onChange={(e) => setWeather(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
                background: "white",
              }}
            >
              <option value="">Select…</option>
              {WEATHER.map((w) => (
                <option key={w} value={w}>{w}</option>
              ))}
            </select>
          </div>

          {/* Wind */}
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
              Wind
            </label>
            <select
              value={windDirection}
              onChange={(e) => setWindDirection(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
                background: "white",
              }}
            >
              <option value="">Select…</option>
              {WIND.map((w) => (
                <option key={w} value={w}>{w}</option>
              ))}
            </select>
          </div>

          {/* Crowd */}
          <div>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
              Crowd
            </label>
            <select
              value={crowd}
              onChange={(e) => setCrowd(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #e5e7eb",
                background: "white",
              }}
            >
              <option value="">Select…</option>
              {CROWD.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div
            style={{
              marginTop: 12,
              color: "#b91c1c",
              background: "#fee2e2",
              border: "1px solid #fecaca",
              padding: "10px 12px",
              borderRadius: 10,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: "flex", gap: 12, marginTop: 18 }}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              border: "1px solid #e5e7eb",
              background: "white",
            }}
          >
            ← Back
          </button>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              border: "none",
              background: "#3b82f6",
              color: "white",
              opacity: saving ? 0.6 : 1,
            }}
          >
            {explicitEdit ? "💾 Save Changes" : "🚀 Upload"}
          </button>
        </div>
      </form>
    </div>
  );
}
