// src/components/SurfMap.jsx
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import useLocationOptIn from "../hooks/useLocationOptIn";
import { Geolocation } from "@capacitor/geolocation";

// shared HTTP wrapper (adds base URL + auth header automatically)
import { get, post } from "../lib/http";

const isClient = typeof window !== "undefined";

/* ----------------------- utils ----------------------- */
const cleanJoin = (base, path) =>
  !path
    ? ""
    : /^(https?:|blob:|data:)/i.test(String(path))
    ? String(path)
    : `${base}/${String(path).replace(/^\/+/, "")}`;

/** iOS detection for Safari/WebView (including iPadOS reporting as Mac) */
function isIOSLike() {
  if (!isClient) return false;
  const ua = navigator.userAgent || "";
  const iOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return iOS;
}

/**
 * Fix iOS "wrong scale/height until user touches an input"
 * - Maintains a stable viewport height CSS var (--app-vh) from visualViewport
 * - Forces Leaflet to re-measure whenever viewport changes
 * - Performs a safe "zoom reset" (focus/blur a readonly 16px input) once after login mount
 */
function useIOSViewportAndLeafletFix({ leafletMap, token, zoomResetRef }) {
  // Keep CSS var --app-vh in sync with visualViewport height
  useLayoutEffect(() => {
    if (!isClient) return;

    const root = document.documentElement;
    const vv = window.visualViewport;

    let raf = 0;
    const apply = () => {
      const h = (vv && vv.height) || window.innerHeight || 0;
      // 1vh = h/100
      root.style.setProperty("--app-vh", `${h * 0.01}px`);

      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          leafletMap?.invalidateSize({ animate: false });
        } catch {}
      });
    };

    // Run immediately + a couple times to catch iOS initial-layout weirdness
    apply();
    const t1 = setTimeout(apply, 80);
    const t2 = setTimeout(apply, 180);

    const onResize = () => apply();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.addEventListener("pageshow", onResize);
    window.addEventListener("focusin", onResize);
    window.addEventListener("focusout", onResize);

    if (vv) {
      vv.addEventListener("resize", onResize);
      vv.addEventListener("scroll", onResize);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.removeEventListener("pageshow", onResize);
      window.removeEventListener("focusin", onResize);
      window.removeEventListener("focusout", onResize);
      if (vv) {
        vv.removeEventListener("resize", onResize);
        vv.removeEventListener("scroll", onResize);
      }
      cancelAnimationFrame(raf);
    };
  }, [leafletMap]);

  // One-time iOS zoom reset after login/navigation (mimics the "tap search bar" fix)
  useEffect(() => {
    if (!isClient) return;
    if (!token) return; // only when authed (your issue is "after first login")
    if (!leafletMap) return;
    if (!isIOSLike()) return;

    let cancelled = false;

    const run = () => {
      if (cancelled) return;

      // Blur anything left focused from login (sometimes keeps zoom state)
      try {
        const ae = document.activeElement;
        if (ae && typeof ae.blur === "function") ae.blur();
      } catch {}

      // Focus/blur a readonly 16px input to encourage iOS to normalize zoom.
      // readonly helps avoid popping keyboard.
      try {
        const el = zoomResetRef?.current;
        if (el && typeof el.focus === "function") {
          // preventScroll is not supported everywhere, so wrap safely
          try {
            el.focus({ preventScroll: true });
          } catch {
            el.focus();
          }
          el.blur();
        }
      } catch {}

      // Re-apply viewport height + re-measure Leaflet a few times (iOS settles late)
      let n = 0;
      const tick = () => {
        if (cancelled) return;
        n += 1;
        try {
          leafletMap.invalidateSize({ animate: false });
        } catch {}
        if (n < 5) setTimeout(tick, 120);
      };
      setTimeout(tick, 60);
    };

    // Delay slightly so the route transition + first paint completes
    const t = setTimeout(run, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [token, leafletMap, zoomResetRef]);
}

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
function FlyToSpot({ spot, offsetBottom = 0 }) {
  const map = useMap();
  useEffect(() => {
    if (!spot?.lat || !spot?.lng) return;
    const center = [spot.lat, spot.lng];
    const panUp = () => {
      if (offsetBottom > 0) map.panBy([0, -offsetBottom], { animate: true });
    };
    map.once("moveend", panUp);
    map.flyTo(center, 14, { animate: true, duration: 1.0 });
    return () => map.off("moveend", panUp);
  }, [spot, map, offsetBottom]);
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

/**
 * AddSpotMarkers
 * - base marker = normal icon
 * - if storyCounts[spotKey] > 0 → marker + cluster get a soft glow
 */
function AddSpotMarkers({ spots, onMarkerClick, storyCounts = {} }) {
  const map = useMap();

  // Abbreviate huge counts (keeps big hubs readable)
  const abbrev = (n) => {
    const v = Number(n) || 0;
    if (v >= 10000) return `${Math.round(v / 1000)}K+`;
    if (v >= 1000) return `${Math.round(v / 100) / 10}K+`;
    return String(v);
  };

  // Only hide tiny labels at very zoomed-out levels
  // (so zoomed-in doesn't become a sea of unlabeled dots)
  const shouldHideTinyLabel = (zoom, count) => zoom <= 5 && count <= 3;

  // Cluster size should NOT dominate geography at world/region zoom
  const baseClusterSize = (zoom) => {
    if (zoom <= 2) return 18;
    if (zoom <= 4) return 22;
    if (zoom <= 6) return 26;
    if (zoom <= 8) return 30;
    if (zoom <= 10) return 34;
    return 38;
  };

  const clusterSize = (zoom, count) => {
    const base = baseClusterSize(zoom);
    const bump =
      count >= 300 ? 8 :
      count >= 150 ? 6 :
      count >= 50 ? 4 :
      count >= 10 ? 2 :
      0;

    // Hard caps by zoom (prevents island takeover)
    const hardMax =
      zoom <= 2 ? 22 :
      zoom <= 4 ? 26 :
      zoom <= 6 ? 30 :
      zoom <= 8 ? 38 :
      zoom <= 10 ? 44 :
      54;

    return Math.min(base + bump, hardMax);
  };

  // Aggressive clustering when zoomed out (reduces bubble spam)
  const clusterRadius = (zoom) => {
    if (zoom <= 2) return 140;
    if (zoom <= 4) return 120;
    if (zoom <= 6) return 95;
    if (zoom <= 8) return 70;
    return 50;
  };

  // Shared pin icon (matches your marker SVG) – used for singles when zoomed in
  const makePinDivIcon = ({ hasRecent }) =>
    L.divIcon({
      className: "",
      iconSize: [28, 40],
      iconAnchor: [14, 40],
      html: `
        <div style="position: relative; transform: translateY(-4px);">
          ${
            hasRecent
              ? `<div style="
                  position:absolute;
                  left:50%;
                  top:50%;
                  width:40px;
                  height:40px;
                  margin-left:-20px;
                  margin-top:-30px;
                  border-radius:999px;
                  background: rgba(249,115,22,0.26);
                  box-shadow:0 0 12px rgba(249,115,22,0.70);
                  opacity:0.95;
                  z-index:0;
                "></div>`
              : ""
          }
          <img
            src="/surf-marker.svg"
            style="position:relative;width:28px;height:40px;display:block;z-index:1;"
            alt=""
          />
        </div>
      `,
    });

  const makeClusterIcon = ({ count, zoom, hasRecent }) => {
    const size = clusterSize(zoom, count);
    const hideLabel = shouldHideTinyLabel(zoom, count);

    const fontSize =
      size <= 22 ? 12 :
      size <= 30 ? 13 :
      size <= 38 ? 14 :
      15;

    // Glow/halo should be subtle when zoomed out (avoid noise)
    const haloSize = hasRecent ? Math.min(size + 14, zoom <= 6 ? 34 : 46) : 0;
    const haloOpacity = zoom <= 6 ? 0.16 : 0.28;

    const label = hideLabel ? "" : (count >= 1000 ? abbrev(count) : String(count));

    return L.divIcon({
      className: "",
      iconSize: [size, size],
      html: `
        <div style="position:relative; width:${size}px; height:${size}px;">
          ${
            hasRecent
              ? `<div style="
                    position:absolute;
                    left:50%; top:50%;
                    width:${haloSize}px; height:${haloSize}px;
                    transform:translate(-50%,-50%);
                    border-radius:999px;
                    background: rgba(249,115,22,${haloOpacity});
                    box-shadow: 0 0 16px rgba(249,115,22,0.70);
                    z-index:0;
                  "></div>`
              : ""
          }

          <div style="
                position:relative;
                width:${size}px; height:${size}px;
                border-radius:999px;
                background:#22c55e;
                color:white;
                display:flex;
                align-items:center;
                justify-content:center;
                font-weight:800;
                font-size:${fontSize}px;
                box-shadow:0 3px 10px rgba(0,0,0,.16);
                z-index:1;
              ">
            ${label}
          </div>
        </div>
      `,
    });
  };

  useEffect(() => {
    if (!map) return;

    const markerGroup = L.markerClusterGroup({
      maxClusterRadius: (zoom) => clusterRadius(zoom),

      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      chunkedLoading: true,

      // Keeps zoomed-out clean; we override singles to pins when zoomed in.
      singleMarkerMode: true,

      // Break clusters a bit earlier for better local feel
      disableClusteringAtZoom: 15,

      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const zoom = map.getZoom?.() ?? 6;

        const markers = cluster.getAllChildMarkers();
        const hasRecent = markers.some((m) => m.options.__hasRecentStory);

        // ✅ Big improvement for zoomed-in:
        // render "single" clusters as surf pins (not a "1" bubble)
        if (count === 1 && zoom >= 12) {
          return makePinDivIcon({ hasRecent });
        }

        return makeClusterIcon({ count, zoom, hasRecent });
      },
    });

    // Base surf marker icon (used at high zoom when clustering is disabled)
    const baseIcon = L.icon({
      iconUrl: "/surf-marker.svg",
      iconSize: [28, 40],
      iconAnchor: [14, 40],
      popupAnchor: [0, -38],
    });

    spots.forEach((spot) => {
      if (!spot?.lat || !spot?.lng) return;

      const key = getSurfSpotKey(spot);
      const count = key ? storyCounts[key] || 0 : 0;
      const hasRecent = count > 0;

      // When clustering is disabled at high zoom, show pins (with glow if recent)
      // Otherwise markerClusterGroup will render them (singleMarkerMode / clusters)
      const icon = hasRecent ? makePinDivIcon({ hasRecent: true }) : baseIcon;

      const marker = L.marker([spot.lat, spot.lng], {
        icon,
        title: spot.name,
      });

      marker.options.__hasRecentStory = hasRecent;

      marker.on("click", () => onMarkerClick(spot));
      markerGroup.addLayer(marker);
    });

    map.addLayer(markerGroup);

    // Refresh icons when zoom changes so the "single -> pin" switch applies immediately
    const refresh = () => {
      try {
        markerGroup.refreshClusters();
      } catch {}
    };
    map.on("zoomend", refresh);

    return () => {
      map.off("zoomend", refresh);
      try {
        map.removeLayer(markerGroup);
      } catch {}
    };
  }, [map, spots, onMarkerClick, storyCounts]);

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
    layer
      .addTo(map)
      .bindPopup(`<strong>${name || "Shop"}</strong>`)
      .openPopup();
    return () => {
      try {
        map.removeLayer(layer);
      } catch {}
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

// Canonical surf spot key: slug(name)_lat_lng (lat/lng rounded to 4 decimals)
const getSurfSpotKey = (spot) => {
  if (!spot) return null;

  // If backend / JSON already provides a canonical key, prefer it
  if (spot.spot_key && typeof spot.spot_key === "string") return spot.spot_key;

  if (!spot.name || !Number.isFinite(+spot.lat) || !Number.isFinite(+spot.lng)) {
    return null;
  }

  const slug = _slug(spot.name);
  const lat = Number(spot.lat);
  const lng = Number(spot.lng);

  const latStr = lat.toFixed(4);
  const lngStr = lng.toFixed(4);

  return `${slug}_${latStr}_${lngStr}`;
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
    const qId = qs.get("spotId") || localStorage.getItem("mapFocusSpotId") || "";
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
          const d = _distKm({ lat: qLat, lng: qLng }, { lat: +s.lat, lng: +s.lng });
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

/* ----------------------- Desktop right rail ----------------------- */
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
          touchAction: "manipulation",

          /* ✅ iPad/iOS centering fix */
          display: "grid",
          placeItems: "center",
          padding: 0,
          lineHeight: 1,
        }}
      >
        <span aria-hidden style={{ lineHeight: 1, display: "block" }}>
          {icon}
        </span>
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
        top: 90,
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

/* ----------------------- Bottom search dock ----------------------- */
function BottomSearchDock({
  spots,
  onSelect,
  hidden,
  bottomOffset = 84,
  onOpenChange,
}) {
  if (hidden) return null;
  return (
    <div
      style={{
        position: "fixed",
        left: "50%",
        transform: "translateX(-50%)",
        bottom: `calc(${bottomOffset}px + env(safe-area-inset-bottom))`,
        zIndex: 9900,
        width: "min(68vw, 560px)",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          pointerEvents: "auto",
          background: "rgba(255,255,255,.96)",
          backdropFilter: "saturate(120%) blur(6px)",
          padding: "6px 8px",
          borderRadius: 18,
          boxShadow: "0 8px 18px rgba(0,0,0,.10)",
        }}
      >
        <SearchBar
          spots={spots}
          onSelect={onSelect}
          placeholder="Search surf spots…"
          dropdownDirection="up"
          size="normal"
          onOpenChange={onOpenChange}
        />
      </div>
    </div>
  );
}

/* ----------------------- main ----------------------- */
export default function SurfMap() {
  const isMobile = useIsMobile(768);
  const optIn = useLocationOptIn(); // important: inside component

  const navigate = useNavigate();
  const location = useLocation();

  const { token } = useAuth();

  const [selectedSpot, setSelectedSpot] = useState(null);
  const [spots, setSpots] = useState([]);
  const [leafletMap, setLeafletMap] = useState(null);
  const [shopFocus, setShopFocus] = useState(null);

  // Inline viewer support
  const [viewerItems, setViewerItems] = useState([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  const [me, setMe] = useState({ name: "", avatarUrl: "", homeSpot: "" });


  // Spot Story counts keyed by spot_key (for popup badge + glow)
  const [storyCounts, setStoryCounts] = useState({});

  // show prompt when user taps "My location" with opt-out
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);

  // One-time “Tap search” coachmark (shows once per login)
  const COACHMARK_KEY = "snurfed:surfmap:searchCoachmarkShown";
  const [showSearchCoachmark, setShowSearchCoachmark] = useState(false);

  // hidden input ref for iOS zoom reset
  const zoomResetRef = useRef(null);

  // ✅ FIX: iOS TestFlight sizing/scale fix (auto, no user tap required)
  useIOSViewportAndLeafletFix({ leafletMap, token, zoomResetRef });

  // Show coachmark once per login (persists across route changes)
  useEffect(() => {
    if (!isClient) return;

    // Logged out: reset so next login shows again
    if (!token) {
      setShowSearchCoachmark(false);
      try {
        sessionStorage.removeItem(COACHMARK_KEY);
      } catch {}
      return;
    }

    // Logged in: show only if not shown yet this login session
    try {
      const alreadyShown = sessionStorage.getItem(COACHMARK_KEY) === "1";
      if (!alreadyShown) {
        setShowSearchCoachmark(true);
        sessionStorage.setItem(COACHMARK_KEY, "1");
      } else {
        setShowSearchCoachmark(false);
      }
    } catch {
      // If sessionStorage is blocked for some reason, fallback to showing once per mount
      setShowSearchCoachmark(true);
    }
  }, [token]);

  const dismissSearchCoachmark = () => {
    setShowSearchCoachmark(false);
    if (!isClient) return;
    try {
      sessionStorage.setItem(COACHMARK_KEY, "1");
    } catch {}
  };

  const hasHomeSpot = Boolean(me?.homeSpot && String(me.homeSpot).trim());


// Load surf spots (normalize location so SearchBar can match "region/island/city/state/country")
useEffect(() => {
  const cleaned = (Array.isArray(spotsData) ? spotsData : [])
    .map((x) => {
      const name = String(x?.name ?? "").trim();
      const lat = Number(x?.lat);
      const lng = Number(x?.lng);

      // Build one searchable location string.
      // We store it in `country` because SearchBar currently searches `name + country`.
      const locParts = [
        x?.country,
        x?.state,
        x?.region,
        x?.island,
        x?.city,
        x?.province,
      ]
        .map((v) => String(v || "").trim())
        .filter(Boolean);

      const location = locParts.join(", ");

      return {
        ...x,
        name,
        lat,
        lng,
        // ✅ critical: make all location fields searchable via SearchBar's "country" slot
        country: String(x?.country || location || "").trim(),
      };
    })
    .filter((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lng));

  setSpots(cleaned);
}, []);


  // Fetch Spot Story counts once surf spots are loaded (for popup badge + glow)
  useEffect(() => {
    if (!spots || spots.length === 0) return;

    let cancelled = false;

    (async () => {
      try {
        const spotKeys = Array.from(
          new Set(spots.map((s) => getSurfSpotKey(s)).filter(Boolean))
        );

        if (!spotKeys.length) return;

        const data = await post("/api/stories/counts", { spot_keys: spotKeys });

        let counts = {};
        if (data && typeof data === "object" && !Array.isArray(data)) {
          if (data.counts && typeof data.counts === "object") counts = data.counts;
          else counts = data;
        }

        if (!cancelled) setStoryCounts(counts || {});
      } catch (err) {
        console.warn("[SurfMap] failed to fetch Spot Story counts", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [spots]);

  // Fetch current user (avatar/name) only if authed
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await get("/api/me");
        if (!cancelled && data) {
          const user = data?.user || data?.me || data;
          const name =
            user?.username ||
            user?.displayName ||
            user?.name ||
            user?.full_name ||
            "You";
          const picPath =
            user?.profilePic ||
            user?.profile_pic ||
            user?.avatar ||
            user?.avatar_url ||
            user?.photo ||
            user?.photoUrl ||
            "";
            const homeSpot =
            user?.home_surf_spot ||
            user?.homeSpot ||
            user?.home_spot ||
            "";
          
          setMe({ name, avatarUrl: cleanJoin("", picPath), homeSpot: String(homeSpot || "") });
          
        }
      } catch {
        // ignore 401s
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Geolocation (privacy-first)
// - We DO NOT auto-trigger the iOS permission prompt on mount.
// - We only request location after the user explicitly taps “My location” (or equivalent).
// - We still reuse a cached “last known location” to improve UX without re-prompting.
const DEFAULT_FALLBACK_LOCATION = { lat: 21.3069, lng: -157.8583 };
const LAST_KNOWN_KEY = "snurfed:lastKnownLocation";

const readLastKnownLocation = () => {
  try {
    const raw = localStorage.getItem(LAST_KNOWN_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!Number.isFinite(+v?.lat) || !Number.isFinite(+v?.lng)) return null;
    return { lat: +v.lat, lng: +v.lng, ts: +v.ts || 0 };
  } catch {
    return null;
  }
};

const writeLastKnownLocation = (lat, lng) => {
  const ts = Date.now();
  try {
    localStorage.setItem(LAST_KNOWN_KEY, JSON.stringify({ lat, lng, ts }));
  } catch {}
  try {
    window.currentUserLocation = { lat, lng };
  } catch {}
  return { lat, lng, ts };
};

const requestDeviceLocation = async ({ highAccuracy = true } = {}) => {
  // Call from a user gesture so iOS shows the permission prompt.
  // 1) Ask permission (required on iOS native; may no-op on web)
  try {
    const perm = await Geolocation.requestPermissions();
    const loc = perm?.location || perm?.coarseLocation;
    if (loc && loc !== "granted" && loc !== "limited") {
      const err = new Error("Location permission denied");
      err.code = 1;
      throw err;
    }
  } catch (e) {
    // ignore on web; getCurrentPosition will prompt if needed
  }

  // 2) Get position
  const pos = await Geolocation.getCurrentPosition({
    enableHighAccuracy: !!highAccuracy,
    timeout: 12000,
    maximumAge: 60_000,
  });

  const lat = pos?.coords?.latitude;
  const lng = pos?.coords?.longitude;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("Location unavailable");

  const saved = writeLastKnownLocation(lat, lng);

  // Save to server only when the user opted-in AND we successfully got location
  if (token) {
    try {
      await post("/api/surfers/update-location", { lat, lng });
    } catch {
      // non-fatal
    }
  }

  return saved;
};

// When opt-in is OFF, clear location. When ON, reuse last known (no prompt).
useEffect(() => {
  if (!optIn) {
    try {
      window.currentUserLocation = null;
    } catch {}
    return;
  }
  const cached = readLastKnownLocation();
  if (cached) {
    try {
      window.currentUserLocation = { lat: cached.lat, lng: cached.lng };
    } catch {}
    return;
  }
  // If no cached location, keep a reasonable fallback (no permission prompt).
  try {
    window.currentUserLocation = DEFAULT_FALLBACK_LOCATION;
  } catch {}
}, [optIn]);


  const startUpload = (spot = null) => {
    try {
      localStorage.removeItem("editMediaId");
      localStorage.removeItem("editingVideoId");
      localStorage.removeItem("editDraft");
    } catch {}

    // base state for the new upload flow
    const state = {
      mode: "create",
      sport: "surf",
      uiSport: "surf",
      from: "surf-map",
      mapCtx: "surf",
      spotName: spot?.name || "",
    };

    if (spot && Number.isFinite(+spot.lat) && Number.isFinite(+spot.lng)) {
      state.lat = +spot.lat;
      state.lng = +spot.lng;
    }

    try {
      if (spot) {
        const key = getSurfSpotKey(spot);
        if (key) {
          state.spotKey = key;
          state.spotId = key;
        }
      }
    } catch (e) {
      console.warn("[SurfMap] getSurfSpotKey failed:", e);
    }

    navigate("/launch-upload", { state });
  };

  const centerOnMe = async () => {
  if (!optIn) {
    setShowLocationPrompt(true);
    return;
  }

  // If we only have the fallback location, request the real one on demand.
  let pos = window.currentUserLocation;

  const isFallback =
    !pos ||
    !Number.isFinite(+pos?.lat) ||
    !Number.isFinite(+pos?.lng) ||
    (Math.abs(+pos.lat - 21.3069) < 0.0001 && Math.abs(+pos.lng + 157.8583) < 0.0001);

  if (isFallback) {
    try {
      pos = await requestDeviceLocation({ highAccuracy: true });
    } catch (e) {
      console.warn("[SurfMap] location request failed:", e);
      // keep UX: leave map as-is, and let the opt-in modal explain next steps
      return;
    }
  }

  if (!leafletMap || !pos) return;
  leafletMap.flyTo([pos.lat, pos.lng], 13, { animate: true, duration: 1.0 });
};


  const logout = () => {
    try {
      localStorage.removeItem("token");
    } catch {}
    navigate("/");
  };

  const openSpotReels = (spot) => {
    if (!spot) return;

    const spotKey = getSurfSpotKey(spot);

    const qs = new URLSearchParams({
      mode: "spot",
      sport: "surf",
      mapCtx: "surf",
      spotName: spot?.name || "",
      viewer: "1",
      start: "0",
    });

    if (spotKey) qs.set("spotKey", spotKey);

    if (Number.isFinite(+spot?.lat) && Number.isFinite(+spot?.lng)) {
      qs.set("lat", String(+spot.lat));
      qs.set("lng", String(+spot.lng));
    }

    navigate(`/reels/surf?${qs.toString()}`);
  };

  const handleDiscoverClick = () => {
    if (selectedSpot) {
      const spotKey = getSurfSpotKey(selectedSpot);
      if (spotKey) {
        const params = new URLSearchParams({
          spotKey,
          spotName: selectedSpot.name || "",
          map: "surf",
        });

        if (Number.isFinite(+selectedSpot.lat) && Number.isFinite(+selectedSpot.lng)) {
          params.set("lat", String(+selectedSpot.lat));
          params.set("lng", String(+selectedSpot.lng));
        }

        navigate(`/discover?${params.toString()}`);
        return;
      }
    }
    navigate("/discover?map=surf");

   };

  const actions = [
    { key: "upload", label: "Upload", icon: "📸", onClick: () => startUpload(null) },
    { key: "reels", label: "Reels", icon: "🌊", onClick: () => navigate("/reels/surf") },
    { key: "market", label: "Market", icon: "🛍️", onClick: () => navigate("/market") },
    { key: "surfers", label: "Discover", icon: "🧭", onClick: handleDiscoverClick },
    {
      key: "stories",
      label: "Stories",
      icon: "✨",
      onClick: () => {
        const params = new URLSearchParams({ map: "surf", sport: "surf" });
        if (selectedSpot) {
          const k = getSurfSpotKey(selectedSpot);
          if (k) params.set("spotKey", k);
          if (selectedSpot?.name) params.set("spotName", selectedSpot.name);
          if (Number.isFinite(+selectedSpot.lat) && Number.isFinite(+selectedSpot.lng)) {
            params.set("lat", String(+selectedSpot.lat));
            params.set("lng", String(+selectedSpot.lng));
          }
        }
        navigate(`/stories?${params.toString()}`);
      },
    },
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

  const MOBILE_MARKER_OFFSET = isMobile ? 170 : 0;

  // Listen to BottomNav “My location” trigger
  useEffect(() => {
    const handler = () => centerOnMe();
    window.addEventListener("app:center-on-me", handler);
    return () => window.removeEventListener("app:center-on-me", handler);
  }, [leafletMap, optIn]);

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        // ✅ key: stable height for iOS WebView (don’t trust 100dvh on first paint)
        height: "calc(var(--app-vh, 1vh) * 100)",
        overflow: "hidden",
        background: "#e5e7eb",
      }}
    >
      {/* Hidden readonly input used for iOS zoom reset (no keyboard) */}
      <input
        ref={zoomResetRef}
        readOnly
        inputMode="none"
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: "fixed",
          left: "-9999px",
          top: "-9999px",
          width: 1,
          height: 1,
          opacity: 0,
          // important: 16px prevents iOS auto-zoom behavior on focus
          fontSize: 16,
        }}
      />

      {/* Right rail (desktop only) */}
      {!isMobile && <RightRail items={actions} hidden={Boolean(currentItem)} />}

      {/* Bottom search dock */}
      <BottomSearchDock
        spots={spots}
        hidden={!!selectedSpot}
        bottomOffset={isMobile ? 84 : 24}
        onSelect={(spot) => {
          setSelectedSpot(spot);
          if (spot?.name) localStorage.setItem("selectedSpot", spot.name);
        }}
        onOpenChange={(open) => {
          if (!open) return;

          if (showSearchCoachmark) dismissSearchCoachmark();

          // Force Leaflet to re-measure
          setTimeout(() => {
            try {
              leafletMap?.invalidateSize({ animate: false });
            } catch {}
          }, 80);
        }}
      />

{isMobile && showSearchCoachmark && !selectedSpot && !hasHomeSpot && !optIn && (
  <div
          style={{
            position: "fixed",
            left: "50%",
            transform: "translateX(-50%)",
            bottom: `calc(${84 + 56}px + env(safe-area-inset-bottom))`,
            zIndex: 10050,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              pointerEvents: "auto",
              background: "rgba(15,23,42,.92)",
              color: "#fff",
              padding: "10px 12px",
              borderRadius: 14,
              fontSize: 13,
              fontWeight: 700,
              boxShadow: "0 12px 30px rgba(0,0,0,.28)",
              display: "flex",
              alignItems: "center",
              gap: 10,
              maxWidth: "min(88vw, 420px)",
            }}
          >
            <span role="img" aria-label="search">
              🔍
            </span>
            <div style={{ display: "grid", gap: 8 }}>
  <span style={{ fontWeight: 700 }}>
    Discover nearby surfers
  </span>
  <span style={{ fontWeight: 500, opacity: 0.9 }}>
    Set a Home Spot or enable Location to find people near you.
  </span>

  <div style={{ display: "flex", gap: 8, marginTop: 2, flexWrap: "wrap" }}>
    <button
      onClick={() => {
        dismissSearchCoachmark();
        navigate("/settings?focus=homeSpot");
      }}
      style={{
        border: "1px solid rgba(255,255,255,.35)",
        background: "rgba(255,255,255,.12)",
        color: "#fff",
        borderRadius: 10,
        padding: "7px 10px",
        fontSize: 13,
        fontWeight: 800,
        cursor: "pointer",
      }}
    >
      Set Home Spot
    </button>

    <button
      onClick={async () => {
        dismissSearchCoachmark();
        await centerOnMe(); // will show your opt-in modal if optIn is false
      }}
      style={{
        border: "1px solid rgba(255,255,255,.35)",
        background: "rgba(255,255,255,.12)",
        color: "#fff",
        borderRadius: 10,
        padding: "7px 10px",
        fontSize: 13,
        fontWeight: 800,
        cursor: "pointer",
      }}
    >
      Use My Location
    </button>
  </div>
</div>

            <button
              onClick={dismissSearchCoachmark}
              aria-label="Dismiss"
              style={{
                marginLeft: 6,
                border: "none",
                background: "transparent",
                color: "#fff",
                fontSize: 16,
                cursor: "pointer",
                opacity: 0.9,
              }}
            >
              ✕
            </button>
          </div>

          <div
            style={{
              width: 0,
              height: 0,
              margin: "6px auto 0",
              borderLeft: "8px solid transparent",
              borderRight: "8px solid transparent",
              borderTop: "10px solid rgba(15,23,42,.92)",
            }}
          />
        </div>
      )}

      {/* Map */}
      <MapContainer
        center={[21.3, -157.8]}
        zoom={11}
        minZoom={2}
        maxZoom={19}
        worldCopyJump
        zoomControl={!isMobile}
        scrollWheelZoom={!isMobile}
        zoomSnap={1}
        zoomDelta={1}
        style={{
          // ✅ map fills the stabilized container height
          height: "100%",
          width: "100%",
          backgroundColor: "#eef2f7",
          backgroundImage: "none",
        }}
      >
        <TileLayer
          url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          attribution="&copy; CartoDB"
          keepBuffer={2}
          updateWhenIdle={true}
          detectRetina={true}
        />

        <AddScale active={!isMobile} />
        <MapRefBridge setMap={setLeafletMap} />

        <AddSpotMarkers
          spots={spots}
          storyCounts={storyCounts}
          onMarkerClick={(spot) => setSelectedSpot(spot)}
        />

        {selectedSpot && (
          <FlyToSpot spot={selectedSpot} offsetBottom={MOBILE_MARKER_OFFSET} />
        )}

        {shopFocus && <ShopHighlight point={shopFocus} name={shopFocus.name} />}

        <FocusFromQuery spots={spots} onFocusSpot={setSelectedSpot} />
        <FocusFromFavorites spots={spots} onFocusSpot={setSelectedSpot} />
      </MapContainer>

      {/* Bottom sheet for surf spot */}
      {selectedSpot &&
        (() => {
          const key = getSurfSpotKey(selectedSpot);
          const storyCount = key ? storyCounts[key] || 0 : 0;

          return (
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
                {storyCount > 0 && (
                  <div
                    style={{
                      padding: "0 0 8px",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 13,
                      color: "#0f172a",
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        padding: "3px 8px",
                        borderRadius: 999,
                        background:
                          "linear-gradient(120deg,#f97316,#ec4899,#6366f1)",
                        color: "#fff",
                        fontWeight: 600,
                      }}
                    >
                      🏄 Spot Stories
                      <span
                        style={{
                          minWidth: 20,
                          height: 20,
                          borderRadius: 999,
                          background: "rgba(15,23,42,.15)",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 12,
                        }}
                      >
                        {storyCount}
                      </span>
                    </span>
                    <span style={{ color: "#64748b" }}>
                      {storyCount === 1
                        ? "1 story at this spot"
                        : `${storyCount} stories at this spot`}
                    </span>
                  </div>
                )}

                <SurfSpotPopup
                  spot={selectedSpot}
                  onClose={() => setSelectedSpot(null)}
                  onUpload={() => startUpload(selectedSpot)}
                  storyCount={storyCount}
                  onOpenStories={() => {
                    if (!key) return;

                    const params = new URLSearchParams({
                      spotKey: key,
                      spotName: selectedSpot.name || "",
                      map: "surf",
                    });

                    if (
                      Number.isFinite(+selectedSpot.lat) &&
                      Number.isFinite(+selectedSpot.lng)
                    ) {
                      params.set("lat", String(+selectedSpot.lat));
                      params.set("lng", String(+selectedSpot.lng));
                    }

                    navigate(`/stories?${params.toString()}`);
                  }}
                />
              </div>
            </>
          );
        })()}

      {/* Popup: Ask to enable location when opt-out */}
      {showLocationPrompt && (
        <div
          onClick={() => setShowLocationPrompt(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,.40)",
            zIndex: 10040,
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="locPromptTitle"
            style={{
              width: "100%",
              maxWidth: 420,
              background: "#fff",
              borderRadius: 16,
              border: "1px solid #e5e7eb",
              boxShadow: "0 24px 64px rgba(0,0,0,.25)",
              padding: 16,
            }}
          >
            <h3 id="locPromptTitle" style={{ margin: 0, fontSize: 18 }}>
              Turn on location
            </h3>
            <p style={{ margin: "10px 0 0", color: "#475569", fontSize: 14 }}>
              Location sharing is off. To jump to your position, please enable
              <strong> “Share my location”</strong> in Settings.
            </p>
            <div
              style={{
                display: "flex",
                gap: 8,
                justifyContent: "flex-end",
                marginTop: 14,
              }}
            >
              <button
                style={{
                  border: "1px solid #e5e7eb",
                  background: "#fff",
                  borderRadius: 10,
                  padding: "8px 12px",
                  cursor: "pointer",
                }}
                onClick={() => setShowLocationPrompt(false)}
              >
                Cancel
              </button>
              <button
                style={{
                  border: "1px solid #0ea5e9",
                  background: "#0ea5e9",
                  color: "#fff",
                  borderRadius: 10,
                  padding: "8px 12px",
                  cursor: "pointer",
                  fontWeight: 700,
                }}
                onClick={() => {
                  setShowLocationPrompt(false);
                  navigate("/settings?focus=location");
                }}
              >
                Open Settings
              </button>
            </div>
          </div>
        </div>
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
        :root {
          --safe-bottom: env(safe-area-inset-bottom);
          --app-vh: 1vh; /* will be overwritten by JS */
        }

        /* Helpful for iOS webview layout stability */
        html, body { height: 100%; }
        body { overscroll-behavior: none; }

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

        .leaflet-top.leaflet-left { top: 76px; left: 8px; }
        .leaflet-control-zoom a {
          width: 36px; height: 36px; line-height: 36px; font-size: 18px;
        }
        @media (max-width: 768px) {
          .leaflet-top.leaflet-left { top: 14px; }
          .leaflet-control-zoom { display: none !important; }
        }
      `}</style>
    </div>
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
