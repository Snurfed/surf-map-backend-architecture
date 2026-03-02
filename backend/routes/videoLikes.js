"use strict";

const express = require("express");
const pool = require("../db");

// Robust auth import
let auth = null;
try {
  auth = require("../middleware/authMiddleware");
} catch {}
const authenticateRequired =
  (auth && (auth.authenticateToken || auth)) ||
  ((req, res, _next) => res.status(401).json({ error: "auth_required" }));
const authenticateOptional = (auth && auth.optional) || ((req, _res, next) => next());

// Best-effort notify import (don’t crash if missing)
let notify = null;
try {
  notify = require("../services/notify");
} catch {}

const router = express.Router({ mergeParams: true });

const toNum = (v) => (v == null ? null : Number(v));
const getUserId = (req) => req.user?.id ?? req.user?.userId ?? null;

function getIo(req) {
  try {
    return req?.app?.get?.("io") || null;
  } catch {
    return null;
  }
}

async function fetchPolicy(videoId) {
  const sql = `
    SELECT
      v.user_id AS owner_id,
      COALESCE(us.interactions_allow_likes, TRUE)    AS allow_likes,
      COALESCE(us.interactions_allow_comments, TRUE) AS allow_comments
    FROM videos v
    LEFT JOIN user_settings us ON us.user_id = v.user_id
    WHERE v.id = $1
    LIMIT 1
  `;
  const { rows } = await pool.query(sql, [videoId]);
  const r = rows[0];
  if (!r) return { exists: false, allow_likes: true, allow_comments: true, owner_id: null };
  return {
    exists: true,
    allow_likes: !!r.allow_likes,
    allow_comments: !!r.allow_comments,
    owner_id: r.owner_id,
  };
}

// ──────────────────────────────────────────────────────────
// GET /api/videos/:id/policy → { allow_likes, allow_comments }
// ──────────────────────────────────────────────────────────
router.get("/:id/policy", authenticateOptional, async (req, res) => {
  const vid = toNum(req.params.id);
  if (!Number.isFinite(vid)) return res.status(400).json({ error: "bad_id" });
  try {
    const pol = await fetchPolicy(vid);
    if (!pol.exists) return res.status(404).json({ error: "not_found" });
    res.json({ allow_likes: pol.allow_likes, allow_comments: pol.allow_comments });
  } catch (e) {
    console.error("GET /videos/:id/policy error", e);
    res.status(500).json({ error: "failed_to_get_policy" });
  }
});

// ──────────────────────────────────────────────────────────
// GET /api/videos/:id/likes  → { count, liked, allow_likes }
// (Auth optional; when unauthenticated liked=false)
// ──────────────────────────────────────────────────────────
router.get("/:id/likes", authenticateOptional, async (req, res) => {
  const vid = toNum(req.params.id);
  const userId = getUserId(req);
  if (!Number.isFinite(vid)) return res.status(400).json({ error: "bad_id" });

  try {
    const pol = await fetchPolicy(vid);
    if (!pol.exists) return res.status(404).json({ error: "not_found" });

    const { rows: cnt } = await pool.query(
      "SELECT COUNT(*)::int AS count FROM likes WHERE video_id=$1",
      [vid]
    );

    let liked = false;
    if (userId) {
      const { rowCount } = await pool.query(
        "SELECT 1 FROM likes WHERE video_id=$1 AND user_id=$2",
        [vid, userId]
      );
      liked = rowCount > 0;
    }

    res.json({
      count: Number(cnt?.[0]?.count || 0),
      liked,
      allow_likes: pol.allow_likes,
    });
  } catch (e) {
    console.error("GET /likes error", e);
    res.status(500).json({ error: "failed_to_list_likes" });
  }
});

// ──────────────────────────────────────────────────────────
// POST /api/videos/:id/toggle-like  → { liked, count }
// Enforces creator policy.
// ──────────────────────────────────────────────────────────
router.post("/:id/toggle-like", authenticateRequired, async (req, res) => {
  const vid = toNum(req.params.id);
  const userId = getUserId(req);
  if (!Number.isFinite(vid)) return res.status(400).json({ error: "bad_id" });
  if (!userId) return res.status(401).json({ error: "auth_required" });

  try {
    const pol = await fetchPolicy(vid);
    if (!pol.exists) return res.status(404).json({ error: "not_found" });
    if (!pol.allow_likes) return res.status(403).json({ error: "owner_disabled_likes" });

    const existing = await pool.query(
      "SELECT 1 FROM likes WHERE video_id=$1 AND user_id=$2",
      [vid, userId]
    );

    let liked;
    if (existing.rowCount) {
      await pool.query("DELETE FROM likes WHERE video_id=$1 AND user_id=$2", [vid, userId]);
      liked = false;
    } else {
      await pool.query(
        "INSERT INTO likes (video_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [vid, userId]
      );
      liked = true;
    }

    const { rows } = await pool.query("SELECT COUNT(*)::int AS count FROM likes WHERE video_id=$1", [
      vid,
    ]);

    // Fire-and-forget notification ONLY when liked=true, and never notify self
    if (liked && notify && Number(pol.owner_id) && Number(pol.owner_id) !== Number(userId)) {
      const io = getIo(req);

      // Get actor basics for nicer title/body (best effort)
      let actor = {};
      try {
        const ur = await pool.query(
          "SELECT id, username, profile_pic FROM users WHERE id = $1 LIMIT 1",
          [userId]
        );
        actor = ur.rows?.[0] || {};
      } catch {}

      const actorName = actor.username || "Someone";

      // Don’t block the response if APNs/db notify fails
      Promise.resolve()
        .then(() =>
          notify.createNotification(pool, io, {
            userId: Number(pol.owner_id),
            type: "like",
            title: "New like",
            body: `${actorName} liked your post.`,
            data: {
              actorId: Number(userId),
              sender_id: Number(userId),
              sender_username: actor.username || null,
              sender_profile_pic: actor.profile_pic || null,
              kind: "like",
              video_id: Number(vid),
              href: null, // optional; you can set a reel deep-link later
            },
          })
        )
        .catch(() => {});
    }

    res.json({ liked, count: Number(rows?.[0]?.count || 0) });
  } catch (e) {
    console.error("POST toggle-like error", e);
    res.status(500).json({ error: "failed_to_toggle" });
  }
});

module.exports = router;
