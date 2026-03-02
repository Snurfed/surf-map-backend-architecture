// src/components/market/utils.js

/* ───────────────────────── base ───────────────────────── */
export const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

const DEBUG = true;
const log = (...a) => { if (DEBUG) console.debug("[market]", ...a); };

export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

export function toAbsoluteUrl(path) {
  if (!path) return "";
  if (/^(blob:|data:|https?:)/i.test(path)) return path;
  return `${API_BASE}/${String(path).replace(/^\/+/, "")}`.replace(/([^:]\/)\/+/g, "$1");
}

export const fmtUSD = (v) => {
  const num = Number(String(v).replace(/[^\d.]/g, ""));
  if (!Number.isFinite(num)) return "";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(num);
};

export const displayPrice = (p) => (p || p === 0 ? fmtUSD(p) : "—");

export const timeAgo = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  const ms = Date.now() - d.getTime();
  if (!isFinite(ms)) return "";
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr`;
  const days = Math.floor(hrs / 24);
  return `${days} d`;
};

export function phoneLink(p) {
  if (!p) return "";
  return `tel:${String(p).replace(/[^\d+]/g, "")}`;
}

export function websiteHost(u) {
  try {
    const { host } = new URL(u);
    return host.replace(/^www\./, "");
  } catch {
    return u?.slice?.(0, 40) || "website";
  }
}

/** Classic Google Maps search link (coords + optional label) */
export function mapsLink(lat, lng, label) {
  const q = encodeURIComponent(`${lat},${lng}${label ? ` (${label})` : ""}`);
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

/**
 * Build an external maps URL for directions/open.
 * Prefers exact lat/lng; falls back to the typed address.
 * Works great for “open in maps” buttons/links.
 */
export function externalMapsUrl({ lat, lng, address, name }) {
  const hasLat = Number.isFinite(Number(lat));
  const hasLng = Number.isFinite(Number(lng));
  if (hasLat && hasLng) {
    return mapsLink(Number(lat), Number(lng), name);
  }
  if (address) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  }
  // Last resort
  return "https://maps.google.com";
}

/* ───────────────── listing normalization ──────────────── */
function getServerId(x) {
  const raw = x?.id ?? x?.listing_id ?? (typeof x?._id === "number" ? x._id : null);
  return typeof raw === "number" ? raw : null;
}
function makeKey(x) {
  return (
    x?._key ||
    (x?.id != null ? `id-${x.id}` : x?.listing_id != null ? `lid-${x.listing_id}` : null) ||
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
}
export function normalizeListing(x) {
  let images = x?.images;
  if (typeof images === "string") {
    try {
      const parsed = JSON.parse(images);
      images = Array.isArray(parsed) ? parsed : [images];
    } catch {
      images = [images];
    }
  }
  if (!Array.isArray(images)) images = [];
  images = images.map(toAbsoluteUrl);
  return {
    ...x,
    id: getServerId(x),
    owner_user_id: x?.owner_user_id ?? x?.user_id ?? x?.seller_user_id ?? null,
    _key: makeKey(x),
    images,
  };
}

/* ───────────────── http helpers ───────────────── */
const headersJSON = (token) => ({
  Accept: "application/json",
  "Content-Type": "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});
const headersGET = (token) => ({
  Accept: "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function safeJson(res) {
  const text = await res.text().catch(() => "");
  try {
    return JSON.parse(text);
  } catch {
    return text || {};
  }
}

/* ───────────────── ratings api ───────────────── */
export async function postRating({ target, id, rating, comment, token }) {
  const base = target === "shop" ? `/api/shops/${id}` : `/api/market/listings/${id}`;
  const url = `${API_BASE}${base}/rate`;
  log("POST", url, { rating, hasComment: !!comment });

  const res = await fetch(url, {
    method: "POST",
    headers: headersJSON(token),
    body: JSON.stringify({ rating, comment }),
  });

  if (!res.ok) {
    const msg = (await res.text().catch(() => "")) || `HTTP ${res.status}`;
    throw new Error(msg || "Rating failed");
  }
  const payload = await safeJson(res);
  log("→", res.status, payload);
  return payload;
}

function normalizeReviewRow(row) {
  const user = row.user || {
    id: row.user_id ?? row.author_id ?? null,
    username: row.user_name ?? row.username ?? row.author ?? null,
    display_name: row.display_name ?? row.name ?? row.user_full_name ?? null,
    avatar_url: row.user_avatar_url ?? row.avatar_url ?? row.photo_url ?? row.profile_pic_url ?? null,
  };
  return {
    id: row.id ?? row.review_id ?? row.rating_id ?? `${user.id || "u"}-${row.created_at || Date.now()}`,
    rating: Number(row.rating ?? row.stars ?? row.score ?? row.value ?? 0),
    comment: row.comment ?? row.text ?? row.body ?? "",
    created_at: row.created_at ?? row.createdAt ?? row.updated_at ?? row.ts ?? null,
    user: {
      id: user.id ?? null,
      username: user.username ?? null,
      display_name: user.display_name || user.username || "User",
      avatar_url: toAbsoluteUrl(user.avatar_url),
    },
  };
}

export async function fetchListingReviews(listingId, token, limit = 100) {
  const listUrl = `${API_BASE}/api/market/listings/${listingId}/reviews?limit=${encodeURIComponent(limit)}`;
  let res = await fetch(listUrl, { headers: headersGET(token) });

  if (res.status === 404) {
    const fallback = `${API_BASE}/api/market/listings/${listingId}/ratings?limit=${encodeURIComponent(limit)}`;
    res = await fetch(fallback, { headers: headersGET(token) });
  }

  if (!res.ok) return [];

  const payload = await safeJson(res);
  const arr =
    (payload && (payload.reviews || payload.items || payload.data)) ||
    (Array.isArray(payload) ? payload : []);

  return (arr || []).map(normalizeReviewRow);
}

export async function fetchListingRatingSummary(listingId, token) {
  const url = `${API_BASE}/api/market/listings/${listingId}/ratings`;
  const res = await fetch(url, { headers: headersGET(token) });

  if (!res.ok) return { avg: null, count: 0 };

  const payload = await safeJson(res);

  if (Array.isArray(payload)) {
    const ratings = payload
      .map((r) => Number(r.rating ?? r.stars ?? r.score ?? r.value ?? 0))
      .filter((n) => Number.isFinite(n));
    const count = ratings.length;
    const avg = count ? ratings.reduce((a, b) => a + b, 0) / count : null;
    return { avg, count };
  }

  const a = payload || {};
  const avg =
    typeof a.avg === "number"
      ? a.avg
      : typeof a.average === "number"
      ? a.average
      : typeof a.avg_rating === "number"
      ? a.avg_rating
      : null;
  const count =
    typeof a.count === "number"
      ? a.count
      : typeof a.total === "number"
      ? a.total
      : Number(a.rating_count || 0);

  return { avg, count };
}
