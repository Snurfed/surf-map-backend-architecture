// src/panels/SpotAlertsPanel.jsx
import React, { useMemo, useState } from "react";
import { sx } from "../utils/styles";
import { useSettings } from "../components/settings/SettingsProvider";

const DIRS = ["any", "N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const TIME_WINDOWS = [
  { value: "any", label: "Any time" },
  { value: "dawn", label: "Dawn" },
  { value: "morning", label: "Morning" },
  { value: "afternoon", label: "Afternoon" },
  { value: "evening", label: "Evening" },
];

function makeNewAlert() {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    spotName: "",
    minWaveHeight: 3,      // feet (or your preferred unit)
    maxWindSpeed: 15,      // knots (or your preferred unit)
    swellDir: "any",
    windDir: "any",
    timeWindow: "any",
    notifyPush: true,
    notifyEmail: false,
    active: true,
  };
}

export default function SpotAlertsPanel() {
  const { settings, patchSettings } = useSettings();

  // Source of truth from settings (merged with default [])
  const alerts = useMemo(() => settings?.spotAlerts ?? [], [settings?.spotAlerts]);

  // Local drafts so we don’t PATCH on every keystroke
  const [drafts, setDrafts] = useState(() => alerts.length ? alerts : [makeNewAlert()]);

  // Keep drafts in sync if settings change elsewhere
  React.useEffect(() => {
    setDrafts(alerts.length ? alerts : [makeNewAlert()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alerts.length]);

  const updateField = (id, field, value) => {
    setDrafts((d) => d.map((a) => (a.id === id ? { ...a, [field]: value } : a)));
  };

  const addAlert = () => setDrafts((d) => [...d, makeNewAlert()]);

  const deleteAlert = (id) => {
    const next = drafts.filter((a) => a.id !== id);
    setDrafts(next.length ? next : [makeNewAlert()]);
  };

  const saveAll = async () => {
    // Basic cleanup: trim spot names and coerce numbers
    const cleaned = drafts.map((a) => ({
      ...a,
      spotName: String(a.spotName || "").trim(),
      minWaveHeight: Number(a.minWaveHeight) || 0,
      maxWindSpeed: Number(a.maxWindSpeed) || 0,
    }));
    await patchSettings({ spotAlerts: cleaned });
  };

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Surf Spot Alerts</h3>
      <p style={sx.hint}>
        Create rules to get notified when your favorite spots look promising.
        These save to your account settings.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 8 }}>
        {drafts.map((a) => (
          <div key={a.id} style={sx.blockRow}>
            <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr 0.8fr 0.8fr 0.8fr", gap: 8, flex: 1 }}>
              {/* Spot name */}
              <div style={sx.rowStack}>
                <label style={sx.label}>Spot</label>
                <input
                  style={sx.input}
                  placeholder="e.g., Ala Moana Bowls"
                  value={a.spotName}
                  onChange={(e) => updateField(a.id, "spotName", e.target.value)}
                />
              </div>

              {/* Min wave height */}
              <div style={sx.rowStack}>
                <label style={sx.label}>Min Wave (ft)</label>
                <input
                  style={sx.input}
                  type="number"
                  min={0}
                  step="0.5"
                  value={a.minWaveHeight}
                  onChange={(e) => updateField(a.id, "minWaveHeight", e.target.value)}
                />
              </div>

              {/* Max wind speed */}
              <div style={sx.rowStack}>
                <label style={sx.label}>Max Wind (kts)</label>
                <input
                  style={sx.input}
                  type="number"
                  min={0}
                  step="1"
                  value={a.maxWindSpeed}
                  onChange={(e) => updateField(a.id, "maxWindSpeed", e.target.value)}
                />
              </div>

              {/* Swell dir */}
              <div style={sx.rowStack}>
                <label style={sx.label}>Swell Dir</label>
                <select
                  style={sx.select}
                  value={a.swellDir}
                  onChange={(e) => updateField(a.id, "swellDir", e.target.value)}
                >
                  {DIRS.map((d) => (
                    <option key={d} value={d}>{d.toUpperCase()}</option>
                  ))}
                </select>
              </div>

              {/* Wind dir */}
              <div style={sx.rowStack}>
                <label style={sx.label}>Wind Dir</label>
                <select
                  style={sx.select}
                  value={a.windDir}
                  onChange={(e) => updateField(a.id, "windDir", e.target.value)}
                >
                  {DIRS.map((d) => (
                    <option key={d} value={d}>{d.toUpperCase()}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Right side controls */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
              <div style={sx.rowStack}>
                <label style={sx.label}>Time Window</label>
                <select
                  style={sx.select}
                  value={a.timeWindow}
                  onChange={(e) => updateField(a.id, "timeWindow", e.target.value)}
                >
                  {TIME_WINDOWS.map((tw) => (
                    <option key={tw.value} value={tw.value}>{tw.label}</option>
                  ))}
                </select>
              </div>

              <div style={sx.switchRow}>
                <span>Push</span>
                <input
                  type="checkbox"
                  checked={!!a.notifyPush}
                  onChange={(e) => updateField(a.id, "notifyPush", e.target.checked)}
                />
              </div>
              <div style={sx.switchRow}>
                <span>Email</span>
                <input
                  type="checkbox"
                  checked={!!a.notifyEmail}
                  onChange={(e) => updateField(a.id, "notifyEmail", e.target.checked)}
                />
              </div>
              <div style={sx.switchRow}>
                <span>Active</span>
                <input
                  type="checkbox"
                  checked={!!a.active}
                  onChange={(e) => updateField(a.id, "active", e.target.checked)}
                />
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 2 }}>
                <button style={sx.smallBtn} onClick={() => deleteAlert(a.id)}>Remove</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button style={sx.ghostBtn} onClick={addAlert}>Add Alert</button>
        <button style={sx.primaryBtn} onClick={saveAll}>Save Alerts</button>
      </div>

      <p style={{ ...sx.hint, marginTop: 10 }}>
        Tip: Alerts are matched against forecast data on the server (once you wire it up).
        Until then, your rules are safely saved to your settings.
      </p>
    </section>
  );
}
