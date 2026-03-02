import React from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

export default function DangerZonePanel() {
  const { requestExport, deleteAccount } = useSettings();

  return (
    <>
      <section style={sx.card}>
        <h3 style={sx.h3}>Data</h3>
        <button style={sx.ghostBtn} onClick={requestExport}>Request data export</button>
      </section>

      <section style={{ ...sx.card, border: "1px solid #fecaca", background: "#fff7f7" }}>
        <h3 style={{ ...sx.h3, color: "#b91c1c" }}>Danger Zone</h3>
        <button style={sx.deleteBtn} onClick={deleteAccount}>Delete account</button>
        <p style={{ ...sx.hint, color: "#991b1b" }}>
          This is permanent and removes your media and profile.
        </p>
      </section>
    </>
  );
}
