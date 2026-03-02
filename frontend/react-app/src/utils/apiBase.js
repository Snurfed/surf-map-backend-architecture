// src/utils/apiBase.js

/* ───────────────────────── helpers ───────────────────────── */
const trim = (s) => (s || "").toString().trim().replace(/\/+$/, "");
const toStr = (v) => (v == null ? "" : String(v));

/**
 * Detect if we're inside a Capacitor WebView.
 * - window.location.protocol === "capacitor:" is reliable
 * - Also check window.Capacitor if present
 */
const IS_CAPACITOR =
  (typeof window !== "undefined" && window.location?.protocol === "capacitor:") ||
  (typeof window !== "undefined" && !!window.Capacitor);

/*
  IMPORTANT: No `import.meta` here (CRA/webpack warns on it).
  Use only process.env or runtime overrides.
*/
const ENV_API =
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "";

const ENV_WS =
  process.env.REACT_APP_WS_BASE ||
  process.env.REACT_APP_SOCKET_URL ||
  "";

// Optional dev hints (host/port)
const DEV_HOST_HINT =
  process.env.REACT_APP_DEV_HOST ||
  (typeof window !== "undefined" && window.__DEV_HOST__) ||
  "localhost";

const DEV_API_PORT = toStr(
  process.env.REACT_APP_API_PORT || process.env.REACT_APP_DEV_PORT || "3001"
);

// Your LAN IP for simulator / devices (overrideable via env or runtime)
const LAN_IP =
  process.env.REACT_APP_LAN_IP ||
  (typeof window !== "undefined" && window.__LAN_IP__) ||
  "192.168.1.43";

/* ───────────────────────── base pickers ───────────────────────── */
function guessBrowserApiBase() {
  try {
    const loc = window.location;
    const protocol = loc.protocol === "https:" ? "https:" : "http:";
    const hostIsMdns = /\.local$/i.test(loc.hostname);
    const host = hostIsMdns ? "localhost" : (loc.hostname || "localhost");
    const port =
      DEV_API_PORT || (loc.port === "3000" ? "3001" : loc.port || "3001");
    return `${protocol}//${host}:${port}`;
  } catch {
    return `http://${DEV_HOST_HINT}:${DEV_API_PORT}`;
  }
}

function guessApiBase() {
  if (typeof window === "undefined") {
    // SSR/Node
    return `http://${DEV_HOST_HINT}:${DEV_API_PORT}`;
  }

  // Special case: Capacitor (iOS/Android WebView)
  if (IS_CAPACITOR) {
    return `http://${LAN_IP}:${DEV_API_PORT}`;
  }

  const origin = toStr(window.location.origin);
  if (/^https?:\/\//i.test(origin)) {
    return guessBrowserApiBase();
  }

  // file:// or other custom schemes → fall back to hint
  return `http://${DEV_HOST_HINT}:${DEV_API_PORT}`;
}

/* ───────────────────────── decide API_BASE ───────────────────────── */
function normalizeOriginOnly(u) {
  let out = trim(u);
  // Strip trailing /api
  out = out.replace(/\/api\/?$/i, "");
  return out;
}

// Prefer env; otherwise guess based on runtime (Capacitor vs browser)
let API_BASE = normalizeOriginOnly(ENV_API || guessApiBase());

// Optional runtime override (convenient in dev/testing)
if (typeof window !== "undefined" && window.__API_BASE__) {
  API_BASE = normalizeOriginOnly(window.__API_BASE__);
}

/* Also expose origin object if needed elsewhere */
let API_ORIGIN = "";
try {
  if (/^https?:\/\//i.test(API_BASE)) {
    API_ORIGIN = new URL(API_BASE).origin;
  }
} catch {}
if (!API_ORIGIN && typeof window !== "undefined") {
  API_ORIGIN = window.location.origin;
}

/* ───────────────────────── decide SOCKET_URL ───────────────────────── */
/**
 * IMPORTANT:
 * For Socket.IO client, use an HTTP(S) base URL (NOT ws:// or wss://).
 * Socket.IO will upgrade to websocket internally when possible.
 */
let SOCKET_URL = trim(ENV_WS);

// If no explicit socket base is set, mirror API_BASE.
// In Capacitor, force LAN IP to avoid localhost inside WebView.
if (!SOCKET_URL) {
  SOCKET_URL = IS_CAPACITOR
    ? `http://${LAN_IP}:${DEV_API_PORT}`
    : API_BASE;
}

// Optional runtime override
if (typeof window !== "undefined" && window.__WS_BASE__) {
  SOCKET_URL = trim(window.__WS_BASE__);
}

// Final cleanup (no trailing slash)
SOCKET_URL = trim(SOCKET_URL);

/* ───────────────────────── media + ws helpers ───────────────────────── */
/**
 * Normalize a media path or URL so it always loads from our API host.
 * - If `p` is absolute http(s), return as-is unless it's a different local host; then rewrite to API host.
 * - If `p` is relative ("/uploads/xyz.jpg" or "uploads/xyz.jpg"), prefix with API_BASE.
 */
export function getMediaUrl(p) {
  if (!p) return "";

  const str = String(p);

  if (/^https?:\/\//i.test(str)) {
    try {
      const u = new URL(str);
      const api = new URL(API_BASE + "/");

      const isDevHost = (h) =>
        ["localhost", "127.0.0.1"].includes(h) || /\.local$/i.test(h);

      // If absolute URL points to a different dev/local host, rewrite to API host.
      const differentDevHost =
        u.hostname !== api.hostname &&
        (isDevHost(u.hostname) || isDevHost(api.hostname));

      if (differentDevHost) {
        u.protocol = api.protocol;
        u.hostname = api.hostname;
        u.port = api.port;
        return u.toString();
      }
      return str;
    } catch {
      return str;
    }
  }

  const clean = str.replace(/^\/+/, "");
  return `${API_BASE}/${encodeURI(clean)}`;
}

/**
 * NOTE:
 * Socket.IO should be initialized with:
 *   io(SOCKET_URL, { path: "/socket.io" })
 * and NOT with a ws:// URL.
 *
 * This helper remains for any legacy code that expects a full URL,
 * but it returns an HTTP(S) URL (not ws/wss).
 */
export function makeWsUrl(path = "/socket.io") {
  const base = SOCKET_URL.replace(/\/+$/, "");
  const p = String(path || "/socket.io").replace(/^\/+/, "");
  return `${base}/${p}`;
}

/* ───────────────────────── exports ───────────────────────── */
export { API_BASE, API_ORIGIN, SOCKET_URL };

// One-time debug (useful when running on simulator/phone)
if (typeof window !== "undefined" && !window.__LOGGED_API_BASE__) {
  window.__LOGGED_API_BASE__ = true;
  // eslint-disable-next-line no-console
  console.log(
    "[config] API_BASE =",
    API_BASE,
    " | SOCKET_URL =",
    SOCKET_URL,
    " | IS_CAPACITOR =",
    IS_CAPACITOR
  );
}
