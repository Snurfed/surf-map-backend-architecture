import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { API_BASE } from "../utils/apiBase";
import { Capacitor } from "@capacitor/core";

const IOS_STORE = "https://apps.apple.com/us/app/snurfed/id6755694111";

// NOTE: update this once you confirm the real Play Store listing URL
const ANDROID_STORE = "https://play.google.com/store/apps/details?id=com.snurfed.app";

export default function QrNearby() {
  const [params] = useSearchParams();
  const sport = params.get("sport") === "ski" ? "ski" : "surf";

  const [error, setError] = useState(null);
  const [status, setStatus] = useState("Opening Snurfed…");

  const isNative =
    typeof Capacitor !== "undefined" &&
    typeof Capacitor.isNativePlatform === "function" &&
    Capacitor.isNativePlatform();

  useEffect(() => {
    // ✅ If NOT in the installed app, go to store
    if (!isNative) {
      const ua = navigator.userAgent || "";
      const isAndroid = /Android/i.test(ua);
      const isIOS = /iPhone|iPad|iPod/i.test(ua);

      setStatus("App not detected — sending you to the store…");

      // Small delay so the user can see what's happening
      const t = setTimeout(() => {
        if (isIOS) window.location.replace(IOS_STORE);
        else if (isAndroid) window.location.replace(ANDROID_STORE);
        else {
          // Desktop fallback: show links
          setError("Open this QR on your phone to install Snurfed.");
        }
      }, 600);

      return () => clearTimeout(t);
    }

    // ✅ In the installed app → find nearest spot and open check-ins
    if (!navigator.geolocation) {
      setError("Location not supported");
      return;
    }

    setStatus("Finding nearest spot…");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;

          const res = await fetch(
            `${API_BASE}/api/spots/nearest?sport=${sport}&lat=${latitude}&lng=${longitude}`
          );

          const data = await res.json();
          if (!res.ok || !data?.spotKey) throw new Error("No nearby spot found");

          const qs = new URLSearchParams({
            sport,
            spotKey: data.spotKey,
            spotName: data.spotName || "",
            from: "qr",
          });

          window.location.replace(`/checkins?${qs.toString()}`);
        } catch (e) {
          setError(e.message || "Could not find nearest spot");
        }
      },
      () => setError("Location permission denied"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, [sport, isNative]);

  if (!error) {
    return <p style={{ padding: 20 }}>{status}</p>;
  }

  return (
    <div style={{ padding: 20 }}>
      <h3>Open Snurfed</h3>
      <p>{error}</p>
      <p>
        <a href={IOS_STORE}>Download on the App Store</a>
        <br />
        <a href={ANDROID_STORE}>Get it on Google Play</a>
      </p>
    </div>
  );
}
