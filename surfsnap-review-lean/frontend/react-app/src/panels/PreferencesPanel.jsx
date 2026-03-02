// src/panels/PreferencesPanel.jsx
import React, { useEffect, useMemo } from "react";
import { sx } from "../utils/styles";
import { useSettings } from "../components/settings/SettingsProvider";

const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "pt", label: "Português" },
  { value: "ja", label: "日本語" },
];

const FONT_SCALES = [
  { value: 0.9, label: "Small" },
  { value: 1.0, label: "Default" },
  { value: 1.1, label: "Large" },
  { value: 1.25, label: "Extra Large" },
];

export default function PreferencesPanel() {
  const { settings, patchSettings } = useSettings();

  // Merge server/UI state with local defaults
  const prefs = useMemo(
    () => ({
      theme: "system",           // system | light | dark
      language: "en",
      timeFormat: "12h",         // 12h | 24h
      fontScale: 1.0,            // 0.9 | 1.0 | 1.1 | 1.25
      reducedMotion: false,
      highContrast: false,
      dataSaver: false,
      autoplayReels: true,
      ...(settings?.preferences || {}),
    }),
    [settings?.preferences]
  );

  const update = (partial) =>
    patchSettings({ preferences: { ...prefs, ...partial } });

  // Reflect some prefs on the <html> element (optional but handy)
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", prefs.theme); // "system" is a valid value for your CSS to interpret
    root.setAttribute("data-contrast", prefs.highContrast ? "high" : "normal");
    root.setAttribute(
      "data-reduced-motion",
      prefs.reducedMotion ? "yes" : "no"
    );
    // Adjust root font-size so rems scale; tweak if your design prefers CSS vars instead
    root.style.fontSize = `${Math.round(16 * (prefs.fontScale || 1))}px`;
    return () => {
      // no-op cleanup; keep settings applied
    };
  }, [prefs.theme, prefs.highContrast, prefs.reducedMotion, prefs.fontScale]);

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>App Preferences</h3>

      {/* Theme */}
      <div style={sx.rowStack}>
        <label style={sx.label}>Theme</label>
        <select
          style={sx.select}
          value={prefs.theme}
          onChange={(e) => update({ theme: e.target.value })}
        >
          {THEMES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <p style={sx.hint}>
          “System” follows your OS setting and auto-switches for dark mode.
        </p>
      </div>

      {/* Language */}
      <div style={sx.rowStack}>
        <label style={sx.label}>Language</label>
        <select
          style={sx.select}
          value={prefs.language}
          onChange={(e) => update({ language: e.target.value })}
        >
          {LANGUAGES.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>
        <p style={sx.hint}>
          Content from users won’t be translated automatically.
        </p>
      </div>

      {/* Time format */}
      <div style={sx.rowStack}>
        <label style={sx.label}>Time format</label>
        <select
          style={sx.select}
          value={prefs.timeFormat}
          onChange={(e) => update({ timeFormat: e.target.value })}
        >
          <option value="12h">12-hour (3:45 PM)</option>
          <option value="24h">24-hour (15:45)</option>
        </select>
      </div>

      {/* Font size */}
      <div style={sx.rowStack}>
        <label style={sx.label}>Text size</label>
        <div style={{ display: "flex", gap: 8 }}>
          <select
            style={sx.select}
            value={String(prefs.fontScale)}
            onChange={(e) => update({ fontScale: parseFloat(e.target.value) })}
          >
            {FONT_SCALES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <span style={{ alignSelf: "center", color: "#6b7280", fontSize: 13 }}>
            Current: {Math.round((prefs.fontScale || 1) * 100)}%
          </span>
        </div>
      </div>

      {/* Toggles */}
      <div style={sx.switchRow}>
        <span>Reduce motion (limit animations)</span>
        <input
          aria-label="Reduce motion"
          type="checkbox"
          checked={!!prefs.reducedMotion}
          onChange={(e) => update({ reducedMotion: e.target.checked })}
        />
      </div>

      <div style={sx.switchRow}>
        <span>High contrast mode</span>
        <input
          aria-label="High contrast"
          type="checkbox"
          checked={!!prefs.highContrast}
          onChange={(e) => update({ highContrast: e.target.checked })}
        />
      </div>

      <div style={sx.switchRow}>
        <span>Data saver (lower-res thumbnails, defer previews)</span>
        <input
          aria-label="Data saver"
          type="checkbox"
          checked={!!prefs.dataSaver}
          onChange={(e) => update({ dataSaver: e.target.checked })}
        />
      </div>

      <div style={sx.switchRow}>
        <span>Autoplay reels/videos in feed</span>
        <input
          aria-label="Autoplay reels"
          type="checkbox"
          checked={!!prefs.autoplayReels}
          onChange={(e) => update({ autoplayReels: e.target.checked })}
        />
      </div>

      <p style={{ ...sx.hint, marginTop: 10 }}>
        These settings save instantly. If your backend ignores unknown fields,
        they’ll persist in localStorage via the Settings Provider.
      </p>
    </section>
  );
}
