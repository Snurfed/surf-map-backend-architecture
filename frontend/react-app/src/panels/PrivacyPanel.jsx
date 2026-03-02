// src/panels/PrivacyPanel.jsx
import React, { useMemo } from "react";
import { sx } from "../utils/styles";
import { useSettings } from "../components/settings/SettingsProvider";

/* small UI helpers */
const card = (extra = {}) => ({ ...sx.card, padding: 16, ...extra });
const row = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 };

function Toggle({ id, checked, onChange, label, sublabel }) {
  return (
    <label htmlFor={id} style={{ ...row, padding: "10px 0", cursor: "pointer" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{label}</div>
        {sublabel ? (
          <div style={{ fontSize: 12, color: "#6b7280", marginTop: 2 }}>{sublabel}</div>
        ) : null}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-checked={!!checked}
        checked={!!checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ width: 42, height: 24, accentColor: "#00bcd4" }}
      />
    </label>
  );
}

export default function PrivacyPanel() {
  const { settings, patchSettings, saving } = useSettings();

  // Read tolerant of both shapes
  const privacy = useMemo(() => {
    const p = settings?.privacy || {};
    return {
      isPrivate: p.isPrivate ?? p.privateAccount ?? false,
      showActivity: p.showActivity ?? p.showActivityStatus ?? true,
      allowMessageRequests: p.allowMessageRequests ?? p.messageRequests ?? "everyone",
    };
  }, [settings]);

  // Write to BOTH shapes so old/new code stay in sync
  const writePrivacy = (partial) => {
    const prev = settings?.privacy || {};
    const merged = {
      ...prev,
      ...partial,

      // keep mirrors in sync
      privateAccount:
        partial.isPrivate ?? partial.privateAccount ?? prev.privateAccount ?? prev.isPrivate ?? false,
      isPrivate:
        partial.privateAccount ?? partial.isPrivate ?? prev.isPrivate ?? prev.privateAccount ?? false,

      showActivityStatus:
        partial.showActivity ?? partial.showActivityStatus ?? prev.showActivityStatus ?? prev.showActivity ?? true,
      showActivity:
        partial.showActivityStatus ?? partial.showActivity ?? prev.showActivity ?? prev.showActivityStatus ?? true,

      messageRequests:
        partial.allowMessageRequests ?? partial.messageRequests ?? prev.messageRequests ?? prev.allowMessageRequests ?? "everyone",
      allowMessageRequests:
        partial.messageRequests ?? partial.allowMessageRequests ?? prev.allowMessageRequests ?? prev.messageRequests ?? "everyone",
    };
    return patchSettings({ privacy: merged });
  };

  return (
    <div style={{ margin: "14px" }}>
      <div style={card()}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>Privacy</h3>
          {saving && <span style={{ fontSize: 12, color: "#6b7280" }}>Saving…</span>}
        </div>

        <Toggle
          id="private-account"
          label="Private account"
          sublabel="Only approved followers can see your profile and media."
          checked={privacy.isPrivate}
          onChange={(val) => writePrivacy({ isPrivate: val })}
        />

        <hr style={{ border: 0, borderTop: "1px solid #f1f5f9", margin: "8px 0" }} />

        <Toggle
          id="activity-status"
          label="Show activity status"
          sublabel="Allow others to see when you were last active."
          checked={privacy.showActivity}
          onChange={(val) => writePrivacy({ showActivity: val })}
        />

        <hr style={{ border: 0, borderTop: "1px solid #f1f5f9", margin: "8px 0 12px" }} />

        <div style={{ ...row }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>Message requests</div>
            <div style={{ fontSize: 12, color: "#6b7280", marginTop: 2 }}>
              Choose who can start a chat with you.
            </div>
          </div>
          <select
            value={privacy.allowMessageRequests}
            onChange={(e) => writePrivacy({ allowMessageRequests: e.target.value })}
            style={{
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid #e5e7eb",
              background: "#fff",
              fontWeight: 600,
            }}
          >
            <option value="everyone">Everyone</option>
            <option value="followers">Followers only</option>
            <option value="noone">No one</option>
          </select>
        </div>
      </div>
    </div>
  );
}
