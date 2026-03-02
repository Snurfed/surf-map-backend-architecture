// backend/routes/usersBasic.js
"use strict";

const express = require("express");
const pool = require("../db");
const authenticateToken = require("../middleware/authMiddleware");

const VERSION =
  "usersBasic.v3.7 - adds explicit home_surf/home_snow fields to profile payloads";

/* Public URL helper for profile pics (works with absolute or stored paths) */
let toPublicUrl = (u) => u;
try {
  ({ toPublicUrl } = require("../services/media"));
} catch {
  const ABS_BASE =
    process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
  toPublicUrl = (u) => {
    if (!u) return null;
    const s = String(u);
    if (/^https?:\/\//i.test(s)) return s;
    return `${ABS_BASE}/${s.replace(/^\/+/, "")}`;
  };
}

const router = express.Router();

/* ───────────────── helpers: privacy flags ───────────────── */
async function getPrivacyFromUsersTable(userId) {
  const q = await pool.query(
    `SELECT is_private, show_activity, message_requests
       FROM users
      WHERE id = $1
      LIMIT 1`,
    [userId]
  );
  const r = q.rows[0] || {};
  return {
    isPrivate:
      r.is_private === undefined || r.is_private === null ? undefined : !!r.is_private,
    showActivity:
      r.show_activity === undefined || r.show_activity === null ? undefined : !!r.show_activity,
    messageRequests:
      r.message_requests === undefined || r.message_requests === null
        ? undefined
        : String(r.message_requests),
  };
}

async function getPrivacyFromLegacySettings(userId) {
  try {
    const q = await pool.query(
      `SELECT
         (settings->'privacy'->>'isPrivate')::boolean AS is_private,
         (settings->'privacy'->>'showActivity')::boolean AS show_activity,
         (settings->'privacy'->>'allowMessageRequests')::text AS message_requests
       FROM user_settings
      WHERE user_id = $1
      LIMIT 1`,
      [userId]
    );
    const r = q.rows?.[0] || {};
    return {
      isPrivate:
        r.is_private === null || r.is_private === undefined ? undefined : !!r.is_private,
      showActivity:
        r.show_activity === null || r.show_activity === undefined ? undefined : !!r.show_activity,
      messageRequests: r.message_requests || undefined,
    };
  } catch {
    return { isPrivate: undefined, showActivity: undefined, messageRequests: undefined };
  }
}

async function getPrivacyFlags(userId) {
  try {
    const a = await getPrivacyFromUsersTable(userId);
    if (
      a.isPrivate !== undefined ||
      a.showActivity !== undefined ||
      a.messageRequests !== undefined
    ) {
      return a;
    }
  } catch {
    /* ignore; fallback */
  }
  return await getPrivacyFromLegacySettings(userId);
}

/* ─────────────── utility: LIKE escaping ─────────────── */
function escapeForLike(raw) {
  return String(raw).replace(/[%_]/g, "\\$&");
}

/* ─────────────── helpers: id/slug + blocks ─────────────── */
async function resolveUserId(idOrSlug) {
  const raw = String(idOrSlug || "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  const r = await pool.query(
    `SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
    [raw]
  );
  return r.rows[0]?.id ?? null;
}

/** Block matrix between viewer and target (reads public.user_blocks)
 *  Returns: { iBlockedThem, theyBlockedMe, blockedEitherWay }
 */
async function getBlockMatrix(viewerId, targetId) {
  if (!viewerId || !targetId || String(viewerId) === String(targetId)) {
    return { iBlockedThem: false, theyBlockedMe: false, blockedEitherWay: false };
  }
  const q = await pool.query(
    `
      SELECT blocker_id, blocked_id
      FROM public.user_blocks
      WHERE (blocker_id = $1 AND blocked_id = $2)
         OR (blocker_id = $2 AND blocked_id = $1)
      LIMIT 2
    `,
    [viewerId, targetId]
  );
  let iBlockedThem = false;
  let theyBlockedMe = false;
  for (const row of q.rows) {
    if (
      String(row.blocker_id) === String(viewerId) &&
      String(row.blocked_id) === String(targetId)
    ) {
      iBlockedThem = true;
    }
    if (
      String(row.blocker_id) === String(targetId) &&
      String(row.blocked_id) === String(viewerId)
    ) {
      theyBlockedMe = true;
    }
  }
  return { iBlockedThem, theyBlockedMe, blockedEitherWay: iBlockedThem || theyBlockedMe };
}

/* ─────────────────────── ME (auth) ───────────────────────
 * GET /api/users/me
 */
router.get("/me", authenticateToken, async (req, res) => {
  try {
    const userId = req.user?.id ?? req.user?.userId;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const { rows } = await pool.query(
      `SELECT
         id,
         username,
         bio,
         profile_pic,
         email,
         home_spot,
         home_spot_key,
         home_surf_spot,
         home_surf_spot_key,
         home_snow_spot,
         home_snow_spot_key
       FROM users
      WHERE id = $1`,
      [userId]
    );
    if (!rows.length) return res.status(404).json({ error: "User not found." });

    const u = rows[0];
    const priv = await getPrivacyFlags(u.id);

    res.set("X-UsersBasic-Version", VERSION);
    return res.json({
      id: u.id,
      username: u.username,
      bio: u.bio || "",
      email: u.email || null,
      profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,

      // legacy generic home spot (used by older UIs)
      home_spot: u.home_spot || null,
      home_spot_key: u.home_spot_key || null,

      // NEW explicit surf / snow homes used by Profile.jsx
      home_surf_spot: u.home_surf_spot || null,
      home_surf_spot_key: u.home_surf_spot_key || null,
      home_snow_spot: u.home_snow_spot || null,
      home_snow_spot_key: u.home_snow_spot_key || null,

      is_private: !!(priv.isPrivate ?? false),
      private_account: !!(priv.isPrivate ?? false),
      show_activity: priv.showActivity ?? true,
      message_requests: priv.messageRequests || "everyone",
    });
    
  } catch (e) {
    console.error("GET /api/users/me failed:", e);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

/* ───────────────── users search (auth) ─────────────────
 * GET /api/users/search?q=term
 * Returns [{ id, username, profile_pic }]
 */
router.get("/search", authenticateToken, async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) {
      res.set("X-UsersBasic-Version", VERSION);
      return res.json([]);
    }

    const like = `%${escapeForLike(q)}%`;
    const { rows } = await pool.query(
      `
      SELECT id, username, profile_pic
        FROM users
       WHERE (username ILIKE $1 ESCAPE '\\')
          OR (COALESCE(name, '') ILIKE $1 ESCAPE '\\')
       ORDER BY username ASC
       LIMIT 50
      `,
      [like]
    );

    const out = rows.map((u) => ({
      id: u.id,
      username: u.username || "User",
      profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
    }));

    res.set("X-UsersBasic-Version", VERSION);
    return res.json(out);
  } catch (e) {
    console.error("GET /api/users/search failed:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

/* ───────────────── users basic batch (auth) ───────────────
 * GET /api/users/basic?ids=1,2&usernames=a,b
 */
async function getBasics(req, res) {
  try {
    const idsParam = String(req.query.ids || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));

    const usernamesParam = String(req.query.usernames || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (idsParam.length === 0 && usernamesParam.length === 0) {
      res.set("X-UsersBasic-Version", VERSION);
      return res.json({});
    }

    let rows = [];
    if (idsParam.length && usernamesParam.length) {
      const q = await pool.query(
        `SELECT id, username, profile_pic
           FROM users
          WHERE id = ANY($1::int[])
             OR LOWER(username) = ANY($2::text[])`,
        [idsParam, usernamesParam.map((u) => u.toLowerCase())]
      );
      rows = q.rows;
    } else if (idsParam.length) {
      const q = await pool.query(
        `SELECT id, username, profile_pic
           FROM users
          WHERE id = ANY($1::int[])`,
        [idsParam]
      );
      rows = q.rows;
    } else {
      const q = await pool.query(
        `SELECT id, username, profile_pic
           FROM users
          WHERE LOWER(username) = ANY($1::text[])`,
        [usernamesParam.map((u) => u.toLowerCase())]
      );
      rows = q.rows;
    }

    const payload = {};
    for (const u of rows) {
      payload[u.id] = {
        id: u.id,
        username: u.username || "User",
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
      };
    }
    res.set("X-UsersBasic-Version", VERSION);
    res.json(payload);
  } catch (e) {
    console.error("GET /api/users/basic error:", e);
    res.status(500).json({ error: "Failed to load users" });
  }
}
router.get("/basic", authenticateToken, getBasics);

/* ─────────────── username lookup (public) ────────────────
 * GET /api/users/lookup?username=alice
 */
router.get("/lookup", async (req, res) => {
  const raw = String(req.query.username || "").trim();
  if (!raw) return res.status(400).json({ error: "username is required" });

  try {
    const r = await pool.query(
      `SELECT id, username FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`,
      [raw]
    );
    const row = r.rows[0];
    if (!row) return res.status(404).json({ error: "User not found" });
    res.set("X-UsersBasic-Version", VERSION);
    res.json({ id: row.id, username: row.username });
  } catch (e) {
    console.error("GET /api/users/lookup error:", e);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

/* ───────────── visibility (auth) ─────────────
 * GET /api/users/:idOrSlug/visibility
 */
router.get("/:idOrSlug/visibility", authenticateToken, async (req, res) => {
  try {
    const viewerId = req.user?.id ?? req.user?.userId;
    const targetId = await resolveUserId(req.params.idOrSlug);
    if (!viewerId || !targetId) return res.status(404).json({ error: "Not found" });

    const priv = await getPrivacyFlags(targetId);
    const blocks = await getBlockMatrix(viewerId, targetId);

    res.set("X-UsersBasic-Version", VERSION);
    return res.json({
      targetId,
      isPrivate: !!(priv.isPrivate ?? false),
      ...blocks,
    });
  } catch (err) {
    console.error("GET /users/:idOrSlug/visibility error:", err);
    res.status(500).json({ error: "Internal error" });
  }
});

/* ───────────── single user (AUTH + block-aware) ─────────────
 * GET /api/users/:idOrSlug
 * (Server also mounts a legacy alias: /api/user/:idOrSlug)
 */
async function getUser(req, res) {
  const raw = String(req.params.idOrSlug || "").trim();
  if (!raw) return res.status(400).json({ error: "Missing user identifier" });

  try{
    // require auth so we can enforce block rules
    const viewerId = req.user?.id ?? req.user?.userId;
    if (!viewerId) return res.status(401).json({ error: "MISSING_TOKEN" });

    const targetId = await resolveUserId(raw);
    if (!targetId) return res.status(404).json({ error: "User not found" });

    // Block enforcement
    const { blockedEitherWay } = await getBlockMatrix(viewerId, targetId);
    if (blockedEitherWay && String(viewerId) !== String(targetId)) {
      res.set("X-UsersBasic-Version", VERSION);
      return res.status(403).json({ error: "BLOCKED" });
    }

    // Load profile (now including explicit home surf/snow fields)
    const r = await pool.query(
      `SELECT
         id,
         username,
         bio,
         profile_pic,
         home_spot,
         home_spot_key,
         home_surf_spot,
         home_surf_spot_key,
         home_snow_spot,
         home_snow_spot_key
       FROM users
      WHERE id = $1`,
      [targetId]
    );
    const row = r.rows[0];
    if (!row) return res.status(404).json({ error: "User not found" });

    const priv = await getPrivacyFlags(row.id);

    res.set("X-UsersBasic-Version", VERSION);
    return res.json({
      id: row.id,
      username: row.username,
      bio: row.bio || "",
      home_spot: row.home_spot || null,
      home_spot_key: row.home_spot_key || null,
      home_surf_spot: row.home_surf_spot || null,
      home_surf_spot_key: row.home_surf_spot_key || null,
      home_snow_spot: row.home_snow_spot || null,
      home_snow_spot_key: row.home_snow_spot_key || null,
      profile_pic: row.profile_pic ? toPublicUrl(row.profile_pic) : null,
      is_private: !!(priv.isPrivate ?? false),
      private_account: !!(priv.isPrivate ?? false),
      show_activity: priv.showActivity ?? true,
      message_requests: priv.messageRequests || "everyone",
    });
  } catch (err) {
    console.error("❌ usersBasic.getUser error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
}
router.get("/:idOrSlug", authenticateToken, getUser);

// Export router + handlers (for legacy aliases)
module.exports = router;
module.exports.getUser = getUser;
module.exports.getBasics = getBasics;

console.log(`[routes/usersBasic] loaded ${VERSION}`);
