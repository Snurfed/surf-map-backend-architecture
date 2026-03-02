// backend/config/env.js
require("dotenv").config();

/** Helpers */
const env = (k, d = undefined) => (process.env[k] ?? d);

const toBool = (v, def = false) =>
  typeof v === "string"
    ? ["1", "true", "yes", "on"].includes(v.toLowerCase())
    : typeof v === "number"
    ? v !== 0
    : typeof v === "boolean"
    ? v
    : def;

const toCsv = (v) =>
  (v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const dedupe = (arr) => Array.from(new Set(arr));
const stripTrailingSlash = (u) => (u || "").replace(/\/+$/, "");

/** Base flags & values */
const NODE_ENV = env("NODE_ENV", "development");
const IS_PROD = NODE_ENV === "production";

const PORT = Number(env("PORT", 3001));

const SECRET_KEY = env("JWT_SECRET", "supersecretkey");

const CLIENT_ORIGIN = stripTrailingSlash(env("CLIENT_ORIGIN", "http://localhost:3000"));

const PUBLIC_BASE = stripTrailingSlash(env("PUBLIC_BASE_URL", `http://localhost:${PORT}`));

const ADMIN_API_KEY = env("ADMIN_API_KEY", "");
const DEV_INTROSPECTION = toBool(env("DEV_INTROSPECTION", "false"));

/** CORS origins */
const extraOrigins = toCsv(env("CORS_EXTRA_ORIGINS", ""));

// Native / hybrid app origins (Capacitor / Ionic)
const CAPACITOR_ORIGINS = [
  "https://localhost", // Capacitor Android WebView origin (common)
  "capacitor://localhost",
  "ionic://localhost",
];

const ALLOWED_ORIGINS = dedupe(
  [
    CLIENT_ORIGIN,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    ...CAPACITOR_ORIGINS,
    ...extraOrigins,
  ]
    .map(stripTrailingSlash)
    .filter(Boolean)
);

/** Production safety checks */
if (IS_PROD) {
  // Hard requirement: strong JWT secret
  if (!SECRET_KEY || SECRET_KEY === "supersecretkey" || SECRET_KEY.length < 24) {
    throw new Error(
      "🚫 JWT_SECRET is missing/weak in production. Set a strong JWT_SECRET (>= 24 chars) in your environment."
    );
  }

  // Warnings (don’t crash, but you should fix)
  if (!CLIENT_ORIGIN || !CLIENT_ORIGIN.startsWith("https://")) {
    // eslint-disable-next-line no-console
    console.warn("⚠️ CLIENT_ORIGIN should be HTTPS in production:", CLIENT_ORIGIN);
  }

  if (!PUBLIC_BASE || !PUBLIC_BASE.startsWith("https://")) {
    // eslint-disable-next-line no-console
    console.warn("⚠️ PUBLIC_BASE_URL should be HTTPS in production:", PUBLIC_BASE);
  }
}

/** Export */
module.exports = Object.freeze({
  NODE_ENV,
  IS_PROD,
  PORT,

  SECRET_KEY,
  CLIENT_ORIGIN,
  ABS_BASE: PUBLIC_BASE,

  ADMIN_API_KEY,
  DEV_INTROSPECTION,

  ALLOWED_ORIGINS,

  TURNSTILE_SECRET: env("TURNSTILE_SECRET"),
  EMAIL_USER: env("EMAIL_USER"),
  EMAIL_PASSWORD: env("EMAIL_PASSWORD"),
});
