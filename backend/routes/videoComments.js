"use strict";

const express = require("express");
const pool = require("../db");

// Robust auth import (supports function export, default, or { authenticateToken })
let authMod = null;
try {
  authMod = require("../middleware/authMiddleware");
} catch {}
const authenticateToken =
  (authMod && (authMod.authenticateToken || authMod.default || authMod)) ||
  ((req, _res, next) => next()); // fallback (no-op)

// Best-effort notify import (don’t crash if missing)
let notify = null;
try {
  notify = require("../services/notify");
} catch {}

const router = express.Router({ mergeParams: true });

/* ───────── helpers ───────── */
const NUM = (v) => (v == null ? null : Number(v));

function getIo(req) {
  try {
    return req?.app?.get?.("io") || null;
  } catch {
    return null;
  }
}

function absolutize(req, u) {
  if (!u) return null;
  const s = String(u);
  if (/^(?:https?:)?\/\//i.test(s) || s.startsWith("data:") || s.startsWith("blob:")) return s;

  const path = s.startsWith("/") ? s : `/${s}`;
  const proto =
    (req.headers["x-forwarded-proto"] &&
      String(req.headers["x-forwarded-proto"]).split(",")[0].trim()) ||
    req.protocol ||
    "http";
  const host = req.headers["x-forwarded-host"] || req.get("host") || "localhost:3001";
  return `${proto}://${host}${path}`;
}

const COMMENT_TEXT_COL = "comment"; // matches your DB column name

async function ownerCommentPolicy(videoId) {
  const q = `
    SELECT
      v.user_id AS owner_id,
      COALESCE(us.interactions_allow_comments, TRUE) AS allow_comments
    FROM videos v
    LEFT JOIN user_settings us ON us.user_id = v.user_id
    WHERE v.id = $1
    LIMIT 1
  `;
  const { rows } = await pool.query(q, [videoId]);
  const r = rows[0];
  if (!r) return { exists: false, allow_comments: true, owner_id: null };
  return { exists: true, allow_comments: !!r.allow_comments, owner_id: r.owner_id };
}

/* ───────── GET /api/videos/:id/comments ───────── */
router.get("/:id/comments", async (req, res) => {
  const videoId = NUM(req.params.id);
  if (!Number.isFinite(videoId)) return res.status(400).json({ error: "bad_id" });

  try {
    // Enforce owner policy even on read, so callers can treat as disabled
    const pol = await ownerCommentPolicy(videoId);
    if (!pol.exists) return res.status(404).json({ error: "not_found" });
    if (!pol.allow_comments) return res.status(403).json({ error: "comments_disabled" });

    const { rows } = await pool.query(
      `
      SELECT
        c.id,
        c.${COMMENT_TEXT_COL} AS comment,
        COALESCE(c.created_at, c.timestamp) AS created_at,
        u.id           AS author_id,
        u.username     AS author_username,
        u.first_name,
        u.last_name,
        u.profile_pic  AS author_avatar_raw
      FROM comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.video_id = $1
      ORDER BY COALESCE(c.created_at, c.timestamp) DESC, c.id DESC
      `,
      [videoId]
    );

    const payload = rows.map((r) => {
      const fullName =
        r.first_name && r.last_name ? `${r.first_name} ${r.last_name}`.trim() : null;
      const author_name = r.author_username || fullName || "User";
      let avatar = r.author_avatar_raw || null;

      if (
        avatar &&
        !/^https?:\/\//i.test(String(avatar)) &&
        !String(avatar).startsWith("data:") &&
        !String(avatar).startsWith("blob:")
      ) {
        const p = String(avatar).startsWith("/") ? String(avatar) : `/${String(avatar)}`;
        avatar = absolutize(req, p);
      }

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

    res.set("X-Comments-Route", "vc-no-media");
    res.json(payload);
  } catch (e) {
    console.error("GET /videos/:id/comments error:", e);
    res.status(500).json({ error: "failed_to_load" });
  }
});

/* ───────── POST /api/videos/:id/comments ───────── */
router.post("/:id/comments", authenticateToken, async (req, res) => {
  const videoId = NUM(req.params.id);
  const userId = req.user?.id ?? req.user?.userId;
  const text = String(req.body?.text || req.body?.comment || "").trim();

  if (!Number.isFinite(videoId)) return res.status(400).json({ error: "bad_id" });
  if (!userId) return res.status(401).json({ error: "auth_required" });
  if (!text) return res.status(400).json({ error: "empty_comment" });

  try {
    // Enforce owner policy on write
    const pol = await ownerCommentPolicy(videoId);
    if (!pol.exists) return res.status(404).json({ error: "video_not_found" });
    if (!pol.allow_comments) return res.status(403).json({ error: "owner_disabled_comments" });

    const { rows } = await pool.query(
      `
      INSERT INTO comments (video_id, user_id, "${COMMENT_TEXT_COL}")
      VALUES ($1, $2, $3)
      RETURNING id, "${COMMENT_TEXT_COL}" AS comment, COALESCE(created_at, NOW()) AS created_at
      `,
      [videoId, userId, text]
    );

    // best-effort counter
    try {
      await pool.query(
        `UPDATE videos SET comment_count = COALESCE(comment_count,0) + 1 WHERE id = $1`,
        [videoId]
      );
    } catch {}

    // return enriched author info (only profile_pic used for avatar)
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
    const fullName = u.first_name && u.last_name ? `${u.first_name} ${u.last_name}`.trim() : null;
    const author_name = u.author_username || fullName || "You";

    let avatar = u.author_avatar_raw || null;
    if (
      avatar &&
      !/^https?:\/\//i.test(String(avatar)) &&
      !String(avatar).startsWith("data:") &&
      !String(avatar).startsWith("blob:")
    ) {
      const p = String(avatar).startsWith("/") ? String(avatar) : `/${String(avatar)}`;
      avatar = absolutize(req, p);
    }

    // Fire-and-forget notification to owner (never notify self)
    if (notify && Number(pol.owner_id) && Number(pol.owner_id) !== Number(userId)) {
      const io = getIo(req);
      const actorName = u.author_username || fullName || "Someone";
      const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text;

      Promise.resolve()
        .then(() =>
          notify.createNotification(pool, io, {
            userId: Number(pol.owner_id),
            type: "comment",
            title: "New comment",
            body: `${actorName}: ${preview}`,
            data: {
              actorId: Number(userId),
              sender_id: Number(userId),
              sender_username: u.author_username || null,
              sender_profile_pic: u.author_avatar_raw || null,
              kind: "comment",
              video_id: Number(videoId),
              comment_id: Number(rows?.[0]?.id),
              href: null, // optional; set a deep-link later if you want
            },
          })
        )
        .catch(() => {});
    }

    res.set("X-Comments-Route", "vc-no-media");
    res.status(201).json({
      id: rows[0].id,
      comment: rows[0].comment,
      created_at: rows[0].created_at,
      author_id: u.author_id || userId,
      author_username: u.author_username || null,
      author_name,
      author_avatar: avatar,
    });
  } catch (e) {
    console.error("POST /videos/:id/comments error:", e);
    res.status(500).json({ error: "failed_to_create" });
  }
});

module.exports = router;
