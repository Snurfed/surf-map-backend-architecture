// src/panels/LocationMapsPanel.jsx
import React, { useState } from "react";
import { sx } from "../utils/styles";
import { useSettings } from "../components/settings/SettingsProvider";
import { API_BASE } from "../utils/apiBase"; // <-- named import

function nowIso() {
  return new Date().toISOString();
}

export default function LocationMapsPanel() {
  const { settings, patchSettings } = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const prefs = settings?.preferences || {};
  const loc   = settings?.location || {};

  const onChange = (path, value) => {
    const [top, key] = path.split(".");
    patchSettings({ [top]: { ...(settings?.[top] || {}), [key]: value } });
  };

  async function postServerLocation(lat, lng) {
    const token = localStorage.getItem("token");
    if (!token) return;
    try {
      await fetch(`${API_BASE}/api/surfers/update-location`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ latitude: lat, longitude: lng }),
      });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn("update-location failed:", e?.message || e);
    }
  }

  const detectMyLocation = () => {
    setError("");
    if (!("geolocation" in navigator)) {
      setError("Geolocation not supported in this browser.");
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords || {};
        await patchSettings({
          location: {
            ...(settings?.location || {}),
            allowGeolocation: true,
            lastKnown: { lat: latitude, lng: longitude, updatedAt: nowIso() },
          },
        });
        await postServerLocation(latitude, longitude);
        setBusy(false);
      },
      (err) => {
        setBusy(false);
        setError(err?.message || "Failed to get location.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Location & Maps</h3>
      <p style={sx.hint}>
        Choose your map style and units. You can optionally share an approximate location to improve
        discovery and nearby surfer features.
      </p>

      {/* Map style */}
      <div style={sx.rowStack}>
        <label style={sx.label}>Map Style</label>
        <select
          style={sx.select}
          value={prefs.mapStyle || "auto"}
          onChange={(e) => onChange("preferences.mapStyle", e.target.value)}
        >
          <option value="auto">Auto (match theme)</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="satellite">Satellite</option>
        </select>
      </div>

      {/* Units */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
        <div style={sx.rowStack}>
          <label style={sx.label}>Distance Units</label>
          <select
            style={sx.select}
            value={prefs.unitsDistance || "mi"}
            onChange={(e) => onChange("preferences.unitsDistance", e.target.value)}
          >
            <option value="mi">Miles</option>
            <option value="km">Kilometers</option>
          </select>
        </div>
        <div style={sx.rowStack}>
          <label style={sx.label}>Wind Speed Units</label>
          <select
            style={sx.select}
            value={prefs.unitsWind || "kts"}
            onChange={(e) => onChange("preferences.unitsWind", e.target.value)}
          >
            <option value="kts">Knots</option>
            <option value="mph">MPH</option>
            <option value="kmh">KM/H</option>
            <option value="ms">m/s</option>
          </select>
        </div>
      </div>

      {/* Toggles */}
      <div style={sx.switchRow}>
        <span>Auto-center map on open</span>
        <input
          type="checkbox"
          checked={!!prefs.autoCenterOnMe}
          onChange={(e) => onChange("preferences.autoCenterOnMe", e.target.checked)}
          aria-label="Auto-center map on open"
        />
      </div>

      <div style={sx.switchRow}>
        <span>Share approximate location on profile</span>
        <input
          type="checkbox"
          checked={!!(loc.shareApproximate)}
          onChange={(e) => onChange("location.shareApproximate", e.target.checked)}
          aria-label="Share approximate location"
        />
      </div>

      {/* Detect / save location */}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button style={sx.ghostBtn} onClick={detectMyLocation} disabled={busy}>
          {busy ? "Detecting…" : "Detect my location"}
        </button>
        {loc?.lastKnown ? (
          <div style={{ alignSelf: "center", fontSize: 13, color: "#374151" }}>
            Last known: {Number(loc.lastKnown.lat).toFixed(4)},{" "}
            {Number(loc.lastKnown.lng).toFixed(4)} •{" "}
            <span title={loc.lastKnown.updatedAt}>
              {new Date(loc.lastKnown.updatedAt).toLocaleString()}
            </span>
          </div>
        ) : (
          <p style={{ ...sx.hint, margin: 0, alignSelf: "center" }}>
            No location saved yet.
          </p>
        )}
      </div>

      {!!error && (
        <div style={{ ...sx.toast, background: "#fde8e8", borderColor: "#f5c2c0", color: "#7a1f1f" }}>
          {error}
        </div>
      )}
    </section>
  );
}
