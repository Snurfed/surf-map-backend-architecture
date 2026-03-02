// src/hooks/useLocationOptIn.js
import * as React from "react";

/**
 * Returns whether location is enabled in UI settings (default true).
 * Listens for "ui:settings-changed" to stay in sync with SettingsProvider.
 */
export default function useLocationOptIn() {
  const read = () => {
    try {
      const cache = JSON.parse(localStorage.getItem("ui_settings") || "{}");
      // default ON inside app settings
      return !!(cache.location?.enabled ?? true);
    } catch {
      return true;
    }
  };

  const [optIn, setOptIn] = React.useState(read);

  React.useEffect(() => {
    const onBump = () => setOptIn(read());
    window.addEventListener("ui:settings-changed", onBump);
    return () => window.removeEventListener("ui:settings-changed", onBump);
  }, []);

  return optIn;
}
