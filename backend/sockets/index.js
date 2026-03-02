// backend/sockets/index.js
"use strict";

const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const {
  ALLOWED_ORIGINS = [],
  IS_PROD = process.env.NODE_ENV === "production",
  SECRET_KEY = process.env.JWT_SECRET || process.env.SECRET_KEY,
} = require("../config/env");

// Shared Postgres pool so we can update users.is_online / last_seen_at
const pool = require("../db");

/**
 * Best-effort helper to mark a user online.
 */
async function markUserOnline(userId) {
  if (!userId || !pool) return;
  try {
    await pool.query(
      `
        UPDATE users
        SET is_online = TRUE,
            last_seen_at = NOW()
        WHERE id = $1
      `,
      [userId]
    );
    if (!IS_PROD) console.log("🟢 markUserOnline:", userId);
  } catch (err) {
    if (!IS_PROD) console.warn("⚠️  markUserOnline failed:", err.message || err);
  }
}

/**
 * Best-effort helper to mark a user offline.
 */
async function markUserOffline(userId) {
  if (!userId || !pool) return;
  try {
    await pool.query(
      `
        UPDATE users
        SET is_online = FALSE,
            last_seen_at = NOW()
        WHERE id = $1
      `,
      [userId]
    );
    if (!IS_PROD) console.log("🔴 markUserOffline:", userId);
  } catch (err) {
    if (!IS_PROD) console.warn("⚠️  markUserOffline failed:", err.message || err);
  }
}

// Privacy-friendly token mask for logs
function mask(str, { showStart = 4, showEnd = 4 } = {}) {
  if (!str || typeof str !== "string") return str;
  const s = str.trim();
  if (s.length <= showStart + showEnd) return "****";
  return `${s.slice(0, showStart)}…${s.slice(-showEnd)}`;
}

// Extract token from handshake (auth preferred, headers fallback)
function extractHandshakeToken(socket) {
  const hdrAuth =
    socket.handshake.headers["authorization"] ||
    socket.handshake.headers["Authorization"];

  const hdrX =
    socket.handshake.headers["x-auth"] ||
    socket.handshake.headers["x-auth-token"] ||
    socket.handshake.headers["X-Auth-Token"];

  const authTok = socket.handshake.auth?.token;

  if (!IS_PROD) {
    if (hdrAuth) console.log("🔐 WS hdr Authorization:", mask(String(hdrAuth)));
    if (hdrX) console.log("🔐 WS hdr X-Auth:", mask(String(hdrX)));
    if (authTok) console.log("🔐 WS auth.token:", mask(String(authTok)));
  }

  const raw =
    (typeof authTok === "string" && authTok) ||
    (typeof hdrAuth === "string" && hdrAuth.replace(/^Bearer\s+/i, "")) ||
    (typeof hdrX === "string" && hdrX) ||
    null;

  return raw && typeof raw === "string" ? raw.trim() : null;
}

function decodeUserIdFromToken(token) {
  if (!token || !SECRET_KEY) return null;
  try {
    const decoded = jwt.verify(String(token), SECRET_KEY);
    const uid = decoded.userId ?? decoded.id ?? decoded.user_id ?? null;
    return uid != null ? Number(uid) : null;
  } catch (e) {
    if (!IS_PROD) console.log("❌ WS token invalid:", e.message);
    return null;
  }
}

/**
 * Create and configure a Socket.IO server.
 *
 * IMPORTANT FIXES:
 * 1) Do NOT let caller opts overwrite our CORS allowlist silently.
 *    (Your old code had `...opts` last, so it could override cors/origin.)
 * 2) Provide a safe default transports list.
 * 3) Add optional auth refresh + WebRTC relays here so server.js doesn't duplicate handlers.
 */
function createSocketServer(server, opts = {}) {
  // Normalize ALLOWED_ORIGINS to an array
  const allowList = Array.isArray(ALLOWED_ORIGINS)
    ? ALLOWED_ORIGINS
    : String(ALLOWED_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

  // Build our cors allowlist function
  const allowlistCors = {
    origin: (origin, cb) => {
      // Allow server-to-server/no-origin and localhost in dev
      if (!origin) return cb(null, true);
      if (!IS_PROD) return cb(null, true);
      if (allowList.includes(origin)) return cb(null, true);
      // Common localhost dev origins (belt & suspenders if misconfigured)
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
        return cb(null, true);
      return cb(new Error("Not allowed by CORS"));
    },
    credentials: true,
  };

  /**
   * ✅ Critical: merge opts WITHOUT letting it override our allowlist cors
   * If server.js passes corsOptions, we still keep it, but we make sure
   * it doesn't accidentally block origins your web app needs.
   *
   * Recommendation: keep allowlistCors unless you *intentionally* override.
   */
  const merged = { ...opts };

  // Always force path to what caller passes or default
  merged.path = opts.path || "/ws";

  // Prefer our allowlist cors unless caller explicitly provided one.
  // If caller provided corsOptions, keep it BUT ensure it has an origin fn.
  if (!merged.cors) {
    merged.cors = allowlistCors;
  } else {
    // If caller passed a cors object, ensure it has origin + credentials
    if (typeof merged.cors.origin !== "function" && !Array.isArray(merged.cors.origin)) {
      merged.cors.origin = allowlistCors.origin;
    }
    if (typeof merged.cors.credentials !== "boolean") {
      merged.cors.credentials = true;
    }
  }

  // Ensure transports default (caller can override)
  if (!merged.transports) merged.transports = ["websocket", "polling"];

  const io = new Server(server, merged);

  // Decode token (best-effort) at handshake time
  io.use((socket, next) => {
    try {
      const raw = extractHandshakeToken(socket);
      const uid = decodeUserIdFromToken(raw);
      if (uid) {
        socket.userId = uid;
        if (!IS_PROD) console.log("👤 WS decoded userId:", socket.userId);
      }
    } catch (e) {
      if (!IS_PROD) console.log("❌ WS middleware error:", e.message);
    }
    next();
  });

  io.on("connection", (socket) => {
    let uid = socket.userId || null;

    if (!IS_PROD) {
      console.log("🔗 WS connected id=", socket.id, " userId=", uid ?? "(unknown)");
    }

    const joinUserRooms = (userId) => {
      const id = Number(userId);
      if (!Number.isFinite(id) || id <= 0) return;

      socket.join(`user:${id}`); // new scheme
      socket.join(`user_${id}`); // legacy scheme

      if (!IS_PROD) {
        console.log(`📡 ${socket.id} joined rooms user:${id} & user_${id}`);
      }
    };

    if (uid) {
      joinUserRooms(uid);
      markUserOnline(uid);
    }

    // Accept both modern & legacy client join calls
    socket.on("join", joinUserRooms);
    socket.on("joinRoom", joinUserRooms);

    // Optional auth refresh (frontend emits this sometimes)
    socket.on("auth:refresh", ({ token } = {}) => {
      try {
        const nextUid = decodeUserIdFromToken(token);
        if (!nextUid) return;

        uid = nextUid;
        socket.userId = nextUid;

        joinUserRooms(nextUid);
        markUserOnline(nextUid);

        socket.emit("auth:refreshed", { ok: true, userId: nextUid });

        if (!IS_PROD) console.log("🔄 auth:refresh ok userId=", nextUid, "socket=", socket.id);
      } catch (e) {
        if (!IS_PROD) console.warn("⚠️ auth:refresh failed:", e.message);
      }
    });

    // Legacy message relay + new event/room
    socket.on("sendMessage", (msg = {}) => {
      const to = msg.receiver_id ?? msg.to_user_id ?? msg.to;
      if (!to) return;

      io.to(`user_${to}`).emit("newMessage", msg);   // legacy
      io.to(`user:${to}`).emit("message:new", msg);  // new
    });

    // Typing indicators passthrough
    socket.on("typing", ({ to, from, listing_id = null, shop_id = null } = {}) => {
      if (!to || !from) return;
      const payload = { from, listing_id, shop_id };
      io.to(`user_${to}`).emit("typing", payload); // legacy
      io.to(`user:${to}`).emit("typing", payload); // new
    });

    // ✅ WebRTC signaling passthrough (move here so server.js doesn't duplicate)
    socket.on("rtc:offer", (payload = {}) => {
      const { to, from, sdp } = payload;
      if (!to || !sdp) return;
      io.to(`user:${to}`).to(`user_${to}`).emit("rtc:offer", { from, sdp });
    });

    socket.on("rtc:answer", (payload = {}) => {
      const { to, from, sdp } = payload;
      if (!to || !sdp) return;
      io.to(`user:${to}`).to(`user_${to}`).emit("rtc:answer", { from, sdp });
    });

    socket.on("rtc:candidate", (payload = {}) => {
      const { to, from, candidate } = payload;
      if (!to || !candidate) return;
      io.to(`user:${to}`).to(`user_${to}`).emit("rtc:candidate", { from, candidate });
    });

    socket.on("rtc:end", (payload = {}) => {
      const { to, from } = payload;
      if (!to) return;
      io.to(`user:${to}`).to(`user_${to}`).emit("rtc:end", { from });
    });

    // Hello payload for sanity checks
    socket.emit("socket:hello", { ok: true, userId: uid || null });

    socket.on("disconnect", (reason) => {
      if (!IS_PROD) {
        console.log("❌ WS disconnected", socket.id, "userId=", uid ?? "(unknown)", "reason=", reason);
      }
      if (uid) markUserOffline(uid);
    });
  });

  return io;
}

module.exports = createSocketServer;
module.exports.createSocketServer = createSocketServer;
