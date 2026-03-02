import React, { useEffect, useState, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";

import { MapContainer, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/leaflet.markercluster.js";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";

import SearchBar from "./SearchBar";
import useAuth from "../hooks/useAuth";
import SurfSpotPopup from "./SurfSpotPopup";
import ReelViewer from "./ReelViewer";
import spotsData from "../data/surfspots.json";

const API_BASE =
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:3001";

/* ----------------------- utils ----------------------- */
const isClient = typeof window !== "undefined";
const cleanJoin = (base, path) =>
  !path
    ? ""
    : /^(https?:|blob:|data:)/i.test(String(path))
    ? String(path)
    : `${base}/${String(path).replace(/^\/+/, "")}`;

function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = useState(
    isClient ? window.matchMedia(`(max-width:${breakpoint}px)`).matches : false
  );
  useEffect(() => {
    if (!isClient) return;
    const mq = window.matchMedia(`(max-width:${breakpoint}px)`);
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [breakpoint]);
  return isMobile;
}

/* ----------------------- map helpers ----------------------- */
function FlyToSpot({ spot }) {
  const map = useMap();
  useEffect(() => {
    if (spot?.lat && spot?.lng) {
      map.flyTo([spot.lat, spot.lng], 14, { animate: true, duration: 1.0 });
    }
  }, [spot, map]);
  return null;
}

function AddScale({ active }) {
  const map = useMap();
  useEffect(() => {
    if (!active) return;
    const sc = L.control.scale({ imperial: false });
    sc.addTo(map);
    return () => sc.remove();
  }, [map, active]);
  return null;
}

function MapRefBridge({ setMap }) {
  const map = useMap();
  useEffect(() => setMap(map), [map, setMap]);
  return null;
}

function AddSpotMarkers({ spots, onMarkerClick }) {
  const map = useMap();
  useEffect(() => {
    const markerGroup = L.markerClusterGroup({
      maxClusterRadius: 50,
      spiderfyOnMaxZoom: true,
      disableClusteringAtZoom: 17,
    });
    const icon = L.icon({
      iconUrl: "/surf-marker.svg",
      iconSize: [28, 40],
      iconAnchor: [14, 40],
      popupAnchor: [0, -38],
    });

    spots.forEach((spot) => {
      if (!spot.lat || !spot.lng) return;
      const marker = L.marker([spot.lat, spot.lng], { icon, title: spot.name });
      marker.on("click", () => onMarkerClick(spot));
      markerGroup.addLayer(marker);
    });

    map.addLayer(markerGroup);
    return () => map.removeLayer(markerGroup);
  }, [map, spots, onMarkerClick]);

  return null;
}

/* Highlight a deep-linked shop */
function ShopHighlight({ point, name }) {
  const map = useMap();
  useEffect(() => {
    if (!point) return;
    const layer = L.circleMarker([point.lat, point.lng], {
      radius: 10,
      color: "#2563eb",
      weight: 3,
      fillColor: "#93c5fd",
      fillOpacity: 0.6,
    });
    layer.addTo(map).bindPopup(`<strong>${name || "Shop"}</strong>`).openPopup();
    return () => {
      try { map.removeLayer(layer); } catch {}
    };
  }, [map, point?.lat, point?.lng, name]);
  return null;
}

/* ---- focus helpers ---- */
const _slug = (s = "") =>
  s
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const _toRad = (d) => (d * Math.PI) / 180;
const _distKm = (a, b) => {
  const R = 6371;
  const dLat = _toRad(b.lat - a.lat);
  const dLng = _toRad(b.lng - a.lng);
  const la1 = _toRad(a.lat);
  const la2 = _toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

function FocusFromFavorites({ spots, onFocusSpot }) {
  useMap();
  useEffect(() => {
    if (!spots?.length) return;
    const id = localStorage.getItem("mapFocusSpotId");
    const name = localStorage.getItem("mapFocusSpot");
    const lat = parseFloat(localStorage.getItem("mapFocusLat") || "NaN");
    const lng = parseFloat(localStorage.getItem("mapFocusLng") || "NaN");

    localStorage.removeItem("mapFocusSpotId");
    localStorage.removeItem("mapFocusSpot");
    localStorage.removeItem("mapFocusLat");
    localStorage.removeItem("mapFocusLng");

    const byName = (nm) => spots.filter((s) => _slug(s.name) === _slug(nm));
    let found = null;

    if (id) {
      const base = id.split("_")[0];
      const cands = byName(base);
      if (cands.length === 1) found = cands[0];
      else if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
        found = cands.sort(
          (a, b) =>
            Math.hypot(+a.lat - lat, +a.lng - lng) -
            Math.hypot(+b.lat - lat, +b.lng - lng)
        )[0];
      } else if (window.currentUserLocation) {
        const me = window.currentUserLocation;
        found = cands.sort(
          (a, b) =>
            Math.hypot(+a.lat - me.lat, +a.lng - me.lng) -
            Math.hypot(+b.lat - me.lat, +b.lng - me.lng)
        )[0];
      } else {
        found = cands[0] || null;
      }
    } else if (name) {
      found = byName(name)[0] || null;
    }

    if (found) onFocusSpot(found);
  }, [spots, onFocusSpot]);
  return null;
}

function FocusFromQuery({ spots, onFocusSpot }) {
  const location = useLocation();
  useEffect(() => {
    if (!spots?.length) return;

    const qs = new URLSearchParams(location.search);
    const qId =
      qs.get("spotId") || localStorage.getItem("mapFocusSpotId") || "";
    const qName =
      qs.get("spotName") || localStorage.getItem("mapFocusSpot") || "";
    const qLat = parseFloat(
      qs.get("lat") || localStorage.getItem("mapFocusLat") || "NaN"
    );
    const qLng = parseFloat(
      qs.get("lng") || localStorage.getItem("mapFocusLng") || "NaN"
    );
    const qRegion = (
      qs.get("region") || localStorage.getItem("mapFocusRegion") || ""
    ).toLowerCase();

    localStorage.removeItem("mapFocusSpotId");
    localStorage.removeItem("mapFocusSpot");
    localStorage.removeItem("mapFocusLat");
    localStorage.removeItem("mapFocusLng");
    localStorage.removeItem("mapFocusRegion");

    const byName = (nm) => spots.filter((s) => _slug(s.name) === _slug(nm));

    let candidates = [];
    if (qId) {
      const base = qId.split("_")[0];
      candidates = byName(base);
    }
    if (!candidates.length && qName) candidates = byName(qName);
    if (!candidates.length) return;

    if (qRegion) {
      const reg = candidates.filter((s) =>
        String(s.region || s.island || s.city || s.state || s.country || "")
          .toLowerCase()
          .includes(qRegion)
      );
      if (reg.length === 1) return onFocusSpot(reg[0]);
      if (reg.length > 1) candidates = reg;
    }

    if (!Number.isNaN(qLat) && !Number.isNaN(qLng)) {
      let best = null,
        bestD = Infinity;
      candidates.forEach((s) => {
        if (Number.isFinite(+s.lat) && Number.isFinite(+s.lng)) {
          const d = _distKm(
            { lat: qLat, lng: qLng },
            { lat: +s.lat, lng: +s.lng }
          );
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
      });
      if (best) return onFocusSpot(best);
    }

    const me = window.currentUserLocation;
    if (me && Number.isFinite(+me.lat) && Number.isFinite(+me.lng)) {
      let best = null,
        bestD = Infinity;
      candidates.forEach((s) => {
        if (Number.isFinite(+s.lat) && Number.isFinite(+s.lng)) {
          const d = _distKm(me, { lat: +s.lat, lng: +s.lng });
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
      });
      if (best) return onFocusSpot(best);
    }

    onFocusSpot(candidates[0]);
  }, [location.search, spots, onFocusSpot]);

  return null;
}

/* ----------------------- Top-right avatar ----------------------- */
function TopRightAvatar({ me, onGoProfile }) {
  const initials = useMemo(() => {
    const n = String(me?.name || "You").trim();
    const parts = n.split(/\s+/);
    return (parts[0]?.[0] || "Y").toUpperCase();
  }, [me?.name]);

  return (
    <button
      onClick={onGoProfile}
      aria-label="Profile"
      title="Profile"
      style={{
        position: "fixed",
        top: `max(12px, env(safe-area-inset-top))`,
        right: `max(12px, env(safe-area-inset-right))`,
        zIndex: 10006,
        width: 44,
        height: 44,
        borderRadius: "50%",
        border: "1px solid #e5e7eb",
        background: "rgba(255,255,255,.96)",
        boxShadow: "0 6px 16px rgba(0,0,0,.18)",
        overflow: "hidden",
        cursor: "pointer",
      }}
    >
      {me?.avatarUrl ? (
        <img
          src={me.avatarUrl}
          alt=""
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
          onError={(e) => (e.currentTarget.style.display = "none")}
        />
      ) : (
        <div
          aria-hidden
          style={{
            width: "100%",
            height: "100%",
            display: "grid",
            placeItems: "center",
            fontWeight: 800,
            fontSize: 14,
            background:
              "linear-gradient(135deg,#e0f2fe 0%,#ede9fe 50%,#dcfce7 100%)",
            color: "#111827",
          }}
        >
          {initials}
        </div>
      )}
    </button>
  );
}

/* ----------------------- Right-side command rail ----------------------- */
function RailButton({ label, icon, onClick, showLabel }) {
  return (
    <div style={{ position: "relative" }}>
      {showLabel && (
        <div
          style={{
            position: "absolute",
            right: 54,
            top: "50%",
            transform: "translateY(-50%)",
            whiteSpace: "nowrap",
            padding: "6px 10px",
            borderRadius: 10,
            border: "1px solid #e5e7eb",
            background: "rgba(255,255,255,.98)",
            boxShadow: "0 6px 16px rgba(0,0,0,.15)",
            fontSize: 12,
            fontWeight: 700,
            pointerEvents: "none",
          }}
        >
          {label}
        </div>
      )}

      <button
        onClick={onClick}
        aria-label={label}
        title={label}
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          border: "1px solid #e5e7eb",
          background: "rgba(255,255,255,.96)",
          backdropFilter: "saturate(120%) blur(6px)",
          boxShadow: "0 6px 16px rgba(0,0,0,.15)",
          cursor: "pointer",
          fontSize: 18,
        }}
      >
        <span aria-hidden>{icon}</span>
      </button>
    </div>
  );
}

function RightRail({ items, hidden }) {
  const [hovered, setHovered] = useState(null);

  if (hidden) return null;

  return (
    <div
      style={{
        position: "fixed",
        top: 80,
        right: `max(12px, env(safe-area-inset-right))`,
        zIndex: 10005,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {items.map((it) => (
        <div
          key={it.key}
          onMouseEnter={() => setHovered(it.key)}
          onMouseLeave={() => setHovered((k) => (k === it.key ? null : k))}
          onFocus={() => setHovered(it.key)}
          onBlur={() => setHovered((k) => (k === it.key ? null : k))}
        >
          <RailButton
            label={it.label}
            icon={it.icon}
            onClick={it.onClick}
            showLabel={hovered === it.key}
          />
        </div>
      ))}
    </div>
  );
}

/* ----------------------- Mobile bottom tabs ----------------------- */
function BottomTabs({ hidden, onUpload, onProfile, onReels, onMarket, onDiscover }) {
  if (hidden) return null;

  return (
    <nav
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10006,
        padding: "8px 10px calc(8px + env(safe-area-inset-bottom))",
        background: "rgba(255,255,255,.96)",
        backdropFilter: "saturate(120%) blur(8px)",
        borderTop: "1px solid #e5e7eb",
        display: "grid",
        gridTemplateColumns: "1fr auto 1fr",
        alignItems: "center",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", gap: 14 }}>
        <TabButton label="Reels" icon="🌊" onClick={onReels} />
        <TabButton label="Market" icon="🛍️" onClick={onMarket} />
      </div>

      <button
        onClick={onUpload}
        aria-label="Upload"
        title="Upload"
        style={{
          minWidth: 120,
          height: 44,
          padding: "0 18px",
          borderRadius: 22,
          border: "1px solid #e5e7eb",
          background: "white",
          boxShadow: "0 8px 20px rgba(0,0,0,.18)",
          fontWeight: 800,
          cursor: "pointer",
        }}
      >
        📸 Upload
      </button>

      <div style={{ display: "flex", gap: 14, justifyContent: "flex-end" }}>
        <TabButton label="Discover" icon="🧭" onClick={onDiscover} />
        <TabButton label="Profile" icon="👤" onClick={onProfile} />
      </div>
    </nav>
  );
}
function TabButton({ label, icon, onClick }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      style={{
        height: 40,
        minWidth: 72,
        padding: "0 10px",
        borderRadius: 12,
        border: "1px solid #e5e7eb",
        background: "white",
        boxShadow: "0 4px 12px rgba(0,0,0,.08)",
        fontWeight: 700,
        cursor: "pointer",
      }}
    >
      <span style={{ fontSize: 16, marginRight: 6 }} aria-hidden>
        {icon}
      </span>
      <span style={{ fontSize: 13 }}>{label}</span>
    </button>
  );
}

/* ----------------------- main ----------------------- */
export default function SurfMap() {
  const isMobile = useIsMobile(768);

  const [selectedSpot, setSelectedSpot] = useState(null);
  const [spots, setSpots] = useState([]);
  const [leafletMap, setLeafletMap] = useState(null);
  const location = useLocation();
  const [shopFocus, setShopFocus] = useState(null);

  const [viewerItems, setViewerItems] = useState([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  const [me, setMe] = useState({ name: "", avatarUrl: "" });

  const { token } = useAuth();
  const navigate = useNavigate();

  // Load surf spots
  useEffect(() => setSpots(spotsData), []);

  // Fetch current user (avatar/name)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
        const tryEndpoints = [
          `${API_BASE}/api/user-profile`,
          `${API_BASE}/api/me`,
          `${API_BASE}/api/users/me`,
        ];
        for (const url of tryEndpoints) {
          const r = await fetch(url, { headers });
          if (!r.ok) continue;
          const data = await r.json();
          const user = data?.user || data?.me || data?.profile || data || undefined;
          if (!user) continue;
          const name =
            user.username || user.displayName || user.name || user.full_name || "You";
          const picPath =
            user.profilePic ||
            user.profile_pic ||
            user.profile_picture ||
            user.profilePicPath ||
            user.avatar ||
            user.avatar_url ||
            user.photo ||
            user.photoUrl;
          if (!cancelled) setMe({ name, avatarUrl: cleanJoin(API_BASE, picPath) });
          break;
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Geolocation + save to server
  useEffect(() => {
    if (!navigator.geolocation) {
      window.currentUserLocation = { lat: 21.3069, lng: -157.8583 };
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const userLat = pos.coords.latitude;
        const userLng = pos.coords.longitude;
        window.currentUserLocation = { lat: userLat, lng: userLng };
        if (token) {
          try {
            const r = await fetch(`${API_BASE}/api/surfers/update-location`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ latitude: userLat, longitude: userLng }),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
          } catch (e) {
            console.warn("Couldn't update location:", e.message);
          }
        }
      },
      () => {
        window.currentUserLocation = { lat: 21.3069, lng: -157.8583 };
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
    );
  }, [token]);

  // Upload start
  const startUpload = (spot = null) => {
    try {
      localStorage.removeItem("editMediaId");
      localStorage.removeItem("editingVideoId");
      localStorage.removeItem("editDraft");
    } catch {}
    navigate("/upload", {
      state: { spotName: spot?.name || "", mode: "create" },
    });
  };

  const centerOnMe = () => {
    const pos = window.currentUserLocation;
    if (!pos || !leafletMap) return;
    leafletMap.flyTo([pos.lat, pos.lng], 13, { animate: true, duration: 1.0 });
  };

  const logout = () => {
    try {
      localStorage.removeItem("token");
    } catch {}
    navigate("/");
  };

  // Open inline viewer for a spot
  const openSpotViewer = async (spot) => {
    if (!spot?.name) return;

    try {
      const url = `${API_BASE}/api/videos-by-spot?spot=${encodeURIComponent(
        spot.name
      )}`;
      const r = await fetch(url);
      let data = null;
      try {
        data = await r.json();
      } catch {
        data = null;
      }
      let list = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];

      if (!list.length) {
        const all = await fetch(`${API_BASE}/api/all-media`).then((x) => x.json());
        const spotEq = (s = "") =>
          String(s).trim().toLowerCase() === String(spot.name).trim().toLowerCase();
        list = (all?.items || all || []).filter(
          (m) =>
            spotEq(m.spot_name) || spotEq(m.spotName) || spotEq(m?.metadata?.spotName)
        );
      }

      if (list.length) {
        setViewerItems(list);
        setViewerIndex(0);
        setSelectedSpot(null);
      } else {
        navigate(`/reels?spotName=${encodeURIComponent(spot.name)}`);
      }
    } catch (e) {
      console.warn("Viewer open failed; routing to reels grid.", e);
      navigate(`/reels?spotName=${encodeURIComponent(spot.name)}`);
    }
  };

  const actions = [
    { key: "upload",  label: "Upload",       icon: "📸", onClick: () => startUpload(null) },
    { key: "reels",   label: "Reels",        icon: "🌊", onClick: () => navigate("/reels") },
    { key: "market",  label: "Market",       icon: "🛍️", onClick: () => navigate("/market") },
    { key: "surfers", label: "Find surfers", icon: "🧭", onClick: () => navigate("/discover") },
    { key: "loc",     label: "My location",  icon: "🎯", onClick: centerOnMe },
    { key: "logout",  label: "Logout",       icon: "📕", onClick: logout },
  ];

  const currentItem = viewerItems[viewerIndex] || null;

  /* Deep-link handler: /surfmap?t=shop&lat=..&lng=..&name=..&zoom=.. */
  useEffect(() => {
    const qs = new URLSearchParams(location.search);
    if (qs.get("t") !== "shop") {
      setShopFocus(null);
      return;
    }
    const lat = parseFloat(qs.get("lat") || "NaN");
    const lng = parseFloat(qs.get("lng") || "NaN");
    const zoom = parseInt(qs.get("zoom") || "18", 10);
    const name = qs.get("name") || "Shop";
    if (Number.isFinite(lat) && Number.isFinite(lng) && leafletMap) {
      setShopFocus({ lat, lng, name });
      leafletMap.flyTo([lat, lng], zoom, { animate: true, duration: 0.9 });
    }
  }, [location.search, leafletMap]);

  return (
    <>
      {/* Search */}
      <div
        style={{
          position: "fixed",
          top: 10,
          left: "50%",
          transform: "translateX(-50%)",
          width: "min(92vw, 560px)",
          background: "rgba(255,255,255,.96)",
          backdropFilter: "saturate(120%) blur(6px)",
          padding: "8px 12px",
          borderRadius: 18,
          boxShadow: "0 6px 18px rgba(0,0,0,.12)",
          zIndex: 10004,
        }}
      >
        <SearchBar
          spots={spots}
          onSelect={(spot) => {
            setSelectedSpot(spot);
            if (spot?.name) localStorage.setItem("selectedSpot", spot.name);
          }}
        />
      </div>

      {/* Top-right avatar */}
      <TopRightAvatar me={me} onGoProfile={() => navigate("/profile")} />

      {/* Right rail / Bottom tabs */}
      <RightRail items={actions} hidden={isMobile || Boolean(currentItem)} />
      <BottomTabs
        hidden={!isMobile || Boolean(selectedSpot) || Boolean(currentItem)}
        onUpload={() => startUpload(null)}
        onProfile={() => navigate("/profile")}
        onReels={() => navigate("/reels")}
        onMarket={() => navigate("/market")}
        onDiscover={() => navigate("/discover")}
      />

      {/* Map */}
      <MapContainer
        center={[21.3, -157.8]}
        zoom={11}
        scrollWheelZoom
        style={{ height: "100dvh", width: "100%" }}
      >
        <TileLayer
          url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          attribution="&copy; CartoDB"
        />

        <AddScale active={!isMobile} />
        <MapRefBridge setMap={setLeafletMap} />

        <AddSpotMarkers
          spots={spots}
          onMarkerClick={(spot) => {
            setSelectedSpot(spot);
            if (spot?.name) localStorage.setItem("selectedSpot", spot.name);
          }}
        />

        {selectedSpot && <FlyToSpot spot={selectedSpot} />}

        {/* Highlight a shop when deep-linked from NearbyShops/ShopDetails */}
        {shopFocus && <ShopHighlight point={shopFocus} name={shopFocus.name} />}

        <FocusFromQuery spots={spots} onFocusSpot={setSelectedSpot} />
        <FocusFromFavorites spots={spots} onFocusSpot={setSelectedSpot} />
      </MapContainer>

      {/* Bottom sheet for surf spot */}
      {selectedSpot && (
        <>
          <div
            onClick={() => setSelectedSpot(null)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,.35)",
              zIndex: 10010,
            }}
          />
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              bottom: 0,
              left: 0,
              right: 0,
              background: "white",
              padding: "16px 16px calc(18px + env(safe-area-inset-bottom))",
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              boxShadow: "0 -8px 24px rgba(0,0,0,.18)",
              zIndex: 10011,
              animation: "slideUp .35s ease-out",
            }}
          >
            <SurfSpotPopup
              spot={selectedSpot}
              onClose={() => setSelectedSpot(null)}
              onUpload={() => startUpload(selectedSpot)}
              onViewVideos={() => openSpotViewer(selectedSpot)}
            />
          </div>
        </>
      )}

      {/* Inline full-screen ReelViewer */}
      {currentItem && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10030,
            background: "rgba(0,0,0,.02)",
          }}
        >
          <ReelViewer
            item={currentItem}
            onClose={() => {
              setViewerItems([]);
              setViewerIndex(0);
            }}
          />
          {viewerItems.length > 1 && (
            <div
              style={{
                position: "fixed",
                right: 10,
                top: "50%",
                transform: "translateY(-50%)",
                display: "grid",
                gap: 8,
                zIndex: 10031,
              }}
            >
              <button
                aria-label="Previous"
                onClick={() =>
                  setViewerIndex((i) => (i > 0 ? i - 1 : viewerItems.length - 1))
                }
                style={navBtnStyle}
              >
                ‹
              </button>
              <button
                aria-label="Next"
                onClick={() =>
                  setViewerIndex((i) => (i + 1) % Math.max(1, viewerItems.length))
                }
                style={navBtnStyle}
              >
                ›
              </button>
            </div>
          )}
        </div>
      )}

      <style>{`
        :root { --safe-bottom: env(safe-area-inset-bottom); }

        @keyframes slideUp {
          from { transform: translateY(110%); }
          to   { transform: translateY(0%); }
        }

        .marker-cluster-small { background: rgba(34,197,94,.2); }
        .marker-cluster-small div { background: #22c55e; color: #fff; }
        .marker-cluster-medium { background: rgba(234,179,8,.2); }
        .marker-cluster-medium div { background: #eab308; color: #1f2937; }
        .marker-cluster-large { background: rgba(239,68,68,.2); }
        .marker-cluster-large div { background: #ef4444; color: #fff; }
        .marker-cluster div {
          border: none;
          box-shadow: 0 4px 10px rgba(0,0,0,.15);
          font-weight: 800;
        }

        .leaflet-top.leaflet-left {
          top: 64px;
          left: 8px;
        }
        .leaflet-control-zoom a {
          width: 36px;
          height: 36px;
          line-height: 36px;
          font-size: 18px;
        }
        @media (max-width: 768px) {
          .leaflet-top.leaflet-left { top: 64px; }
          .leaflet-control-zoom a {
            width: 40px;
            height: 40px;
            line-height: 40px;
            font-size: 20px;
          }
        }
      `}</style>
    </>
  );
}

const navBtnStyle = {
  width: 44,
  height: 44,
  borderRadius: 12,
  border: "1px solid #e5e7eb",
  background: "rgba(255,255,255,.96)",
  boxShadow: "0 8px 20px rgba(0,0,0,.2)",
  cursor: "pointer",
  fontSize: 22,
  lineHeight: "22px",
};
