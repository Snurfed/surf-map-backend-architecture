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

/**
 * Bottom-sheet popup for a selected ski resort.
 * Mirrors SurfSpotPopup behavior and UI.
 */
export default function SkiResortPopup({
  resort,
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

  if (!resort) return null;

  /* ---------- safe fields ---------- */
  const SPORT = "ski";
  const MAP_CTX = "snow"; // match your snow map context

  const safeLat = Number(resort?.lat);
  const safeLng = Number(resort?.lng);
  const hasCoords = Number.isFinite(safeLat) && Number.isFinite(safeLng);

  const spotIdRaw = resort?.spotId ?? resort?.spot_id ?? resort?.id ?? resort?.osm_id ?? null;

  const spotKey = (() => {
    if (spotIdRaw != null && spotIdRaw !== "") return String(spotIdRaw);
    if (resort?.name && hasCoords) {
      return `${slug(resort.name)}_${safeLat.toFixed(4)}_${safeLng.toFixed(4)}`;
    }
    if (resort?.name) return slug(resort.name);
    return "unknown-ski-resort";
  })();

  /* ---------- helpers ---------- */
  const buildReelsQS = () => {
    const qs = new URLSearchParams({
      mode: "spot",
      sport: SPORT,
      mapCtx: MAP_CTX,
      spotName: resort?.name || "",
      spotKey,
      viewer: "1",
      start: "0",
    });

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
    navigate(`/reels/snow?${qs}`);
  };

  const handleUpload = () => {
    const state = {
      mode: "create",
      sport: SPORT,
      uiSport: SPORT,
      mapCtx: MAP_CTX,
      spotId: spotIdRaw ?? spotKey,
      spotKey,
      spotName: resort?.name || "",
      lat: hasCoords ? safeLat : undefined,
      lng: hasCoords ? safeLng : undefined,
      from: "ski-popup",
    };

    onClose?.();

    requestAnimationFrame(() => {
      navigate("/launch-upload", { state });
    });

    if (typeof onUpload === "function") {
      try {
        onUpload({
          ...resort,
          lat: hasCoords ? safeLat : undefined,
          lng: hasCoords ? safeLng : undefined,
          spotId: spotIdRaw ?? spotKey,
          spotKey,
          mapCtx: MAP_CTX,
          _navHandled: true,
        });
      } catch {
        // ignore
      }
    }
  };

  const handleGetDirections = () => {
    if (!hasCoords) {
      alert("⚠️ This resort is missing coordinates.");
      return;
    }
    const url = `https://www.google.com/maps/dir/?api=1&destination=${safeLat},${safeLng}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleFindLocals = () => {
    const qs = new URLSearchParams({
      sport: SPORT,
      map: "ski",
      mapCtx: MAP_CTX,
      spotName: resort?.name || "",
      spotKey,
    });

    if (hasCoords) {
      qs.set("lat", String(safeLat));
      qs.set("lng", String(safeLng));
    }

    onClose?.();
    requestAnimationFrame(() => navigate(`/discover?${qs.toString()}`));
  };

  // ✅ Mirrors SurfSpotPopup: navigate instantly, background GPS+POST
  const handleCheckIn = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");
    if (inFlightCheckIn.current) return;
    inFlightCheckIn.current = true;

    // 1) Navigate immediately (instant UI)
    onClose?.();

    const resortName = resort?.name || "";
    const qs = new URLSearchParams({
      sport: SPORT, // "ski"
      spotKey,
      spotName: resortName,
      checkedIn: "1",
      from: "/skimap",
      pending: "1",
    });

    if (hasCoords) {
      qs.set("lat", String(safeLat));
      qs.set("lng", String(safeLng));
    }

    requestAnimationFrame(() => navigate(`/checkins?${qs.toString()}`));

    // 2) GPS + POST in background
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
        sport: SPORT,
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

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error("ski check-in failed:", res.status, data);
      }

      // Optional: If caller controls opening behavior, you can notify it.
      if (typeof onOpenStories === "function") {
        try {
          onOpenStories({
            sport: SPORT,
            spotKey,
            spotName: resortName,
            checkedIn: true,
            ctx: MAP_CTX,
          });
        } catch {
          // ignore
        }
      }
    } catch (err) {
      console.error("ski check-in network error:", err);
    } finally {
      inFlightCheckIn.current = false;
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
          spot_name: resort?.name || "",
          lat: hasCoords ? safeLat : undefined,
          lng: hasCoords ? safeLng : undefined,
          region: resort?.country || resort?.region || null,
        }),
      });
      if (res.ok) {
        alert(`⭐ Added “${resort?.name || "Resort"}” to Favorites!`);
      } else {
        alert(`❌ Could not add favorite.\n${await res.text()}`);
      }
    } catch (e) {
      console.error(e);
      alert("❌ Network error adding favorite.");
    }
  };

  const handleSetHomeSnowSpot = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");

    try {
      const canonicalSpotId = resort?.spotId ?? resort?.spot_id ?? resort?.id ?? spotKey;

      const payload = {
        spot_id: String(canonicalSpotId),
        name: resort?.name || "",
        lat: hasCoords ? safeLat : null,
        lng: hasCoords ? safeLng : null,
        region: resort?.country || resort?.region || resort?.state || resort?.city || null,
        sport: "ski",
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
        console.error("set-home-spot (ski) failed:", res.status, data);
        alert(data?.error || "❌ Could not set home snow spot.");
        return;
      }

      alert(`🏠 ${resort?.name || "Resort"} set as your Home Snow Spot!`);
    } catch (err) {
      console.error("[SkiResortPopup] set-home-spot error:", err);
      alert("❌ Network error updating home snow spot.");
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
    sub: { marginTop: 2, fontSize: 12, color: "#64748b", textAlign: "center" },
    warn: {
      marginTop: 10,
      color: "#b91c1c",
      fontSize: 12,
      textAlign: "center",
    },
  };

  const Row = ({ icon, text, onPress }) => (
    <button
      type="button"
      style={styles.btn}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onPointerUp={(e) => {
        e.preventDefault();
        e.stopPropagation();
        safePress(onPress);
      }}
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
    <div style={styles.wrap} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}>
      <div style={styles.handle} />
      <div style={styles.container}>
        <div style={styles.headRow}>
          <div style={styles.title} title={resort?.name}>
            {resort?.name || "Ski resort"}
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

        {(resort?.country || resort?.region) && (
          <div style={styles.sub}>{resort.country || resort.region}</div>
        )}

        <div style={styles.list}>
          <Row icon="📍" text="Check In" onPress={handleCheckIn} />
          <Row icon="🎥" text="View Reels" onPress={handleViewReels} />
          <Row icon="📸" text="Create Story" onPress={handleUpload} />
          <Row icon="🧑‍🤝‍🧑" text="Find Locals" onPress={handleFindLocals} />
          <Row icon="⭐" text="Add to Favorites" onPress={handleAddFavorite} />
          <Row icon="🏠" text="Set Home Snow Spot" onPress={handleSetHomeSnowSpot} />
          <Row icon="🧭" text="Directions" onPress={handleGetDirections} />
        </div>

        {!!storyCount && (
          <div style={styles.meta}>
            {storyCount} story{storyCount === 1 ? "" : "ies"} here
          </div>
        )}

        {!hasCoords && (
          <div style={styles.warn}>⚠️ This resort is missing valid coordinates.</div>
        )}
      </div>
    </div>
  );
}
