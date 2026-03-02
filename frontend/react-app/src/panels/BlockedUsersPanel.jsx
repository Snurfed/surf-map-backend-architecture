import React from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

export default function BlockedUsersPanel() {
  const { blocked, unblock } = useSettings();

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Blocked Users</h3>
      {blocked.length === 0 ? (
        <p style={sx.hint}>No one is blocked.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {blocked.map((u) => (
            <div key={u.id} style={sx.blockRow}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img
                  src={u.profile_pic || "/uploads/profile_pics/default-profile.png"}
                  alt=""
                  style={{ width: 32, height: 32, borderRadius: "50%", objectFit: "cover" }}
                  onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                />
                <span style={{ fontWeight: 600 }}>@{u.username}</span>
              </div>
              <button style={sx.smallBtn} onClick={() => unblock(u.id)}>Unblock</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
