"use strict";

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const path = require("path");
const fs = require("fs");

const { IS_PROD, ALLOWED_ORIGINS, ADMIN_API_KEY } = require("./config/env");
const pool = require("./db");
const authMod = require("./middleware/authMiddleware");

/**
 * IMPORTANT (Render + server.js remote-first redirects)
 * ----------------------------------------------------
 * If SERVER_JS_OWNS_UPLOADS=1, server.js must be the ONLY place that mounts:
 *   - /uploads
 *   - /uploads/hls
 *   - /hls   (if you use it)
 *
 * Otherwise, app.js pre-mounts /uploads via ./static/uploads.js or ./static/hls.js,
 * which can prevent server.js remote-first redirects from ever firing.
 */
const SERVER_JS_OWNS_UPLOADS =
  String(process.env.SERVER_JS_OWNS_UPLOADS || "") === "1";

/* ───────────────── helpers/guards for dynamic requires ───────────────── */
function safeRequire(p) {
  try {
    return require(p);
  } catch {
    return null;
  }
}
const unwrap = (m) => (m && (m.default || m));
const isRouter = (r) =>
  !!r &&
  typeof r === "function" &&
  (typeof r.use === "function" || typeof r.handle === "function");

function tryGetRouter(modOrFactory, args = []) {
  const mod = unwrap(modOrFactory);
  try {
    if (!mod) return null;
    if (typeof mod === "function" && !isRouter(mod)) {
      const maybe = Array.isArray(args) ? mod(...args) : mod(args);
      if (isRouter(maybe)) return maybe;
    }
    if (isRouter(mod)) return mod;
  } catch (e) {
    console.warn("⚠️  Failed to build router:", e.message || e);
  }
  return null;
}

function mount(app, mountPath, modOrFactory, args) {
  try {
    const r = tryGetRouter(modOrFactory, args);
    if (!r) {
      console.warn(`⚠️  Skipping mount ${mountPath}: not a router/factory.`);
      return;
    }
    app.use(mountPath, r);
  } catch (e) {
    console.warn(`⚠️  Failed to mount ${mountPath}:`, e.message || e);
  }
}

/* ───────────────── auth normalization ───────────────── */
const AUTH =
  (authMod && (authMod.authenticateToken || authMod.default || authMod)) ||
  ((req, _res, next) => next());

// Optional rate limiter (if configured)
let apiLimiter = null;
try {
  ({ apiLimiter } = require("./config/rateLimiters"));
} catch {}

/* ───────────────── route modules (some are factories) ───────────────── */
const settingsMod = require("./routes/settings"); // router
const authExtraMod = safeRequire("./routes/authExtra"); // router
const billingMod = safeRequire("./routes/billing"); // router
const marketMod = safeRequire("./routes/market"); // router
const ratingsFactory = safeRequire("./routes/ratings"); // (pool, AUTH) -> router
const savedMediaFac = safeRequire("./routes/savedMedia"); // ({ pool, authenticateToken: AUTH }) -> router
const usersBasicMod = safeRequire("./routes/usersBasic"); // router (also exports handlers)
const usersBlockMod = safeRequire("./routes/usersBlock"); // block/unblock & user search
const reportsMod = safeRequire("./routes/reports"); // content/user reports
const mediaFactory = safeRequire("./routes/media"); // () -> router
const shopsFactory = safeRequire("./routes/shops"); // ({ adminKey }) -> router
const favoritesMod = safeRequire("./routes/favorites"); // router or factory
const surfersMod = safeRequire("./routes/surfers"); // router or factory
const dataFilesMod = safeRequire("./routes/dataFiles"); // router or factory
const authModRoutes = safeRequire("./routes/auth"); // router or factory

// Optional/aux routes that may depend on socket
const alertsFactory = safeRequire("./routes/alerts"); // (pool, io) -> router
const followFactory = safeRequire("./routes/follow"); // (pool, io) -> router

// Optional video interactions (define even if files are missing)
const videoLikesMod =
  safeRequire("./routes/videoLikes") ||
  safeRequire("./routes/videosLikes") ||
  safeRequire("./routes/videos/likes");

const videoCommentsMod =
  safeRequire("./routes/videoComments") ||
  safeRequire("./routes/videosComments") ||
  safeRequire("./routes/videos/comments");

// Optional extras
const messagesMod = safeRequire("./routes/messages");
const meFactory = safeRequire("./routes/me");

/* ───────────────── CORS config helpers ───────────────── */

// Convert ALLOWED_ORIGINS from env (may be array or string) into an array
const envOrigins = Array.isArray(ALLOWED_ORIGINS)
  ? ALLOWED_ORIGINS
  : (ALLOWED_ORIGINS || "")
      .toString()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

// Baseline dev + prod origins
const defaultOrigins = [
  // Local dev frontends
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",

  // Capacitor / WebView app origins
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",

  // Production domains
  "https://snurfed.com",
  "https://www.snurfed.com",
];

// Final merged list (unique)
const CORS_ALLOWED_ORIGINS = [...new Set([...defaultOrigins, ...envOrigins])];

function isOriginAllowed(origin) {
  if (!origin) return true; // same-origin / curl / health checks
  if (!IS_PROD) return true; // allow any origin in dev
  return CORS_ALLOWED_ORIGINS.includes(origin);
}

/* ───────────────── app factory ───────────────── */
function createApp() {
  const app = express();

  app.disable("x-powered-by");

  /* ---- CORS (first) ---- */
  app.use(
    cors({
      origin: (origin, cb) => {
        if (isOriginAllowed(origin)) return cb(null, true);
        console.warn("[cors] blocked origin:", origin);
        // Do NOT throw here – deny CORS headers only.
        return cb(null, false);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Requested-With",
        "x-auth-token",
        "x-admin-key",
        "sentry-trace",
        "baggage",
      ],
      exposedHeaders: ["Authorization"],
    })
  );

  // Preflight handler that uses same origin logic
  const corsOptionsDelegate = (req, cb) => {
    const origin = req.header("Origin");
    const allowOrigin = isOriginAllowed(origin);
    if (!allowOrigin) console.warn("[cors] blocked origin:", origin);

    const requested = (req.header("Access-Control-Request-Headers") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const baseline = [
      "Content-Type",
      "Authorization",
      "X-Requested-With",
      "x-auth-token",
      "x-admin-key",
      "baggage",
      "sentry-trace",
    ];

    const allowedHeaders = Array.from(
      new Set([...requested, ...baseline].map((h) => h.toLowerCase()))
    );

    cb(null, {
      origin: allowOrigin,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders,
      exposedHeaders: ["Authorization"],
      optionsSuccessStatus: 204,
    });
  };

  app.options("*", cors(corsOptionsDelegate));

  // Ensure OPTIONS always completes
  app.use((req, res, next) => {
    if (req.method === "OPTIONS") return res.sendStatus(204);
    return next();
  });

  /* ---- Security & parsers (after CORS) ---- */
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    })
  );

  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  if (apiLimiter) app.use("/api", apiLimiter);

  /* ---- Static mounts ----
     IMPORTANT: On Render, server.js must own /uploads so remote-first redirects work.
  */
  if (!SERVER_JS_OWNS_UPLOADS) {
    try {
      require("./static/hls")(app);
      console.log("[app] Mounted static HLS (/hls + /uploads/hls) via app.js");
    } catch {}
    try {
      require("./static/uploads")(app);
      console.log("[app] Mounted static uploads (/uploads) via app.js");
    } catch {}
  } else {
    console.log(
      "[app] SERVER_JS_OWNS_UPLOADS=1 → skipping ./static/hls and ./static/uploads mounts"
    );
  }

  // /data is safe to serve here (does not interfere with /uploads redirects)
  try {
    const dataDir = path.join(__dirname, "data");
    if (fs.existsSync(dataDir)) {
      app.use(
        "/data",
        express.static(dataDir, { fallthrough: true, index: false })
      );
      console.log("[app] Mounted /data static");
    }
  } catch {}

  /* ---- Core REST mounts ---- */
  mount(app, "/api", authModRoutes);
  mount(app, "/api/auth", authExtraMod);
  mount(app, "/api", authExtraMod); // legacy fallback for /api/*

  // Settings under /api (router defines its own /settings/*)
  mount(app, "/api", settingsMod);

  mount(app, "/api/billing", billingMod);
  mount(app, "/api/market", marketMod);
  mount(app, "/api/ratings", ratingsFactory, [pool, AUTH]);
  mount(app, "/api/saved-media", savedMediaFac, [{ pool, authenticateToken: AUTH }]);

  // UGC compliance: allow users to report content/users
  mount(app, "/api/reports", reportsMod);

  // Order matters for users routes
  mount(app, "/api/users", usersBlockMod); // specific block/search first
  mount(app, "/api/users", usersBasicMod); // then generic /:idOrSlug etc.

  // Legacy alias for old clients → /api/user/:idOrSlug
  try {
    const usersBasic =
      usersBasicMod && (usersBasicMod.getUser ? usersBasicMod : unwrap(usersBasicMod));
    if (usersBasic && typeof usersBasic.getUser === "function") {
      app.get("/api/user/:idOrSlug", AUTH, usersBasic.getUser);
      console.log(
        "[app] Mounted legacy alias GET /api/user/:idOrSlug → usersBasic.getUser"
      );
    } else {
      console.warn(
        "⚠️  usersBasic.getUser not found; cannot mount legacy /api/user alias."
      );
    }
  } catch (e) {
    console.warn("⚠️  Failed to mount legacy /api/user alias:", e.message || e);
  }

  // Optional/aux routes
  mount(app, "/api/messages", messagesMod);
  mount(app, "/api", favoritesMod);
  mount(app, "/api", surfersMod);
  mount(app, "/api/data", dataFilesMod);
  mount(app, "/api", meFactory, [{ pool, authenticateToken: AUTH }]);

  // Media upload/listing
  mount(app, "/api", mediaFactory, []);

  // Shops API
  mount(app, "/api/shops", shopsFactory, [{ adminKey: ADMIN_API_KEY }]);

  // Video interactions
  mount(app, "/api/videos", videoLikesMod);
  mount(app, "/api/videos", videoCommentsMod);
  mount(app, "/api/media", videoCommentsMod); // alias if desired

  // Health
  app.get("/healthz", (_req, res) => res.json({ ok: true }));

  return app;
}

/* ───────────────── socket-bound routes ───────────────── */
function attachSocketRoutes(app, io) {
  if (!io) {
    console.warn(
      "⚠️ attachSocketRoutes called without io; skipping socket-bound routes."
    );
    return;
  }
  app.set("io", io);

  // These depend on `io`, so they’re mounted here
  mount(app, "/api/alerts", alertsFactory, [pool, io]);
  mount(app, "/api", followFactory, [pool, io]);
}

module.exports = { createApp, attachSocketRoutes };