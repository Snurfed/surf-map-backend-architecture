import React from "react";
import { useNavigate } from "react-router-dom";

// utils & provider now live outside this folder
import { sx } from "../../utils/styles";
import SettingsProvider, { useSettings } from "./SettingsProvider";

// panels now live at src/panels
import AccountSecurityPanel from "../../panels/AccountSecurityPanel";
import PrivacyPanel from "../../panels/PrivacyPanel";
import NotificationsPanel from "../../panels/NotificationsPanel";
// ❌ removed ContentDefaultsPanel import
import LocationMapsPanel from "../../panels/LocationMapsPanel";
import PreferencesPanel from "../../panels/PreferencesPanel";
import SpotAlertsPanel from "../../panels/SpotAlertsPanel";
import BlockedUsersPanel from "../../panels/BlockedUsersPanel";
import DangerZonePanel from "../../panels/DangerZonePanel";

function Header() {
  const navigate = useNavigate();
  return (
    <div style={sx.header}>
      <button
        style={sx.backBtn}
        onClick={() => navigate(-1)}
        aria-label="Back"
      >
        ‹
      </button>
      <h2 style={{ margin: 0, fontSize: 18 }}>Settings</h2>
      <div style={{ width: 36 }} />
    </div>
  );
}

function SettingsPageInner() {
  const { loading, msg } = useSettings();
  if (loading) {
    return (
      <div style={sx.pageWrap}>
        <div style={sx.card}>
          <h3>Loading settings…</h3>
        </div>
      </div>
    );
  }
  return (
    <div style={sx.pageWrap}>
      <Header />
      {!!msg && <div style={{ ...sx.toast, margin: "10px 14px" }}>{msg}</div>}

      <AccountSecurityPanel />
      <PrivacyPanel />
      <NotificationsPanel />
      {/* ❌ removed <ContentDefaultsPanel /> */}
      <LocationMapsPanel />
      <PreferencesPanel />
      <SpotAlertsPanel />
      <BlockedUsersPanel />
      <DangerZonePanel />

      <div style={{ height: 20 }} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <SettingsProvider>
      <SettingsPageInner />
    </SettingsProvider>
  );
}
