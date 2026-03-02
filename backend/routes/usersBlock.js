"use strict";

/**
 * Modern block/search endpoints used by Settings & Profile pages.
 * Storage: public.user_blocks  (falls back to legacy public.blocks if needed)
 *
 * Routes:
 *   GET    /api/users/blocked            -> list of users I (viewer) have blocked
 *   POST   /api/users/:id/block          -> block user :id
 *   DELETE /api/users/:id/block          -> unblock user :id
 *   GET    /api/users/search?q=...       -> small search for Settings (id, username, profile_pic[, full_name])
 */

const express = require("express");
const pool = require("../db");
const authMod = require("../middleware/authMiddleware");
const authenticateToken =
  (authMod && (authMod.authenticateToken || authMod.default || authMod)) ||
  ((req, _res, next) => next());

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

/* ───────────────── schema detection ───────────────── */

let HAS_FULL_NAME = false;
let HAS_PROFILE_PIC = false;       // users.profile_pic
let HAS_PROFILE_PICTURE = false;   // users.profile_picture

async function detectUserColumns() {
  try {
    const { rows } = await pool.query(
      `SELECT column_name
         FROM information_schema.columns
        WHERE table_schema='public' AND table_name='users'`
    );
    const cols = new Set(rows.map((r) => r.column_name));
    HAS_FULL_NAME = cols.has("full_name");
    HAS_PROFILE_PIC = cols.has("profile_pic");
    HAS_PROFILE_PICTURE = cols.has("profile_picture");
  } catch (e) {
    console.warn("[usersBlock] schema detection failed:", e.message || e);
  }
}

function selectUserFields() {
  // Always return id & username. Optionally include full_name and pic columns if present.
  const parts = ["u.id", "u.username"];
  if (HAS_FULL_NAME) parts.push("u.full_name");
  if (HAS_PROFILE_PIC) parts.push("u.profile_pic");
  if (HAS_PROFILE_PICTURE) parts.push("u.profile_picture");
  return parts.join(", ");
}

function selectUserFieldsNoAlias() {
  // For queries without table alias (simple FROM users)
  const parts = ["id", "username"];
  if (HAS_FULL_NAME) parts.push("full_name");
  if (HAS_PROFILE_PIC) parts.push("profile_pic");
  if (HAS_PROFILE_PICTURE) parts.push("profile_picture");
  return parts.join(", ");
}

function buildUserSearchWhere(param = "$1") {
  const ors = ["username ILIKE " + param];
  if (HAS_FULL_NAME) ors.push("full_name ILIKE " + param);
  return ors.join(" OR ");
}

function normalizeUserRow(r) {
  if (!r) return null;
  const rawPic = r.profile_pic ?? r.profile_picture ?? null;
  return {
    id: Number(r.id),
    username: r.username,
    full_name: r.full_name ?? null,
    profile_pic: toPublicUrl(rawPic),
  };
}

/* Ensure schema is detected before handling requests */
router.use(async (_req, _res, next) => {
  if (!(HAS_FULL_NAME || HAS_PROFILE_PIC || HAS_PROFILE_PICTURE)) {
    await detectUserColumns();
  }
  next();
});

/* ───────────────── helpers ───────────────── */

async function tableAvailable(name) {
  const q = await pool.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [name]);
  return !!q.rows?.[0]?.ok;
}

async function getBlockTable() {
  if (await tableAvailable("public.user_blocks")) return "public.user_blocks";
  if (await tableAvailable("public.blocks")) return "public.blocks";
  // Create canonical table if neither exists
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.user_blocks (
      id          BIGSERIAL PRIMARY KEY,
      blocker_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id  INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (blocker_id, blocked_id)
    );
    CREATE INDEX IF NOT EXISTS user_blocks_blocker_idx ON public.user_blocks (blocker_id);
    CREATE INDEX IF NOT EXISTS user_blocks_blocked_idx ON public.user_blocks (blocked_id);
  `);
  return "public.user_blocks";
}

/* ───────────────── routes ───────────────── */

// List of users I have blocked
router.get("/blocked", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id;
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const table = await getBlockTable();
    const selectList = selectUserFields();

    const { rows } = await pool.query(
      `
      SELECT ${selectList}
        FROM ${table} b
        JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username ASC
      `,
      [me]
    );

    return res.json(rows.map(normalizeUserRow));
  } catch (e) {
    console.error("GET /api/users/blocked error:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// Block a user
router.post("/:id/block", authenticateToken, async (req, res) => {
  try {
    const blockerId = req.user?.id;
    const blockedId = Number(req.params.id);
    if (!blockerId) return res.status(401).json({ error: "Unauthorized" });
    if (!blockedId || blockedId === blockerId)
      return res.status(400).json({ error: "Invalid target" });

    const table = await getBlockTable();
    await pool.query(
      `INSERT INTO ${table} (blocker_id, blocked_id)
       VALUES ($1, $2)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
      [blockerId, blockedId]
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("POST /api/users/:id/block error:", e);
    return res.status(500).json({ error: "Failed to block" });
  }
});

// Unblock a user
router.delete("/:id/block", authenticateToken, async (req, res) => {
  try {
    const blockerId = req.user?.id;
    const blockedId = Number(req.params.id);
    if (!blockerId) return res.status(401).json({ error: "Unauthorized" });
    if (!blockedId || blockedId === blockerId)
      return res.status(400).json({ error: "Invalid target" });

    const table = await getBlockTable();
    await pool.query(
      `DELETE FROM ${table} WHERE blocker_id = $1 AND blocked_id = $2`,
      [blockerId, blockedId]
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/users/:id/block error:", e);
    return res.status(500).json({ error: "Failed to unblock" });
  }
});

// Lightweight user search for Settings
router.get("/search", authenticateToken, async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json([]);

    const selectList = selectUserFieldsNoAlias();
    const whereSql = buildUserSearchWhere("$1");

    const { rows } = await pool.query(
      `
      SELECT ${selectList}
        FROM users
       WHERE ${whereSql}
       ORDER BY username ASC
       LIMIT 25
      `,
      [`%${q}%`]
    );

    return res.json(rows.map(normalizeUserRow));
  } catch (e) {
    console.error("GET /api/users/search error:", e);
    return res.status(500).json({ error: "Search failed" });
  }
});

module.exports = router;
