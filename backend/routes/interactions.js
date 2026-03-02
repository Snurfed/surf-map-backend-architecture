// backend/routes/interactions.js
"use strict";

const express = require("express");
const router = express.Router();
const pool = require("../db");
const auth = require("../middleware/authMiddleware");

/* ──────────────────────────────────────────────────────────
   Helpers
   ────────────────────────────────────────────────────────── */

function absolutize(req, u) {
  if (!u) return null;
  const s = String(u);
  // already absolute (http/https), data, or blob
  if (/^(?:https?:)?\/\//i.test(s) || s.startsWith("data:") || s.startsWith("blob:")) return s;
  const path = s.startsWith("/") ? s : `/${s}`;
  const proto =
    (req.headers["x-forwarded-proto"] && String(req.headers["x-forwarded-proto"]).split(",")[0].trim()) ||
    req.protocol ||
    "http";
  const host = req.headers["x-forwarded-host"] || req.get("host") || "localhost:3001";
  return `${proto}://${host}${path}`;
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* ──────────────────────────────────────────────────────────
   Likes
   ────────────────────────────────────────────────────────── */

// GET /api/videos/:id/likes  -> { count, liked }
router.get("/videos/:id/likes", auth.optional || auth, async (req, res) => {
  const userId = req.user?.id || null;
  const vid = toInt(req.params.id);
  if (vid == null) return res.status(400).json({ error: "bad id" });

  try {
    const { rows: c } = await pool.query(
      "SELECT COUNT(*)::int AS count FROM likes WHERE video_id=$1",
      [vid]
    );
    let liked = false;
    if (userId) {
      const { rows: l } = await pool.query(
        "SELECT 1 FROM likes WHERE video_id=$1 AND user_id=$2 LIMIT 1",
        [vid, userId]
      );
      liked = l.length > 0;
    }
    res.json({ count: c[0]?.count || 0, liked });
  } catch (e) {
    res.status(500).json({ error: "db", detail: e.message });
  }
});

// POST /api/videos/:id/like  -> toggle-on (idempotent-ish), returns { liked }
router.post("/videos/:id/like", auth, async (req, res) => {
  const userId = req.user.id;
  const vid = toInt(req.params.id);
  if (vid == null) return res.status(400).json({ error: "bad id" });

  try {
    await pool.query(
      `INSERT INTO likes (video_id, user_id)
       VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [vid, userId]
    );
    res.json({ liked: true });
  } catch (e) {
    res.status(500).json({ error: "db", detail: e.message });
  }
});

// POST /api/videos/:id/toggle-like -> flips like state
router.post("/videos/:id/toggle-like", auth, async (req, res) => {
  const userId = req.user.id;
  const vid = toInt(req.params.id);
  if (vid == null) return res.status(400).json({ error: "bad id" });

  try {
    const { rows } = await pool.query(
      "SELECT 1 FROM likes WHERE video_id=$1 AND user_id=$2 LIMIT 1",
      [vid, userId]
    );
    if (rows.length) {
      await pool.query("DELETE FROM likes WHERE video_id=$1 AND user_id=$2", [vid, userId]);
      return res.json({ liked: false });
    } else {
      await pool.query(
        "INSERT INTO likes (video_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [vid, userId]
      );
      return res.json({ liked: true });
    }
  } catch (e) {
    res.status(500).json({ error: "db", detail: e.message });
  }
});

/* ──────────────────────────────────────────────────────────
   Comments (enriched with author fields)
   ────────────────────────────────────────────────────────── */

// GET /api/videos/:id/comments -> array of enriched rows
router.get("/videos/:id/comments", auth.optional || auth, async (req, res) => {
  const vid = toInt(req.params.id);
  if (vid == null) return res.status(400).json({ error: "bad id" });

  try {
    const { rows } = await pool.query(
      `
      SELECT
        c.id,
        c.comment,
        c.created_at,
        u.id           AS author_id,
        u.username     AS author_username,
        u.first_name,
        u.last_name,
        u.profile_pic  AS author_avatar_raw
      FROM comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.video_id = $1
      ORDER BY c.created_at DESC, c.id DESC
      `,
      [vid]
    );

    const payload = rows.map((r) => {
      const fullName =
        r.first_name && r.last_name ? `${r.first_name} ${r.last_name}`.trim() : null;
      const author_name = r.author_username || fullName || "User";
      const avatar = r.author_avatar_raw
        ? absolutize(req, r.author_avatar_raw)
        : null;

      return {
        id: r.id,
        comment: r.comment,
        created_at: r.created_at,
        author_id: r.author_id,
        author_username: r.author_username,
        author_name,
        author_avatar: avatar,
      };
    });

    res.set("X-Comments-Route", "interactions-v2");
    res.json(payload);
  } catch (e) {
    console.error("GET /videos/:id/comments error:", e);
    res.status(500).json({ error: "db", detail: e.message });
  }
});

// POST /api/comments { video_id, comment } -> enriched inserted row
router.post("/comments", auth, async (req, res) => {
  const userId = req.user.id;
  const { video_id, comment } = req.body || {};
  const vid = toInt(video_id);
  const txt = String(comment || "").trim();
  if (vid == null || !txt) return res.status(400).json({ error: "bad payload" });

  try {
    // insert
    const { rows } = await pool.query(
      `
      INSERT INTO comments (video_id, user_id, comment)
      VALUES ($1,$2,$3)
      RETURNING id, comment, COALESCE(created_at, NOW()) AS created_at
      `,
      [vid, userId, txt]
    );

    // best-effort: bump counter (ignore errors)
    try {
      await pool.query(
        `UPDATE videos SET comment_count = COALESCE(comment_count,0) + 1 WHERE id = $1`,
        [vid]
      );
    } catch (_) {}

    // author info for enrichment
    const { rows: ur } = await pool.query(
      `
      SELECT
        u.id AS author_id,
        u.username AS author_username,
        u.first_name,
        u.last_name,
        u.profile_pic AS author_avatar_raw
      FROM users u
      WHERE u.id = $1
      LIMIT 1
      `,
      [userId]
    );
    const u = ur[0] || {};
    const fullName =
      u.first_name && u.last_name ? `${u.first_name} ${u.last_name}`.trim() : null;
    const author_name = u.author_username || fullName || "You";
    const avatar = u.author_avatar_raw ? absolutize(req, u.author_avatar_raw) : null;

    res.set("X-Comments-Route", "interactions-v2");
    res.json({
      id: rows[0].id,
      comment: rows[0].comment,
      created_at: rows[0].created_at,
      author_id: u.author_id || userId,
      author_username: u.author_username || null,
      author_name,
      author_avatar: avatar,
    });
  } catch (e) {
    console.error("POST /comments error:", e);
    res.status(500).json({ error: "db", detail: e.message });
  }
});

module.exports = router;
