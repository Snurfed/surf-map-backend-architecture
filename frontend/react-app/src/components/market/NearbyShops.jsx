// src/components/market/NearbyShops.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import TopTabs from "./TopTabs";
import {
  API_BASE,
  toAbsoluteUrl,
  phoneLink,
  websiteHost,
  externalMapsUrl,
} from "./utils";

import useLocationOptIn from "../../hooks/useLocationOptIn";

/* ---------- helpers ---------- */
const kmDistance = (a, b) => {
  if (!a || !b) return null;
  const [lat1, lon1] = a, [lat2, lon2] = b;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2) ** 2;
  const s2 =
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(s1 + s2), Math.sqrt(1 - (s1 + s2)));
  return R * c;
};

const boundsFromCenter = ([lat, lng], rKm) => {
  const dLat = rKm / 111;
  const dLng = rKm / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  return { n: lat + dLat, s: lat - dLat, e: lng + dLng, w: lng - dLng };
};

const sameText = (a, b) =>
  String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

function withHttp(url) {
  if (!url) return "";
  return /^https?:\/\//i.test(url) ? url : `https://${String(url).trim()}`;
}

/** Read owner id from a shop record, tolerant of API shapes */
function ownerIdOf(s) {
  return (
    s?.owner_user_id ??
    s?.ownerId ??
    s?.owner_id ??
    s?.user_id ??
    s?.userId ??
    s?.creator_id ??
    s?.created_by_user_id ??
    s?.seller_user_id ??
    s?.sellerId ??
    s?.created_by ??
    s?.createdBy ??
    s?.posted_by ??
    s?.postedBy ??
    s?.owner?.id ??
    s?.user?.id ??
    s?.seller?.id ??
    null
  );
}

/** Minimal JWT userId decoder */
function getUserIdFromToken(rawToken) {
  try {
    if (!rawToken) return null;
    const t = rawToken.startsWith("Bearer ") ? rawToken.slice(7) : rawToken;
    const [, payload] = t.split(".");
    if (!payload) return null;
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "="));
    const obj = JSON.parse(json);
    const n = Number(obj?.userId ?? obj?.id);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/* ---------- rating stars ---------- */
function Stars({ value = 0, size = 14 }) {
  const v = Number.isFinite(value) ? value : 0;
  const full = Math.floor(v), half = v - full >= 0.5;
  return (
    <span aria-label={`${v.toFixed(1)} stars`} style={{ display: "inline-flex", gap: 2 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < full, showHalf = !filled && i === full && half;
        return (
          <span
            key={i}
            style={{
              fontSize: size,
              lineHeight: 1,
              color: filled || showHalf ? "#f59e0b" : "#d1d5db",
              userSelect: "none",
            }}
          >
            {showHalf ? "⯪" : "★"}
          </span>
        );
      })}
    </span>
  );
}

function StarInput({ value, onChange, size = 20 }) {
  const v = Number(value) || 0;
  return (
    <div style={{ display: "inline-flex", gap: 4 }}>
      {Array.from({ length: 5 }).map((_, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onChange(i + 1)}
          aria-label={`Rate ${i + 1}`}
          style={{
            border: "none",
            background: "transparent",
            cursor: "pointer",
            padding: 2,
            lineHeight: 1,
          }}
        >
          <span style={{ fontSize: size, color: i < v ? "#f59e0b" : "#d1d5db" }}>
            ★
          </span>
        </button>
      ))}
    </div>
  );
}

/* ---------- normalize shop ---------- */
function normalizeShop(raw, center) {
  const lat = Number(raw.lat ?? raw.latitude);
  const lng = Number(raw.lng ?? raw.longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  return {
    ...raw,
    lat: hasCoords ? lat : undefined,
    lng: hasCoords ? lng : undefined,
    logo_url: toAbsoluteUrl(
      raw.logo_url || raw.logoUrl || raw.image_url || raw.imageUrl || ""
    ),
    _dist:
      hasCoords && Array.isArray(center) ? kmDistance(center, [lat, lng]) : null,
    categories: Array.isArray(raw.categories)
      ? raw.categories
      : String(raw.categories || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
    owner_user_id: ownerIdOf(raw) ?? null,
  };
}

/* ---------- styles ---------- */
const ui = {
  page: {
    maxWidth: 1120,
    width: "100%",
    margin: "0 auto",
    padding:
      "calc(env(safe-area-inset-top, 0px) + 0px) 12px calc(env(safe-area-inset-bottom, 0px) + 88px)",
  },
  toolbarWrap: {
    position: "sticky",
    top: "calc(env(safe-area-inset-top, 0px) + 8px)",
    zIndex: 20,
    padding: "8px 0",
  },
  toolbar: {
    display: "grid",
    gridTemplateColumns: "max-content 1fr",
    gap: 8,
    alignItems: "center",
    background: "#fff",
    border: "1px solid #e5e7eb",
    borderRadius: 14,
    padding: 8,
    boxShadow: "0 4px 14px rgba(0,0,0,0.06)",
  },
  btn: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 12,
    padding: "10px 12px",
    fontWeight: 700,
    fontSize: 16,
    cursor: "pointer",
    lineHeight: 1.1,
  },
  select: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 12,
    padding: "10px 12px",
    appearance: "none",
    fontSize: 16,
  },
  searchBox: { position: "relative", width: "100%" },
  searchInput: {
    width: "100%",
    padding: "10px 36px 10px 34px",
    border: "1px solid #e5e7eb",
    borderRadius: 12,
    fontSize: 16,
  },
  searchIcon: { position: "absolute", left: 10, top: 9, pointerEvents: "none", opacity: 0.55 },
  clearX: {
    position: "absolute",
    right: 10,
    top: 6,
    border: "none",
    background: "transparent",
    fontSize: 20,
    lineHeight: 1,
    cursor: "pointer",
    opacity: 0.5,
  },
  info: { marginTop: 6, color: "#64748b", fontSize: 14 },
  infoNote: { marginTop: 4, color: "#0ea5e9", fontSize: 13 },
  error: {
    marginTop: 14,
    color: "#b91c1c",
    background: "#fef2f2",
    border: "1px solid #fee2e2",
    borderRadius: 12,
    padding: 12,
  },
  toast: {
    position: "fixed",
    bottom: "calc(env(safe-area-inset-bottom, 0px) + 18px)",
    left: "50%",
    transform: "translateX(-50%)",
    background: "#0ea5e9",
    color: "#fff",
    padding: "10px 14px",
    borderRadius: 12,
    boxShadow: "0 8px 22px rgba(0,0,0,0.15)",
    zIndex: 50,
  },
  grid: {
    marginTop: 12,
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
    gap: 12,
  },
  card: {
    background: "#fff",
    border: "1px solid #e5e7eb",
    borderRadius: 16,
    padding: 12,
    boxShadow: "0 6px 18px rgba(0,0,0,0.05)",
  },
  row: { display: "grid", gridTemplateColumns: "64px 1fr", gap: 10, alignItems: "center" },
  logo: {
    width: 64,
    height: 64,
    objectFit: "cover",
    borderRadius: 12,
    border: "1px solid #eee",
    imageOrientation: "from-image",
  },
  nameRow: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  name: {
    fontWeight: 800,
    fontSize: 16,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  pill: {
    padding: "3px 8px",
    fontSize: 11,
    borderRadius: 999,
    border: "1px solid #e5e7eb",
    background: "#fafafa",
    color: "#334155",
  },
  featured: { background: "#ecfeff", borderColor: "#a5f3fc", color: "#0369a1" },
  dist: { background: "#f1f5f9", borderColor: "#e2e8f0", color: "#475569" },
  sub: {
    color: "#475569",
    fontSize: 13,
    marginTop: 2,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  chips: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 },
  chip: {
    padding: "3px 8px",
    background: "#f8fafc",
    border: "1px solid #e2e8f0",
    borderRadius: 999,
    fontSize: 12,
    color: "#334155",
  },
  actions: { display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 },
  linkBtn: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 12,
    padding: "8px 10px",
    fontWeight: 700,
    textDecoration: "none",
    display: "inline-block",
    fontSize: 14,
    lineHeight: 1.1,
  },
  linkLike: {
    background: "transparent",
    border: "none",
    padding: 0,
    color: "#0ea5e9",
    textDecoration: "underline",
    cursor: "pointer",
    fontSize: 12,
  },
  reviewsWrap: {
    marginTop: 10,
    borderTop: "1px solid #e5e7eb",
    paddingTop: 10,
  },
  reviewItem: {
    display: "grid",
    gridTemplateColumns: "36px 1fr",
    gap: 10,
    padding: "8px 0",
    borderBottom: "1px solid #f1f5f9",
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: "50%",
    background: "#e2e8f0",
    color: "#334155",
    display: "grid",
    placeItems: "center",
    fontWeight: 800,
    overflow: "hidden",
  },
  input: {
    border: "1px solid #e5e7eb",
    borderRadius: 10,
    padding: "10px 12px",
    width: "100%",
  },
  textarea: {
    border: "1px solid #e5e7eb",
    borderRadius: 10,
    padding: "10px 12px",
    width: "100%",
    minHeight: 90,
    resize: "vertical",
  },
  ghostBtn: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 12,
    padding: "8px 10px",
    fontWeight: 700,
    fontSize: 14,
    cursor: "pointer",
  },
  primaryBtn: {
    border: "1px solid #0ea5e9",
    background: "#0ea5e9",
    color: "#fff",
    borderRadius: 12,
    padding: "8px 12px",
    fontWeight: 700,
    fontSize: 14,
    cursor: "pointer",
  },
};

/* tiny keyframes for skeleton */
if (
  typeof document !== "undefined" &&
  !document.querySelector("style[data-nearbyShopsPulse]")
) {
  const styleEl = document.createElement("style");
  styleEl.dataset.nearbyShopsPulse = "1";
  styleEl.textContent = `@keyframes pulse{0%{background-position:100% 50%}100%{background-position:0 50%}}`;
  document.head.appendChild(styleEl);
}

const DEFAULT_CENTER = [21.281, -157.837]; // Honolulu fallback
const sanitizeCenter = (c) => {
  if (!Array.isArray(c) || c.length !== 2) return null;
  const [lat, lng] = [Number(c[0]), Number(c[1])];
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return [lat, lng];
};

const initials = (name = "", username = "") => {
  const src = String(name || username || "").trim();
  if (!src) return "U";
  const parts = src.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "U";
};

export default function NearbyShops() {
  const navigate = useNavigate();
  const location = useLocation();
  const optIn = useLocationOptIn(); // ✅ hook called inside component

  const [center, setCenter] = useState(null);
  const [usingFallback, setUsingFallback] = useState(false);
  const [radius, setRadius] = useState(25);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [shops, setShops] = useState([]);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [currentUser, setCurrentUser] = useState(null);
  const [ratings, setRatings] = useState({});
  const fetchingRatings = useRef(new Set());

  /* reviews state */
  const [reviewsById, setReviewsById] = useState({});
  const [expanded, setExpanded] = useState(new Set());
  const [draftRating, setDraftRating] = useState({});
  const [draftComment, setDraftComment] = useState({});
  const [posting, setPosting] = useState({});
  const [loadingReviews, setLoadingReviews] = useState({}); // id -> bool

  /* user (for edit gating) */
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) setCurrentUser(await r.json());
      } catch {}
    })();
  }, []);

  /* center bootstrap */
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const pLat = Number(params.get("lat"));
    const pLng = Number(params.get("lng"));
    const fromUrl = sanitizeCenter([pLat, pLng]);

    let fromSession = null;
    try {
      const raw = sessionStorage.getItem("shops:center");
      if (raw) fromSession = sanitizeCenter(JSON.parse(raw));
      if (!fromSession && raw) sessionStorage.removeItem("shops:center");
    } catch {}

    const initial = fromUrl || fromSession || DEFAULT_CENTER;
    setCenter(initial);
    setUsingFallback(!fromUrl && !fromSession);
    try {
      sessionStorage.setItem("shops:center", JSON.stringify(initial));
    } catch {}

    if (optIn && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c =
            sanitizeCenter([pos.coords.latitude, pos.coords.longitude]) ||
            DEFAULT_CENTER;
          setCenter(c);
          setUsingFallback(false);
          try {
            sessionStorage.setItem("shops:center", JSON.stringify(c));
          } catch {}
          window.currentUserLocation = { lat: c[0], lng: c[1] };
        },
        () => {},
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
      );
    } else {
      // If opt-in is off, clear any in-memory last-known location
      try { window.currentUserLocation = null; } catch {}
    }
  }, [location.search, optIn]);

  /* fetch shops */
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const c = sanitizeCenter(center);
      if (!c) return;
      setLoading(true);
      setError("");

      try {
        const params = new URLSearchParams();
        params.set("r", String(radius));
        params.set("lat", String(c[0]));
        params.set("lng", String(c[1]));
        const { n, s, e, w } = boundsFromCenter(c, radius);
        params.set("n", String(n));
        params.set("s", String(s));
        params.set("e", String(e));
        params.set("w", String(w));

        const url = `${API_BASE}/api/shops?${params.toString()}`;
        const r = await fetch(url, { headers: { Accept: "application/json" } });
        if (!r.ok)
          throw new Error((await r.text().catch(() => "")) || `HTTP ${r.status}`);

        const json = await r.json().catch(() => []);
        const data = Array.isArray(json)
          ? json
          : Array.isArray(json?.rows)
          ? json.rows
          : Array.isArray(json?.shops)
          ? json.shops
          : [];
        const withDist = data.map((raw) => normalizeShop(raw, c));

        const q = search.trim().toLowerCase();
        const filtered = q
          ? withDist.filter((s) => {
              const hay = [
                s.name,
                s.nearest_spot,
                s.address,
                s.hours,
                s.description,
                ...(s.categories || []),
              ]
                .join(" ")
                .toLowerCase();
              return hay.includes(q);
            })
          : withDist;

        filtered.sort((a, b) => {
          if (a.is_featured && !b.is_featured) return -1;
          if (!a.is_featured && b.is_featured) return 1;
          if (a._dist == null && b._dist == null) return 0;
          if (a._dist == null) return 1;
          if (b._dist == null) return -1;
          return a._dist - b._dist;
        });

        if (!alive) return;
        setShops(filtered);
      } catch (e) {
        if (!alive) return;
        setError(e.message || "Failed to load shops.");
        setShops([]);
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, [center, radius, search]);

  /* lazy rating summary (avg/count) */
  useEffect(() => {
    if (!shops.length) return;
    const toFetch = shops
      .map((s) => s.id)
      .filter((id) => ratings[id] == null && !fetchingRatings.current.has(id));
    if (!toFetch.length) return;

    const fetchOne = async (id) => {
      try {
        fetchingRatings.current.add(id);
        const r = await fetch(`${API_BASE}/api/shops/${id}/reviews?limit=1`);
        if (!r.ok) return;
        const j = await r.json().catch(() => null);
        if (!j) return;
        setRatings((m) => ({
          ...m,
          [id]: { avg: Number(j.avg || 0), count: Number(j.count || 0) },
        }));
      } catch {
      } finally {
        fetchingRatings.current.delete(id);
      }
    };

    const MAX_PAR = 6;
    (async () => {
      const queue = [...toFetch];
      const workers = Array.from(
        { length: Math.min(MAX_PAR, queue.length) },
        async () => {
          while (queue.length) {
            const id = queue.shift();
            await fetchOne(id);
          }
        }
      );
      await Promise.all(workers);
    })();
  }, [shops, ratings]);

  const resultText = useMemo(
    () => `${shops.length} shop${shops.length === 1 ? "" : "s"}`,
    [shops.length]
  );

  /* ---------- Messaging ---------- */
  const goMessage = (shop) => {
    const token = localStorage.getItem("token");
    const me = getUserIdFromToken(token) ?? Number(currentUser?.id ?? NaN);
    const owner = Number(ownerIdOf(shop));

    if (!token) {
      const back = `/chat/shop/${encodeURIComponent(String(shop.id))}`;
      return navigate("/login", { state: { from: back } });
    }

    if (Number.isFinite(owner) && Number.isFinite(me) && owner === me) {
      alert("This is your shop. You can’t message yourself.");
      return;
    }

    let dest;
    let state = { prefill: `Hi ${shop.name}, I found you on Snurfed.` };

    if (Number.isFinite(owner) && owner > 0) {
      dest = `/chat/user/${owner}?shopId=${encodeURIComponent(String(shop.id))}`;
      state = { ...state, toUserId: owner };
    } else {
      dest = `/chat/shop/${encodeURIComponent(String(shop.id))}`;
    }

    navigate(dest, { state });
  };

  /* ---------- Reviews ---------- */
  const fetchReviews = async (shopId) => {
    setLoadingReviews((m) => ({ ...m, [shopId]: true }));
    try {
      const r = await fetch(`${API_BASE}/api/shops/${shopId}/reviews?limit=100`);
      if (!r.ok) throw new Error("Failed to load reviews");
      const j = await r.json().catch(() => ({}));
      const items = Array.isArray(j.reviews) ? j.reviews : [];
      const normalized = {
        loaded: true,
        items: items.map((row, i) => ({
          id: row.id ?? `${i}`,
          rating: Number(row.rating ?? row.stars ?? 0),
          comment: row.comment ?? "",
          user: row.user || {
            id: row.user_id,
            username: row.username,
            name: row.name,
            avatar: row.avatar || row.author_avatar,
          },
          created_at: row.created_at || row.ts || row.date,
        })),
        avg: Number(j.avg || 0),
        count: Number(j.count || items.length),
      };
      setReviewsById((m) => ({ ...m, [shopId]: normalized }));
      // also push avg/count into the card summary cache
      setRatings((m) => ({ ...m, [shopId]: { avg: normalized.avg, count: normalized.count } }));
    } finally {
      setLoadingReviews((m) => ({ ...m, [shopId]: false }));
    }
  };

  const toggleReviews = async (shop) => {
    const next = new Set(expanded);
    if (next.has(shop.id)) {
      next.delete(shop.id);
      setExpanded(next);
      return;
    }
    next.add(shop.id);
    setExpanded(next);
    if (!reviewsById[shop.id]?.loaded && !loadingReviews[shop.id]) {
      await fetchReviews(shop.id);
    }
  };

  const submitReview = async (shop) => {
    const token = localStorage.getItem("token");
    if (!token) {
      navigate("/login", { state: { from: location.pathname } });
      return;
    }
    const rating = Number(draftRating[shop.id] || 0);
    const comment = (draftComment[shop.id] || "").trim();
    if (!rating) {
      setToast("Please select a star rating");
      setTimeout(() => setToast(""), 1600);
      return;
    }
    if (comment.length > 2000) {
      setToast("Comment is too long");
      setTimeout(() => setToast(""), 1600);
      return;
    }

    setPosting((m) => ({ ...m, [shop.id]: true }));
    try {
      const res = await fetch(`${API_BASE}/api/shops/${shop.id}/rate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ rating, comment }),
      });
      if (!res.ok)
        throw new Error(await res.text().catch(() => `HTTP ${res.status}`));

      // Refresh reviews
      await fetchReviews(shop.id);

      setDraftRating((m) => ({ ...m, [shop.id]: 0 }));
      setDraftComment((m) => ({ ...m, [shop.id]: "" }));
      setToast("Review posted ✅");
      setTimeout(() => setToast(""), 1800);
    } catch (e) {
      setToast(`Couldn't post review: ${e.message || "Error"}`);
      setTimeout(() => setToast(""), 2200);
    } finally {
      setPosting((m) => ({ ...m, [shop.id]: false }));
    }
  };

  const openExternal = (e, url) => {
    if (e) {
      e.stopPropagation();
    }
    const u = withHttp(url);
    try {
      window.open(u, "_blank", "noopener,noreferrer");
    } catch {
      window.location.assign(u);
    }
  };

  /* update helpers for save/delete */
  const applySaved = (updated) => {
    setShops((curr) =>
      curr.map((x) =>
        x.id === updated.id ? normalizeShop({ ...x, ...updated }, center) : x
      )
    );
    setToast("Shop updated ✅");
    setTimeout(() => setToast(""), 2000);
  };

  const applyDeleted = (deletedId) => {
    setShops((curr) => curr.filter((x) => x.id !== deletedId));
    setToast("Shop deleted ✅");
    setTimeout(() => setToast(""), 2000);
  };

  return (
    <>
      <TopTabs />

      <div style={ui.page}>
        <div style={ui.toolbarWrap}>
          <div style={ui.toolbar} aria-label="Shop filters">
            <select
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              style={ui.select}
              aria-label="Search radius"
            >
              {[5, 10, 25, 50, 100].map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>

            <div style={ui.searchBox}>
              <span style={ui.searchIcon}>🔎</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, spot, category…"
                style={ui.searchInput}
                aria-label="Search shops"
                inputMode="search"
                autoCapitalize="none"
                autoCorrect="off"
              />
              {search && (
                <button
                  aria-label="Clear search"
                  style={ui.clearX}
                  onClick={() => setSearch("")}
                >
                  &times;
                </button>
              )}
            </div>
          </div>
        </div>

        <div style={ui.info}>{resultText}</div>
        {usingFallback && (
          <div style={ui.infoNote}>
            Showing a default area. Your exact location will load automatically
            if permission is granted.
          </div>
        )}
        {error && <div style={ui.error}>❌ {error}</div>}

        <div style={ui.grid}>
          {loading
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} style={{ ...ui.card, height: 130 }}>
                  <div
                    className="skel"
                    style={{
                      width: "100%",
                      height: "100%",
                      borderRadius: 16,
                      background:
                        "linear-gradient(90deg, #f4f4f5 25%, #e5e7eb 37%, #f4f4f5 63%)",
                      backgroundSize: "400% 100%",
                      animation: "pulse 1.2s ease-in-out infinite",
                    }}
                  />
                </div>
              ))
            : shops.length === 0
            ? (
              <div style={{ ...ui.card, gridColumn: "1 / -1" }}>
                <div style={{ marginBottom: 10 }}>
                  No shops found for this area. Try a wider radius or search
                  another term.
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    style={ui.linkBtn}
                    onClick={() => setRadius((r) => Math.min(100, r * 2))}
                  >
                    Widen radius
                  </button>
                </div>
              </div>
            )
            : shops.map((s) => {
                const owner = Number(ownerIdOf(s));
                const me = Number(currentUser?.id ?? NaN);
                const canEdit = Number.isFinite(owner) ? owner === me : !!currentUser; // ownerless => claimable
                const showMessage = !Number.isFinite(owner) || owner !== me;

                const cached = ratings[s.id] || {};
                const avg = Number.isFinite(Number(s.avg_rating))
                  ? Number(s.avg_rating)
                  : Number.isFinite(Number(cached.avg))
                  ? Number(cached.avg)
                  : 0;
                const count = Number.isFinite(Number(s.rating_count))
                  ? Number(s.rating_count)
                  : Number.isFinite(Number(cached.count))
                  ? Number(cached.count)
                  : 0;

                const showNearest =
                  s.nearest_spot && !sameText(s.nearest_spot, s.address);

                const isOpen = expanded.has(s.id);
                const rState = reviewsById[s.id];

                return (
                  <article
                    key={s.id}
                    style={{
                      ...ui.card,
                      borderColor: s.is_featured ? "#a5f3fc" : "#e5e7eb",
                    }}
                  >
                    <div style={ui.row}>
                      <img
                        src={
                          s.logo_url ||
                          "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"
                        }
                        alt={`${s.name} logo`}
                        width={64}
                        height={64}
                        loading="lazy"
                        style={ui.logo}
                      />
                      <header style={{ minWidth: 0 }}>
                        <div style={ui.nameRow}>
                          <div style={ui.name} title={s.name}>
                            {s.name}
                          </div>

                          {/* Rating summary — clickable to open reviews */}
                          <button
                            style={{
                              ...ui.linkLike,
                              fontSize: 13,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                            }}
                            onClick={() => toggleReviews(s)}
                            title="View reviews"
                          >
                            <Stars value={avg} />
                            <span style={{ fontSize: 12, color: "#64748b" }}>
                              {avg.toFixed(1)}
                            </span>
                            <span style={{ fontSize: 12, color: "#64748b" }}>
                              • {count} review{count === 1 ? "" : "s"}
                            </span>
                          </button>

                          {s.is_featured && (
                            <span style={{ ...ui.pill, ...ui.featured }}>
                              Featured
                            </span>
                          )}
                          {typeof s._dist === "number" && (
                            <span style={{ ...ui.pill, ...ui.dist }}>
                              {s._dist.toFixed(1)} km
                            </span>
                          )}
                        </div>

                        {showNearest && (
                          <div style={ui.sub}>{s.nearest_spot}</div>
                        )}

                        {s.address && (
                          <div
                            style={{
                              ...ui.sub,
                              color: "#334155",
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <a
                              href={externalMapsUrl({
                                lat: s.lat,
                                lng: s.lng,
                                address: s.address,
                                name: s.name,
                              })}
                              target="_blank"
                              rel="noopener"
                              style={{
                                textDecoration: "underline",
                                color: "#0f172a",
                              }}
                              onClick={(e) =>
                                openExternal(
                                  e,
                                  externalMapsUrl({
                                    lat: s.lat,
                                    lng: s.lng,
                                    address: s.address,
                                    name: s.name,
                                  })
                                )
                              }
                              onAuxClick={(e) =>
                                openExternal(
                                  e,
                                  externalMapsUrl({
                                    lat: s.lat,
                                    lng: s.lng,
                                    address: s.address,
                                    name: s.name,
                                  })
                                )
                              }
                              title="Get directions"
                            >
                              {s.address}
                            </a>
                          </div>
                        )}
                      </header>
                    </div>

                    {s.categories?.length > 0 && (
                      <div style={ui.chips}>
                        {s.categories.map((c) => (
                          <span key={c} style={ui.chip}>
                            {c}
                          </span>
                        ))}
                      </div>
                    )}

                    <div
                      style={ui.actions}
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {s.website_url && (
                        <a
                          href={withHttp(s.website_url)}
                          target="_blank"
                          rel="external noopener nofollow"
                          data-external="true"
                          style={ui.linkBtn}
                          title={withHttp(s.website_url)}
                          onClick={(e) => openExternal(e, s.website_url)}
                          onAuxClick={(e) => openExternal(e, s.website_url)}
                        >
                          Visit {websiteHost(s.website_url)} ↗
                        </a>
                      )}

                      {s.phone && (
                        <a href={phoneLink(s.phone)} style={ui.linkBtn}>
                          Call
                        </a>
                      )}

                      <button
                        style={ui.linkBtn}
                        onClick={() => toggleReviews(s)}
                        title="Open reviews"
                      >
                        Reviews
                      </button>

                      {showMessage && (
                        <button
                          style={ui.linkBtn}
                          onClick={() => goMessage(s)}
                          title="Message in app"
                        >
                          Message shop
                        </button>
                      )}

                      {canEdit && (
                        <EditShopButton
                          shop={s}
                          onSaved={applySaved}
                          onDeleted={applyDeleted}
                        />
                      )}
                    </div>

                    {/* ---------- Reviews panel ---------- */}
                    {isOpen && (
                      <section
                        style={ui.reviewsWrap}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {loadingReviews[s.id] && (
                          <div style={{ fontSize: 13, color: "#64748b" }}>
                            Loading reviews…
                          </div>
                        )}

                        {!loadingReviews[s.id] && (
                          <>
                            {/* Write a review */}
                            <div
                              style={{
                                display: "grid",
                                gap: 8,
                                alignItems: "start",
                                marginBottom: 12,
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 10,
                                  flexWrap: "wrap",
                                }}
                              >
                                <strong>Rate this shop:</strong>
                                <StarInput
                                  value={draftRating[s.id] || 0}
                                  onChange={(v) =>
                                    setDraftRating((m) => ({
                                      ...m,
                                      [s.id]: v,
                                    }))
                                  }
                                />
                              </div>

                              <textarea
                                style={ui.textarea}
                                placeholder="Share details about your experience (optional)"
                                value={draftComment[s.id] || ""}
                                onChange={(e) =>
                                  setDraftComment((m) => ({
                                    ...m,
                                    [s.id]: e.target.value,
                                  }))
                                }
                              />

                              <div
                                style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
                              >
                                <button
                                  style={ui.primaryBtn}
                                  onClick={() => submitReview(s)}
                                  disabled={!!posting[s.id]}
                                >
                                  {posting[s.id] ? "Posting…" : "Post review"}
                                </button>
                                <button
                                  style={ui.ghostBtn}
                                  onClick={() => {
                                    setDraftRating((m) => ({ ...m, [s.id]: 0 }));
                                    setDraftComment((m) => ({ ...m, [s.id]: "" }));
                                  }}
                                  disabled={!!posting[s.id]}
                                >
                                  Clear
                                </button>
                              </div>
                            </div>

                            {/* Existing reviews */}
                            <div>
                              {(rState?.items?.length || 0) === 0 ? (
                                <div
                                  style={{ fontSize: 13, color: "#64748b", padding: "6px 0" }}
                                >
                                  No reviews yet. Be the first!
                                </div>
                              ) : (
                                rState.items.map((rev) => (
                                  <div key={rev.id} style={ui.reviewItem}>
                                    <div style={ui.avatar}>
                                      {rev.user?.avatar ? (
                                        // eslint-disable-next-line jsx-a11y/alt-text
                                        <img
                                          src={toAbsoluteUrl(rev.user.avatar)}
                                          style={{
                                            width: "100%",
                                            height: "100%",
                                            objectFit: "cover",
                                            borderRadius: "50%",
                                          }}
                                        />
                                      ) : (
                                        <span title={rev.user?.username || rev.user?.name}>
                                          {initials(rev.user?.name, rev.user?.username)}
                                        </span>
                                      )}
                                    </div>
                                    <div>
                                      <div
                                        style={{
                                          display: "flex",
                                          alignItems: "center",
                                          gap: 8,
                                          flexWrap: "wrap",
                                        }}
                                      >
                                        <Stars value={rev.rating} />
                                        <span
                                          style={{
                                            fontSize: 12,
                                            color: "#64748b",
                                          }}
                                        >
                                          {rev.user?.username ||
                                            rev.user?.name ||
                                            "User"}
                                        </span>
                                        {rev.created_at && (
                                          <span
                                            style={{
                                              fontSize: 12,
                                              color: "#94a3b8",
                                            }}
                                          >
                                            {new Date(rev.created_at).toLocaleDateString()}
                                          </span>
                                        )}
                                      </div>
                                      {rev.comment && (
                                        <div style={{ marginTop: 4, fontSize: 14 }}>
                                          {rev.comment}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </>
                        )}
                      </section>
                    )}
                  </article>
                );
              })}
        </div>

        {toast && <div style={ui.toast}>{toast}</div>}
      </div>
    </>
  );
}

/* -------- Claim & Edit inline modal trigger -------- */
function EditShopButton({ shop, onSaved, onDeleted }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        style={{ ...ui.linkBtn, borderColor: "#c7d2fe", background: "#eef2ff" }}
        onClick={() => setOpen(true)}
        title={shop.owner_user_id ? "Edit this shop" : "Claim and edit this shop"}
      >
        ✏️ {shop.owner_user_id ? "Edit" : "Claim & Edit"}
      </button>
      {open && (
        <EditShopModal
          shop={shop}
          onClose={() => setOpen(false)}
          onSaved={(u) => {
            setOpen(false);
            onSaved?.(u);
          }}
          onDeleted={(id) => {
            setOpen(false);
            onDeleted?.(id);
          }}
        />
      )}
    </>
  );
}

/* -------- Minimal edit modal (with Delete) -------- */
function EditShopModal({ shop, onClose, onSaved, onDeleted }) {
  const [form, setForm] = useState(() => ({
    name: shop.name || "",
    address: shop.address || "",
    nearest_spot: shop.nearest_spot || "",
    phone: shop.phone || "",
    website_url: shop.website_url || "",
    categories: Array.isArray(shop.categories)
      ? shop.categories.join(", ")
      : shop.categories || "",
    description: shop.description || "",
  }));
  const [logoFile, setLogoFile] = useState(null);
  const [preview, setPreview] = useState(shop.logo_url || "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!logoFile) return;
    const url = URL.createObjectURL(logoFile);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  const onChange = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const claimIfNeeded = async (token) => {
    if (shop.owner_user_id) return;
    const r = await fetch(`${API_BASE}/api/shops/${shop.id}/claim`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) {
      const msg = await r.text().catch(() => "");
      throw new Error(msg || "Unable to claim this shop.");
    }
  };

  const saveEdit = async () => {
    setSaving(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      if (!token) throw new Error("Please log in to edit your shop.");

      await claimIfNeeded(token);

      const fd = new FormData();
      for (const [k, v] of Object.entries(form)) fd.append(k, v);
      if (logoFile) fd.append("logo", logoFile);

      const resp = await fetch(`${API_BASE}/api/shops/${shop.id}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (!resp.ok) {
        const msg = await resp.text().catch(() => "");
        throw new Error(msg || `Failed to update (HTTP ${resp.status}).`);
      }

      const payload = await resp.json().catch(() => ({}));
      const updated = payload.shop || payload;
      updated.logo_url = toAbsoluteUrl(updated.logo_url || preview || shop.logo_url);
      updated.categories = Array.isArray(updated.categories)
        ? updated.categories
        : String(updated.categories || form.categories || "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
      updated.owner_user_id = ownerIdOf(updated) ?? shop.owner_user_id ?? null;

      onSaved?.(updated);
    } catch (e) {
      setError(e.message || "Update failed.");
    } finally {
      setSaving(false);
    }
  };

  const deleteShop = async () => {
    if (!shop?.id) return;
    const sure = window.confirm(
      `Delete "${shop.name}"? It will be removed from Nearby (soft delete).`
    );
    if (!sure) return;

    setDeleting(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      if (!token) throw new Error("Please log in to delete your shop.");

      const r = await fetch(`${API_BASE}/api/shops/${shop.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        throw new Error(data?.error || "Delete failed");
      }
      onDeleted?.(shop.id);
    } catch (e) {
      setError(e.message || "Delete failed.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.38)",
        zIndex: 60,
        display: "grid",
        placeItems: "center",
        padding: 14,
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        style={{
          width: "100%",
          maxWidth: 720,
          background: "#fff",
          borderRadius: 18,
          border: "1px solid #e5e7eb",
          boxShadow: "0 24px 64px rgba(0,0,0,.25)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            borderBottom: "1px solid #e5e7eb",
            background: "#f8fafc",
          }}
        >
          <strong>{shop.owner_user_id ? "Edit shop" : "Claim & Edit"}</strong>
          <button onClick={onClose} style={{ ...ui.btn, padding: "6px 10px" }}>
            ✕
          </button>
        </div>

        <div style={{ padding: 16, maxHeight: "70vh", overflow: "auto" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "110px 1fr",
              gap: 12,
              alignItems: "start",
              marginBottom: 12,
            }}
          >
            <img
              src={
                preview ||
                "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"
              }
              alt="Logo preview"
              style={{
                width: 110,
                height: 110,
                objectFit: "cover",
                borderRadius: 12,
                border: "1px solid #e5e7eb",
              }}
            />
            <div>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
              />
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 6 }}>
                Square works best (e.g., 512×512).
              </div>
            </div>
          </div>

          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <span>Name</span>
            <input style={ui.input} value={form.name} onChange={onChange("name")} />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <span>Address</span>
            <input
              style={ui.input}
              value={form.address}
              onChange={onChange("address")}
              placeholder="123 Main St, City, ST"
            />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <span>Nearest spot</span>
            <input
              style={ui.input}
              value={form.nearest_spot}
              onChange={onChange("nearest_spot")}
              placeholder="Optional"
            />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <span>Website</span>
            <input
              style={ui.input}
              value={form.website_url}
              onChange={onChange("website_url")}
              placeholder="https://…"
            />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <span>Phone</span>
            <input
              style={ui.input}
              value={form.phone}
              onChange={onChange("phone")}
              placeholder="(555) 555-5555"
            />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "start",
              marginBottom: 12,
            }}
          >
            <span>Categories</span>
            <input
              style={ui.input}
              value={form.categories}
              onChange={onChange("categories")}
              placeholder="Lessons, Rentals, Repairs"
            />
          </label>
          <label
            style={{
              display: "grid",
              gridTemplateColumns: "120px 1fr",
              gap: 10,
              alignItems: "start",
              marginBottom: 12,
            }}
          >
            <span>Description</span>
            <textarea
              style={ui.textarea}
              value={form.description}
              onChange={onChange("description")}
            />
          </label>

          {error && (
            <div
              style={{
                marginTop: 8,
                color: "#991b1b",
                background: "#fee2e2",
                border: "1px solid #fecaca",
                borderRadius: 12,
                padding: 10,
              }}
            >
              ❌ {error}
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            justifyContent: "space-between",
            alignItems: "center",
            padding: 14,
            borderTop: "1px solid #e5e7eb",
            background: "#fbfbfb",
          }}
        >
          <button onClick={onClose} style={ui.btn} disabled={saving || deleting}>
            Cancel
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={deleteShop}
              style={{
                ...ui.btn,
                background: "#b91c1c",
                color: "#fff",
                borderColor: "#b91c1c",
              }}
              disabled={saving || deleting}
              title="Remove this shop from Nearby (soft delete)"
            >
              {deleting ? "Deleting…" : "Delete shop"}
            </button>
            <button
              onClick={saveEdit}
              style={{
                ...ui.btn,
                background: "#0ea5e9",
                color: "#fff",
                borderColor: "#0ea5e9",
              }}
              disabled={saving || deleting}
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

