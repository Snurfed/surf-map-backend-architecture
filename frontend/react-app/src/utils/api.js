// api.js
import { API_BASE as API_BASE_FROM_FILE } from "./apiBase";

/* ───────────────────────── url & fetch helpers ───────────────────────── */

/**
 * IMPORTANT:
 * - Set this to your real production backend.
 * - This is used only if the build is production and env injection is missing.
 */
const PROD_DEFAULT_API = "https://snurfed-backend.onrender.com"; // <-- change if needed

const isProd = process.env.NODE_ENV === "production";

function normalizeBase(u) {
  return String(u || "").trim().replace(/\/+$/, "");
}

function getApiBase() {
  // Prefer runtime-injected env for production builds (Netlify/CI/build-time injection)
  const envBase =
    process.env.REACT_APP_API_BASE ||
    process.env.REACT_APP_API_URL ||
    process.env.REACT_APP_API_ORIGIN ||
    "";

  // Next preference: whatever your ./apiBase exports
  let base = normalizeBase(envBase) || normalizeBase(API_BASE_FROM_FILE);

  // Dev convenience fallback
  if (!base && !isProd) base = "http://localhost:3001";

  // Prod safety fallback (avoid broken reviewer build)
  if (!base && isProd) {
    base = normalizeBase(PROD_DEFAULT_API);
    // eslint-disable-next-line no-console
    console.warn(
      "⚠️ REACT_APP_API_BASE was missing in production build; using PROD_DEFAULT_API:",
      base
    );
  }

  // Final guard: never allow localhost in prod
  if (isProd && /^(http:\/\/)?(localhost|127\.0\.0\.1)/i.test(base)) {
    // eslint-disable-next-line no-console
    console.error(
      "🚫 Production build is configured to use localhost API base. Fix REACT_APP_API_BASE before shipping:",
      base
    );
    base = normalizeBase(PROD_DEFAULT_API);
  }

  return base;
}

export function buildUrl(input) {
  // Absolute URL? leave as-is
  if (/^https?:\/\//i.test(input)) return input;

  const API_BASE = getApiBase();

  // Ensure single slash between API_BASE and path
  const base = String(API_BASE).replace(/\/+$/, "");
  const path = String(input || "").replace(/^\/+/, "");
  return `${base}/${path}`;
}

function authHeaders(token, extra = {}) {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

/** Normalize two-arg calls that may be (value, token) or (token, value) */
function resolveTokenValue(a, b, isValue = (v) => typeof v === "string" && v.includes("@")) {
  // If first looks like JWT and second is value → (token, value)
  const looksJWT =
    typeof a === "string" &&
    a.split(".").length === 3 &&
    /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(a);

  if (looksJWT) return { token: a, value: b };

  // If first looks like the value we expect → (value, token)
  if (isValue(a)) return { token: b, value: a };

  // Fallback: treat second as token if it looks like one
  const looksJWT2 =
    typeof b === "string" &&
    b.split(".").length === 3 &&
    /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(b);
  if (looksJWT2) return { token: b, value: a };

  return { token: b, value: a };
}

async function jsonFetch(pathOrUrl, opts = {}) {
  const url = buildUrl(pathOrUrl);
  const res = await fetch(url, {
    credentials: opts.credentials ?? "include",
    ...opts,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = text ? { raw: text } : {};
  }

  if (!res.ok) {
    // Normalize token auth errors so UIs can respond consistently
    if (res.status === 401 || res.status === 403) {
      const err = new Error(data?.error || data?.message || "INVALID_TOKEN");
      err.status = res.status;
      err.data = data;
      err.url = url;
      // Force the message so SettingsProvider can catch by substring match
      err.message = "INVALID_TOKEN";
      throw err;
    }
    const err = new Error(
      data?.error || data?.message || `HTTP ${res.status} ${res.statusText}`
    );
    err.status = res.status;
    err.data = data;
    err.url = url;
    throw err;
  }
  return data;
}

/* Convenience verbs (you can import these anywhere) */
export const apiGet = (url, { token, headers, ...opts } = {}) =>
  jsonFetch(url, {
    method: "GET",
    headers: authHeaders(token, headers),
    ...opts,
  });

export const apiPost = (url, body, { token, headers, ...opts } = {}) =>
  jsonFetch(url, {
    method: "POST",
    headers: authHeaders(token, headers),
    body: body == null ? undefined : JSON.stringify(body),
    ...opts,
  });

export const apiPatch = (url, body, { token, headers, ...opts } = {}) =>
  jsonFetch(url, {
    method: "PATCH",
    headers: authHeaders(token, headers),
    body: body == null ? undefined : JSON.stringify(body),
    ...opts,
  });

export const apiDelete = (url, { token, headers, ...opts } = {}) =>
  jsonFetch(url, {
    method: "DELETE",
    headers: authHeaders(token, headers),
    ...opts,
  });

/* Small helpers */
const getToken = () => localStorage.getItem("token") || undefined;
const enc = encodeURIComponent;

/* ───────────────────── reels / media fetchers ───────────────────── */

export function getReels(params = {}) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === "") return;
    q.set(k, String(v));
  });
  return apiGet(`/api/reels?${q.toString()}`);
}

export function mediaBySpot({ spotId, sport, limit = 24 }) {
  const q = new URLSearchParams();
  if (spotId) q.set("spotId", String(spotId));
  if (sport) q.set("sport", String(sport));
  q.set("limit", String(limit));
  return apiGet(`/api/media/by-spot?${q.toString()}`);
}

export function mediaAt({ lat, lng, sport, limit = 24 }) {
  const q = new URLSearchParams();
  if (lat != null) q.set("lat", String(lat));
  if (lng != null) q.set("lng", String(lng));
  if (sport) q.set("sport", String(sport));
  q.set("limit", String(limit));
  q.set("exact", "1");
  return apiGet(`/api/media/at?${q.toString()}`);
}

export function mediaNearby({ lat, lng, sport, radius_km = 20, limit = 24 }) {
  const q = new URLSearchParams();
  if (lat != null) q.set("lat", String(lat));
  if (lng != null) q.set("lng", String(lng));
  if (sport) q.set("sport", String(sport));
  q.set("radius_km", String(radius_km));
  q.set("limit", String(limit));
  return apiGet(`/api/media/nearby?${q.toString()}`);
}

/* ───────────────────── interactions: likes ───────────────────── */

export async function getVideoLikes(videoId, token = getToken()) {
  return apiGet(`/api/videos/${enc(videoId)}/likes`, { token });
}

export async function postLike(videoId, token = getToken()) {
  try {
    return await apiPost(`/api/videos/${enc(videoId)}/like`, undefined, { token });
  } catch (e) {
    if (e.status !== 404) throw e;
    return apiPost(`/api/likes`, { video_id: Number(videoId), like: true }, { token });
  }
}

export function toggleLike(videoId, token = getToken()) {
  return apiPost(`/api/videos/${enc(videoId)}/toggle-like`, undefined, { token });
}

export function legacyLike(videoId, like, token = getToken()) {
  return apiPost(`/api/likes`, { video_id: Number(videoId), like }, { token });
}

/* ───────────────────── interactions: comments ───────────────────── */

export function getVideoComments(videoId, token = getToken()) {
  return apiGet(`/api/videos/${enc(videoId)}/comments`, { token });
}

export function getCommentsByUrl(videoUrl, token = getToken()) {
  return apiGet(`/api/comments/${enc(videoUrl)}`, { token });
}

export function postComment(videoId, comment, token = getToken()) {
  return apiPost(
    `/api/comments`,
    { video_id: Number(videoId), comment: String(comment || "") },
    { token }
  );
}

/* ───────────────────── interactions: save / bookmarks ───────────────────── */

export async function isSaved(videoId, token = getToken()) {
  const attempts = [
    `/api/videos/${enc(videoId)}/is-saved`,
    `/api/saved/${enc(videoId)}`,
    `/api/bookmarks/${enc(videoId)}`,
    `/api/saved-media/${enc(videoId)}`,
  ];
  for (const url of attempts) {
    try {
      const d = await apiGet(url, { token });
      if (typeof d === "boolean") return d;
      if (d?.saved != null) return !!d.saved;
      if (d?.isSaved != null) return !!d.isSaved;
      if (d?.data != null) return !!d.data;
    } catch (e) {
      if (e.status && e.status !== 404) throw e;
    }
  }
  return false;
}

export async function setSaved(videoId, wantSave, token = getToken()) {
  const tryList = [
    async () => {
      const url = `/api/saved-media/${enc(videoId)}`;
      return wantSave ? apiPost(url, undefined, { token }) : apiDelete(url, { token });
    },
    async () => {
      const url = `/api/saved/${enc(videoId)}`;
      return wantSave ? apiPost(url, undefined, { token }) : apiDelete(url, { token });
    },
    async () => {
      const url = `/api/bookmarks/${enc(videoId)}`;
      return wantSave ? apiPost(url, undefined, { token }) : apiDelete(url, { token });
    },
    async () => apiPost(`/api/videos/${enc(videoId)}/save`, { save: !!wantSave }, { token }),
    async () => apiPost(`/api/videos/${enc(videoId)}/toggle-save`, undefined, { token }),
  ];

  let lastErr;
  for (const fn of tryList) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (e.status && e.status !== 404) break;
    }
  }
  if (lastErr) throw lastErr;
}

/* ───────────────────── interactions: follow ───────────────────── */

export async function isFollowing(userId, token = getToken()) {
  try {
    const d = await apiGet(`/api/is-following/${enc(userId)}`, { token });
    return !!(d?.following ?? d);
  } catch (e) {
    if (e.status === 404) return false;
    throw e;
  }
}

export async function follow(userId, token = getToken()) {
  try {
    return await apiPost(`/api/users/${enc(userId)}/follow`, undefined, { token });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      return await apiPost(`/api/follow/${enc(userId)}`, undefined, { token });
    } catch {
      return apiPost(`/api/follow`, { target_id: userId, action: "follow" }, { token });
    }
  }
}

export async function unfollow(userId, token = getToken()) {
  try {
    return await apiDelete(`/api/users/${enc(userId)}/follow`, { token });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      return await apiPost(`/api/follow/${enc(userId)}/unfollow`, undefined, { token });
    } catch {
      return apiPost(`/api/follow`, { target_id: userId, action: "unfollow" }, { token });
    }
  }
}

/* ───────────────────── messages (for “Message” button) ───────────────────── */

export async function ensureDmWith(userId, token = getToken()) {
  try {
    return await apiGet(`/api/messages/conversation/${enc(userId)}`, { token });
  } catch (e) {
    if (e.status !== 404) throw e;
    try {
      return await apiPost(`/api/messages`, { to_user_id: userId, text: "" }, { token });
    } catch (e2) {
      throw e2;
    }
  }
}

/* ─────────────────────── auth & security endpoints ─────────────────────── */

export async function changePassword(...args) {
  const looksJWT = (str) =>
    typeof str === "string" &&
    str.split(".").length === 3 &&
    /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(str);

  const pickToken = (t) => t ?? getToken() ?? undefined;

  const extractPair = (obj = {}) => {
    if (!obj || typeof obj !== "object") return { oldPw: undefined, newPw: undefined };
    const topOld = obj.oldPassword ?? obj.currentPassword ?? obj.password ?? undefined;
    const topNew = obj.newPassword ?? obj.passwordNew ?? obj.new_password ?? undefined;

    if (topNew && typeof topNew === "object") {
      return {
        oldPw: topNew.oldPassword ?? topOld,
        newPw: topNew.newPassword ?? topNew.passwordNew ?? topNew.password ?? undefined,
      };
    }
    return { oldPw: topOld, newPw: topNew };
  };

  let token, oldPw, newPw;

  if (args.length === 1 && args[0] && typeof args[0] === "object") {
    const obj = args[0];
    token = pickToken(obj.token);
    ({ oldPw, newPw } = extractPair(obj));
  } else if (args.length === 2) {
    const [a, b] = args;
    if (typeof a === "string" && looksJWT(a) && typeof b === "object") {
      token = pickToken(a);
      ({ oldPw, newPw } = extractPair(b));
    } else if (typeof a === "object" && typeof b === "string" && looksJWT(b)) {
      token = pickToken(b);
      ({ oldPw, newPw } = extractPair(a));
    } else {
      oldPw = a;
      newPw = b;
      token = pickToken(undefined);
    }
  } else if (args.length === 3) {
    const [a, b, c] = args;
    if (typeof a === "string" && looksJWT(a) && typeof b === "object" && (c == null)) {
      token = pickToken(a);
      ({ oldPw, newPw } = extractPair(b));
    } else if (typeof a === "string" && looksJWT(a)) {
      token = pickToken(a);
      oldPw = b;
      newPw = c;
    } else if (typeof c === "string" && looksJWT(c)) {
      token = pickToken(c);
      oldPw = a;
      newPw = b;
    } else {
      oldPw = a;
      newPw = b;
      token = pickToken(c);
    }
  } else {
    token = pickToken(undefined);
  }

  if (looksJWT(oldPw) && token) {
    oldPw = undefined;
  }

  if (!oldPw || !newPw || typeof oldPw !== "string" || typeof newPw !== "string") {
    throw new Error("Missing fields");
  }

  const payload = {
    oldPassword: oldPw,
    currentPassword: oldPw,
    newPassword: newPw,
  };

  const headers = authHeaders(token);

  try {
    return await jsonFetch("/api/auth/change-password", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  } catch (e1) {
    if (e1.status !== 404) throw e1;
    try {
      return await jsonFetch("/api/change-password", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (e2) {
      if (e2.status === 404) {
        const err = new Error(
          "Password endpoint not found. Ensure /api/auth/change-password (or /api/change-password) exists on the backend."
        );
        err.status = 404;
        throw err;
      }
      throw e2;
    }
  }
}

/* ───────────────── settings & blocked users ───────────────── */

export function getSettings(token = getToken()) {
  return apiGet("/api/settings/me", { token });
}

// Accept either order: (patch, token) or (token, patch)
export function patchSettings(a, b) {
  const isPatch = (v) => v && typeof v === "object" && !Array.isArray(v);
  const { token, value } = resolveTokenValue(a, b, isPatch);
  return apiPatch("/api/settings/me", value, { token: token || getToken() });
}

export function getBlocked(token = getToken()) {
  return apiGet("/api/users/blocked", { token });
}

// Accept either order: (userId, token) or (token, userId)
export function unblockUser(a, b) {
  const isId = (v) => v != null && v !== "" && !String(v).includes(".");
  const { token, value } = resolveTokenValue(a, b, isId);
  return apiDelete(`/api/users/${encodeURIComponent(value)}/block`, {
    token: token || getToken(),
  });
}

/* ───────────────── account ops ───────────────── */

// Accept either order: (newEmail, token) or (token, newEmail) — plus legacy fallback
export async function changeEmail(a, b) {
  const { token, value: newEmail } = resolveTokenValue(
    a,
    b,
    (v) => typeof v === "string" && v.includes("@")
  );
  const t = token || getToken();
  const body = { newEmail };

  try {
    return await apiPost("/api/auth/change-email", body, { token: t });
  } catch (e1) {
    if (e1.status !== 404) throw e1;
    return apiPost("/api/change-email", body, { token: t });
  }
}

export function logoutAll(token = getToken()) {
  return apiPost("/api/auth/logout-all", undefined, { token });
}

export function requestExport(token = getToken()) {
  return apiPost("/api/settings/export", undefined, { token });
}

export function billingPortal(token = getToken()) {
  return apiPost("/api/billing/portal", undefined, { token });
}

export function deleteAccount(token = getToken()) {
  return apiDelete("/api/users/me", { token });
}
