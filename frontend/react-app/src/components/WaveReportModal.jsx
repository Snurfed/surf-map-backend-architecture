// src/components/WaveReportModal.jsx
import React, { useEffect, useMemo, useState } from "react";
import api from "../api/axios";

export default function WaveReportModal({ videoId, spotName, baseline, onClose }) {
  const token = localStorage.getItem("token");

  // Editable fields (pre-filled from baseline)
  const [date, setDate] = useState(baseline?.date || new Date().toISOString().split("T")[0]);
  const [waveHeight, setWaveHeight] = useState(baseline?.waveHeight ?? "");
  const [weather, setWeather] = useState(baseline?.weather ?? "");
  const [windDirection, setWindDirection] = useState(baseline?.windDirection ?? "");
  const [crowd, setCrowd] = useState(baseline?.crowd ?? "");

  const [trend, setTrend] = useState([]); // [{date, waveHeight}]
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!spotName) return;
      try {
        const { data } = await api.get(`/api/videos-by-spot?spot=${encodeURIComponent(spotName)}&limit=50`);
        // Expect normalized items with metadata.date/waveHeight
        const rows = (Array.isArray(data) ? data : [])
          .map(r => ({
            date: r.metadata?.date || (r.upload_time ? new Date(r.upload_time).toISOString().split("T")[0] : null),
            h: parseFloat(r.metadata?.waveHeight ?? r.wave_height),
          }))
          .filter(x => x.date && Number.isFinite(x.h))
          .sort((a,b) => a.date.localeCompare(b.date));
        if (!cancelled) setTrend(rows);
      } catch (e) {
        console.error("trend load failed", e);
      }
    })();
    return () => { cancelled = true; };
  }, [spotName]);

  const saveMeta = async () => {
    setSaving(true);
    try {
      await api.put(`/api/edit-video/${videoId}`, {
        spot_name: spotName,
        date,
        waveHeight,
        weather,
        windDirection,
        crowd,
      }, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      onClose(); // close on success
    } catch (e) {
      console.error("save failed", e);
      alert("Could not save metadata.");
    } finally {
      setSaving(false);
    }
  };

  const Chart = useMemo(() => <MiniLine data={trend} />, [trend]);

  return (
    <div style={backdrop} onClick={onClose}>
      <div style={sheet} onClick={(e)=>e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 20 }}>Wave Report • {spotName || "Unknown spot"}</h2>
          <button onClick={onClose} style={btnGhost}>✕</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12, marginTop: 12 }}>
          {/* Editable metadata form */}
          <div style={{ background: "#fff", border: "1px solid #eee", borderRadius: 12, padding: 12 }}>
            <div style={row}><label style={lab}>Date</label><input style={inp} type="date" value={date} onChange={(e)=>setDate(e.target.value)} /></div>
            <div style={row}><label style={lab}>Wave Height (ft/m)</label><input style={inp} value={waveHeight} onChange={(e)=>setWaveHeight(e.target.value)} placeholder="e.g., 2-3 ft or 1.0 m" /></div>
            <div style={row}><label style={lab}>Weather</label><input style={inp} value={weather} onChange={(e)=>setWeather(e.target.value)} placeholder="Sunny, cloudy…" /></div>
            <div style={row}><label style={lab}>Wind</label><input style={inp} value={windDirection} onChange={(e)=>setWindDirection(e.target.value)} placeholder="Offshore NE 10kt…" /></div>
            <div style={row}><label style={lab}>Crowd</label><input style={inp} value={crowd} onChange={(e)=>setCrowd(e.target.value)} placeholder="Light / Moderate / Heavy" /></div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button onClick={saveMeta} disabled={saving} style={btnPrimary}>{saving ? "Saving…" : "Save"}</button>
              <button onClick={onClose} style={btnGhost}>Cancel</button>
            </div>
          </div>

          {/* Trend chart */}
          <div style={{ background: "#fff", border: "1px solid #eee", borderRadius: 12, padding: 12 }}>
            <div style={{ fontSize: 14, color: "#374151", marginBottom: 8 }}>Wave height trend (recent posts)</div>
            {Chart}
          </div>
        </div>
      </div>
    </div>
  );
}

function MiniLine({ data }) {
  const width = 560, height = 160, pad = 28;
  if (!data || data.length === 0) {
    return <div style={{ color: "#6b7280", fontSize: 13 }}>No data for this spot yet.</div>;
  }
  // map x by index; y by value
  const xs = data.map((_, i) => i);
  const ys = data.map(d => d.h);
  const xMin = 0, xMax = xs.length - 1 || 1;
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const sx = (x) => pad + (x - xMin) / (xMax - xMin) * (width - pad * 2);
  const sy = (y) => (height - pad) - (y - yMin) / (yMax - yMin || 1) * (height - pad * 2);

  const path = xs.map((x,i) => `${i===0?"M":"L"} ${sx(x).toFixed(2)} ${sy(ys[i]).toFixed(2)}`).join(" ");

  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Wave height chart">
      {/* axes */}
      <line x1={pad} y1={height-pad} x2={width-pad} y2={height-pad} stroke="#e5e7eb" />
      <line x1={pad} y1={pad} x2={pad} y2={height-pad} stroke="#e5e7eb" />
      {/* min/max labels */}
      <text x={4} y={sy(yMax)} fontSize="10" fill="#6b7280">{yMax}</text>
      <text x={4} y={sy(yMin)} fontSize="10" fill="#6b7280">{yMin}</text>
      {/* line */}
      <path d={path} fill="none" stroke="#2563eb" strokeWidth="2" />
      {/* points */}
      {xs.map((x,i)=>(
        <circle key={i} cx={sx(x)} cy={sy(ys[i])} r="2.5" fill="#2563eb" />
      ))}
    </svg>
  );
}

const backdrop = {
  position: "fixed", inset: 0, background: "rgba(0,0,0,.35)",
  display: "grid", placeItems: "center", padding: 16, zIndex: 50
};
const sheet = { width: "min(720px, 96vw)", background: "#f9fafb", borderRadius: 14, padding: 16, border: "1px solid #e5e7eb" };
const row = { display: "grid", gridTemplateColumns: "160px 1fr", alignItems: "center", gap: 8, marginBottom: 8 };
const lab = { fontSize: 13, color: "#374151" };
const inp = { border: "1px solid #d1d5db", borderRadius: 8, padding: "8px 10px", width: "100%" };
const btnPrimary = { background: "#1d4ed8", color: "#fff", border: "none", padding: "8px 12px", borderRadius: 8, cursor: "pointer", fontWeight: 600 };
const btnGhost = { background: "#f3f4f6", color: "#111827", border: "1px solid #e5e7eb", padding: "6px 10px", borderRadius: 8, cursor: "pointer", fontWeight: 600 };
