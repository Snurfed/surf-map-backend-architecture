"use strict";

const express = require("express");
const { toPublicUrl } = require("../services/media");

/**
 * Build stories router.
 * Usage:
 *   const buildStoriesRouter = require("./routes/stories");
 *   app.use("/api", buildStoriesRouter({ pool, authenticateToken }));
 *
 * If you don't pass deps, it will fall back to local modules so it still works.
 */
module.exports = function buildStoriesRouter(deps = {}) {
  // Resolve dependencies or fall back to local modules
  const pool =
    deps.pool ||
    // eslint-disable-next-line global-require
    require("../db");

  const authenticateToken =
    deps.authenticateToken ||
    // eslint-disable-next-line global-require
    require("../middleware/authMiddleware");

  // Our media rows actually live in the `videos` table
  const mediaTableName = deps.mediaTableName || "videos";

  const router = express.Router();

  // Helper: normalize a story row from the DB to a clean JSON payload
  const mapStoryRow = (row) => ({
    id: row.story_id,
    user_id: row.user_id,
    media_id: row.media_id,
    spot_key: row.spot_key,
    created_at: row.created_at,
    expires_at: row.expires_at,
    username: row.username,
    profile_pic: row.profile_pic ? toPublicUrl(row.profile_pic) : null,
    media_url: row.media_url ? toPublicUrl(row.media_url) : null,
    thumbnail_url: row.thumbnail_url ? toPublicUrl(row.thumbnail_url) : null,
    media_type: row.media_type, // e.g. "video" | "image"
  });

  /**
   * POST /api/stories
   *
   * Create a new Spot Story for a given media item.
   *
   * Body JSON:
   *   {
   *     "media_id": 123,
   *     "spot_key": "canoes" // or whatever you use to identify the spot
   *   }
   *
   * Auth: required
   */
  router.post("/stories", authenticateToken, async (req, res) => {
    try {
      const { media_id, spot_key } = req.body || {};
      const userId = req.user?.id || req.user?.userId;

      if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      if (!media_id || !spot_key) {
        return res.status(400).json({
          error: "media_id and spot_key are required",
        });
      }

      // Verify that media exists and (optionally) belongs to this user.
      const mediaQuery = `
        SELECT id, user_id
        FROM ${mediaTableName}
        WHERE id = $1
      `;
      const { rows: mediaRows } = await pool.query(mediaQuery, [media_id]);
      const media = mediaRows[0];

      if (!media) {
        return res.status(404).json({ error: "Media not found" });
      }

      // Optional ownership check
      if (media.user_id && media.user_id !== userId) {
        return res.status(403).json({
          error: "You are not allowed to create a story for this media item",
        });
      }

      const insertQuery = `
        INSERT INTO stories (user_id, media_id, spot_key, expires_at)
        VALUES ($1, $2, $3, NOW() + interval '24 hours')
        RETURNING id, user_id, media_id, spot_key, created_at, expires_at
      `;

      const { rows } = await pool.query(insertQuery, [
        userId,
        media_id,
        spot_key,
      ]);

      const story = rows[0];

      return res.status(201).json({
        id: story.id,
        user_id: story.user_id,
        media_id: story.media_id,
        spot_key: story.spot_key,
        created_at: story.created_at,
        expires_at: story.expires_at,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Error creating story:", err);
      return res.status(500).json({ error: "Failed to create story" });
    }
  });

  /**
   * GET /api/stories/spot/:spotKey
   *
   * Fetch all *active* stories for a given spot.
   * These are the stories the StoryViewer will show.
   *
   * Auth: optional (you can wrap with authenticateToken if needed)
   */
  router.get("/stories/spot/:spotKey", async (req, res) => {
    try {
      const { spotKey } = req.params;

      if (!spotKey) {
        return res.status(400).json({ error: "spotKey is required" });
      }

      const query = `
        SELECT
          s.id AS story_id,
          s.user_id,
          s.media_id,
          s.spot_key,
          s.created_at,
          s.expires_at,
          u.username,
          u.profile_pic,
          m.media_url,
          m.thumbnail_url,
          m.media_type
        FROM stories s
        JOIN ${mediaTableName} m ON m.id = s.media_id
        JOIN users u ON u.id = s.user_id
        WHERE s.spot_key = $1
          AND s.expires_at > NOW()
        ORDER BY s.created_at ASC
      `;

      const { rows } = await pool.query(query, [spotKey]);
      const stories = rows.map(mapStoryRow);

      return res.json(stories);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Error fetching spot stories:", err);
      return res.status(500).json({ error: "Failed to fetch stories" });
    }
  });

  /**
   * POST /api/stories/counts
   *
   * Given a list of spot_keys, returns the active story counts for each.
   * Used by SurfMap/SkiMap to display rings/badges and "X stories" per spot.
   *
   * Body:
   *  {
   *    "spot_keys": ["canoes", "waikiki", "pipeline"]
   *  }
   */
  router.post("/stories/counts", async (req, res) => {
    try {
      const { spot_keys } = req.body || {};

      if (!Array.isArray(spot_keys) || spot_keys.length === 0) {
        return res.status(400).json({
          error: "spot_keys must be a non-empty array",
        });
      }

      const query = `
        SELECT spot_key, COUNT(*)::int AS count
        FROM stories
        WHERE spot_key = ANY($1)
          AND expires_at > NOW()
        GROUP BY spot_key
      `;

      const { rows } = await pool.query(query, [spot_keys]);

      const result = {};
      rows.forEach((row) => {
        result[row.spot_key] = row.count;
      });

      return res.json(result);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Error fetching story counts:", err);
      return res.status(500).json({ error: "Failed to fetch story counts" });
    }
  });

  /**
   * GET /api/stories/feed
   *
   * Returns a grouped list of spots that have active stories in the
   * last 24 hours. This powers the StoriesFeed UI.
   *
   * Query (optional):
   *   ?sport=all|surf|snow   // currently all items are tagged "surf"
   *
   * Response:
   *   {
   *     ok: true,
   *     items: [
   *       {
   *         id: "canoes_21.2763_-157.8292",
   *         spotKey: "...",
   *         spotName: "...",
   *         region: "",
   *         sport: "surf",
   *         count: 3,
   *         last_story_at: "2025-11-23T01:23:45.123Z"
   *       },
   *       ...
   *     ]
   *   }
   */
  router.get("/stories/feed", authenticateToken, async (req, res) => {
    try {
      const sportRaw = String(req.query.sport || "all").toLowerCase().trim();
      const spotKey =
        String(req.query.spotKey || req.query.spot_key || req.query.spot || "")
          .trim();
  
      // frontend sends sport=ski for snow
      const sport =
        sportRaw === "snow" ? "ski" : sportRaw;
  
      const limit = Math.max(
        1,
        Math.min(parseInt(req.query.limit || "100", 10) || 100, 200)
      );
  
      const where = [
        "s.expires_at > NOW()",
        "s.created_at > NOW() - INTERVAL '24 hours'",
      ];
      const params = [];
  
      if (spotKey) {
        params.push(spotKey);
        where.push(`s.spot_key = $${params.length}`);
      }
  
      if (sport === "surf" || sport === "ski") {
        params.push(sport);
        where.push(`v.sport = $${params.length}::sport_t`);
      }
  
      params.push(limit);
  
      const sql = `
        SELECT
          s.spot_key,
          (ARRAY_AGG(v.spot_name ORDER BY s.created_at DESC))[1] AS spot_name,
          (ARRAY_AGG(v.sport ORDER BY s.created_at DESC))[1]     AS sport,
          COUNT(*)::int                                          AS story_count,
          MAX(s.created_at)                                      AS last_story_at
        FROM stories s
        JOIN ${mediaTableName} v ON v.id = s.media_id
        WHERE ${where.join(" AND ")}
        GROUP BY s.spot_key
        ORDER BY MAX(s.created_at) DESC
        LIMIT $${params.length};
      `;
  
      const { rows } = await pool.query(sql, params);
  
      const items = rows.map((row) => ({
        id: row.spot_key,
        spotKey: row.spot_key,
        spotName: row.spot_name || row.spot_key,
        region: "",
        sport: String(row.sport || "").toLowerCase(), // "surf" or "ski"
        count: Number(row.story_count) || 0,
        last_story_at: row.last_story_at,
      }));
  
      return res.json({ ok: true, items });
    } catch (err) {
      console.error("Error loading stories feed:", err);
      return res.status(500).json({ error: "Failed to load stories feed" });
    }
  });
  
  /**
   * POST /api/stories/recent
   *
   * Returns a list of spots that have *recent* active stories.
   * This is used by the SurfMap/SkiMap to know which spots should glow/highlight.
   *
   * Body JSON (all optional):
   *   {
   *     "hours": 24, // how far back to look
   *     "limit": 500 // max number of spots to return
   *   }
   *
   * Response:
   *   [
   *     {
   *       "spot_key": "canoes_21.2763_-157.8292",
   *       "count": 3,
   *       "last_story_at": "2025-11-23T01:23:45.123Z"
   *     },
   *     ...
   *   ]
   */
  router.post("/stories/recent", async (req, res) => {
    try {
      const { hours = 24, limit = 500 } = req.body || {};

      const hoursInt = Number.isFinite(+hours)
        ? Math.max(1, Math.min(168, parseInt(hours, 10)))
        : 24;

      const limitInt = Number.isFinite(+limit)
        ? Math.max(1, Math.min(1000, parseInt(limit, 10)))
        : 500;

      const query = `
        SELECT
          spot_key,
          COUNT(*)::int AS count,
          MAX(created_at) AS last_story_at
        FROM stories
        WHERE created_at > NOW() - ($1::int * interval '1 hour')
          AND expires_at > NOW()
        GROUP BY spot_key
        ORDER BY last_story_at DESC
        LIMIT $2
      `;

      const { rows } = await pool.query(query, [hoursInt, limitInt]);

      // rows is already in the shape we want:
      // [ { spot_key, count, last_story_at }, ... ]
      return res.json(rows);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Error fetching recent stories:", err);
      return res.status(500).json({ error: "Failed to fetch recent stories" });
    }
  });

  return router;
};
