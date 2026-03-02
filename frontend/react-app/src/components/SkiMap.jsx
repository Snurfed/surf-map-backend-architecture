// src/components/SkiMap.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/leaflet.markercluster.js";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";

import SearchBar from "./SearchBar";
import SkiResortPopup from "./SkiResortPopup";
import useLocationOptIn from "../hooks/useLocationOptIn";
import { post } from "../lib/http";

import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

const API_BASE =
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:3001";

/* ----------------------- utils ----------------------- */
const isClient = typeof window !== "undefined";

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

const slug = (s = "") =>
  String(s)
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// 🔹 NEW: canonical spot key for Ski discover / home spot
// Canonical resort spot key: slug(name)_lat_lng (lat/lng rounded to 4 decimals)
// Mirrors SurfMap getSurfSpotKey so Stories/heat-glow can match across maps.
const getResortSpotKey = (r) => {
  if (!r) return null;

  // If the backend / JSON already provides a canonical key, prefer it.
  if (r.spot_key && typeof r.spot_key === "string") return r.spot_key;
  if (r.spotKey && typeof r.spotKey === "string") return r.spotKey;

  if (r.name && Number.isFinite(+r.lat) && Number.isFinite(+r.lng)) {
    const s = slug(r.name);
    const lat = Number(r.lat).toFixed(4);
    const lng = Number(r.lng).toFixed(4);
    return `${s}_${lat}_${lng}`;
  }

  // Back-compat fallback (older keys)
  return r.id || `${r.lat},${r.lng}`;
};

// Back-compat: older Snow posts may have been saved with resort.id or "lat,lng".
// We query and match against all candidates so existing stories still glow.
const getResortKeyCandidates = (r) => {
  const out = [];
  const canonical = getResortSpotKey(r);
  if (canonical) out.push(String(canonical));
  if (r?.id) out.push(String(r.id));
  if (Number.isFinite(+r?.lat) && Number.isFinite(+r?.lng)) {
    out.push(`${r.lat},${r.lng}`);
    out.push(`${Number(r.lat).toFixed(4)},${Number(r.lng).toFixed(4)}`);
  }
  return Array.from(new Set(out.filter(Boolean)));
};

const getStoryCountForResort = (r, storyCounts = {}) => {
  const keys = getResortKeyCandidates(r);
  let best = 0;
  for (const k of keys) best = Math.max(best, Number(storyCounts?.[k] || 0));
  return best;
};


/* ----------------------- LOD ----------------------- */
const DEG_PER_KM = 1 / 111;
function gridFilter(points, cellKm) {
  if (!cellKm || cellKm <= 0) return points;
  const step = cellKm * DEG_PER_KM;
  const seen = new Set();
  const out = [];
  for (const p of points) {
    const gx = Math.round(p.lat / step);
    const gy = Math.round(p.lng / step);
    const key = gx + ":" + gy;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function ZoomWatcher({ onZoom }) {
  const map = useMap();
  useEffect(() => {
    const handler = () => onZoom(map.getZoom());
    handler();
    map.on("zoomend", handler);
    return () => map.off("zoomend", handler);
  }, [map, onZoom]);
  return null;
}

/* ----------------------- map helpers ----------------------- */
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
function FlyToResort({ resort, offsetBottom = 0 }) {
  const map = useMap();
  useEffect(() => {
    if (!resort?.lat || !resort?.lng) return;
    const center = [resort.lat, resort.lng];
    const panUp = () => {
      if (offsetBottom > 0) map.panBy([0, -offsetBottom], { animate: true });
    };
    map.once("moveend", panUp);
    map.flyTo(center, 11, { animate: true, duration: 1.0 });
    return () => map.off("moveend", panUp);
  }, [resort, map, offsetBottom]);
  return null;
}


function AddResortMarkers({ resorts, onMarkerClick, storyCounts = {} }) {
  const map = useMap();

  // Abbreviate huge counts (keeps big hubs readable)
  const abbrev = (n) => {
    const v = Number(n) || 0;
    if (v >= 10000) return `${Math.round(v / 1000)}K+`;
    if (v >= 1000) return `${Math.round(v / 100) / 10}K+`;
    return String(v);
  };

  // Only hide tiny labels at very zoomed-out levels
  const shouldHideTinyLabel = (zoom, count) => zoom <= 5 && count <= 3;

  // Cluster size: small at world/continent, grows only as you zoom in
  const baseClusterSize = (zoom) => {
    if (zoom <= 2) return 18;
    if (zoom <= 4) return 22;
    if (zoom <= 6) return 26;
    if (zoom <= 8) return 30;
    if (zoom <= 10) return 34;
    return 38;
  };

  // Soft tier bump but with hard caps per zoom so regions never become blobs
  const clusterSize = (zoom, count) => {
    const base = baseClusterSize(zoom);
    const bump =
      count >= 300 ? 8 :
      count >= 150 ? 6 :
      count >= 50 ? 4 :
      count >= 10 ? 2 :
      0;

    const hardMax =
      zoom <= 2 ? 22 :
      zoom <= 4 ? 26 :
      zoom <= 6 ? 30 :
      zoom <= 8 ? 38 :
      zoom <= 10 ? 44 :
      54;

    return Math.min(base + bump, hardMax);
  };

  // Aggressive clustering when zoomed out to reduce bubble count
  const clusterRadius = (zoom) => {
    if (zoom <= 2) return 140;
    if (zoom <= 4) return 120;
    if (zoom <= 6) return 95;
    if (zoom <= 8) return 70;
    return 50;
  };

  // Shared pin icon for resorts (uses your existing marker svg)
  // If you later add a snow-specific icon, swap "/surf-marker.svg" here.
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

      // Keeps zoomed-out clean; we override singles to pins when zoomed in
      singleMarkerMode: true,

      // Break clusters a bit earlier for better local feel
      disableClusteringAtZoom: 15,

      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const zoom = map.getZoom?.() ?? 6;

        const markers = cluster.getAllChildMarkers();
        const hasRecent = markers.some((m) => m.options.__hasRecentStory);

        // ✅ Zoomed-in: render single resorts as pins (not "1" bubbles)
        if (count === 1 && zoom >= 12) {
          return makePinDivIcon({ hasRecent });
        }

        return makeClusterIcon({ count, zoom, hasRecent });
      },
    });

    // Base pin icon (used when clustering is disabled at high zoom)
    const baseIcon = L.icon({
      iconUrl: "/surf-marker.svg",
      iconSize: [28, 40],
      iconAnchor: [14, 40],
      popupAnchor: [0, -38],
      className: "surf-marker",
    });

    resorts.forEach((r) => {
      if (!Number.isFinite(+r?.lat) || !Number.isFinite(+r?.lng)) return;

      const count = getStoryCountForResort(r, storyCounts);
      const hasRecent = count > 0;

      // When clustering is disabled, markers show directly
      const icon = hasRecent ? makePinDivIcon({ hasRecent: true }) : baseIcon;

      const marker = L.marker([+r.lat, +r.lng], {
        icon,
        title: r.name || "Resort",
      });

      // Let clusters know this marker has recent stories
      marker.options.__hasRecentStory = hasRecent;

      marker.on("click", () => onMarkerClick(r));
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
  }, [map, resorts, onMarkerClick, storyCounts]);

  return null;
}





/* ----------------------- Bottom search dock ----------------------- */
function BottomSearchDock({ resorts, onSelect, hidden, bottomOffset = 84 }) {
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
          spots={resorts}
          getLabel={(r) => `${r.name}${r.country ? " — " + r.country : ""}`}
          onSelect={onSelect}
          placeholder="Search resorts or country…"
          dropdownDirection="up"
          size="normal"
        />
      </div>
    </div>
  );
}

/* ----------------------- Focus helpers (deep-links & baton) ----------------------- */
function FocusFromFavorites({ resorts, onFocusResort }) {
  useMap();
  useEffect(() => {
    if (!resorts?.length) return;

    const id = localStorage.getItem("mapFocusSpotId");
    const name = localStorage.getItem("mapFocusSpot");
    const lat = parseFloat(localStorage.getItem("mapFocusLat") || "NaN");
    const lng = parseFloat(localStorage.getItem("mapFocusLng") || "NaN");
    const sport = (localStorage.getItem("mapFocusSport") || "").toLowerCase();

    if (sport && sport !== "ski") return;

    ["mapFocusSpotId","mapFocusSpot","mapFocusLat","mapFocusLng","mapFocusRegion","mapFocusSport"].forEach(k => localStorage.removeItem(k));

    const byName = (nm) => resorts.filter((r) => slug(r.name) === slug(nm));
    let found = null;

    if (id) {
      const base = id.split("_")[0];
      const cands = byName(base);
      if (cands.length === 1) found = cands[0];
      else if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
        found = cands
          .slice()
          .sort(
            (a, b) =>
              Math.hypot(+a.lat - lat, +a.lng - lng) -
              Math.hypot(+b.lat - lat, +b.lng - lng)
          )[0];
      } else found = cands[0] || null;
    } else if (name) {
      found = byName(name)[0] || null;
    }

    if (found) onFocusResort(found);
  }, [resorts, onFocusResort]);

  return null;
}

function FocusFromQuery({ resorts, onFocusResort }) {
  const location = useLocation();
  useEffect(() => {
    if (!resorts?.length) return;
    const qs = new URLSearchParams(location.search);

    const map = (qs.get("map") || "").toLowerCase();
    if (map && map !== "ski") return;

    const qId = qs.get("spotId") || "";
    const qName = qs.get("spotName") || qs.get("name") || "";
    const qLat = parseFloat(qs.get("lat") || "NaN");
    const qLng = parseFloat(qs.get("lng") || "NaN");
    const qRegion = (qs.get("region") || "").toLowerCase();

    const byName = (nm) => resorts.filter((r) => slug(r.name) === slug(nm));

    let candidates = [];
    if (qId) {
      const base = qId.split("_")[0];
      candidates = byName(base);
    }
    if (!candidates.length && qName) candidates = byName(qName);
    if (!candidates.length) return;

    if (qRegion) {
      const reg = candidates.filter((r) =>
        String(r.country || r.state || r.region || r.city || "")
          .toLowerCase()
          .includes(qRegion)
      );
      if (reg.length === 1) return onFocusResort(reg[0]);
      if (reg.length > 1) candidates = reg;
    }

    if (Number.isFinite(qLat) && Number.isFinite(qLng)) {
      let best = null, bestD = Infinity;
      candidates.forEach((r) => {
        if (Number.isFinite(+r.lat) && Number.isFinite(+r.lng)) {
          const d = _distKm({ lat: qLat, lng: qLng }, { lat: +r.lat, lng: +r.lng });
          if (d < bestD) { bestD = d; best = r; }
        }
      });
      if (best) return onFocusResort(best);
    }

    onFocusResort(candidates[0]);
  }, [location.search, resorts, onFocusResort]);

  return null;
}

/* ----------------------- main ----------------------- */
export default function SkiMap() {
  const isMobile = useIsMobile(768);
  const navigate = useNavigate();
  const optIn = useLocationOptIn();

  const [leafletMap, setLeafletMap] = useState(null);
  const [zoom, setZoom] = useState(3);

  const [resorts, setResorts] = useState([]);
  const [visible, setVisible] = useState([]);
  const [selectedResort, setSelectedResort] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [storyCounts, setStoryCounts] = useState({});

  // NEW: popup for users who have location sharing OFF
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);

  const CANDIDATE_PATHS = useMemo(
    () => [
      "/data/ski_resorts.json",
      "/backend/data/ski_resorts.json",
      "/backend/backend/data/ski_resorts.json",
    ],
    []
  );

  async function fetchFirstAvailable(base, paths) {
    for (const p of paths) {
      try {
        const res = await fetch(`${base}${p}`);
        if (res.ok) {
          const json = await res.json();
          return { data: json, used: p };
        }
      } catch {}
    }
    throw new Error("No working ski_resorts.json endpoint found");
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setLoadError("");
        const { data, used } = await fetchFirstAvailable(API_BASE, CANDIDATE_PATHS);
        if (!alive) return;

        const cleaned = (Array.isArray(data) ? data : [])
        .map((x) => ({
          id: x.id || `${x.lat},${x.lng}`,
          name: String(x.name ?? "").trim(),
      
          // ✅ IMPORTANT: ski_resorts.json often uses "location" not "country"
          // This makes "Search resorts or country…" actually work.
          country: String(x.country || x.location || x.region || "").trim(),
      
          // ✅ REQUIRED: keep aliases so SearchBar can match + display "aka ..."
          aliases: Array.isArray(x.aliases)
            ? x.aliases
            : x.aliases
            ? [String(x.aliases)]
            : [],
      
          lat: Number(x.lat),
          lng: Number(x.lng),
        }))
        .filter((x) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lng));
      
      

        setResorts(cleaned);
        console.log("[ski] loaded from", used, "count=", cleaned.length);
      } catch (e) {
        if (!alive) return;
        setLoadError("Failed to load ski_resorts.json from server");
        setResorts([]);
        console.warn("Failed to load ski_resorts.json:", e);
      }
    })();
    return () => {
      alive = false;
    };
  }, [CANDIDATE_PATHS]);

  useEffect(() => {
    const cellKm =
      zoom <= 3 ? 60 :
      zoom <= 4 ? 40 :
      zoom <= 5 ? 25 :
      0;
    setVisible(gridFilter(resorts, cellKm));
  }, [resorts, zoom]);

  // Fetch Spot Story counts for the ski map (keyed by resort spotKey)
useEffect(() => {
  if (!resorts || resorts.length === 0) return;

  let cancelled = false;

  (async () => {
    try {
      const spotKeys = Array.from(
        new Set(resorts.flatMap((r) => getResortKeyCandidates(r)).filter(Boolean))
      );

      if (!spotKeys.length) return;

      const data = await post("/api/stories/counts", { spot_keys: spotKeys });

      // Normalize shape: support { counts: {...} } or {...} directly
      let counts = {};
      if (data && typeof data === "object" && !Array.isArray(data)) {
        if (data.counts && typeof data.counts === "object") {
          counts = data.counts;
        } else {
          counts = data;
        }
      }

      if (!cancelled) {
        setStoryCounts(counts || {});
      }
    } catch (err) {
      console.warn("[SkiMap] failed to fetch Spot Story counts", err);
    }
  })();

  return () => {
    cancelled = true;
  };
}, [resorts]);


  const LAST_LOC_KEY = "snurfed:lastLocation";

  const readCachedLocation = () => {
    try {
      const raw = localStorage.getItem(LAST_LOC_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      const lat = Number(obj?.lat);
      const lng = Number(obj?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { lat, lng };
    } catch {
      return null;
    }
  };

  const writeCachedLocation = (loc) => {
    try {
      if (!loc) return;
      localStorage.setItem(LAST_LOC_KEY, JSON.stringify({ lat: loc.lat, lng: loc.lng }));
    } catch {}
  };

  const requestDeviceLocation = async () => {
    const isNative = !!Capacitor?.isNativePlatform?.();
    if (isNative) {
      let perms = await Geolocation.checkPermissions();
      if (perms?.location !== "granted") {
        perms = await Geolocation.requestPermissions({ permissions: ["location"] });
      }
      if (perms?.location !== "granted") throw new Error("location_denied");
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 7000,
        maximumAge: 10000,
      });
      return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    }

    // Web fallback (should be called from a user gesture)
    return await new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("geolocation_unavailable"));
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        (err) => reject(err || new Error("geolocation_failed")),
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
      );
    });
  };

  // hydrate last-known location without prompting (Apple-friendly)
  useEffect(() => {
    if (!optIn) {
      try { window.currentUserLocation = null; } catch {}
      return;
    }
    const cached = readCachedLocation();
    if (cached) {
      try { window.currentUserLocation = cached; } catch {}
    }
  }, [optIn]);

  const centerOnMe = async () => {
    if (!optIn) { setShowLocationPrompt(true); return; }
    if (!leafletMap) return;

    try {
      const loc = await requestDeviceLocation();
      if (!loc) return;
      try { window.currentUserLocation = loc; } catch {}
      writeCachedLocation(loc);

      leafletMap.flyTo([loc.lat, loc.lng], 13, { animate: true, duration: 1.0 });
    } catch (e) {
      console.warn("[SkiMap] location request failed:", e);
      setShowLocationPrompt(true);
    }
  };

  // Keep mobile BottomNav behavior consistent on the Ski side
  useEffect(() => {
    const handler = () => centerOnMe();
    window.addEventListener("app:center-on-me", handler);
    return () => window.removeEventListener("app:center-on-me", handler);
  }, [leafletMap, optIn]);

   // When a resort is selected, Discover should open locals for THAT spot (spotKey-based).
   const handleDiscoverClick = () => {
    if (selectedResort) {
      const spotKey = getResortSpotKey(selectedResort);
      if (spotKey) {
        navigate(
          `/discover?spotKey=${encodeURIComponent(
            spotKey
          )}&spotName=${encodeURIComponent(
            selectedResort.name || ""
          )}&lat=${selectedResort.lat}&lng=${selectedResort.lng}&map=ski`
        );
        return;
      }
    }
    // Fallback: generic discover near user's home/local spot
    navigate("/discover?map=ski");

  };

  // When a resort is selected, Stories should open for THAT spot (Snow-focused).
  const handleStoriesClick = () => {
    const params = new URLSearchParams({
      sport: "ski",
      map: "snow",
    });

    if (selectedResort) {
      const key = getResortSpotKey(selectedResort);
      if (key) params.set("spotKey", key);
      if (selectedResort.name) params.set("spotName", selectedResort.name);

      if (
        Number.isFinite(+selectedResort.lat) &&
        Number.isFinite(+selectedResort.lng)
      ) {
        params.set("lat", String(+selectedResort.lat));
        params.set("lng", String(+selectedResort.lng));
      }
    }

    navigate(`/stories?${params.toString()}`);
  };

    // When uploading from the Ski Map, go through FilePickerLauncher then EditMediaScreen
const startUpload = (resort = null) => {
  try {
    localStorage.removeItem("editMediaId");
    localStorage.removeItem("editingVideoId");
    localStorage.removeItem("editDraft");
  } catch {}

  const spotName = (resort?.name || "").trim();
  const spotKeyRaw = resort ? getResortSpotKey(resort) : "";
  const spotKey = spotKeyRaw != null ? String(spotKeyRaw).trim() : "";

  const state = {
    mode: "create",

    // IMPORTANT: EditMediaScreen expects UI sport ("ski" or "snowboard")
    // and it will map to server sport ("ski") + map context ("snow")
    uiSport: "ski",
    sport: "ski",

    from: "ski-map",

    // IMPORTANT: use "snow" (NOT "ski") because your app routes /reels/snow
    // and your backend treats snow as the map context.
    mapCtx: "snow",

    // REQUIRED carryover for linking the post correctly
    spotName,
    spotKey,
    spotId: spotKey, // alias for older code paths

    lat:
      resort && Number.isFinite(+resort.lat) ? +resort.lat : null,
    lng:
      resort && Number.isFinite(+resort.lng) ? +resort.lng : null,
  };

  navigate("/launch-upload", { state });
};

  
    const actions = [
      {
        key: "upload",
        label: "Upload",
        icon: "📸",
        // If a resort is selected, pre-fill that; otherwise just open ski upload
        onClick: () => startUpload(selectedResort || null),
      },
      {
        key: "stories",
        label: "Stories",
        icon: "✨",
        onClick: handleStoriesClick,
      },
      {
        key: "reels",
        label: "Reels",
        icon: "🏔️",
        onClick: () => navigate("/reels/snow"),
      },
      {
        key: "market",
        label: "Market",
        icon: "🛍️",
        onClick: () => navigate("/market"),
      },
      {
        key: "discover",
        label: "Discover",
        icon: "🧭",
        onClick: handleDiscoverClick,
      },
    ];
  

  const DEFAULT_CENTER = [46.8, 8.23];
  const MOBILE_MARKER_OFFSET = isMobile ? 170 : 0;

  return (
    <>
      {/* Right rail (desktop) */}
      {!isMobile && (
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
         {actions.map((it) => (
  <button
    key={it.key}
    onClick={it.onClick}
    title={it.label}
    aria-label={it.label}
    style={{
      width: 44,
      height: 44,
      borderRadius: 12,
      border: "1px solid #e5e7eb",
      background: "rgba(255,255,255,.96)",
      boxShadow: "0 6px 16px rgba(0,0,0,.15)",
      cursor: "pointer",
      fontSize: 18,

      /* ✅ iPad/iOS centering fix */
      display: "grid",
      placeItems: "center",
      padding: 0,
      lineHeight: 1,
    }}
  >
    <span aria-hidden style={{ lineHeight: 1, display: "block" }}>
      {it.icon}
    </span>
  </button>
))}

        </div>
      )}

      {/* Error badge */}
      {loadError && (
        <div
          style={{
            position: "fixed",
            zIndex: 10020,
            top: 12,
            left: 12,
            background: "#fff",
            padding: "8px 10px",
            borderRadius: 8,
            boxShadow: "0 6px 24px rgba(0,0,0,.15)",
            fontSize: 12,
          }}
        >
          {loadError}
        </div>
      )}

      {/* Bottom search dock */}
      <BottomSearchDock
        resorts={resorts}
        hidden={!!selectedResort}
        bottomOffset={isMobile ? 84 : 24}
        onSelect={(r) => r && setSelectedResort(r)}
      />

      {/* Map */}
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={3}
        minZoom={2}
        maxZoom={19}
        worldCopyJump
        zoomSnap={1}
        zoomDelta={1}
        zoomControl={!isMobile}
        scrollWheelZoom={!isMobile}
        style={{ height: "100dvh", width: "100%" }}
      >
        <ZoomWatcher onZoom={setZoom} />

        <TileLayer
          url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          attribution="&copy; CartoDB & OpenStreetMap"
          keepBuffer={2}
          updateWhenIdle
          detectRetina
        />

        <AddScale active={!isMobile} />
        <MapRefBridge setMap={setLeafletMap} />
       
        <AddResortMarkers
        resorts={visible}
        storyCounts={storyCounts}
        onMarkerClick={(resort) => setSelectedResort(resort)}
        />


        {selectedResort && (
          <FlyToResort resort={selectedResort} offsetBottom={MOBILE_MARKER_OFFSET} />
        )}

        <FocusFromQuery resorts={resorts} onFocusResort={setSelectedResort} />
        <FocusFromFavorites resorts={resorts} onFocusResort={setSelectedResort} />
      </MapContainer>

            {/* Bottom sheet + backdrop */}
            {selectedResort && (() => {
        const storyCount = getStoryCountForResort(selectedResort, storyCounts);

        return (
          <>
            <div
              onClick={() => setSelectedResort(null)}
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(0,0,0,.35)",
                zIndex: 10011,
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
                padding: "10px 0 calc(10px + env(safe-area-inset-bottom))",
                borderTopLeftRadius: 20,
                borderTopRightRadius: 20,
                boxShadow: "0 -8px 24px rgba(0,0,0,.18)",
                zIndex: 10012,
                animation: "slideUp .35s ease-out",
              }}
            >
              {/* Spot Stories badge (if any) */}
              {storyCount > 0 && (
                <div
                  style={{
                    padding: "0 16px 6px",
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
                    ⛰️ Spot Stories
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
                      ? "1 story at this resort"
                      : `${storyCount} stories at this resort`}
                  </span>
                </div>
              )}

              <SkiResortPopup
                resort={selectedResort}
                onClose={() => setSelectedResort(null)}
                // Optional: pass count for internal UI if you want
                storyCount={storyCount}
              />
            </div>
          </>
        );
      })()}


      {/* Location opt-in prompt */}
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
            aria-labelledby="locPromptTitleSki"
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
            <h3 id="locPromptTitleSki" style={{ margin: 0, fontSize: 18 }}>Turn on location</h3>
            <p style={{ margin: "10px 0 0", color: "#475569", fontSize: 14 }}>
              Location sharing is off. To jump to your position, please enable
              <strong> “Share my location”</strong> in Settings.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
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

      <style>{`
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
    </>
  );
}
