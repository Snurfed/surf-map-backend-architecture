// src/components/DiscoverUsers.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { Geolocation } from "@capacitor/geolocation";
import { useLocation, useNavigate } from "react-router-dom";
import UserAvatar from "./common/UserAvatar";

/* ───────── helpers ───────── */
function useQuery() {
  return new URLSearchParams(useLocation().search);
}

const RAW_API_BASE = String(process.env.REACT_APP_API_BASE || "").trim().replace(/\/+$/, "");

const API_BASE =
  RAW_API_BASE && /^https?:\/\//i.test(RAW_API_BASE)
    ? RAW_API_BASE
    : typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:3001";

// ✅ Default nearby radius (km)
const DEFAULT_RADIUS_KM = 100;

/* Silhouette fallback (used by UserAvatar when no profile_pic) */
const DEFAULT_AVATAR = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
     <circle cx="32" cy="32" r="32" fill="#e5e7eb"/>
     <circle cx="32" cy="26" r="12" fill="#9ca3af"/>
     <path d="M8 56a24 24 0 0 1 48 0" fill="#9ca3af"/>
   </svg>`
)}`;

const MOCK_USERS = [
  { id: 9991, username: "WaveRider", bio: "Loves dawn patrol 🌅", profile_pic: "", home_spot: "Pipeline", isMock: true },
  { id: 9992, username: "BeachBum", bio: "Chasing barrels 🌊", profile_pic: "", home_spot: "Waikiki", isMock: true },
  { id: 9993, username: "FoamBlaster", bio: "Newbie 🤙", profile_pic: "", home_spot: "Kewalo's", isMock: true },
];

function useBottomNavHeight() {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const selectors = ["#bottom-nav", "[data-bottom-bar]", ".bottom-nav", ".app-bottom-nav"];
    const measure = () => {
      const el = document.querySelector(selectors.join(", "));
      setH(el ? Math.ceil(el.getBoundingClientRect().height) : 0);
    };
    measure();
    const t1 = setTimeout(measure, 80);
    const t2 = setTimeout(measure, 250);
    const baseEl = document.querySelector(selectors.join(", "));
    const ro = window.ResizeObserver && baseEl ? new ResizeObserver(measure) : null;
    if (ro && baseEl) ro.observe(baseEl);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);
  return h;
}

const coerceBool = (v, def = false) => {
  if (v == null) return def;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return /^(true|1|yes|y)$/i.test(v);
  return !!v;
};

const canShowActivityOnDiscover = (u) => {
  const isPrivate = coerceBool(u.is_private ?? u.private_account ?? u.isPrivate ?? u.privateAccount, false);
  const showActivity = coerceBool(u.show_activity ?? u.showActivity ?? u.settings?.privacy?.showActivity, true);
  const viewerAccepted = coerceBool(u.viewer_is_follower ?? u.viewerFollowsAccepted ?? u.isFollowerAccepted, false);
  return showActivity && (!isPrivate || viewerAccepted);
};

function normalizeSpotName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, " ") // strip emoji
    .replace(/\b(ski area|ski resort|mountain resort|resort|mountain|mt\.?)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function spotNameVariants(spotName) {
  const raw = String(spotName || "").trim();
  if (!raw) return [];
  const variants = new Set();
  const push = (v) => {
    const t = String(v || "").trim();
    if (t) variants.add(t);
  };

  push(raw);
  push(raw.replace(/\bSki Area\b/gi, "").trim());
  push(raw.replace(/\bSki Resort\b/gi, "").trim());
  push(raw.replace(/\bMountain Resort\b/gi, "").trim());
  push(raw.replace(/\bResort\b/gi, "").trim());
  push(raw.replace(/\bMountain\b/gi, "").trim());
  push(raw.split(",")[0].trim());
  push(raw.split("-")[0].trim());

  const norm = normalizeSpotName(raw);
  if (norm) push(norm);

  return Array.from(variants);
}

/** Best-effort “open app settings” (helps when permission was denied and iOS will not re-prompt) */
async function tryOpenAppSettings() {
  try {
    const cap = window?.Capacitor;
    const AppPlugin = cap?.Plugins?.App;
    if (AppPlugin?.openUrl) {
      await AppPlugin.openUrl({ url: "app-settings:" });
      return true;
    }
  } catch {}
  try {
    window.location.assign("app-settings:");
    return true;
  } catch {}
  return false;
}

function isGrantedLike(v) {
  return v === "granted" || v === "limited";
}

function haversineKm(aLat, aLng, bLat, bLng) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const A = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return 2 * R * Math.atan2(Math.sqrt(A), Math.sqrt(1 - A));
}

/** Request permission + get position (Capacitor first, browser fallback). */
async function requestAndGetPosition(options = {}) {
  // ✅ fast defaults (high accuracy can be slow on iOS)
  const merged = {
    enableHighAccuracy: false,
    timeout: 8000,
    maximumAge: 120_000,
    ...options,
  };

  // 1) Capacitor
  try {
    // This triggers iOS permission popup on first use
    try {
      const perm = await Geolocation.checkPermissions();
      const loc = perm?.location || perm?.coarseLocation;
      if (!isGrantedLike(loc)) {
        const req = await Geolocation.requestPermissions();
        const loc2 = req?.location || req?.coarseLocation;
        if (!isGrantedLike(loc2)) {
          const err = new Error("Location permission denied");
          err.code = 1;
          throw err;
        }
      }
    } catch (_) {
      // some platforms can throw on checkPermissions; continue
    }

    const pos = await Geolocation.getCurrentPosition(merged);
    if (pos?.coords?.latitude != null && pos?.coords?.longitude != null) return pos;
  } catch (_) {
    // fallthrough
  }

  // 2) Browser fallback
  return await new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("Geolocation not supported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, merged);
  });
}

export default function DiscoverUsers() {
  const query = useQuery();
  const navigate = useNavigate();
  const isMounted = useRef(true);

  // Detect surf vs snow context from URL (?map=surf|ski or ?sport=surf|ski)
  const mapTypeRaw = (query.get("map") || query.get("sport") || "").toLowerCase();
  const isSki = mapTypeRaw === "ski" || mapTypeRaw === "snow" || mapTypeRaw === "snowboard";

 

  // If opened from a spot popup:
  const spotNameFromQuery = (query.get("spotName") || query.get("spot") || "").trim();
  const spotKeyFromQuery = (query.get("spotKey") || query.get("spot_key") || query.get("id") || query.get("spotId") || "").trim();
  const isSpotContextDiscover = !!(spotNameFromQuery || spotKeyFromQuery);

  // optional (if your map passes these)
  const spotLatFromQuery = query.get("lat") || query.get("latitude") || "";
  const spotLngFromQuery = query.get("lng") || query.get("longitude") || "";
  const spotLatNum = spotLatFromQuery ? Number(spotLatFromQuery) : null;
  const spotLngNum = spotLngFromQuery ? Number(spotLngFromQuery) : null;

  const [token, setToken] = useState(() => localStorage.getItem("token") || "");
  const authHeaders = useMemo(
    () => (token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" }),
    [token]
  );

  const [me, setMe] = useState(null);
  const [meStatus, setMeStatus] = useState("idle"); // idle | loading | ready | error

  const [users, setUsers] = useState([]);
  const [busyIds, setBusyIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  // Location status for default discover
  const [geoStatus, setGeoStatus] = useState("idle"); // idle | requesting | denied | ready | error

  // Global username search
  const [searchTerm, setSearchTerm] = useState("");
  const [mode, setMode] = useState("local"); // local | global

  // Device location cache
  const [deviceCoords, setDeviceCoords] = useState(null); // {lat,lng,ts}

  // Header context
  const [headingOverride, setHeadingOverride] = useState(null);
  const [origin, setOrigin] = useState(null); // {source,label,lat,lng}
  const [reloadKey, setReloadKey] = useState(0);

  // prevent repeated auto-locate loops
  const didAutoLocateRef = useRef(false);

  // prevent stale fetch from overwriting a newer one
  const fetchSeqRef = useRef(0);

  // keep latest users/origin in refs (for background updates without re-render deps)
  const usersRef = useRef([]);
  const originRef = useRef(null);
  useEffect(() => {
    usersRef.current = users || [];
  }, [users]);
  useEffect(() => {
    originRef.current = origin;
  }, [origin]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  // keep token in sync (login/logout in other tabs or after redirects)
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "token") setToken(localStorage.getItem("token") || "");
      if (e.key === "snurfed:homeSpotUpdatedAt") setReloadKey((k) => k + 1);
      if (e.key === "snurfed:lastKnownLocation") {
        try {
          const v = JSON.parse(localStorage.getItem("snurfed:lastKnownLocation") || "null");
          if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) setDeviceCoords(v);
        } catch {}
      }
    };
    const onFocus = () => setToken(localStorage.getItem("token") || "");
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Pull cached last known location
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("snurfed:lastKnownLocation") || "null");
      if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) setDeviceCoords(v);
    } catch {}
  }, []);

  const withTimeout = async (fn, ms = 10000) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fn(ctrl.signal);
      clearTimeout(t);
      return res;
    } catch (e) {
      clearTimeout(t);
      throw e;
    }
  };

  const parseUserArray = (d) =>
    Array.isArray(d)
      ? d
      : Array.isArray(d?.surfers)
        ? d.surfers
        : Array.isArray(d?.users)
          ? d.users
          : Array.isArray(d?.results)
            ? d.results
            : [];

  const normalizeUsers = (arr) =>
    (arr || []).map((u) => {
      const serverStatus =
        u.follow_status ||
        u.status ||
        (u.is_following ? "accepted" : undefined) ||
        (u.pending_follow_request ? "pending" : undefined);
      return { ...u, followStatus: serverStatus || (u.isFollowing || u.following ? "accepted" : "none") };
    });

  const fetchJson = useCallback(
    async (url, { signal } = {}) => {
      const r = await fetch(url, { headers: authHeaders, signal });
      const ct = (r.headers.get("content-type") || "").toLowerCase();

      // Netlify/SPA fallback symptom: you hit snurfed.com/api/... and receive HTML
      if (ct.includes("text/html")) {
        const text = await r.text().catch(() => "");
        const snip = text.slice(0, 120).replace(/\s+/g, " ").trim();
        throw new Error(`API returned HTML (likely API_BASE misconfigured). URL=${url} status=${r.status} snippet="${snip}"`);
      }

      if (!r.ok) {
        const body = await r.text().catch(() => "");
        throw new Error(`HTTP ${r.status} ${body?.slice(0, 120) || ""}`.trim());
      }

      const data = await r.json().catch(() => null);
      return data;
    },
    [authHeaders]
  );

  const loadMe = useCallback(async () => {
    if (!token) {
      setMe(null);
      setMeStatus("idle");
      return null;
    }

    setMeStatus("loading");
    try {
      const data = await withTimeout((signal) => fetchJson(`${API_BASE}/api/user-profile`, { signal }), 12000);
      const user = data?.user || (data?.ok && data?.user) || (data?.id ? data : null);
      if (!isMounted.current) return null;
      if (!user) throw new Error("Unexpected /api/user-profile payload");
      setMe(user);
      setMeStatus("ready");
      return user;
    } catch (e) {
      console.warn("[discover] loadMe failed:", e);
      if (!isMounted.current) return null;
      setMeStatus("error");
      return null;
    }
  }, [token, fetchJson]);

  // Keep profile reasonably fresh (helps for fallback coords)
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      await loadMe();
    })();
    const onVis = async () => {
      if (document.visibilityState === "visible" && !cancelled) await loadMe();
    };
    window.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      window.removeEventListener("visibilitychange", onVis);
    };
  }, [token, reloadKey, loadMe]);

  /* ---------- endpoints ---------- */

  const tryFetchNearby = useCallback(
    async (lat, lng) => {
      const q = `lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&radius=${encodeURIComponent(DEFAULT_RADIUS_KM)}`;
      const urls = [
        `${API_BASE}/api/surfers/nearby?${q}`,
        `${API_BASE}/api/users/nearby?${q}`,
        `${API_BASE}/api/discover/nearby?${q}`,
      ];

      let lastErr;
      for (const url of urls) {
        try {
          const d = await withTimeout((signal) => fetchJson(url, { signal }), 12000);
          return parseUserArray(d);
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error("All nearby endpoints failed");
    },
    [fetchJson]
  );

  const tryFetchBySpotKey = useCallback(
    async (spotKey) => {
      const sportHint = isSki ? "snow" : "surf";
      const url = `${API_BASE}/api/surfers/at-spot-key?spotKey=${encodeURIComponent(spotKey)}&spot_key=${encodeURIComponent(
        spotKey
      )}&sport=${encodeURIComponent(sportHint)}&map=${encodeURIComponent(mapTypeRaw)}&includeCurrent=true`;
      const d = await withTimeout((signal) => fetchJson(url, { signal }), 12000);
      return parseUserArray(d);
    },
    [fetchJson, isSki, mapTypeRaw]
  );

  const tryFetchBySpotName = useCallback(
    async (spot) => {
      const sportHint = isSki ? "snow" : "surf";
      const qs = `sport=${encodeURIComponent(sportHint)}&map=${encodeURIComponent(mapTypeRaw)}&includeCurrent=true`;

      const urls = [
        `${API_BASE}/api/surfers/at-spot-name?spot=${encodeURIComponent(spot)}&${qs}`,
        `${API_BASE}/api/surfers/at-spot-name?spotName=${encodeURIComponent(spot)}&${qs}`,
        `${API_BASE}/api/users/at-spot?spot=${encodeURIComponent(spot)}&${qs}`,
        `${API_BASE}/api/users/at-spot?spotName=${encodeURIComponent(spot)}&${qs}`,
        `${API_BASE}/api/discover?spot=${encodeURIComponent(spot)}&${qs}`,
        `${API_BASE}/api/discover?spotName=${encodeURIComponent(spot)}&${qs}`,
      ];

      let lastErr;
      for (const url of urls) {
        try {
          const d = await withTimeout((signal) => fetchJson(url, { signal }), 12000);
          return parseUserArray(d);
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error("All spot endpoints failed");
    },
    [fetchJson, isSki, mapTypeRaw]
  );

  const tryFetchGlobalByUsername = useCallback(
    async (term) => {
      const url = `${API_BASE}/api/surfers/search?username=${encodeURIComponent(term)}`;
      const d = await withTimeout((signal) => fetchJson(url, { signal }), 12000);
      return parseUserArray(d);
    },
    [fetchJson]
  );

  /**
   * IMPORTANT SPEED FIX:
   * - Do NOT block initial render waiting on per-user /is-following calls.
   * - Enrich statuses in the background after the list is visible.
   */
  async function enrichFollowStatuses(list, seq) {
    if (!token || !list?.length) return;
    if (seq != null && seq !== fetchSeqRef.current) return;

    let q = [...list].filter((u) => !u.isMock && Number.isFinite(+u.id));
    if (!q.length) return;

    // cap work so a big list doesn't feel slow
    q = q.slice(0, 25);

    const MAX = 8; // slightly higher concurrency
    let i = 0;

    const next = async () => {
      if (i >= q.length) return;
      const u = q[i++];

      try {
        const data = await fetchJson(`${API_BASE}/api/is-following/${u.id}`);
        const status = data?.status || (data?.isFollowing ? "accepted" : "none");
        if (!isMounted.current) return;
        if (seq != null && seq !== fetchSeqRef.current) return;

        setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, followStatus: status } : x)));
      } catch {}

      if (i < q.length) await next();
    };

    await Promise.all(Array.from({ length: Math.min(MAX, q.length) }, next));
  }

  const fetchAndSet = useCallback(
    async (fn, opts = {}) => {
      const { background = false, deferFollowEnrich = true } = opts;

      const seq = ++fetchSeqRef.current;
      const hadUsers = (usersRef.current?.length || 0) > 0;

      // Don’t hide an already-rendered list with a big spinner.
      if (!background || !hadUsers) setLoading(true);

      setErrorMsg(null);

      try {
        const arr = await fn();
        if (!isMounted.current) return [];
        if (seq !== fetchSeqRef.current) return [];

        const norm = normalizeUsers(arr);
        setUsers(norm);

        // Defer follow-status enrichment so UI appears instantly
        if (deferFollowEnrich) {
          setTimeout(() => {
            enrichFollowStatuses(norm, seq).catch(() => {});
          }, 0);
        } else {
          await enrichFollowStatuses(norm, seq);
        }

        return norm;
      } catch (e) {
        console.error("[discover] fetch failed:", e);
        if (!isMounted.current) return [];
        if (seq !== fetchSeqRef.current) return [];

        const msg = String(e?.message || e || "");
        if (msg.includes("API returned HTML")) {
          setErrorMsg(
            "Discover is calling the wrong server for API requests.\n\nFix: set REACT_APP_API_BASE to your backend (Render) and redeploy.\n\nDetails: " +
              msg
          );
        } else {
          setErrorMsg("Could not load users right now.");
        }
        setUsers([]);
        return [];
      } finally {
        if (isMounted.current && seq === fetchSeqRef.current) {
          if (!background || !(usersRef.current?.length > 0)) setLoading(false);
          else setLoading(false); // harmless; we also gate spinner rendering below
        }
      }
    },
    [fetchJson, token]
  );

  /* ---------- AUTO location prompt + nearby refresh (non-blocking) ---------- */
  const requestLocationThenLoadNearby = useCallback(async () => {
    // Only for default discover (NOT spot context) and only once per mount (retry button resets this)
    if (didAutoLocateRef.current) return;
    didAutoLocateRef.current = true;

    if (!token) return;
    if (mode === "global") return;
    if (isSpotContextDiscover) return;

    // Start requesting (but don't blank out the UI)
    setGeoStatus("requesting");

    try {
      // Prompt + get a quick position (fast settings; no high accuracy)
      const pos = await requestAndGetPosition({ enableHighAccuracy: false, timeout: 8000, maximumAge: 120_000 });
      const lat = pos?.coords?.latitude;
      const lng = pos?.coords?.longitude;
      const accuracy = pos?.coords?.accuracy;

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        const err = new Error("Location unavailable");
        err.code = 2;
        throw err;
      }

      const coords = { lat, lng, ts: Date.now() };
      try {
        localStorage.setItem("snurfed:lastKnownLocation", JSON.stringify(coords));
      } catch {}
      if (isMounted.current) setDeviceCoords(coords);

      // Fire-and-forget backend location update (do not block UI)
      try {
        fetch(`${API_BASE}/api/surfers/update-location`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ lat, lng, accuracy }),
        }).catch(() => {});
      } catch {}

      if (!isMounted.current) return;

      setGeoStatus("ready");

      // Skip refetch if we're already basically using this location
      const cur = originRef.current;
      const curLat = cur?.lat;
      const curLng = cur?.lng;
      if (Number.isFinite(curLat) && Number.isFinite(curLng)) {
        const km = haversineKm(curLat, curLng, lat, lng);
        if (km < 0.75) return; // close enough; avoid redundant network calls
      }

      setOrigin({ source: "device", label: "near you", lat, lng });

      // Background refresh so list stays visible if it already loaded from cache/profile
      await fetchAndSet(() => tryFetchNearby(lat, lng), { background: true, deferFollowEnrich: true });
      setErrorMsg(null);
    } catch (err) {
      const msg = String(err?.message || err || "Location error");
      const code = err?.code;

      console.warn("[discover] auto location failed:", code, msg);
      if (!isMounted.current) return;

      if (code === 1 || /denied/i.test(msg)) {
        setGeoStatus("denied");
        // don't force an error if we already have users; just show guidance
        if ((usersRef.current?.length || 0) === 0) {
          setErrorMsg("Location is off for Snurfed.\n\nTo see nearby users, enable Location in iOS Settings → Snurfed → Location.");
        }
      } else {
        setGeoStatus("error");
        if ((usersRef.current?.length || 0) === 0) {
          setErrorMsg("Couldn’t get your location. Please try again, or enable Location in Settings.");
        }
      }
    }
  }, [token, mode, isSpotContextDiscover, authHeaders, fetchAndSet, tryFetchNearby]);

  /* ---------- main resolver ---------- */
  useEffect(() => {
    if (mode === "global") return;

    if (!token) {
      setErrorMsg("⚠️ You must be logged in to discover users.");
      setUsers(normalizeUsers(MOCK_USERS));
      setLoading(false);
      return;
    }

    // Spot context
    if (spotKeyFromQuery || spotNameFromQuery) {
      const label = spotNameFromQuery || "this spot";
      setOrigin({ source: spotKeyFromQuery ? "spot-key" : "spot-name", label });

      let cancelled = false;

      const run = async () => {
        // 1) key
        if (spotKeyFromQuery) {
          const got = await fetchAndSet(() => tryFetchBySpotKey(spotKeyFromQuery), { background: false, deferFollowEnrich: true });
          if (cancelled || !isMounted.current) return;
          if (got?.length) return;
        }

        // 2) name (and variants)
        const variants = spotNameVariants(spotNameFromQuery);
        for (const v of variants) {
          const got = await fetchAndSet(() => tryFetchBySpotName(v), { background: false, deferFollowEnrich: true });
          if (cancelled || !isMounted.current) return;
          if (got?.length) return;
        }

        // 3) fallback: if map passes lat/lng, use nearby and filter by “home spot” match
        const latOk = Number.isFinite(spotLatNum);
        const lngOk = Number.isFinite(spotLngNum);
        if (latOk && lngOk && spotNameFromQuery) {
          try {
            // show spinner only if we had nothing yet
            if ((usersRef.current?.length || 0) === 0) setLoading(true);

            const arr = await tryFetchNearby(spotLatNum, spotLngNum);
            if (!isMounted.current) return;

            const target = normalizeSpotName(spotNameFromQuery);
            const filtered = (arr || []).filter((u) => {
              const home = isSki
                ? u.home_snow_spot || u.home_spot || u.home_surf_spot || u.local_spot_name || u.local_spot || ""
                : u.home_surf_spot || u.home_spot || u.home_snow_spot || u.local_spot_name || u.local_spot || "";
              const h = normalizeSpotName(home);
              return h && target && (h === target || h.includes(target) || target.includes(h));
            });

            const norm = normalizeUsers(filtered);
            setUsers(norm);
            setErrorMsg(null);
            // enrich in background
            setTimeout(() => {
              enrichFollowStatuses(norm, fetchSeqRef.current).catch(() => {});
            }, 0);
          } catch (e) {
            console.warn("[discover] spot fallback nearby failed:", e);
          } finally {
            if (isMounted.current) setLoading(false);
          }
        }
      };

      run();
      return () => {
        cancelled = true;
      };
    }

    // Default discover: FAST PATH first (cached/profile), then prompt location in background.
    const cached =
      deviceCoords && Number.isFinite(deviceCoords.lat) && Number.isFinite(deviceCoords.lng) ? deviceCoords : null;

    const latRaw = me?.latitude ?? me?.lat ?? me?.home_lat;
    const lngRaw = me?.longitude ?? me?.lng ?? me?.home_lng;
    const latNum = latRaw == null ? null : Number(latRaw);
    const lngNum = lngRaw == null ? null : Number(lngRaw);

    // Fast load using cached coords if available
    if (cached) {
      setOrigin({ source: "device-cache", label: "near you", lat: cached.lat, lng: cached.lng });
      fetchAndSet(() => tryFetchNearby(cached.lat, cached.lng), { background: false, deferFollowEnrich: true });
    } else if (Number.isFinite(latNum) && Number.isFinite(lngNum)) {
      // Next best: profile coords (so the screen is not blank)
      setOrigin({ source: "profile-cache", label: "near you", lat: latNum, lng: lngNum });
      fetchAndSet(() => tryFetchNearby(latNum, lngNum), { background: false, deferFollowEnrich: true });
    } else {
      // No coords yet: show empty + we will request device location
      setOrigin({ source: "none", label: "near you" });
      setUsers([]);
      setLoading(false);
      setErrorMsg(null);
    }

    // Prompt iOS permission popup (does not block initial list render)
    const t = setTimeout(() => {
      requestLocationThenLoadNearby();
    }, 0);

    return () => clearTimeout(t);
  }, [
    token,
    mode,
    spotKeyFromQuery,
    spotNameFromQuery,
    spotLatNum,
    spotLngNum,
    deviceCoords,
    me,
    isSki,
    fetchAndSet,
    tryFetchNearby,
    tryFetchBySpotKey,
    tryFetchBySpotName,
    requestLocationThenLoadNearby,
  ]);

  /* ---------- GLOBAL USERNAME SEARCH ---------- */
  useEffect(() => {
    const term = searchTerm.trim();

    if (!term) {
      if (mode === "global") {
        setMode("local");
        setHeadingOverride(null);
        setReloadKey((k) => k + 1);
      }
      return;
    }

    if (term.length < 2) return;

    let cancelled = false;
    setMode("global");
    setLoading(true);
    setErrorMsg(null);

    const run = async () => {
      try {
        const arr = await tryFetchGlobalByUsername(term);
        if (cancelled || !isMounted.current) return;
        const norm = normalizeUsers(arr);
        setUsers(norm);
        // enrich in background (don’t block search results)
        setTimeout(() => {
          enrichFollowStatuses(norm, fetchSeqRef.current).catch(() => {});
        }, 0);
        setHeadingOverride(`🔎 Users matching “${term}”`);
      } catch (e) {
        console.error("[discover] global username search failed:", e);
        if (!cancelled && isMounted.current) {
          setErrorMsg("Could not search users by username.");
          setUsers([]);
        }
      } finally {
        if (!cancelled && isMounted.current) setLoading(false);
      }
    };

    const id = setTimeout(run, 220);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [searchTerm, mode, tryFetchGlobalByUsername]);

  /* ---------- follow / unfollow ---------- */
  const markBusy = (id, v) =>
    setBusyIds((prev) => {
      const n = new Set(prev);
      v ? n.add(id) : n.delete(id);
      return n;
    });

  const setFollowStatusLocal = (userId, status) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, followStatus: status } : u)));
  };

  async function onToggleFollow(user) {
    if (user.isMock) return;

    const status = user.followStatus || "none";
    markBusy(user.id, true);

    try {
      if (status === "accepted" || status === "pending") {
        setFollowStatusLocal(user.id, "none");
        const r = await fetch(`${API_BASE}/api/users/${user.id}/follow`, { method: "DELETE", headers: authHeaders });
        if (!r.ok) throw new Error("unfollow failed");
        setFollowStatusLocal(user.id, "none");
      } else {
        setFollowStatusLocal(user.id, "pending");
        const r = await fetch(`${API_BASE}/api/users/${user.id}/follow`, { method: "POST", headers: authHeaders });
        if (!r.ok) throw new Error("follow failed");
        const d = await r.json().catch(() => ({}));
        const next = d?.status || (d?.isFollowing ? "accepted" : "pending");
        setFollowStatusLocal(user.id, next);
      }
    } catch {
      try {
        const d = await fetchJson(`${API_BASE}/api/is-following/${user.id}`);
        setFollowStatusLocal(user.id, d?.status || (d?.isFollowing ? "accepted" : "none"));
      } catch {}
    } finally {
      markBusy(user.id, false);
    }
  }

  /* ---------- UI ---------- */
  const bottomNavH = useBottomNavHeight();

  const containerStyle = {
    padding: `16px 16px calc(${bottomNavH + 24}px + env(safe-area-inset-bottom))`,
    paddingTop: "calc(16px + env(safe-area-inset-top))",
    WebkitOverflowScrolling: "touch",
    overscrollBehaviorY: "contain",
    boxSizing: "border-box",
    minHeight: "100dvh",
    WebkitTextSizeAdjust: "100%",
  };

  const defaultHeading = (() => {
    const label = origin?.label || "";
    const src = origin?.source || "";
  
    // If opened from a spot, keep the “home” context but remove emoji
    if (src === "spot-key" || src === "spot-name") {
      return label ? `Locals who call ${label} home` : `Locals who call this spot home`;
    }
  
    // Default (both surf + snow): always the same heading
    return "Locals Nearby";
  })();
  

  const heading = headingOverride || defaultHeading;

  // ✅ Speed UX: only show the big spinner when we have no list yet
  const showBigSpinner = loading && users.length === 0;

  return (
    <div style={containerStyle}>
      <h2 style={{ marginBottom: 12 }}>{heading}</h2>

      {/* Global username search */}
      <div style={{ marginBottom: 16 }}>
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder="Search anyone by username"
          style={{
            width: "100%",
            padding: "10px 12px",
            borderRadius: 999,
            border: "1px solid #d1d5db",
            fontSize: 16,
            lineHeight: "20px",
            outline: "none",
          }}
        />
        <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 6 }}>Type at least 2 letters to search globally.</div>
      </div>

      {showBigSpinner && (
        <div style={{ textAlign: "center", marginTop: 20 }}>
          <div className="spinner" />
          <p>🔍 Finding nearby…</p>
        </div>
      )}

      {errorMsg && !showBigSpinner && (
        <div style={{ textAlign: "center", marginBottom: 20, whiteSpace: "pre-line" }}>
          <p style={{ color: "red" }}>{errorMsg}</p>

          {/* If denied, iOS won't re-prompt — user must go to Settings */}
          {geoStatus === "denied" && !isSpotContextDiscover && mode === "local" && (
            <div style={{ marginTop: 10, display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={tryOpenAppSettings}
                style={{
                  padding: "8px 12px",
                  borderRadius: 10,
                  background: "#fff",
                  color: "#ef4444",
                  border: "1px solid #ef4444",
                  cursor: "pointer",
                  fontSize: 14,
                }}
              >
                Open Settings
              </button>
            </div>
          )}

          {mode === "local" && (
            <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
              <button
                type="button"
                onClick={() => {
                  // allow retry to re-run auto-locate
                  didAutoLocateRef.current = false;
                  setReloadKey((k) => k + 1);
                  requestLocationThenLoadNearby();
                }}
                style={{
                  padding: "8px 12px",
                  borderRadius: 10,
                  background: "#0077B6",
                  color: "white",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 14,
                }}
              >
                🔄 Retry
              </button>
            </div>
          )}
        </div>
      )}

      {!showBigSpinner && users.length === 0 && !errorMsg && (
        <div style={{ marginTop: 20, fontSize: 13, color: "#6b7280", textAlign: "center" }}>
          {isSpotContextDiscover
            ? "No locals found for this spot."
            : geoStatus === "requesting"
              ? "Requesting location…"
              : "Search by username, or open Discover from a spot to see locals for that location."}
        </div>
      )}

      {!showBigSpinner && users.length > 0 && (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {users.map((user) => {
              const disabled = busyIds.has(user.id) || user.isMock;
              const showPresence = canShowActivityOnDiscover(user);
              const isOnline = coerceBool(user.is_online ?? user.isOnline, false);
              const status = user.followStatus || "none";

              const label = status === "accepted" ? "Following" : status === "pending" ? "Requested" : "Follow";

              const homeLabel = isSki
                ? user.home_snow_spot ||
                  user.home_spot ||
                  user.home_surf_spot ||
                  user.local_spot_name ||
                  user.local_spot ||
                  "🏔️ Unknown spot"
                : user.home_surf_spot ||
                  user.home_spot ||
                  user.home_snow_spot ||
                  user.local_spot_name ||
                  user.local_spot ||
                  "🏝️ Unknown spot";

              const btnStyle =
                status === "accepted"
                  ? { background: "#e5f0ff", color: "#1d4ed8", border: "1px solid #1d4ed8" }
                  : status === "pending"
                    ? { background: "#f3f4f6", color: "#111827", border: "1px solid #d1d5db" }
                    : { background: "#1d4ed8", color: "#fff", border: "none" };

              return (
                <div
                  key={`user-${user.id}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    background: "#f9f9f9",
                    borderRadius: 12,
                    padding: 12,
                    boxShadow: "0 2px 6px rgba(0,0,0,0.1)",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <div
                    style={{ display: "flex", alignItems: "center", cursor: "pointer", minWidth: 0, flex: "1 1 auto" }}
                    onClick={() => navigate(`/profile?id=${user.id}`)}
                  >
                    <UserAvatar
                      src={user.profile_pic}
                      fallbackSrc={DEFAULT_AVATAR}
                      size={60}
                      alt={`${user.username || "User"} avatar`}
                      style={{ marginRight: 16 }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: "bold",
                          fontSize: 16,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          maxWidth: 240,
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{user.username || "Anonymous"}</span>

                        {showPresence && (
                          <span
                            title={isOnline ? "Online" : undefined}
                            style={{
                              display: "inline-block",
                              width: 8,
                              height: 8,
                              borderRadius: "50%",
                              background: isOnline ? "#10b981" : "#9ca3af",
                              flex: "0 0 auto",
                            }}
                            aria-hidden
                          />
                        )}
                      </div>

                      <div style={{ fontSize: 14, color: "#555" }}>
                        {homeLabel}
                        {typeof user.distance_km === "number" && ` · ${Math.round(user.distance_km)} km away`}
                      </div>

                      {!!user.bio && (
                        <div
                          style={{
                            fontSize: 13,
                            color: "#777",
                            marginTop: 4,
                            maxWidth: 260,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {user.bio}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleFollow(user)}
                    disabled={disabled}
                    style={{
                      ...btnStyle,
                      padding: "8px 12px",
                      borderRadius: 10,
                      cursor: disabled ? "not-allowed" : "pointer",
                      fontSize: 14,
                      minWidth: 110,
                      transition: "transform 0.05s ease",
                      flex: "0 0 auto",
                    }}
                  >
                    {busyIds.has(user.id) ? "…" : label}
                  </button>
                </div>
              );
            })}
          </div>

          <div style={{ height: bottomNavH ? bottomNavH + 24 : 80 }} />
        </>
      )}
    </div>
  );
}
