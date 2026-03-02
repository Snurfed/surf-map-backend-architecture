// src/components/MetadataModal.jsx
import React, { useEffect, useMemo, useState } from "react";
import "./MetadataModal.css";

function getISODate(d) {
  if (!d) return "";
  try {
    // allow ISO strings or Date-like values
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10) || "";
    return dt.toISOString().slice(0, 10);
  } catch {
    return String(d).slice(0, 10) || "";
  }
}

function getSpotFrom(video) {
  // Prefer the DB column; fall back to common metadata keys.
  return (
    (video?.spot_name || "").trim() ||
    (video?.metadata?.spotName || "").trim() ||
    (video?.metadata?.spot || "").trim() ||
    ""
  );
}

/**
 * Extract tagged users from metadata / row into a single string like:
 * "@user1 @user2"
 */
function extractTaggedUsersString(video) {
  const meta = (video && video.metadata) || {};

  const source =
    (Array.isArray(meta.tagged_users) && meta.tagged_users) ||
    (Array.isArray(meta.mentions) && meta.mentions) ||
    (Array.isArray(video?.tagged_users) && video.tagged_users) ||
    (Array.isArray(video?.mentions) && video.mentions) ||
    [];

  const seen = new Set();
  const handles = [];

  for (const u of source) {
    if (!u) continue;
    const raw =
      (u.username ||
        u.handle ||
        u.name ||
        u.display_name ||
        "").toString().trim();
    if (!raw) continue;

    const username = raw.replace(/^@+/, ""); // strip leading @
    if (!username) continue;

    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    handles.push(`@${username}`);
  }

  return handles.join(" ");
}

/**
 * Turn user input like "@user1 @user2, user3"
 * into [{ username: "user1" }, { username: "user2" }, { username: "user3" }]
 */
function parseTaggedUsers(str) {
  if (!str) return [];
  return str
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((handle) => {
      const username = handle.replace(/^@+/, "");
      return { username };
    });
}

export default function MetadataModal({
  open,
  onClose,
  video,
  onSaved,
  canEdit = true,
}) {
  const meta = useMemo(() => (video && video.metadata) || {}, [video]);

  const [isEdit, setIsEdit] = useState(false);
  const [form, setForm] = useState({
    spot_name: getSpotFrom(video),
    date: getISODate(meta.date),
    waveHeight: meta.waveHeight ?? "",
    weather: meta.weather ?? "",
    windDirection: meta.windDirection ?? "",
    crowd: meta.crowd ?? "",
    caption: video?.caption ?? "",
    taggedUsers: extractTaggedUsersString(video),
  });

  // Re-initialize the form every time a different video is opened.
  useEffect(() => {
    if (!video) return;
    const m = (video && video.metadata) || {};
    setIsEdit(false);
    setForm({
      spot_name: getSpotFrom(video),
      date: getISODate(m.date),
      waveHeight: m.waveHeight ?? "",
      weather: m.weather ?? "",
      windDirection: m.windDirection ?? "",
      crowd: m.crowd ?? "",
      caption: video.caption ?? "",
      taggedUsers: extractTaggedUsersString(video),
    });
  }, [video]);

  if (!open || !video) return null;

  const save = async () => {
    try {
      const token = localStorage.getItem("token");

      // Build payload for backend
      const payload = {
        spot_name: form.spot_name,
        date: form.date,
        waveHeight: form.waveHeight,
        weather: form.weather,
        windDirection: form.windDirection,
        crowd: form.crowd,
        caption: form.caption,
      };

      // Add tagging info as structured data if present
      const taggedArr = parseTaggedUsers(form.taggedUsers);
      if (taggedArr.length) {
        payload.tagged_users = taggedArr;
      } else {
        // Optionally let backend clear tags if this field is empty
        payload.tagged_users = [];
      }

      const res = await fetch(`/api/edit-video/${video.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: token ? `Bearer ${token}` : "",
        },
        body: JSON.stringify(payload),
      });

      let data = {};
      try {
        data = await res.json();
      } catch {
        // Non-JSON response
      }

      if (!res.ok) {
        throw new Error(data?.error || "Save failed");
      }

      setIsEdit(false);
      onSaved?.(data.video || data);
    } catch (e) {
      alert(e.message || "Save failed");
    }
  };

  const row = (label, key, type = "text", placeholder) => (
    <tr>
      <th>{label}</th>
      <td>
        {isEdit ? (
          <input
            type={type}
            value={form[key] ?? ""}
            placeholder={placeholder}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                [key]:
                  type === "number" ? e.target.value : e.target.value,
              }))
            }
          />
        ) : (
          <span>{form[key] || "—"}</span>
        )}
      </td>
    </tr>
  );

  return (
    <div className="mm-backdrop" onClick={onClose}>
      <div className="mm-card" onClick={(e) => e.stopPropagation()}>
        <header className="mm-head">
          <h3>Media Details</h3>
          <div className="mm-actions">
            {canEdit &&
              (isEdit ? (
                <>
                  <button className="mm-btn" onClick={() => setIsEdit(false)}>
                    Cancel
                  </button>
                  <button className="mm-btn primary" onClick={save}>
                    Save
                  </button>
                </>
              ) : (
                <button className="mm-btn" onClick={() => setIsEdit(true)}>
                  Edit
                </button>
              ))}
            <button className="mm-x" onClick={onClose}>
              ✕
            </button>
          </div>
        </header>

        <table className="mm-table">
          <tbody>
            {row("Spot", "spot_name", "text", "Type a surf spot…")}
            {row("Date", "date", "date")}
            {row("Wave Height (ft)", "waveHeight", "number")}
            {row("Weather", "weather")}
            {row("Wind Direction", "windDirection")}
            {row("Crowd", "crowd")}
            {row("Caption", "caption")}
            {row(
              "Tagged Users",
              "taggedUsers",
              "text",
              "@user1 @user2 @user3"
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
