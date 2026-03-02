// src/api/axios.js
import axios from "axios";

/**
 * Production safety:
 * - Never silently ship a build that talks to localhost.
 * - Prefer REACT_APP_API_BASE, but if missing in production build,
 *   fall back to a known production backend (edit below).
 *
 * IMPORTANT: set this to your real production backend URL.
 */
const PROD_DEFAULT_API = "https://snurfed-backend.onrender.com"; // <-- change if needed

const isProd = process.env.NODE_ENV === "production";

function normalizeBase(u) {
  return String(u || "").trim().replace(/\/+$/, "");
}

function pickBaseURL() {
  const envBase =
    process.env.REACT_APP_API_BASE ||
    process.env.REACT_APP_API_URL ||
    process.env.REACT_APP_API_ORIGIN ||
    "";

  let base = normalizeBase(envBase);

  // Dev convenience fallback
  if (!base && !isProd) base = "http://localhost:3001";

  // Prod safety fallback (avoid broken App Review build)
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

const api = axios.create({
  baseURL: pickBaseURL(),
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers = config.headers || {};
    config.headers["Authorization"] = `Bearer ${token}`;
    config.headers["x-auth-token"] = token; // optional for now
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status;
    const code = err?.response?.data?.error;

    if (
      status === 401 &&
      (code === "TOKEN_EXPIRED" || code === "INVALID_TOKEN" || code === "MISSING_TOKEN")
    ) {
      // clear and kick to login
      localStorage.removeItem("token");

      // Avoid infinite loops during login page itself
      if (!window.location.pathname.includes("/login")) {
        window.location.replace("/login");
      }
    }

    return Promise.reject(err);
  }
);

export default api;
