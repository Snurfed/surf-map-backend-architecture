// backend/routes/surfers.js
"use strict";

const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { toPublicUrl } = require("../services/media");

/**
 * Build surfers router.
 * You can call with deps or let it self-resolve:
 *   buildSurfersRouter({ pool, authenticateToken, ADMIN_API_KEY })
 * or just:
 *   buildSurfersRouter()
 */
module.exports = function buildSurfersRouter(deps = {}) {
  // Resolve deps or fall back to local modules so the router works either way.
  const pool =
    deps.pool ||
    // eslint-disable-next-line global-require
    require("../db");

  const authenticateToken =
    deps.authenticateToken ||
    // eslint-disable-next-line global-require
    require("../middleware/authMiddleware");

  const ADMIN_API_KEY =
    deps.ADMIN_API_KEY ||
    // eslint-disable-next-line global-require
    (require("../config/env").ADMIN_API_KEY || "");

  const router = express.Router();

  // Helpers
  const getAuthId = (req) => req.user?.id ?? req.user?.userId ?? null;

  // Parse possible “spot key” formats into coords (handy for legacy keys).
  // Supports:
  //  - "lat,lng"
  //  - "..._lat_lng" (last 2 underscore segments)
  function parseLatLngFromKey(key) {
    const s = String(key || "").trim();
    if (!s) return null;

    if (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(s)) {
      const [a, b] = s.split(",");
      const lat = Number(a);
      const lng = Number(b);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      return null;
    }

    const m = s.match(/_(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }

    return null;
  }

  const clamp = (n, min, max) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return min;
    return Math.min(Math.max(x, min), max);
  };

  function normalizeUsername(raw) {
    const u = String(raw || "").trim();
    // 3–20 chars, letters/numbers/_/.
    if (u.length < 3 || u.length > 20) return null;
    if (!/^[a-zA-Z0-9_.]+$/.test(u)) return null;
    // prevent confusing all-numeric handles
    if (/^\d+$/.test(u)) return null;
    return u;
  }

  // ─────────────────────────────────────────────────────────
  // Ensure schema (safe no-ops if columns already exist)
  // ─────────────────────────────────────────────────────────
  const ENSURE_COLUMNS_SQL = `
    DO $$
    BEGIN
      -- Location / presence
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='latitude'
      ) THEN
        ALTER TABLE users ADD COLUMN latitude double precision;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='longitude'
      ) THEN
        ALTER TABLE users ADD COLUMN longitude double precision;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='updated_at'
      ) THEN
        ALTER TABLE users ADD COLUMN updated_at timestamptz DEFAULT now();
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='last_seen_at'
      ) THEN
        ALTER TABLE users ADD COLUMN last_seen_at timestamptz;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='is_online'
      ) THEN
        ALTER TABLE users ADD COLUMN is_online boolean DEFAULT false;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='current_spot_key'
      ) THEN
        ALTER TABLE users ADD COLUMN current_spot_key text;
      END IF;

      -- Home spots (generic + surf + snow) — these are REQUIRED for your Discover flows
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_spot'
      ) THEN
        ALTER TABLE users ADD COLUMN home_spot text;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_spot_key'
      ) THEN
        ALTER TABLE users ADD COLUMN home_spot_key text;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_surf_spot'
      ) THEN
        ALTER TABLE users ADD COLUMN home_surf_spot text;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_surf_spot_key'
      ) THEN
        ALTER TABLE users ADD COLUMN home_surf_spot_key text;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_snow_spot'
      ) THEN
        ALTER TABLE users ADD COLUMN home_snow_spot text;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='home_snow_spot_key'
      ) THEN
        ALTER TABLE users ADD COLUMN home_snow_spot_key text;
      END IF;

    END
    $$;
  `;

  (async () => {
    try {
      await pool.query(ENSURE_COLUMNS_SQL);
    } catch (e) {
      console.warn("⚠️ surfers.ensureColumns skipped:", e.message);
    }
  })();

  // ─────────────────────────────────────────────────────────
  // ✅ NEW (for QR flow): Public “guest username” check-in helpers
  // - Robust to different users table schemas by probing columns first
  // ─────────────────────────────────────────────────────────
  let _usersColsCache = null;

  async function getUsersColumns() {
    if (_usersColsCache) return _usersColsCache;
    const { rows } = await pool.query(
      `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'users'
      `
    );
    _usersColsCache = new Set(rows.map((r) => r.column_name));
    return _usersColsCache;
  }

  async function ensureGuestUserIdByUsername(username) {
    // Reuse if exists
    const { rows: existing } = await pool.query(
      `SELECT id FROM users WHERE username = $1 LIMIT 1`,
      [username]
    );
    if (existing.length) return existing[0].id;

    const cols = await getUsersColumns();

    // Generate safe placeholders
    const idSeed =
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : crypto.randomBytes(16).toString("hex");

    const email = `guest+${idSeed}@snurfed.local`;
    const pwPlain = crypto.randomBytes(24).toString("hex");
    const pwHash = await bcrypt.hash(pwPlain, 12);

    // Build an INSERT that matches whatever columns exist in *your* users table.
    // We try a few sensible combinations, then fallback.
    const attempts = [];

    // Minimal common schema
    attempts.push({
      sql: `INSERT INTO users (email, password, username) VALUES ($1,$2,$3) RETURNING id`,
      params: [email, pwHash, username],
      requires: ["email", "password", "username"],
    });

    // If you have timestamps
    if (cols.has("created_at") && cols.has("updated_at")) {
      attempts.unshift({
        sql: `INSERT INTO users (email, password, username, created_at, updated_at)
              VALUES ($1,$2,$3,NOW(),NOW()) RETURNING id`,
        params: [email, pwHash, username],
        requires: ["email", "password", "username", "created_at", "updated_at"],
      });
    }

    // If you have flags like is_verified / show_activity
    const extraCols = [];
    if (cols.has("is_verified")) extraCols.push("is_verified");
    if (cols.has("show_activity")) extraCols.push("show_activity");

    if (extraCols.length) {
      const colList = ["email", "password", "username", ...extraCols];
      const values = ["$1", "$2", "$3"];
      const params = [email, pwHash, username];

      let idx = 4;
      for (const c of extraCols) {
        if (c === "is_verified") {
          values.push("true");
        } else if (c === "show_activity") {
          values.push("true");
        } else {
          values.push(`$${idx++}`);
          params.push(null);
        }
      }

      attempts.unshift({
        sql: `INSERT INTO users (${colList.join(", ")}) VALUES (${values.join(
          ", "
        )}) RETURNING id`,
        params,
        requires: colList,
      });
    }

    // Attempt inserts in order; if username race occurs, re-select and return
    for (const a of attempts) {
      try {
        // Skip attempts that rely on columns you don't have
        const ok = a.requires.every((c) => cols.has(c));
        if (!ok) continue;

        const { rows } = await pool.query(a.sql, a.params);
        if (rows?.[0]?.id != null) return rows[0].id;
      } catch (e) {
        // If unique violation on username, reuse the existing
        const { rows: again } = await pool.query(
          `SELECT id FROM users WHERE username = $1 LIMIT 1`,
          [username]
        );
        if (again.length) return again[0].id;
        // otherwise try next attempt
      }
    }

    throw new Error("Unable to create guest user (schema mismatch).");
  }

  // ─────────────────────────────────────────────────────────
  // ✅ NEW: GET /api/public/check-ins
  // Public (no auth). Used by QR landing page.
  //
  // Query:
  //   ?spotKey=<required>
  //   &hours=<optional, default 4, clamped 0.25..24>
  //
  // Returns users who are "checked in" at a spot:
  //   current_spot_key = spotKey AND last_seen_at within window
  //
  // Privacy:
  //   only returns show_activity=true users (when column exists)
  // ─────────────────────────────────────────────────────────
  router.get("/public/check-ins", async (req, res) => {
    try {
      const spotKeyRaw = String(req.query.spotKey || req.query.spot_key || "")
        .trim()
        .replace(/\s+/g, "");
      if (!spotKeyRaw) return res.status(400).json({ error: "Missing spotKey" });
      if (spotKeyRaw.length > 220) {
        return res.status(400).json({ error: "spotKey too long" });
      }

      const hours = clamp(req.query.hours ?? 4, 0.25, 24);
      const cols = await getUsersColumns();
      const hasShowActivity = cols.has("show_activity");

      const { rows } = await pool.query(
        `
        SELECT
          id,
          username,
          COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
          last_seen_at
        FROM users
        WHERE current_spot_key = $1
          AND last_seen_at > NOW() - ($2 || ' hours')::interval
          ${hasShowActivity ? "AND show_activity = true" : ""}
        ORDER BY last_seen_at DESC
        LIMIT 50
        `,
        [spotKeyRaw, String(hours)]
      );

      const users = rows.map((u) => ({
        id: u.id,
        username: u.username,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
        last_seen_at: u.last_seen_at,
      }));

      return res.json({
        spotKey: spotKeyRaw,
        windowHours: hours,
        count: users.length,
        users,
      });
    } catch (err) {
      console.error("❌ /api/public/check-ins failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // ✅ NEW: POST /api/public/check-in
  // Public (no auth). Used by QR landing page.
  //
  // Body: { spotKey, username, lat?, lng?, accuracy? }
  // - creates/uses a "guest" user by username
  // - checks them in (sets current_spot_key + last_seen_at + is_online)
  // ─────────────────────────────────────────────────────────
  router.post("/public/check-in", async (req, res) => {
    try {
      const body = req.body || {};
      const spotKey = String(body.spotKey || body.spot_key || "").trim();
      if (!spotKey) return res.status(400).json({ error: "Missing spotKey" });
      if (spotKey.length > 220) {
        return res.status(400).json({ error: "spotKey too long" });
      }

      const username = normalizeUsername(body.username);
      if (!username) {
        return res.status(400).json({
          error:
            "Invalid username. Use 3–20 chars: letters/numbers/underscore/dot only.",
        });
      }

      // Optional coords (helpful for future validation)
      const latRaw = body.lat ?? body.latitude;
      const lngRaw = body.lng ?? body.longitude;
      const accRaw = body.accuracy;

      const lat = latRaw == null || latRaw === "" ? null : Number(latRaw);
      const lng = lngRaw == null || lngRaw === "" ? null : Number(lngRaw);
      const accuracy = accRaw == null || accRaw === "" ? null : Number(accRaw);

      if (lat != null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
        return res.status(400).json({ error: "Invalid lat" });
      }
      if (lng != null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
        return res.status(400).json({ error: "Invalid lng" });
      }

      const userId = await ensureGuestUserIdByUsername(username);

      if (lat != null && lng != null) {
        await pool.query(
          `
          UPDATE users
             SET current_spot_key = $1,
                 last_seen_at = NOW(),
                 is_online = true,
                 latitude = $2,
                 longitude = $3,
                 updated_at = NOW()
           WHERE id = $4
          `,
          [spotKey, lat, lng, userId]
        );
      } else {
        await pool.query(
          `
          UPDATE users
             SET current_spot_key = $1,
                 last_seen_at = NOW(),
                 is_online = true,
                 updated_at = NOW()
           WHERE id = $2
          `,
          [spotKey, userId]
        );
      }

      return res.json({
        success: true,
        userId,
        username,
        spotKey,
        checked_in_at: new Date().toISOString(),
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
      });
    } catch (err) {
      console.error("❌ /api/public/check-in failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // GET /api/surfers/all
  // Auth required. Only include lat/lng when caller provides the correct admin key.
  // Query: ?includeLocation=true with header x-admin-key: <ADMIN_API_KEY>
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/all", authenticateToken, async (req, res) => {
    try {
      const includeLocation =
        req.query.includeLocation === "true" &&
        !!ADMIN_API_KEY &&
        req.headers["x-admin-key"] === ADMIN_API_KEY;

      const { rows } = await pool.query(
        `
          SELECT
            id,
            username,
            profile_pic,
            latitude,
            longitude,
            is_online,
            last_seen_at,
            show_activity
          FROM users
        `
      );

      const out = rows.map((r) => ({
        id: r.id,
        username: r.username,
        profile_pic: r.profile_pic ? toPublicUrl(r.profile_pic) : null,
        is_online: !!r.is_online,
        last_seen_at: r.last_seen_at,
        show_activity: r.show_activity,
        ...(includeLocation
          ? { latitude: r.latitude ?? null, longitude: r.longitude ?? null }
          : {}),
      }));

      res.json(out);
    } catch (error) {
      console.error("❌ /api/surfers/all failed:", error.message);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // POST /api/surfers/update-location
  // Auth required. Updates the caller's location.
  // Accepts any of:
  //  • { lat, lng, accuracy? }
  //  • { latitude, longitude, accuracy? }
  //  • { coords: { latitude, longitude, accuracy? } }
  // ─────────────────────────────────────────────────────────
  router.post("/surfers/update-location", authenticateToken, async (req, res) => {
    try {
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });

      const body = req.body || {};
      const coords =
        body.coords && typeof body.coords === "object" ? body.coords : body;

      const latRaw = coords.lat ?? coords.latitude;
      const lngRaw = coords.lng ?? coords.longitude;
      const accRaw = coords.accuracy;

      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      const accuracy = accRaw == null ? null : Number(accRaw);

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({ error: "Invalid lat/lng" });
      }
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return res.status(400).json({ error: "Out-of-range lat/lng" });
      }

      await pool.query(
        `UPDATE users
           SET latitude = $1,
               longitude = $2,
               updated_at = NOW()
         WHERE id = $3`,
        [lat, lng, userId]
      );

      return res.json({
        success: true,
        userId,
        lat,
        lng,
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
        message: "✅ User location updated.",
      });
    } catch (err) {
      console.error("❌ /api/surfers/update-location failed:", err.message);
      res.status(500).json({ error: "Failed to update location" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // POST /api/surfers/check-in
  // Auth required. Sets the caller's current spot + presence timestamp.
  //
  // Body: { spotKey|spot_key, lat?, lng?, accuracy? }
  // ─────────────────────────────────────────────────────────
  router.post("/surfers/check-in", authenticateToken, async (req, res) => {
    try {
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });

      const body = req.body || {};

      const spotKey = String(body.spotKey || body.spot_key || "").trim();
      if (!spotKey) return res.status(400).json({ error: "Missing spotKey" });
      if (spotKey.length > 220) {
        return res.status(400).json({ error: "spotKey too long" });
      }

      // Optional coords (helpful for future validation)
      const latRaw = body.lat ?? body.latitude;
      const lngRaw = body.lng ?? body.longitude;
      const accRaw = body.accuracy;

      const lat = latRaw == null || latRaw === "" ? null : Number(latRaw);
      const lng = lngRaw == null || lngRaw === "" ? null : Number(lngRaw);
      const accuracy = accRaw == null || accRaw === "" ? null : Number(accRaw);

      if (lat != null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
        return res.status(400).json({ error: "Invalid lat" });
      }
      if (lng != null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
        return res.status(400).json({ error: "Invalid lng" });
      }

      // Use last_seen_at as the "checked in at" time (keeps schema simple)
      if (lat != null && lng != null) {
        await pool.query(
          `
          UPDATE users
             SET current_spot_key = $1,
                 last_seen_at = NOW(),
                 is_online = true,
                 latitude = $2,
                 longitude = $3,
                 updated_at = NOW()
           WHERE id = $4
          `,
          [spotKey, lat, lng, userId]
        );
      } else {
        await pool.query(
          `
          UPDATE users
             SET current_spot_key = $1,
                 last_seen_at = NOW(),
                 is_online = true,
                 updated_at = NOW()
           WHERE id = $2
          `,
          [spotKey, userId]
        );
      }

      return res.json({
        success: true,
        userId,
        spotKey,
        checked_in_at: new Date().toISOString(),
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
      });
    } catch (err) {
      console.error("❌ /api/surfers/check-in failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // ✅ NEW: POST /api/surfers/check-out
  // Auth required. Clears the caller's current spot.
  //
  // Body: { spotKey? }   (optional; if provided, we only check out if it matches)
  // ─────────────────────────────────────────────────────────
  router.post("/surfers/check-out", authenticateToken, async (req, res) => {
    try {
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });

      const body = req.body || {};
      const spotKey = body.spotKey || body.spot_key || null;
      const spotKeyNorm = spotKey != null ? String(spotKey).trim() : null;

      if (spotKeyNorm) {
        await pool.query(
          `
          UPDATE users
             SET current_spot_key = NULL,
                 is_online = false,
                 last_seen_at = NOW(),
                 updated_at = NOW()
           WHERE id = $1
             AND current_spot_key = $2
          `,
          [userId, spotKeyNorm]
        );

        const { rows } = await pool.query(
          `SELECT current_spot_key FROM users WHERE id = $1`,
          [userId]
        );

        const stillCheckedIn = !!rows[0]?.current_spot_key;

        return res.json({
          success: true,
          userId,
          checked_out: !stillCheckedIn,
          current_spot_key: rows[0]?.current_spot_key ?? null,
        });
      }

      await pool.query(
        `
        UPDATE users
           SET current_spot_key = NULL,
               is_online = false,
               last_seen_at = NOW(),
               updated_at = NOW()
         WHERE id = $1
        `,
        [userId]
      );

      return res.json({
        success: true,
        userId,
        checked_out: true,
        current_spot_key: null,
      });
    } catch (err) {
      console.error("❌ /api/surfers/check-out failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // ✅ UPDATED: GET /api/surfers/check-ins
  // Auth required.
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/check-ins", authenticateToken, async (req, res) => {
    try {
      const authUserId = getAuthId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized" });

      const spotKeyRaw = String(req.query.spotKey || req.query.spot_key || "")
        .trim()
        .replace(/\s+/g, "");
      if (!spotKeyRaw) return res.status(400).json({ error: "Missing spotKey" });
      if (spotKeyRaw.length > 220) {
        return res.status(400).json({ error: "spotKey too long" });
      }

      const includeSelfParam = String(req.query.includeSelf ?? "")
        .trim()
        .toLowerCase();
      const includeSelf =
        includeSelfParam === ""
          ? true
          : includeSelfParam === "true" || includeSelfParam === "1";

      const hoursNum = Number(req.query.hours ?? 4);
      const hours = Number.isFinite(hoursNum)
        ? Math.min(Math.max(hoursNum, 0.25), 24)
        : 4;

      const { rows } = await pool.query(
        `
        SELECT
          id,
          username,
          COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
          last_seen_at
        FROM users
        WHERE show_activity = true
          AND current_spot_key = $1
          AND last_seen_at > NOW() - ($2 || ' hours')::interval
          AND ($3::boolean OR id <> $4)
        ORDER BY last_seen_at DESC
        LIMIT 50
        `,
        [spotKeyRaw, String(hours), includeSelf, authUserId]
      );

      const out = rows.map((u) => ({
        id: u.id,
        username: u.username,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
        last_seen_at: u.last_seen_at,
      }));

      const selfCheckedIn = rows.some(
        (r) => String(r.id) === String(authUserId)
      );

      return res.json({
        spotKey: spotKeyRaw,
        windowHours: hours,
        includeSelf,
        count: out.length,
        selfCheckedIn,
        users: out,
      });
    } catch (err) {
      console.error("❌ /api/surfers/check-ins failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // POST /api/surfers/set-home-spot
  // ─────────────────────────────────────────────────────────
  router.post("/surfers/set-home-spot", authenticateToken, async (req, res) => {
    try {
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ ok: false, error: "NO_USER" });

      const body = req.body || {};
      const name = (body.name || "").toString().trim();
      if (!name)
        return res.status(400).json({ ok: false, error: "MISSING_NAME" });

      const sportNorm = String(body.sport || "surf").toLowerCase();
      const isSurf = sportNorm === "surf";
      const isSnow =
        sportNorm === "ski" ||
        sportNorm === "snow" ||
        sportNorm === "snowboard";

      const spotKey =
        body.spotKey != null
          ? String(body.spotKey)
          : body.spot_key != null
          ? String(body.spot_key)
          : body.spot_id != null
          ? String(body.spot_id)
          : null;

      const latNum =
        body.lat === null || body.lat === undefined || body.lat === ""
          ? null
          : Number(body.lat);
      const lngNum =
        body.lng === null || body.lng === undefined || body.lng === ""
          ? null
          : Number(body.lng);

      const lat = Number.isFinite(latNum) ? latNum : null;
      const lng = Number.isFinite(lngNum) ? lngNum : null;

      const sql = `
        UPDATE users
        SET
          home_spot = $2,
          home_spot_key = $3,
          home_surf_spot = CASE WHEN $4::boolean THEN $2 ELSE home_surf_spot END,
          home_surf_spot_key = CASE WHEN $4::boolean THEN $3 ELSE home_surf_spot_key END,
          home_snow_spot = CASE WHEN $5::boolean THEN $2 ELSE home_snow_spot END,
          home_snow_spot_key = CASE WHEN $5::boolean THEN $3 ELSE home_snow_spot_key END,
          latitude = COALESCE($6, latitude),
          longitude = COALESCE($7, longitude),
          updated_at = NOW()
        WHERE id = $1
        RETURNING
          id,
          username,
          home_spot,
          home_spot_key,
          home_surf_spot,
          home_surf_spot_key,
          home_snow_spot,
          home_snow_spot_key,
          latitude,
          longitude
      `;

      const params = [userId, name, spotKey, isSurf, isSnow, lat, lng];
      const { rows } = await pool.query(sql, params);

      if (!rows.length)
        return res.status(404).json({ ok: false, error: "USER_NOT_FOUND" });

      return res.json({ ok: true, user: rows[0] });
    } catch (err) {
      console.error("❌ /api/surfers/set-home-spot error:", err);
      return res.status(500).json({ ok: false, error: "SERVER_ERROR" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // GET /api/surfers/at-spot-name
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/at-spot-name", authenticateToken, async (req, res) => {
    try {
      const authUserId = getAuthId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized" });

      const spotName = String(
        req.query.spot || req.query.name || req.query.spotName || ""
      ).trim();
      if (!spotName) return res.status(400).json({ error: "Missing spot" });

      const { rows } = await pool.query(
        `
        SELECT
          id,
          username,
          COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
          home_spot,
          home_spot_key,
          home_surf_spot,
          home_surf_spot_key,
          home_snow_spot,
          home_snow_spot_key,
          is_online,
          last_seen_at,
          show_activity
        FROM users
        WHERE id <> $2
          AND (
            LOWER(TRIM(home_snow_spot)) = LOWER(TRIM($1)) OR
            LOWER(TRIM(home_surf_spot)) = LOWER(TRIM($1)) OR
            LOWER(TRIM(home_spot))      = LOWER(TRIM($1))
          )
        `,
        [spotName, authUserId]
      );

      const out = rows.map((u) => ({
        ...u,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
        is_online: !!u.is_online,
      }));

      return res.json(out);
    } catch (err) {
      console.error("❌ /api/surfers/at-spot-name failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // GET /api/surfers/at-spot-key
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/at-spot-key", authenticateToken, async (req, res) => {
    try {
      const authUserId = getAuthId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized" });

      const spotKeyRaw = String(
        req.query.spotKey || req.query.spot_key || req.query.id || ""
      )
        .trim()
        .replace(/\s+/g, "");

      if (!spotKeyRaw) return res.status(400).json({ error: "Missing spotKey" });

      const includeCurrent =
        String(req.query.includeCurrent ?? "").trim().toLowerCase() === "true";

      const { rows } = await pool.query(
        `
        SELECT
          id,
          username,
          COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
          home_spot,
          home_spot_key,
          home_surf_spot,
          home_surf_spot_key,
          home_snow_spot,
          home_snow_spot_key,
          current_spot_key,
          is_online,
          last_seen_at,
          show_activity
        FROM users
        WHERE id <> $2
          AND (
            home_surf_spot_key = $1 OR
            home_snow_spot_key = $1 OR
            home_spot_key      = $1 OR
            ($3::boolean AND current_spot_key = $1 AND last_seen_at > NOW() - INTERVAL '4 hours')
          )
        `,
        [spotKeyRaw, authUserId, includeCurrent]
      );

      const out = rows.map((u) => ({
        ...u,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
        is_online: !!u.is_online,
      }));

      return res.json(out);
    } catch (err) {
      console.error("❌ /api/surfers/at-spot-key failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // GET /api/surfers/nearby
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/nearby", authenticateToken, async (req, res) => {
    try {
      const authUserId = getAuthId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized" });

      const useHome =
        String(req.query.useHome ?? req.query.use_home ?? "")
          .trim()
          .toLowerCase() === "true";

      let lat = parseFloat(req.query.lat ?? req.query.latitude);
      let lng = parseFloat(req.query.lng ?? req.query.longitude);
      const radiusKmRaw = parseFloat(req.query.radius || "10");

      if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && useHome) {
        const { rows: meRows } = await pool.query(
          `
          SELECT latitude, longitude, home_spot_key, home_surf_spot_key, home_snow_spot_key, current_spot_key
          FROM users
          WHERE id = $1
          `,
          [authUserId]
        );
        const me = meRows[0];
        if (me) {
          if (me.latitude != null && me.longitude != null) {
            lat = Number(me.latitude);
            lng = Number(me.longitude);
          } else {
            const parsed =
              parseLatLngFromKey(me.home_snow_spot_key) ||
              parseLatLngFromKey(me.home_surf_spot_key) ||
              parseLatLngFromKey(me.home_spot_key) ||
              parseLatLngFromKey(me.current_spot_key);
            if (parsed) {
              lat = parsed.lat;
              lng = parsed.lng;
            }
          }
        }
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({
          error: "Missing or invalid lat/lng. Provide lat/lng or useHome=true.",
        });
      }

      const r = Number.isFinite(radiusKmRaw) ? Math.max(0.1, radiusKmRaw) : 10;

      const latDelta = r / 111;
      const lngDelta = r / (111 * Math.cos((lat * Math.PI) / 180));
      const minLat = lat - latDelta;
      const maxLat = lat + latDelta;
      const minLng = lng - lngDelta;
      const maxLng = lng + lngDelta;

      const sql = `
      SELECT
        id,
        username,
        COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
        home_spot,
        home_surf_spot,
        home_snow_spot,
        latitude,
        longitude,
        is_online,
        last_seen_at,
        show_activity,
        ROUND(
          6371 * acos(
            cos(radians($1)) * cos(radians(latitude)) *
            cos(radians(longitude) - radians($2)) +
            sin(radians($1)) * sin(radians(latitude))
          )::numeric, 2
        ) AS distance_km
      FROM users
      WHERE latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND latitude <> 0
        AND longitude <> 0
        AND id <> $3
        AND latitude BETWEEN $4 AND $5
        AND longitude BETWEEN $6 AND $7
      ORDER BY distance_km ASC
    `;
      const params = [lat, lng, authUserId, minLat, maxLat, minLng, maxLng];

      const { rows } = await pool.query(sql, params);

      let results = rows
        .map((u) => ({
          ...u,
          distance_km: Number(u.distance_km),
          profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
          is_online: !!u.is_online,
        }))
        .filter((u) => u.distance_km <= r);

      if (results.length === 0 && process.env.NODE_ENV !== "production") {
        results = Array.from({ length: 10 }).map((_, i) => ({
          id: 8000 + i,
          username: `NearbyMock${i + 1}`,
          bio: "🌊 Just a test surfer exploring fake spots.",
          profile_pic: toPublicUrl("uploads/default-profile.png"),
          home_spot: "Test Spot",
          home_surf_spot: null,
          home_snow_spot: null,
          latitude: lat + (Math.random() - 0.5) * 0.02,
          longitude: lng + (Math.random() - 0.5) * 0.02,
          distance_km: Number((Math.random() * r).toFixed(2)),
          is_online: false,
          last_seen_at: null,
          show_activity: true,
        }));
      }

      res.json(results);
    } catch (err) {
      console.error("❌ /api/surfers/nearby failed:", err.message);
      res.status(500).json({ error: "Server error" });
    }
  });

  // ─────────────────────────────────────────────────────────
  // GET /api/surfers/search
  // ─────────────────────────────────────────────────────────
  router.get("/surfers/search", authenticateToken, async (req, res) => {
    try {
      const authUserId = getAuthId(req);
      if (!authUserId) return res.status(401).json({ error: "Unauthorized" });

      const raw = (req.query.username || "").toString().trim();
      if (!raw) return res.json([]);

      const term = `%${raw.toLowerCase()}%`;

      const { rows } = await pool.query(
        `
          SELECT
            id,
            username,
            bio,
            home_spot,
            home_surf_spot,
            home_snow_spot,
            home_spot AS local_spot_name,
            COALESCE(NULLIF(profile_pic, ''), 'uploads/default-profile.png') AS profile_pic,
            is_private,
            show_activity,
            is_online,
            last_seen_at
          FROM users
          WHERE LOWER(username) LIKE $1
          ORDER BY username ASC
          LIMIT 50
        `,
        [term]
      );

      const out = rows.map((u) => ({
        ...u,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
        is_online: !!u.is_online,
      }));

      return res.json(out);
    } catch (err) {
      console.error("❌ /api/surfers/search failed:", err.message);
      return res.status(500).json({ error: "Server error" });
    }
  });

  return router;
};
