import React from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

export default function NotificationsPanel() {
  const { settings, handleToggle } = useSettings();

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Notifications</h3>
      <div style={sx.switchRow}>
        <span>Email: new messages</span>
        <input
          type="checkbox"
          checked={!!settings.notifications.emailMessages}
          onChange={(e) => handleToggle("notifications.emailMessages", e.target.checked)}
        />
      </div>
      <div style={sx.switchRow}>
        <span>Email: new followers</span>
        <input
          type="checkbox"
          checked={!!settings.notifications.emailFollows}
          onChange={(e) => handleToggle("notifications.emailFollows", e.target.checked)}
        />
      </div>
      <div style={sx.switchRow}>
        <span>Push: messages</span>
        <input
          type="checkbox"
          checked={!!settings.notifications.pushMessages}
          onChange={(e) => handleToggle("notifications.pushMessages", e.target.checked)}
        />
      </div>
      <div style={sx.switchRow}>
        <span>Push: mentions</span>
        <input
          type="checkbox"
          checked={!!settings.notifications.pushMentions}
          onChange={(e) => handleToggle("notifications.pushMentions", e.target.checked)}
        />
      </div>
    </section>
  );
}
