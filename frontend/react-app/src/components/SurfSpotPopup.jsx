// src/components/SurfSpotPopup.jsx
import React from "react";
import { useNavigate } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

// simple slug helper for fallback spot keys
const slug = (s = "") =>
  String(s)
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Try to get device location (works in browser + Capacitor; safe fallback)
async function getDeviceLocation() {
  // 1) Capacitor (if present)
  try {
    // dynamic import so web builds don't break
    const cap = await import("@capacitor/core").catch(() => null);
    if (cap?.Capacitor?.isNativePlatform?.()) {
      const geo = await import("@capacitor/geolocation").catch(() => null);
      if (geo?.Geolocation?.getCurrentPosition) {
        const pos = await geo.Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        });
        const c = pos?.coords;
        if (c?.latitude != null && c?.longitude != null) {
          return {
            lat: c.latitude,
            lng: c.longitude,
            accuracy: c.accuracy ?? null,
            source: "capacitor",
          };
        }
      }
    }
  } catch {
    // ignore
  }

  // 2) Browser geolocation
  if (typeof navigator !== "undefined" && navigator.geolocation) {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(p),
        (e) => reject(e),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    }).catch(() => null);

    const c = pos?.coords;
    if (c?.latitude != null && c?.longitude != null) {
      return {
        lat: c.latitude,
        lng: c.longitude,
        accuracy: c.accuracy ?? null,
        source: "browser",
      };
    }
  }

  return null;
}

export default function SurfSpotPopup({
  spot,
  onUpload,
  onViewVideos,
  onClose,
  storyCount = 0,
  onOpenStories,
}) {
  const navigate = useNavigate();
  const inFlightCheckIn = React.useRef(false);
  const lastPressRef = React.useRef(0);

  const safePress = (fn) => {
    const now = Date.now();
    // De-dupe pointerUp + click (common on iOS) + rapid double taps
    if (now - lastPressRef.current < 350) return;
    lastPressRef.current = now;
    fn?.();
  };

  if (!spot) return null;

  /* ---------- safe fields ---------- */
  const SPORT = "surf";
  const MAP_CTX = "surf"; // IMPORTANT: keep consistent across upload + reels filtering

  const safeLat = Number(spot?.lat);
  const safeLng = Number(spot?.lng);
  const hasCoords = Number.isFinite(safeLat) && Number.isFinite(safeLng);

  // prefer a stable ID for precise spot binding
  const spotIdRaw =
    spot?.spotId ?? spot?.spot_id ?? spot?.id ?? spot?.osm_id ?? null;

  // derived spot key for backend (always a string)
  const spotKey = (() => {
    if (spotIdRaw != null && spotIdRaw !== "") return String(spotIdRaw);
    if (spot?.name && hasCoords) {
      // name + coarse coords gives a very stable, human-readable key
      return `${slug(spot.name)}_${safeLat.toFixed(4)}_${safeLng.toFixed(4)}`;
    }
    if (spot?.name) return slug(spot.name);
    return "unknown-spot";
  })();

  /* ---------- helpers ---------- */
  const buildReelsQS = () => {
    const qs = new URLSearchParams({
      mode: "spot",
      sport: SPORT,
      mapCtx: MAP_CTX,
      spotName: spot?.name || "",
      spotKey: spotKey,
      viewer: "1",
      start: "0",
    });

    // Keep spotId for backwards compatibility if your ReelViewer uses it
    if (spotIdRaw != null && spotIdRaw !== "") {
      qs.set("spotId", String(spotIdRaw));
    } else if (hasCoords) {
      qs.set("lat", String(safeLat));
      qs.set("lng", String(safeLng));
    }

    return qs.toString();
  };

  /* ---------- actions ---------- */
  const handleViewReels = () => {
    if (typeof onViewVideos === "function") {
      onViewVideos();
      return;
    }
    const qs = buildReelsQS();
    navigate(`/reels/surf?${qs}`);
  };

  const handleUpload = () => {
    const state = {
      mode: "create",
      sport: SPORT,
      uiSport: SPORT,
      mapCtx: MAP_CTX,
      spotId: spotIdRaw ?? spotKey,
      spotKey: spotKey,
      spotName: spot?.name || "",
      lat: hasCoords ? safeLat : undefined,
      lng: hasCoords ? safeLng : undefined,
      from: "spot-popup",
    };

    onClose?.();

    requestAnimationFrame(() => {
      navigate("/launch-upload", { state });
    });

    if (typeof onUpload === "function") {
      try {
        onUpload({
          ...spot,
          lat: hasCoords ? safeLat : undefined,
          lng: hasCoords ? safeLng : undefined,
          spotId: spotIdRaw ?? spotKey,
          spotKey,
          mapCtx: MAP_CTX,
          _navHandled: true,
        });
      } catch {
        // ignore handler errors
      }
    }
  };

  const handleGetDirections = () => {
    if (!hasCoords) {
      alert("⚠️ This spot is missing coordinates.");
      return;
    }
    const url = `https://www.google.com/maps/dir/?api=1&destination=${safeLat},${safeLng}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleFindLocalSurfers = () => {
    const qs = new URLSearchParams({
      sport: SPORT,
      map: "surf",
      mapCtx: MAP_CTX,
      spotName: spot?.name || "",
      spotKey: spotKey,
    });

    if (hasCoords) {
      qs.set("lat", String(safeLat));
      qs.set("lng", String(safeLng));
    }

    navigate(`/discover?${qs.toString()}`);
  };

  const handleCheckIn = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");
    if (inFlightCheckIn.current) return;
    inFlightCheckIn.current = true;
  
    // ✅ 1) Navigate immediately (instant UI)
    onClose?.();
  
    const spotName = spot?.name || "";
    const qs = new URLSearchParams({
      sport: "surf",
      spotKey,
      spotName,
      checkedIn: "1",
      from: "/surfmap",
      // tell the page we are still confirming check-in
      pending: "1",
    });
  
    if (hasCoords) {
      qs.set("lat", String(safeLat));
      qs.set("lng", String(safeLng));
    }
  
    requestAnimationFrame(() => navigate(`/checkins?${qs.toString()}`));

  
    // ✅ 2) Do GPS + POST in background
    try {
      let loc = null;
      try {
        loc = await Promise.race([
          getDeviceLocation(),
          new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
        ]);
      } catch {
        loc = null;
      }
  
      const payload = {
        spotKey,
        lat: loc?.lat ?? (hasCoords ? safeLat : null),
        lng: loc?.lng ?? (hasCoords ? safeLng : null),
        accuracy: loc?.accuracy ?? null,
        sport: "surf",
      };
  
      if (payload.lat == null || payload.lng == null) {
        delete payload.lat;
        delete payload.lng;
      }
  
      const res = await fetch(`${API_BASE}/api/surfers/check-in`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
  
      // Optional: if your CheckinsPage polls/refreshes, you can ignore this.
      // But we’ll at least log failure.
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error("check-in failed:", res.status, data);
      }
    } catch (err) {
      console.error("check-in network error:", err);
    } finally {
      inFlightCheckIn.current = false;
    }
  };
  
  // Use /api/surfers/set-home-spot to set home surf spot
  const handleSetHomeSpot = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");

    try {
      const payload = {
        spot_id: spotKey,
        name: spot?.name || "",
        lat: hasCoords ? safeLat : null,
        lng: hasCoords ? safeLng : null,
        region:
          spot?.region ||
          spot?.island ||
          spot?.city ||
          spot?.state ||
          spot?.country ||
          null,
        sport: "surf",
      };

      const res = await fetch(`${API_BASE}/api/surfers/set-home-spot`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        console.error("set-home-spot (surf) failed:", res.status, data);
        alert(data?.error || "❌ Failed to set home surf spot.");
        return;
      }

      alert(`🏠 ${spot?.name || "Spot"} set as your Home Surf Spot!`);
    } catch (err) {
      console.error(err);
      alert("❌ Network error setting home surf spot.");
    }
  };

  const handleAddFavorite = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");
    try {
      const res = await fetch(`${API_BASE}/api/favorites`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sport: SPORT,
          spot_id: spotKey,
          spot_name: spot?.name || "",
          lat: hasCoords ? safeLat : undefined,
          lng: hasCoords ? safeLng : undefined,
        }),
      });
      if (res.ok) {
        alert(`⭐ Added “${spot?.name || "Spot"}” to Favorites!`);
      } else {
        alert(`❌ Could not add favorite.\n${await res.text()}`);
      }
    } catch (e) {
      console.error(e);
      alert("❌ Network error adding favorite.");
    }
  };

  /* ---------- UI ---------- */
  const styles = {
    wrap: {
      paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)",
      WebkitUserSelect: "none",
      userSelect: "none",
      width: "100%",
      pointerEvents: "auto",
    },
    handle: {
      width: 44,
      height: 5,
      borderRadius: 999,
      background: "#e5e7eb",
      margin: "6px auto 10px",
    },
    container: {
      width: "100%",
      maxWidth: 560,
      margin: "0 auto",
      padding: "0 16px 14px",
      boxSizing: "border-box",
    },
    headRow: {
      position: "relative",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "2px 0 8px",
      minHeight: 40,
    },
    title: {
      fontWeight: 900,
      fontSize: "clamp(18px, 5vw, 22px)",
      color: "#0f172a",
      lineHeight: 1.2,
      maxWidth: "calc(100% - 48px)",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      textAlign: "center",
    },
    close: {
      position: "absolute",
      right: 0,
      top: 0,
      width: 40,
      height: 40,
      border: "none",
      background: "transparent",
      borderRadius: 10,
      fontSize: 24,
      cursor: "pointer",
      lineHeight: "40px",
    },
    list: {
      display: "grid",
      gridTemplateColumns: "1fr",
      gap: 10,
      width: "100%",
    },
    btn: {
      display: "flex",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 12,
      width: "100%",
      minHeight: 52,
      padding: "12px 16px",
      borderRadius: 16,
      border: "1px solid #e5e7eb",
      background: "#fff",
      boxShadow: "0 6px 16px rgba(0,0,0,.06)",
      fontWeight: 800,
      fontSize: 16,
      touchAction: "manipulation",
      cursor: "pointer",
      WebkitTapHighlightColor: "transparent",
    },
    icon: {
      width: 24,
      display: "inline-flex",
      justifyContent: "center",
      alignItems: "center",
      fontSize: 20,
      flex: "0 0 auto",
    },
    label: { flex: 1, minWidth: 0, textAlign: "left" },
    meta: {
      textAlign: "center",
      fontSize: 12,
      opacity: 0.65,
      paddingTop: 10,
    },
  };

  const Row = ({ icon, text, onPress }) => (
    <button
      type="button"
      style={styles.btn}
      // Prevent the bottom-sheet / map from stealing the tap
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerUp={(e) => {
        e.preventDefault();
        e.stopPropagation();
        safePress(onPress);
      }}
      // Fallback for older iOS Safari where pointer events can be finicky
      onTouchEnd={(e) => {
        e.preventDefault();
        e.stopPropagation();
        safePress(onPress);
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        safePress(onPress);
      }}
    >
      <span aria-hidden style={styles.icon}>
        {icon}
      </span>
      <span style={styles.label}>{text}</span>
    </button>
  );

  return (
    <div style={styles.wrap} onMouseDown={(e) => e.stopPropagation()}>
      <div style={styles.handle} />
      <div style={styles.container}>
        <div style={styles.headRow}>
          <div style={styles.title} title={spot?.name}>
            {spot?.name || "Surf spot"}
          </div>
          {onClose && (
            <button
              type="button"
              aria-label="Close"
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              style={styles.close}
            >
              ×
            </button>
          )}
        </div>

        <div style={styles.list}>
          <Row icon="📍" text="Check In" onPress={handleCheckIn} />
          <Row icon="🎥" text="View Reels" onPress={handleViewReels} />
          <Row icon="📸" text="Create Story" onPress={handleUpload} />
          <Row
            icon="🧑‍🤝‍🧑"
            text="Find Local Surfers"
            onPress={handleFindLocalSurfers}
          />
          <Row icon="⭐" text="Add to Favorites" onPress={handleAddFavorite} />
          <Row icon="🏠" text="Set Home Spot" onPress={handleSetHomeSpot} />
          <Row icon="🧭" text="Directions" onPress={handleGetDirections} />
        </div>

        {!!storyCount && (
          <div style={styles.meta}>{storyCount} story{storyCount === 1 ? "" : "ies"} here</div>
        )}
      </div>
    </div>
  );
}
