import React from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

export default function PrivacyPanel() {
  const { settings, handleToggle } = useSettings();

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Privacy</h3>
      <div style={sx.switchRow}>
        <span>Private account</span>
        <input
          aria-label="Private account"
          type="checkbox"
          checked={!!settings.privacy.isPrivate}
          onChange={(e) => handleToggle("privacy.isPrivate", e.target.checked)}
        />
      </div>
      <div style={sx.switchRow}>
        <span>Show activity status</span>
        <input
          aria-label="Show activity"
          type="checkbox"
          checked={!!settings.privacy.showActivity}
          onChange={(e) => handleToggle("privacy.showActivity", e.target.checked)}
        />
      </div>
      <div style={sx.rowStack}>
        <label style={sx.label}>Message requests</label>
        <select
          style={sx.select}
          value={settings.privacy.allowMessageRequests}
          onChange={(e) => handleToggle("privacy.allowMessageRequests", e.target.value)}
        >
          <option value="everyone">Everyone</option>
          <option value="followers">Followers only</option>
          <option value="no_one">No one</option>
        </select>
      </div>
    </section>
  );
}
