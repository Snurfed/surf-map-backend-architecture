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

export default function MetadataModal({
  open,
  onClose,
  video,
  onSaved,
  canEdit = true,
}) {
  const meta = useMemo(() => video?.metadata || {}, [video]);

  const [isEdit, setIsEdit] = useState(false);
  const [form, setForm] = useState({
    spot_name: getSpotFrom(video),
    date: getISODate(meta.date),
    waveHeight: meta.waveHeight ?? "",
    weather: meta.weather ?? "",
    windDirection: meta.windDirection ?? "",
    crowd: meta.crowd ?? "",
    caption: video?.caption ?? "",
  });

  // Re-initialize the form every time a different video is opened.
  useEffect(() => {
    if (!video) return;
    setIsEdit(false);
    setForm({
      spot_name: getSpotFrom(video),
      date: getISODate(video.metadata?.date),
      waveHeight: video.metadata?.waveHeight ?? "",
      weather: video.metadata?.weather ?? "",
      windDirection: video.metadata?.windDirection ?? "",
      crowd: video.metadata?.crowd ?? "",
      caption: video.caption ?? "",
    });
  }, [video]);

  if (!open || !video) return null;

  const save = async () => {
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/edit-video/${video.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: token ? `Bearer ${token}` : "",
        },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Save failed");
      setIsEdit(false);
      onSaved?.(data.video);
    } catch (e) {
      alert(e.message);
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
                [key]: type === "number" ? e.target.value : e.target.value,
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
          </tbody>
        </table>
      </div>
    </div>
  );
}
