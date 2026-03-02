"use strict";

const express = require("express");
const { mergeNormalized } = require("../services/media");

/**
 * Factory: saved media routes
 * @param {{ pool: import('pg').Pool, authenticateToken: import('express').RequestHandler }} deps
 */
module.exports = function savedMediaRoutes({ pool, authenticateToken }) {
  const router = express.Router();

  /* ───────────────────────── helpers ───────────────────────── */

  const getAuthId = (req) => req?.user?.id ?? req?.user?.userId ?? null;

  const asInt = (v, def = 0, { min = -Infinity, max = Infinity } = {}) => {
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n)) return def;
    return Math.min(Math.max(n, min), max);
  };

  async function ensureSavedTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS saved_media (
        id         BIGSERIAL PRIMARY KEY,
        user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        video_id   BIGINT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, video_id)
      );
      CREATE INDEX IF NOT EXISTS saved_media_user_idx  ON saved_media(user_id);
      CREATE INDEX IF NOT EXISTS saved_media_video_idx ON saved_media(video_id);
      CREATE INDEX IF NOT EXISTS saved_media_created_idx ON saved_media(created_at DESC);
    `);
  }

  // Optionally check for soft-deleted videos without requiring that column exist.
  const NOT_DELETED_SQL = `(v.is_deleted IS NULL OR v.is_deleted = FALSE)`;

  /* ───────────────────────── health ───────────────────────── */

  router.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  /* ───────── list current user's saved media (paginated) ─────────
     GET /api/saved-media?limit=50&offset=0
     → returns an array of normalized media items with { saved_at }
  */
  router.get("/", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();

      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const limit = asInt(req.query.limit, 50, { min: 1, max: 100 });
      const offset = asInt(req.query.offset, 0, { min: 0 });

      const { rows } = await pool.query(
        `
        SELECT
          v.id,
          v.user_id,
          v.spot_name,
          v.video_url,
          v.image_url,
          v.hls_master_url,
          v.poster_url,
          v.upload_time,
          v.wave_height,
          v.weather,
          v.wind_direction,
          v.crowd_level,
          v.metadata,
          v.caption,
          v.tags,
          v.filter_name,
          v.music_uri,
          v.sport,
          v.activity,
          v.map_ctx,

          /* owner's interaction flags for viewer-side gating */
          COALESCE(us.interactions_allow_likes, TRUE)    AS owner_allow_likes,
          COALESCE(us.interactions_allow_comments, TRUE) AS owner_allow_comments,

          sm.created_at AS saved_at
        FROM saved_media sm
        JOIN videos v ON v.id = sm.video_id
        LEFT JOIN user_settings us ON us.user_id = v.user_id
        WHERE sm.user_id = $1
          AND ${NOT_DELETED_SQL}
        ORDER BY sm.created_at DESC, v.id DESC
        LIMIT $2 OFFSET $3
        `,
        [userId, limit, offset]
      );

      const items = rows.map((r) => ({
        ...mergeNormalized(r),
        saved_at: r.saved_at,
      }));

      res.json(items);
    } catch (e) {
      console.error("GET /api/saved-media failed:", e);
      res.status(500).json({ error: "Failed to load saved media", detail: e.message });
    }
  });

  /* ───────── count current user's saved media ─────────
     GET /api/saved-media/count
  */
  router.get("/count", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS count FROM saved_media WHERE user_id = $1`,
        [userId]
      );
      res.json({ count: rows[0]?.count ?? 0 });
    } catch (e) {
      console.error("GET /api/saved-media/count failed:", e);
      res.status(500).json({ error: "count_failed" });
    }
  });

  /* ───────── get only saved video IDs ─────────
     GET /api/saved-media/ids
  */
  router.get("/ids", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const { rows } = await pool.query(
        `
        SELECT sm.video_id
        FROM saved_media sm
        JOIN videos v ON v.id = sm.video_id
        WHERE sm.user_id = $1
          AND ${NOT_DELETED_SQL}
        ORDER BY sm.created_at DESC, sm.video_id DESC
        `,
        [userId]
      );
      res.json(rows.map((r) => r.video_id));
    } catch (e) {
      console.error("GET /api/saved-media/ids failed:", e);
      res.status(500).json({ error: "ids_failed" });
    }
  });

  /* ───────── check if a media item is saved ─────────
     GET /api/saved-media/:mediaId  → 200 {saved:true} or 404 {saved:false}
  */
  router.get("/:mediaId", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const mediaId = Number.parseInt(req.params.mediaId, 10);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        return res.status(400).json({ error: "Invalid mediaId" });
      }

      const r = await pool.query(
        "SELECT 1 FROM saved_media WHERE user_id=$1 AND video_id=$2",
        [userId, mediaId]
      );
      res.status(r.rowCount ? 200 : 404).json({ saved: r.rowCount > 0 });
    } catch (e) {
      console.error("GET /api/saved-media/:mediaId failed:", e);
      res.status(500).json({ error: "Error checking saved state" });
    }
  });

  /* ───────── save ─────────
     POST /api/saved-media/:mediaId  → {ok:true}
  */
  router.post("/:mediaId", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const mediaId = Number.parseInt(req.params.mediaId, 10);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        return res.status(400).json({ error: "Invalid mediaId" });
      }

      await pool.query(
        `
        INSERT INTO saved_media (user_id, video_id)
        VALUES ($1, $2)
        ON CONFLICT (user_id, video_id) DO NOTHING
        `,
        [userId, mediaId]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error("POST /api/saved-media/:mediaId failed:", e);
      res.status(500).json({ error: "Could not save" });
    }
  });

  /* ───────── toggle ─────────
     POST /api/saved-media/:mediaId/toggle  → {ok:true, saved:boolean}
  */
  router.post("/:mediaId/toggle", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const mediaId = Number.parseInt(req.params.mediaId, 10);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        return res.status(400).json({ error: "Invalid mediaId" });
      }

      const exists = await pool.query(
        `SELECT 1 FROM saved_media WHERE user_id=$1 AND video_id=$2`,
        [userId, mediaId]
      );

      if (exists.rowCount) {
        await pool.query(
          `DELETE FROM saved_media WHERE user_id=$1 AND video_id=$2`,
          [userId, mediaId]
        );
        return res.json({ ok: true, saved: false });
      }

      await pool.query(
        `INSERT INTO saved_media (user_id, video_id) VALUES ($1, $2)`,
        [userId, mediaId]
      );
      return res.json({ ok: true, saved: true });
    } catch (e) {
      console.error("POST /api/saved-media/:mediaId/toggle failed:", e);
      res.status(500).json({ error: "toggle_failed" });
    }
  });

  /* ───────── unsave ─────────
     DELETE /api/saved-media/:mediaId → {ok:true}
  */
  router.delete("/:mediaId", authenticateToken, async (req, res) => {
    try {
      await ensureSavedTable();
      const userId = getAuthId(req);
      if (!userId) return res.status(401).json({ error: "unauthorized" });

      const mediaId = Number.parseInt(req.params.mediaId, 10);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        return res.status(400).json({ error: "Invalid mediaId" });
      }

      await pool.query(
        "DELETE FROM saved_media WHERE user_id=$1 AND video_id=$2",
        [userId, mediaId]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error("DELETE /api/saved-media/:mediaId failed:", e);
      res.status(500).json({ error: "Could not unsave" });
    }
  });

  return router;
};
