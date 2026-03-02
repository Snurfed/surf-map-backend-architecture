"use strict";

/**
 * Snurfed — Render-safe server entry
 * ------------------------------------------------------------
 * • Binds 0.0.0.0 and PORT from environment
 * • Serves uploads (chat, HLS, thumbnails, profile images)
 * • Clean /uploads/chat isolation (Option C fix)
 * • Avoids duplicate static routes
 * • Sentry, Prometheus, CORS allowlist
 * • Socket.IO real-time messaging + WebRTC signaling
 * • Orphan upload sweeper (node-cron) to reduce storage costs
 *
 * ✅ SPEED FIX INCLUDED:
 *   - Remote-first redirects for big MP4/MOV under /uploads/* → PUBLIC_UPLOAD_BASE (R2)
 *
 * ✅ IMPORTANT (your current issue):
 *   - app.js loads ./static/uploads.js and ./static/data.js which may mount "/uploads"
 *   - That pre-mount can prevent remote-first redirects in server.js from ever firing.
 *   - Fix: on Render, server.js owns uploads. We set SERVER_JS_OWNS_UPLOADS=1
 *     BEFORE requiring ./app so createApp() can skip mounting "/uploads".
 *
 * ✅ IMPORTANT (new worker service):
 *   - Prefer a separate Render Background Worker service for ffmpeg jobs.
 *   - This web server should NOT spawn the media worker on Render unless explicitly forced.
 */

/* ✅ Must happen BEFORE requiring ./app (so createApp sees it) */
const IS_RENDER = (() => {
  try {
    return (
      !!process.env.RENDER_SERVICE_ID ||
      !!process.env.RENDER_INSTANCE_ID ||
      String(process.env.RENDER || "").toLowerCase() === "true"
    );
  } catch {
    return false;
  }
})();

try {
  if (IS_RENDER && !process.env.SERVER_JS_OWNS_UPLOADS) {
    process.env.SERVER_JS_OWNS_UPLOADS = "1";
  }
} catch {}

/* ───────────────── base deps ───────────────── */
const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");
const util = require("util");
const { execFile, spawn } = require("child_process");
const execFileP = util.promisify(execFile);

const express = require("express");
const cors = require("cors");
const mime = require("mime-types");

/* ───────────────── Optional modules ───────────────── */
let IOServer = null;
try {
  ({ Server: IOServer } = require("socket.io"));
} catch {}

/* ───────────────── config ───────────────── */
let PORT = Number(process.env.PORT || 3001);
try {
  const envCfg = require("./config/env");
  if (envCfg?.PORT) PORT = Number(envCfg.PORT);
} catch {}

let createApp = null;
let attachSocketRoutes = null;
try {
  const appMod = require("./app");
  createApp = appMod?.createApp || appMod?.default || null;
  attachSocketRoutes = appMod?.attachSocketRoutes || null;
} catch {}

const pool = require("./db");

let authenticateToken = null;
try {
  authenticateToken = require("./middleware/authMiddleware");
} catch {}

let healthRoutes = null;
try {
  healthRoutes = require("./routes/health");
} catch {}

let cron = null;
try {
  cron = require("node-cron");
} catch {}

/* ───────────────── Sentry init ───────────────── */
let Sentry = null;
const hasSentry =
  !!process.env.SENTRY_DSN &&
  !/^\s*(YOUR_SENTRY_DSN|CHANGE_ME|placeholder)$/i.test(process.env.SENTRY_DSN);

if (hasSentry) {
  try {
    Sentry = require("@sentry/node");
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || "development",
      release: process.env.SENTRY_RELEASE || undefined,
      tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
      profilesSampleRate: Number(process.env.SENTRY_PROFILES_SAMPLE_RATE ?? 0),
      integrations: [new Sentry.Integrations.Http({ tracing: true })],
    });
  } catch (e) {
    console.warn("⚠️  Sentry failed:", e.message);
  }
}

/* ───────────────── CORS helpers ───────────────── */
function detectLanIp() {
  const nets = os.networkInterfaces();
  for (const arr of Object.values(nets)) {
    const v4 = arr?.find((x) => x.family === "IPv4" && !x.internal);
    if (v4?.address) return v4.address;
  }
  return null;
}

const LAN_IP = process.env.DEV_LAN_IP || detectLanIp();

const STATIC_ALLOWED = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3006",
  "http://127.0.0.1:3006",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost",
  "http://jasons-macbook-air.local:3000",
  "http://jasons-macbook-air.local:3006",
];

if (LAN_IP) {
  STATIC_ALLOWED.push(
    `http://${LAN_IP}:3000`,
    `http://${LAN_IP}:3006`,
    `http://${LAN_IP}:5173`,
    `http://${LAN_IP}:5174`
  );
}

const PROD_ALLOWED = ["https://snurfed.com", "https://www.snurfed.com"];

const ENV_ALLOWED = [
  ...(String(process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)),
  ...(String(process.env.CORS_EXTRA_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)),
];

const ALLOWED_ORIGINS = Array.from(
  new Set([...STATIC_ALLOWED, ...PROD_ALLOWED, ...ENV_ALLOWED])
);

function isLocalHttp(o) {
  return /^http:\/\/(localhost|127\.0\.0\.1):\d+$/i.test(o);
}

function isLanMatch(o) {
  if (!LAN_IP) return false;
  return new RegExp(`^http://${LAN_IP.replace(/\./g, "\\.")}:\\d+$`, "i").test(
    o
  );
}

function originFn(origin, cb) {
  if (!origin) return cb(null, true);
  if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
  if (isLocalHttp(origin)) return cb(null, true);
  if (isLanMatch(origin)) return cb(null, true);

  console.warn("[cors] blocked:", origin);
  return cb(null, false);
}

/* ───────────────── Orphan sweeper scheduler ───────────────── */
function scheduleOrphanSweeper() {
  if (process.env.ENABLE_ORPHAN_SWEEPER !== "1") return;

  if (!cron) {
    console.warn("⚠️ ENABLE_ORPHAN_SWEEPER=1 but node-cron is not installed");
    return;
  }

  const days = String(process.env.ORPHAN_SWEEP_DAYS || "14");
  const dry =
    String(process.env.ORPHAN_SWEEP_DRY_RUN || "1") === "1"
      ? "--dry-run"
      : "--no-dry-run";
  const mode =
    String(process.env.ORPHAN_SWEEP_MOVE_TO_TRASH || "1") === "1"
      ? "--move-to-trash"
      : "--delete";

  const scriptPath = path.join(__dirname, "scripts", "sweepOrphanUploads.js");

  if (!fs.existsSync(scriptPath)) {
    console.warn("⚠️ Orphan sweeper script not found:", scriptPath);
    return;
  }

  const runOnce = () => {
    console.log("🧹 [orphan-sweeper] starting...", {
      days,
      dry,
      mode,
      uploadsRoot: process.env.UPLOADS_ROOT,
      scriptPath,
      tz: process.env.ORPHAN_SWEEP_TZ || "Pacific/Honolulu",
    });

    const child = spawn(
      process.execPath,
      [scriptPath, "--days", days, dry, mode],
      { stdio: "inherit", env: { ...process.env } }
    );

    child.on("exit", (code) => console.log("🧹 [orphan-sweeper] exit:", code));
    child.on("error", (err) =>
      console.warn("⚠️ [orphan-sweeper] failed to spawn:", err.message)
    );
  };

  if (String(process.env.ORPHAN_SWEEP_RUN_ON_BOOT || "0") === "1") {
    setTimeout(runOnce, 60_000);
  }

  const tz = process.env.ORPHAN_SWEEP_TZ || "Pacific/Honolulu";
  cron.schedule("17 3 * * *", runOnce, { timezone: tz });
  console.log(`✅ Orphan sweeper scheduled (daily 03:17 ${tz})`);
}

/* ───────────────── Trash purge scheduler ───────────────── */
function scheduleTrashPurge() {
  if (process.env.ENABLE_TRASH_PURGE !== "1") return;

  if (!cron) {
    console.warn("⚠️ ENABLE_TRASH_PURGE=1 but node-cron is not installed");
    return;
  }

  const days = String(process.env.TRASH_PURGE_DAYS || "7");
  const dry =
    String(process.env.TRASH_PURGE_DRY_RUN || "1") === "1"
      ? "--dry-run"
      : "--no-dry-run";

  const includeDupes =
    String(process.env.TRASH_PURGE_INCLUDE_DUPES || "0") === "1"
      ? "--include-dupes"
      : null;

  const includeManual =
    String(process.env.TRASH_PURGE_INCLUDE_MANUAL || "0") === "1"
      ? "--include-manual"
      : null;

  const verbose =
    String(process.env.TRASH_PURGE_VERBOSE || "0") === "1" ? "--verbose" : null;

  const scriptPath = path.join(
    __dirname,
    "scripts",
    "storage",
    "purgeTrash.js"
  );

  if (!fs.existsSync(scriptPath)) {
    console.warn("⚠️ Trash purge script not found:", scriptPath);
    return;
  }

  const runOnce = () => {
    const tz = process.env.TRASH_PURGE_TZ || "Pacific/Honolulu";

    const args = [scriptPath, "--days", days, dry]
      .concat(includeDupes ? [includeDupes] : [])
      .concat(includeManual ? [includeManual] : [])
      .concat(verbose ? [verbose] : []);

    console.log("🗑️ [trash-purge] starting...", {
      days,
      dry,
      includeDupes: !!includeDupes,
      includeManual: !!includeManual,
      uploadsRoot: process.env.UPLOADS_ROOT,
      scriptPath,
      tz,
    });

    const child = spawn(process.execPath, args, {
      stdio: "inherit",
      env: { ...process.env },
    });

    child.on("exit", (code) => console.log("🗑️ [trash-purge] exit:", code));
    child.on("error", (err) =>
      console.warn("⚠️ [trash-purge] failed to spawn:", err.message)
    );
  };

  if (String(process.env.TRASH_PURGE_RUN_ON_BOOT || "0") === "1") {
    setTimeout(runOnce, 90_000);
  }

  const tz = process.env.TRASH_PURGE_TZ || "Pacific/Honolulu";

  // Run after orphan sweeper (03:17) to purge old trash later (03:47)
  const cronExpr = process.env.TRASH_PURGE_CRON || "47 3 * * *";
  cron.schedule(cronExpr, runOnce, { timezone: tz });

  console.log(`✅ Trash purge scheduled (${cronExpr} ${tz})`);
}

/* ───────────────── Report digest scheduler ───────────────── */
function scheduleReportDigest() {
  if (process.env.ENABLE_REPORT_DIGEST !== "1") return;

  if (!cron) {
    console.warn("⚠️ ENABLE_REPORT_DIGEST=1 but node-cron is not installed");
    return;
  }

  const tz = process.env.REPORT_DIGEST_TZ || "Pacific/Honolulu";
  const cronExpr = process.env.REPORT_DIGEST_CRON || "5 9 * * *"; // 09:05 daily by default
  const scriptPath = path.join(__dirname, "scripts", "sendReportDigest.js");

  if (!fs.existsSync(scriptPath)) {
    console.warn("⚠️ Report digest script not found:", scriptPath);
    return;
  }

  const runOnce = () => {
    console.log("📣 [report-digest] starting...", {
      to: process.env.REPORT_DIGEST_TO || "(default)",
      cronExpr,
      tz,
      scriptPath,
      sendEmpty: process.env.REPORT_DIGEST_SEND_EMPTY === "1",
    });

    const child = spawn(process.execPath, [scriptPath], {
      stdio: "inherit",
      env: { ...process.env },
    });

    child.on("exit", (code) =>
      console.log("📣 [report-digest] exit:", code)
    );
    child.on("error", (err) =>
      console.warn("⚠️ [report-digest] failed to spawn:", err.message)
    );
  };

  if (String(process.env.REPORT_DIGEST_RUN_ON_BOOT || "0") === "1") {
    setTimeout(runOnce, 120_000);
  }

  cron.schedule(cronExpr, runOnce, { timezone: tz });
  console.log(`✅ Report digest scheduled (${cronExpr} ${tz})`);
}


/* ───────────────── Media worker (optional / discouraged on Render) ───────────────── */
let mediaWorkerChild = null;

function startMediaWorkerIfEnabled() {
  // 🔒 Default: DO NOT run worker inside web on Render (you’re creating a dedicated worker service).
  // If you truly want it, set BOTH:
  //   RUN_MEDIA_WORKER_IN_WEB=1 and ALLOW_INPROCESS_WORKER=1
  if (IS_RENDER && String(process.env.ALLOW_INPROCESS_WORKER || "0") !== "1") {
    return;
  }

  if (process.env.RUN_MEDIA_WORKER_IN_WEB !== "1") return;
  if (String(process.env.WORKERS_ENABLED || "").toLowerCase() !== "true") return;
  if (mediaWorkerChild) return;

  const workerPath = path.join(__dirname, "workers", "mediaWorker.js");
  if (!fs.existsSync(workerPath)) {
    console.warn("⚠️ media worker file not found:", workerPath);
    return;
  }

  console.log("🧵 Starting media worker alongside web server:", workerPath);

  mediaWorkerChild = spawn(process.execPath, [workerPath], {
    stdio: "inherit",
    env: {
      ...process.env,
      QUEUE_NAME:
        process.env.MEDIA_QUEUE_NAME || process.env.QUEUE_NAME || "media-jobs",
    },
  });

  mediaWorkerChild.on("exit", (code, signal) => {
    console.warn("⚠️ media worker exited:", { code, signal });
    mediaWorkerChild = null;
  });

  mediaWorkerChild.on("error", (err) => {
    console.warn("⚠️ media worker failed to start:", err?.message || err);
    mediaWorkerChild = null;
  });
}

/* ───────────────── Main boot ───────────────── */
(async () => {
  /* DB bootstrap */
  try {
    const boot = require("./db/bootstrap");
    if (boot?.initDb) await boot.initDb();
  } catch (e) {
    console.warn("⚠️ initDb:", e.message);
  }

  /* Express app */
  const app = typeof createApp === "function" ? createApp() : express();
  app.set("trust proxy", 1);

  scheduleOrphanSweeper();
  scheduleTrashPurge();
  scheduleReportDigest();
  startMediaWorkerIfEnabled();
  

  /* CORS */
  const ALLOWED_HEADERS = [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "baggage",
    "sentry-trace",
    "x-admin-key",
    "x-auth-token",
    "X-Auth-Token",
  ];

  const corsOptions = {
    origin: originFn,
    credentials: true,
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: ["Authorization"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  };

  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));

  /* Prometheus */
  const client = require("prom-client");
  client.collectDefaultMetrics({ prefix: "snurfed_", register: client.register });

  const httpRequestDuration = new client.Histogram({
    name: "snurfed_http_request_duration_seconds",
    help: "Duration of HTTP requests",
    labelNames: ["method", "route", "code"],
    buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  });

  app.use((req, res, next) => {
    if (req.path.startsWith("/healthz")) return next();
    const end = httpRequestDuration.startTimer();
    res.on("finish", () => {
      end({
        method: req.method,
        route: req.route?.path || req.baseUrl || req.path,
        code: String(res.statusCode),
      });
    });
    next();
  });

  app.get("/metrics", async (_req, res) => {
    res.set("Content-Type", client.register.contentType);
    res.end(await client.register.metrics());
  });

  /* Sentry middleware */
  if (hasSentry && Sentry) {
    app.use(Sentry.Handlers.requestHandler());
    app.use(Sentry.Handlers.tracingHandler());
  }

  /* ─────────────────────────── UPLOADS (server.js owns this on Render) ─────────────────────────── */

  const UPLOADS_ROOT =
    (process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()) ||
    "/mnt/snurfed-uploads";

  const CHAT_UPLOADS_DIR = path.join(UPLOADS_ROOT, "chat");

  const PUBLIC_UPLOAD_BASE = String(process.env.PUBLIC_UPLOAD_BASE || "")
    .trim()
    .replace(/\/+$/, "");

  const hasPublicUploadBase = !!PUBLIC_UPLOAD_BASE;

  function toPublicUrl(key) {
    const encoded = String(key || "")
      .replace(/^\/+/, "")
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");
    return `${PUBLIC_UPLOAD_BASE}/${encoded}`;
  }

  try {
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    fs.mkdirSync(CHAT_UPLOADS_DIR, { recursive: true });
  } catch (e) {
    console.warn("[uploads] mkdir:", e.message);
  }

  /* 1️⃣ /uploads/chat — always highest priority */
  app.all("/uploads/chat/:name", (req, res) => {
    const safe = path.basename(req.params.name || "");
    const full = path.join(CHAT_UPLOADS_DIR, safe);

    fs.stat(full, (err, stats) => {
      if (!err && stats?.isFile()) return res.sendFile(full);
      if (hasPublicUploadBase)
        return res.redirect(302, toPublicUrl(`chat/${safe}`));
      return res.status(404).send("chat file not found");
    });
  });

  /* 2️⃣ Debug route */
  app.get("/debug/chat-file/:name", (req, res) => {
    const safe = path.basename(req.params.name || "");
    const full = path.join(CHAT_UPLOADS_DIR, safe);

    fs.stat(full, (err, stats) => {
      if (err || !stats?.isFile()) {
        return res.status(404).json({ ok: false, error: err?.message, full });
      }
      res.json({ ok: true, full, size: stats.size });
    });
  });

 /* 2.5️⃣ Remote-first for big MP4/MOV (GET + HEAD) */
app.use("/uploads", (req, res, next) => {
  try {
    if (!hasPublicUploadBase) return next();
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    // req.path inside this mount is like "/1766...mp4"
    const p = String(req.path || "");
    if (!/\.(mp4|mov)$/i.test(p)) return next();

    const key = p.replace(/^\/+/, "");

    // ✅ Cache the redirect so clients don't pay the 302 on every swipe
    res.setHeader("Cache-Control", "public, max-age=86400"); // 1 day

    return res.redirect(302, toPublicUrl(key));
  } catch {
    return next();
  }
});


  /* 3️⃣ Generic uploads (HLS, thumbnails, images, etc.) */
  app.use(
    "/uploads",
    (req, res, next) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader(
        "Access-Control-Expose-Headers",
        "Content-Range,Accept-Ranges,Content-Length"
      );
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Range, Content-Type, Authorization"
      );
      if (req.method === "OPTIONS") return res.sendStatus(204);
      next();
    },
    express.static(UPLOADS_ROOT, {
      fallthrough: true,
      setHeaders(res, filePath) {
        const lower = String(filePath || "").toLowerCase();
    
        // ✅ Caching:
        // - HLS playlists should refresh frequently
        // - Segments + mp4/mov + images/thumbnails should cache hard
        if (lower.endsWith(".m3u8")) {
          res.setHeader("Cache-Control", "public, max-age=30, must-revalidate");
        } else {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
    
        // ✅ Helpful for cross-origin media playback
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    
        // ✅ Content-Types (keep your existing behavior)
        if (lower.endsWith(".m3u8")) {
          res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
          return;
        }
        if (lower.endsWith(".ts")) {
          res.setHeader("Content-Type", "video/mp2t");
          return;
        }
        if (lower.endsWith(".mov")) {
          res.setHeader("Content-Type", "video/quicktime");
          return;
        }
    
        const guessed = mime.lookup(lower);
        if (guessed) res.setHeader("Content-Type", guessed);
      },
    })
    
  );

  /* 4️⃣ Profile pictures */
  app.use(
    "/uploads/profile_pictures",
    express.static(path.join(UPLOADS_ROOT, "profile"))
  );
  app.use(
    "/uploads/profile_pics",
    express.static(path.join(UPLOADS_ROOT, "profile"))
  );

  /* Final fallback: if not served locally, redirect to R2 */
  app.all("/uploads/*", (req, res) => {
    if (!hasPublicUploadBase) return res.status(404).send("upload not found");

    if (req.method !== "GET" && req.method !== "HEAD") {
      return res.status(404).send("upload not found");
    }

    let key = String(req.params[0] || "").replace(/^\/+/, "");

    // Optional alias rewrite
    if (
      key.startsWith("profile_pictures/") ||
      key.startsWith("profile_pics/")
    ) {
      const fname = path.basename(key);
      key = `profile/${fname}`;
    }
        // ✅ Cache fallback redirects too (prevents repeated 302s)
        res.setHeader("Cache-Control", "public, max-age=86400"); // 1 day


    return res.redirect(302, toPublicUrl(key));
  });


  /* ─────────────────────────── BASIC ROUTES ─────────────────────────── */
  // ─────────────────────────── QR SMART LINKS ───────────────────────────
  // These must exist on snurfed.com so iOS Camera QR scans hit a valid URL.
  // Universal Links will open the app if installed; otherwise web loads this and redirects.

  app.get("/qr/profile/:userId", (req, res) => {
    const { userId } = req.params;

    // guard: only numeric ids
    if (!/^\d+$/.test(String(userId))) return res.redirect(302, "/");

    // Redirect to the canonical route (React + Universal Links handle app opening)
    return res.redirect(302, `/profile/${encodeURIComponent(userId)}?from=qr`);
  });

  // (optional) username QR support later:
  // app.get("/qr/u/:handle", (req, res) => {
  //   const handle = String(req.params.handle || "").replace(/^@/, "");
  //   if (!handle) return res.redirect(302, "/");
  //   return res.redirect(302, `/@${encodeURIComponent(handle)}?from=qr`);
  // });


  app.get("/", (_req, res) => res.send("OK"));

  /* ─────────────────────────── HEALTH CHECKS ─────────────────────────── */
  app.get("/healthz", (_req, res) => res.json({ ok: true }));

  app.get("/healthz/deep", async (_req, res) => {
    const checks = { ok: true };

    try {
      const { rows } = await pool.query("SELECT 1 AS ok");
      checks.db = rows?.[0]?.ok === 1 ? "ok" : "bad";
    } catch (e) {
      checks.ok = false;
      checks.db = e.message;
    }

    try {
      const tmp = path.join(UPLOADS_ROOT, `.h-${Date.now()}`);
      fs.writeFileSync(tmp, "ok");
      fs.unlinkSync(tmp);
      checks.uploads = "writable";
    } catch (e) {
      checks.ok = false;
      checks.uploads = e.message;
    }

    try {
      const { stdout } = await execFileP("ffmpeg", ["-version"], {
        timeout: 3000,
      });
      checks.ffmpeg = /ffmpeg/i.test(stdout) ? "ok" : "bad";
    } catch (e) {
      checks.ok = false;
      checks.ffmpeg = e.message;
    }

    checks.memory = {
      freeMB: Math.round(os.freemem() / 1024 / 1024),
      totalMB: Math.round(os.totalmem() / 1024 / 1024),
      load1m: os.loadavg()[0],
    };

    return checks.ok ? res.json(checks) : res.status(500).json(checks);
  });

  /* ─────────────────────────── API ROUTES ─────────────────────────── */
  const safeMount = (label, fn) => {
    try {
      app.use("/api", fn);
      console.log(`✅ Mounted ${label}`);
    } catch (e) {
      console.warn(`⚠️ Missing ${label}:`, e.message);
    }
  };

  safeMount("profile", require("./routes/profile"));
  safeMount("settings", require("./routes/settings"));
  safeMount("surfers", require("./routes/surfers")({ pool, authenticateToken }));

  try {
    const spotsMod = require("./routes/spots");
    const spotsRouter =
      typeof spotsMod === "function" ? spotsMod() : spotsMod;
    app.use("/api", spotsRouter);
    console.log("✅ Mounted spots");
  } catch (e) {
    console.warn("⚠️ Missing spots:", e.message);
  }
  
  /* ─────────────────────────── DISCOVER ALIAS (back-compat) ───────────────────────────
   * Some clients call GET /api/discover.
   * Forward to existing endpoints:
   *  - username/q search -> /api/users/search?q=
   *  - spotName -> /api/surfers/at-spot-name?spotName=
   *  - default -> /api/surfers/nearby
   * Uses 307 so Authorization header is preserved.
   */
  app.get("/api/discover", (req, res) => {
    const spotName = String(req.query.spotName || req.query.spot || "").trim();
    const q = String(req.query.q || req.query.username || "").trim();

    if (q) {
      return res.redirect(307, `/api/users/search?q=${encodeURIComponent(q)}`);
    }
    if (spotName) {
      return res.redirect(
        307,
        `/api/surfers/at-spot-name?spotName=${encodeURIComponent(spotName)}`
      );
    }
    return res.redirect(307, `/api/surfers/nearby`);
  });




/* ─────────────────────────── ACCOUNT DELETION (Apple compliance) ───────────────────────────
 * iOS App Review requires in-app account deletion if your app supports account creation.
 * Frontend calls: DELETE /api/users/me (preferred)
 * This implementation:
 *  - Requires auth
 *  - Best-effort deletes user data across common tables (only if they exist)
 *  - Deletes the user row
 *  - Attempts to remove local upload files if present (R2/remote deletion handled elsewhere)
 */

const requireAuth = (req, res, next) => {
  try {
    if (typeof authenticateToken !== "function") {
      return res.status(501).json({ error: "Auth middleware not configured" });
    }
    return authenticateToken(req, res, next);
  } catch (e) {
    return res.status(500).json({ error: "Auth middleware error" });
  }
};

function getAuthedUserId(req) {
  const raw =
    req?.user?.id ??
    req?.user?.userId ??
    req?.user?.user_id ??
    req?.userId ??
    req?.user_id ??
    null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

async function columnsFor(client, tableName) {
  const { rows } = await client.query(
    `
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = $1
    `,
    [tableName]
  );
  return new Set((rows || []).map((r) => String(r.column_name)));
}

function qIdent(name) {
  // Very small identifier sanitizer for known table/column names
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error("Bad identifier");
  return '"' + name.replace(/"/g, '""') + '"';
}

function extractUploadKeysFromValue(v) {
  const out = [];
  if (!v) return out;

  const add = (u) => {
    if (!u) return;
    const s = String(u).trim();
    if (!s) return;

    // If it's a full URL, take pathname
    try {
      if (/^https?:\/\//i.test(s)) {
        const u2 = new URL(s);
        const p = u2.pathname || "";
        const idx = p.indexOf("/uploads/");
        if (idx >= 0) {
          out.push(p.slice(idx + "/uploads/".length).replace(/^\/+/, ""));
          return;
        }
        // sometimes stored as "/uploads/..."
        if (p.startsWith("/uploads/")) {
          out.push(p.slice("/uploads/".length).replace(/^\/+/, ""));
          return;
        }
        return;
      }
    } catch {}

    if (s.startsWith("/uploads/")) {
      out.push(s.slice("/uploads/".length).replace(/^\/+/, ""));
      return;
    }
    if (s.startsWith("uploads/")) {
      out.push(s.slice("uploads/".length).replace(/^\/+/, ""));
      return;
    }
    // If it looks like an uploads key already (e.g. "hls/123/master.m3u8")
    if (s.includes("/") && !s.includes(" ")) out.push(s.replace(/^\/+/, ""));
  };

  if (Array.isArray(v)) {
    v.forEach(add);
    return out;
  }

  if (typeof v === "object") {
    // Walk common keys without deep recursion (keep it safe)
    const keys = [
      "video_url",
      "videoUrl",
      "poster_url",
      "posterUrl",
      "hls_master_url",
      "hlsMasterUrl",
      "thumbnailUrl",
      "thumb_url",
      "image_url",
      "imageUrl",
      "url",
      "path",
    ];
    keys.forEach((k) => add(v?.[k]));
    return out;
  }

  add(v);
  return out;
}

async function bestEffortDeleteLocalUploads(keys) {
  if (!keys?.length) return { deleted: 0 };
  let deleted = 0;

  for (const key of Array.from(new Set(keys)).slice(0, 5000)) {
    try {
      const safeKey = String(key).replace(/^\/+/, "");
      if (!safeKey) continue;
      const abs = path.join(UPLOADS_ROOT, safeKey);

      // Prevent path escape
      if (!abs.startsWith(path.join(UPLOADS_ROOT, path.sep)) && abs !== UPLOADS_ROOT) continue;

      // If it's an HLS directory key, attempt to remove its parent folder
      if (safeKey.startsWith("hls/")) {
        const parts = safeKey.split("/").filter(Boolean);
        if (parts.length >= 2) {
          const dir = path.join(UPLOADS_ROOT, "hls", parts[1]);
          if (fs.existsSync(dir)) {
            fs.rmSync(dir, { recursive: true, force: true });
            deleted++;
            continue;
          }
        }
      }

      if (fs.existsSync(abs)) {
        const st = fs.statSync(abs);
        if (st.isDirectory()) {
          fs.rmSync(abs, { recursive: true, force: true });
        } else {
          fs.rmSync(abs, { force: true });
        }
        deleted++;
      }
    } catch {
      // ignore file delete errors (best-effort)
    }
  }

  return { deleted };
}

async function purgeUserData(client, userId) {
  const warnings = [];
  const uploadKeys = [];

  // Collect file keys from known media tables (if present)
  const mediaTables = [
    { table: "videos", userCols: ["user_id", "owner_user_id", "uploader_id"] },
    { table: "media", userCols: ["user_id", "owner_user_id", "uploader_id"] },
  ];

  for (const mt of mediaTables) {
    const cols = await columnsFor(client, mt.table);
    if (!cols.size) continue;
    const userCol = mt.userCols.find((c) => cols.has(c));
    if (!userCol) continue;

    const fileCols = [
      "video_url",
      "poster_url",
      "hls_master_url",
      "image_url",
      "photo_url",
      "thumbnail_url",
      "thumb_url",
      "url",
      "path",
      "file_path",
      "metadata",
    ].filter((c) => cols.has(c));

    const selectCols = ["id"].concat(fileCols).map(qIdent).join(", ");
    const sql = `SELECT ${selectCols} FROM ${qIdent(mt.table)} WHERE ${qIdent(userCol)} = $1`;

    try {
      const { rows } = await client.query(sql, [userId]);
      (rows || []).forEach((r) => {
        fileCols.forEach((c) => {
          uploadKeys.push(...extractUploadKeysFromValue(r?.[c]));
        });
      });
    } catch (e) {
      warnings.push(`[collect] ${mt.table}: ${e.message}`);
    }
  }

  // Best-effort deletes in common tables referencing the user
  const TABLES = [
    { table: "notifications", userCols: ["user_id"] },
    { table: "messages", userCols: ["sender_id", "receiver_id", "from_user_id", "to_user_id", "user_id"] },
    { table: "follow_requests", userCols: ["from_user_id", "to_user_id", "requester_id", "target_id", "follower_id", "following_id", "user_id"] },
    { table: "follows", userCols: ["follower_id", "following_id", "user_id", "target_user_id"] },
    { table: "blocked_users", userCols: ["blocker_id", "blocked_id", "user_id", "blocked_user_id"] },
    { table: "user_blocks", userCols: ["blocker_id", "blocked_id", "user_id", "blocked_user_id"] },
    { table: "saved_media", userCols: ["user_id"] },
    { table: "saved_items", userCols: ["user_id"] },
    { table: "video_likes", userCols: ["user_id"] },
    { table: "video_comments", userCols: ["user_id"] },
    { table: "likes", userCols: ["user_id"] },
    { table: "comments", userCols: ["user_id"] },
    { table: "stories", userCols: ["user_id"] },
    { table: "push_tokens", userCols: ["user_id"] },
    { table: "device_tokens", userCols: ["user_id"] },
    { table: "user_settings", userCols: ["user_id"] },
    { table: "settings", userCols: ["user_id"] },
    { table: "profiles", userCols: ["user_id"] },
    { table: "profile", userCols: ["user_id"] },
    { table: "user_profiles", userCols: ["user_id"] },
    { table: "password_reset_tokens", userCols: ["user_id"] },
    { table: "email_change_tokens", userCols: ["user_id"] },
    { table: "sessions", userCols: ["user_id"] },

    // Media tables last (we already collected keys above)
    { table: "stories_media", userCols: ["user_id"] },
    { table: "media_likes", userCols: ["user_id"] },
    { table: "media_comments", userCols: ["user_id"] },
    { table: "videos", userCols: ["user_id", "owner_user_id", "uploader_id"] },
    { table: "media", userCols: ["user_id", "owner_user_id", "uploader_id"] },
  ];

  for (const t of TABLES) {
    const cols = await columnsFor(client, t.table);
    if (!cols.size) continue;

    const present = t.userCols.filter((c) => cols.has(c));
    if (!present.length) continue;

    const where = present.map((c) => `${qIdent(c)} = $1`).join(" OR ");
    const sql = `DELETE FROM ${qIdent(t.table)} WHERE ${where}`;

    // Use SAVEPOINT so one table failure doesn't kill the whole deletion
    try {
      await client.query("SAVEPOINT sp_userdel");
      await client.query(sql, [userId]);
      await client.query("RELEASE SAVEPOINT sp_userdel");
    } catch (e) {
      try {
        await client.query("ROLLBACK TO SAVEPOINT sp_userdel");
        await client.query("RELEASE SAVEPOINT sp_userdel");
      } catch {}
      warnings.push(`[delete] ${t.table}: ${e.message}`);
    }
  }

  // Delete the user row (required)
  const userTableCandidates = ["users", "app_users"];
  let deletedUser = false;

  for (const ut of userTableCandidates) {
    const cols = await columnsFor(client, ut);
    if (!cols.size) continue;
    if (!cols.has("id")) continue;

    try {
      await client.query(`DELETE FROM ${qIdent(ut)} WHERE ${qIdent("id")} = $1`, [userId]);
      deletedUser = true;
      break;
    } catch (e) {
      warnings.push(`[delete] ${ut}: ${e.message}`);
    }
  }

  return { deletedUser, warnings, uploadKeys };
}

const deleteAccountHandler = async (req, res) => {
  const userId = getAuthedUserId(req);
  if (!userId) return res.status(401).json({ error: "Unauthorized" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { deletedUser, warnings, uploadKeys } = await purgeUserData(client, userId);

    if (!deletedUser) {
      await client.query("ROLLBACK");
      return res.status(500).json({
        error: "Account deletion failed: user row not deleted",
        userId,
        warnings,
        hint: "Ensure you have a public.users table with primary key id (or adjust server.js userTableCandidates).",
      });
    }

    await client.query("COMMIT");

    // Best-effort local file cleanup (won't touch R2/remote unless stored locally)
    const fileResult = await bestEffortDeleteLocalUploads(uploadKeys);

    return res.status(200).json({
      ok: true,
      userId,
      deleted_local_files: fileResult.deleted,
      warnings,
    });
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    console.error("[delete-account] failed", e);
    return res.status(500).json({ error: "Account deletion failed", details: e.message });
  } finally {
    client.release();
  }
};

app.delete("/api/users/me", requireAuth, deleteAccountHandler);
// Optional alias (in case any older client expects this)
app.post("/api/users/delete", requireAuth, deleteAccountHandler);



  try {
    app.use("/api/videos", require("./routes/videoLikes"));
    console.log("✅ Mounted videoLikes under /api/videos");
  } catch (e) {
    console.warn("⚠️ Missing videoLikes:", e.message);
  }

  try {
    app.use("/api/videos", require("./routes/videoComments"));
    console.log("✅ Mounted videoComments under /api/videos");
  } catch (e) {
    console.warn("⚠️ Missing videoComments:", e.message);
  }

  safeMount("interactions", require("./routes/interactions"));
  safeMount("mediaTestJob", require("./routes/mediaTestJob"));
  safeMount("mediaEnqueue", require("./routes/mediaEnqueue"));

  try {
    const savedMediaRoutes = require("./routes/savedMedia");
    app.use("/api/saved-media", savedMediaRoutes({ pool, authenticateToken }));
  } catch (e) {
    console.warn("⚠️ saved-media:", e.message);
  }

  safeMount("market", require("./routes/market"));

  try {
    const storiesRouter = require("./routes/stories")({
      pool,
      authenticateToken,
    });
    app.use("/api", storiesRouter);
    console.log("✅ Mounted stories");
  } catch (e) {
    console.warn("⚠️ stories:", e.message);
  }

  // Spot Stories feed (24h)
  app.get("/api/stories/feed", async (req, res) => {
    try {
      const rawSport = (req.query.sport || "").toLowerCase();
      let sportFilter = null;
      if (rawSport === "surf") sportFilter = "surf";
      if (rawSport === "ski" || rawSport === "snow") sportFilter = "ski";

      const spotKeyFilter = req.query.spotKey || req.query.spot_key || null;

      const { rows } = await pool.query(
        `
        SELECT
          s.spot_key,
          COUNT(*) AS story_count,
          MAX(s.created_at) AS last_story_at,
          COALESCE(MAX(m.sport), 'surf') AS sport,
          COALESCE(MAX(m.spot_name), MAX(m.name)) AS spot_name,
          COALESCE(MAX(m.region), MAX(m.city_region)) AS region,
          COALESCE(MAX(m.city), '') AS city,
          COALESCE(MAX(m.state), '') AS state,
          COALESCE(MAX(m.country), '') AS country,
          MAX(m.lat) AS lat,
          MAX(m.lng) AS lng
        FROM stories s
        LEFT JOIN media m ON m.id = s.media_id
        WHERE s.created_at >= NOW() - INTERVAL '24 hours'
          AND ($1::text IS NULL OR m.sport = $1::text)
          AND ($2::text IS NULL OR s.spot_key = $2::text)
        GROUP BY s.spot_key
        ORDER BY last_story_at DESC
        LIMIT 200
        `,
        [sportFilter, spotKeyFilter]
      );

      const items = rows.map((r) => ({
        spot_key: r.spot_key,
        spot_name: r.spot_name || r.spot_key,
        sport: (r.sport || "").toLowerCase(),
        region:
          r.region ||
          [r.city, r.state || r.country].filter(Boolean).join(", "),
        country_or_state: r.country || r.state || null,
        story_count: Number(r.story_count || 0),
        last_story_at: r.last_story_at,
        lat: r.lat != null ? Number(r.lat) : null,
        lng: r.lng != null ? Number(r.lng) : null,
      }));

      res.json({ items });
    } catch (err) {
      console.error("[stories] /api/stories/feed failed", err);
      res.status(500).json({ error: "Failed to load stories feed" });
    }
  });

  safeMount("dataFiles", require("./routes/dataFiles"));

  try {
    const pushRouter = require("./routes/push")({ pool, authenticateToken });
    app.use("/api/push", pushRouter);
    console.log("✅ Mounted push");
  } catch (e) {
    console.warn("⚠️ push:", e.message);
  }

  if (healthRoutes) safeMount("extra health routes", healthRoutes);

  /* ─────────────────────────── SOCKET.IO ─────────────────────────── */
  const server = http.createServer(app);

  try {
    let io = null;

    // NOTE: typeof on an undeclared identifier is safe
    if (typeof createSocketServer === "function") {
      const cs = require("./sockets");
      io = cs.createSocketServer(server, {
        path: "/socket.io",
        cors: corsOptions,
      });
      app.set("io", io);
      if (typeof attachSocketRoutes === "function") {
        attachSocketRoutes(app, io);
      }
    } else if (IOServer) {
      io = new IOServer(server, {
        path: "/socket.io",
        cors: corsOptions,
        transports: ["websocket", "polling"],
      });
      app.set("io", io);
    }


    // follow routes need io
    try {
      const followRouter = require("./routes/follow")(pool);
      app.use("/api", followRouter);
      console.log("✅ Mounted follow");
    } catch (e) {
      console.warn("⚠️ follow:", e.message);
    }

    // alerts require io
    try {
      const alertsMod = require("./routes/alerts");
      const alertsRouter =
        typeof alertsMod === "function" ? alertsMod(pool, io) : alertsMod;
      app.use("/api/alerts", alertsRouter);
      console.log("✅ Mounted alerts");
    } catch (e) {
      console.warn("⚠️ alerts:", e.message);
    }
  } catch (e) {
    console.warn("⚠️ Socket.IO failed:", e.message);
    if (Sentry) Sentry.captureException(e);
  }

  /* ─────────────────────────── START SERVER ─────────────────────────── */
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 Server running at http://0.0.0.0:${PORT}`);
    console.log(`📦 Upload root:     ${UPLOADS_ROOT}`);
    console.log(`📁 Chat folder:     ${CHAT_UPLOADS_DIR}`);
    console.log(`🌐 PUBLIC_UPLOAD_BASE: ${PUBLIC_UPLOAD_BASE || "(unset)"}`);
    console.log(
      `🌐 SERVER_JS_OWNS_UPLOADS: ${process.env.SERVER_JS_OWNS_UPLOADS || "(unset)"}`
    );
  });

  /* ─────────────────────────── ERROR HANDLING ─────────────────────────── */
  if (hasSentry && Sentry) {
    app.use(Sentry.Handlers.errorHandler());
  }

  app.use((err, _req, res, _next) => {
    console.error("[error]", err.message);
    res.status(500).json({ error: "Internal Server Error" });
  });

  /* ─────────────────────────── graceful shutdown ─────────────────────────── */
  const shutdown = async (sig) => {
    console.log(`[shutdown] ${sig} received`);
    try {
      if (mediaWorkerChild) {
        mediaWorkerChild.kill("SIGTERM");
        mediaWorkerChild = null;
      }
    } catch {}
    try {
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
})();