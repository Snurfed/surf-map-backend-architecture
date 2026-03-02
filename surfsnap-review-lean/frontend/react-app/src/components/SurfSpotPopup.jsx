import React from "react";
import { useNavigate } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export default function SurfSpotPopup({
  spot,
  onUpload,       // optional: parent-provided upload handler
  onViewVideos,   // optional: open viewer from parent (preferred)
  onClose,        // optional: close sheet
}) {
  const navigate = useNavigate();
  if (!spot) return null;

  const safeLat = Number(spot?.lat);
  const safeLng = Number(spot?.lng);
  const hasCoords = Number.isFinite(safeLat) && Number.isFinite(safeLng);

  /* -------- Actions -------- */

  // 🎥 View videos for this surf spot
  const handleViewVideos = () => {
    if (typeof onViewVideos === "function") {
      onViewVideos();
      return;
    }
    // Fallback: route to reels (grid) with intent to open viewer
    const qs = new URLSearchParams({
      spotName: spot.name || "",
      lat: hasCoords ? String(safeLat) : "",
      lng: hasCoords ? String(safeLng) : "",
      viewer: "1",
      start: "0",
    });
    navigate(`/reels?${qs.toString()}`);
  };

  // 📤 Upload (prefer parent so it can prefill)
  const handleUploadVideo = () => {
    if (typeof onUpload === "function") {
      onUpload({ ...spot, lat: safeLat, lng: safeLng });
      return;
    }
    navigate("/upload", {
      state: {
        autoOpen: true,
        spotName: spot?.name || "",
        mode: "create",
        lat: hasCoords ? safeLat : undefined,
        lng: hasCoords ? safeLng : undefined,
      },
    });
  };

  // 🧭 Directions (Google Maps)
  const handleGetDirections = () => {
    if (!hasCoords) return alert("⚠️ This spot is missing coordinates.");
    const url = `https://www.google.com/maps/dir/?api=1&destination=${safeLat},${safeLng}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // 🧑‍🤝‍🧑 Find local surfers
  const handleFindLocalSurfers = () => {
    const qs = new URLSearchParams({
      spotName: spot.name || "",
      lat: hasCoords ? String(safeLat) : "",
      lng: hasCoords ? String(safeLng) : "",
    });
    navigate(`/discover?${qs.toString()}`);
  };

  // 🏠 Set as home/local surf spot
  const handleSetHomeSpot = async () => {
    const token = localStorage.getItem("token");
    if (!token) return alert("⚠️ Please log in first.");
    try {
      const res = await fetch(`${API_BASE}/api/update-profile`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          home_spot: spot.name || "",
          home_lat: hasCoords ? safeLat : undefined,
          home_lng: hasCoords ? safeLng : undefined,
        }),
      });
      if (res.ok) alert(`🏠 ${spot.name || "Spot"} set as your Home Spot!`);
      else alert(`❌ Failed to set home spot.\n${await res.text()}`);
    } catch (err) {
      console.error(err);
      alert("❌ Network error setting home spot.");
    }
  };

  // ⭐ Add to favorites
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
          spot_name: spot.name || "",
          lat: hasCoords ? safeLat : undefined,
          lng: hasCoords ? safeLng : undefined,
        }),
      });
      if (res.ok) alert(`⭐ Added “${spot.name || "Spot"}” to Favorites!`);
      else alert(`❌ Could not add favorite.\n${await res.text()}`);
    } catch (e) {
      console.error(e);
      alert("❌ Network error adding favorite.");
    }
  };

  /* -------- UI -------- */

  const styles = {
    wrap: {
      paddingBottom: "env(safe-area-inset-bottom)",
      WebkitUserSelect: "none",
      userSelect: "none",
    },
    handle: {
      width: 44,
      height: 5,
      borderRadius: 999,
      background: "#e5e7eb",
      margin: "2px auto 14px",
    },
    headRow: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      padding: "0 4px 6px",
    },
    title: {
      fontWeight: 900,
      fontSize: 20,
      color: "#0f172a",
      lineHeight: "24px",
      marginRight: 8,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
    close: {
      border: "none",
      background: "transparent",
      width: 36,
      height: 36,
      borderRadius: 10,
      fontSize: 22,
      cursor: "pointer",
    },
    grid: {
      display: "grid",
      gridTemplateColumns: "1fr",
      gap: 10,
      width: "min(640px, 92vw)",
      margin: "0 auto",
    },
    btn: {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      width: "100%",
      minHeight: 48,
      padding: "12px 16px",
      borderRadius: 14,
      border: "1px solid #e5e7eb",
      background: "#fff",
      boxShadow: "0 6px 16px rgba(0,0,0,.06)",
      cursor: "pointer",
      fontWeight: 800,
      fontSize: 15,
    },
    warn: { marginTop: 10, color: "#b91c1c", fontSize: 12, textAlign: "center" },
  };

  return (
    <div style={styles.wrap}>
      <div aria-hidden style={styles.handle} />
      <div style={styles.headRow}>
        <div style={styles.title} title={spot.name}>{spot.name || "Surf spot"}</div>
        {onClose && (
          <button aria-label="Close" onClick={onClose} style={styles.close}>×</button>
        )}
      </div>

      <div style={styles.grid}>
        <button style={styles.btn} onClick={handleViewVideos}>
          <span aria-hidden>🎥</span> <span>View Videos</span>
        </button>
        <button style={styles.btn} onClick={handleUploadVideo}>
          <span aria-hidden>📤</span> <span>Upload Video</span>
        </button>
        <button style={styles.btn} onClick={handleFindLocalSurfers}>
          <span aria-hidden>🧑‍🤝‍🧑</span> <span>Find Local Surfer</span>
        </button>
        <button style={styles.btn} onClick={handleAddFavorite}>
          <span aria-hidden>⭐</span> <span>Add to Favorites</span>
        </button>
        <button style={styles.btn} onClick={handleSetHomeSpot}>
          <span aria-hidden>🏠</span> <span>Set as Local Spot</span>
        </button>
        <button style={styles.btn} onClick={handleGetDirections}>
          <span aria-hidden>🧭</span> <span>Get Directions</span>
        </button>
      </div>

      {!hasCoords && (
        <div style={styles.warn}>⚠️ This spot is missing valid coordinates.</div>
      )}
    </div>
  );
}
