const express = require("express");

module.exports = function buildRatingsRouter(pool, authenticateToken) {
  const router = express.Router();

  // ───────────────── Ensure table + patch missing columns ─────────────────
  async function ensureTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ratings (
        id           BIGSERIAL PRIMARY KEY,
        user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_type  TEXT    NOT NULL CHECK (target_type IN ('shop','listing')),
        target_id    INTEGER NOT NULL,
        rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment      TEXT,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW()
      );
      -- bring older installs up to shape (no-op if already present)
      ALTER TABLE ratings ADD COLUMN IF NOT EXISTS comment    TEXT;
      ALTER TABLE ratings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
      ALTER TABLE ratings ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
      -- indices
      CREATE UNIQUE INDEX IF NOT EXISTS ratings_unique_user_target
        ON ratings(user_id, target_type, target_id);
      CREATE INDEX IF NOT EXISTS ratings_target_idx
        ON ratings(target_type, target_id);
    `);
  }
  ensureTable().catch((e) => console.error("ensure ratings table:", e));

  // ───────────────── Helpers ─────────────────
  async function aggregateFor(targetType, targetId) {
    const { rows } = await pool.query(
      `SELECT AVG(rating)::float AS avg, COUNT(*)::int AS count
         FROM ratings
        WHERE target_type=$1 AND target_id=$2`,
      [targetType, targetId]
    );
    return rows[0] || { avg: null, count: 0 };
  }

  async function listReviewsFor(targetType, targetId, limit, offset) {
    // Use row_to_json to avoid depending on specific user column names.
    const { rows } = await pool.query(
      `
      SELECT r.id,
             r.rating,
             r.comment,
             r.created_at,
             row_to_json(u) AS user_json
        FROM ratings r
        LEFT JOIN users u ON u.id = r.user_id
       WHERE r.target_type = $1 AND r.target_id = $2
       ORDER BY r.created_at DESC
       LIMIT $3 OFFSET $4
      `,
      [targetType, targetId, limit, offset]
    );

    return rows.map((r) => {
      const u = r.user_json || {};
      const avatar =
        u.avatar_url || u.photo_url || u.image_url || u.profile_pic_url || u.picture || null;
      const display =
        u.display_name || u.full_name || u.name || u.username || null;

      return {
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        created_at: r.created_at,
        user: {
          id: u.id || null,
          username: u.username || null,
          display_name: display,
          avatar_url: avatar,
        },
      };
    });
  }

  // ───────────────── Write (upsert) ─────────────────
  async function upsertRating(req, res, targetType) {
    try {
      const userId = req.user?.userId;
      const targetId = Number(req.params.id);
      const rating = Number(req.body?.rating);
      const comment = (req.body?.comment || "").toString().slice(0, 2000);

      if (!userId) return res.status(401).json({ error: "Unauthorized" });
      if (!Number.isFinite(targetId) || !(rating >= 1 && rating <= 5)) {
        return res.status(400).json({ error: "Bad input" });
      }

      await pool.query(
        `
        INSERT INTO ratings (user_id, target_type, target_id, rating, comment)
        VALUES ($1,$2,$3,$4, NULLIF($5, ''))
        ON CONFLICT (user_id, target_type, target_id)
        DO UPDATE SET rating = EXCLUDED.rating,
                      comment = COALESCE(EXCLUDED.comment, ratings.comment),
                      updated_at = NOW()
        `,
        [userId, targetType, targetId, rating, comment]
      );

      const agg = await aggregateFor(targetType, targetId);
      res.json(agg);
    } catch (e) {
      console.error("rate error:", e);
      res.status(500).json({ error: "Failed to rate" });
    }
  }

  // ───────────────── Read ─────────────────
  async function getAggregate(req, res, targetType) {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isFinite(targetId)) return res.status(400).json({ error: "Bad id" });
      const agg = await aggregateFor(targetType, targetId);
      return res.json(agg);
    } catch (e) {
      console.error("ratings aggregate:", e);
      return res.status(500).json({ error: "Failed to load ratings" });
    }
  }

  async function getReviews(req, res, targetType) {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isFinite(targetId)) return res.status(400).json({ error: "Bad id" });

      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      const out = await listReviewsFor(targetType, targetId, limit, offset);
      return res.json(out);
    } catch (e) {
      console.error("ratings list:", e);
      return res.status(500).json({ error: "Failed to load reviews" });
    }
  }

  // WRITE
  router.post("/shops/:id/rate", authenticateToken, (req, res) =>
    upsertRating(req, res, "shop")
  );
  router.post("/market/listings/:id/rate", authenticateToken, (req, res) =>
    upsertRating(req, res, "listing")
  );

  // READ – aggregates
  router.get("/shops/:id/ratings", (req, res) => getAggregate(req, res, "shop"));
  router.get("/market/listings/:id/ratings", (req, res) =>
    getAggregate(req, res, "listing")
  );

  // READ – reviews
  router.get("/shops/:id/reviews", (req, res) => getReviews(req, res, "shop"));
  router.get("/market/listings/:id/reviews", (req, res) =>
    getReviews(req, res, "listing")
  );

  // Optional compatibility endpoint
  router.get("/ratings", async (req, res) => {
    try {
      const t = String(req.query.target || "").toLowerCase();
      const targetType =
        t === "shop" || t === "shops"
          ? "shop"
          : t === "listing" || t === "listings" || t === "market"
          ? "listing"
          : null;
      const targetId = Number(req.query.id);
      if (!targetType || !Number.isFinite(targetId)) {
        return res
          .status(400)
          .json({ error: "target=shop|listing and numeric id are required" });
      }
      const wantAgg = String(req.query.aggregate || "") === "1";
      if (wantAgg) return res.json(await aggregateFor(targetType, targetId));

      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      return res.json(await listReviewsFor(targetType, targetId, limit, offset));
    } catch (e) {
      console.error("legacy /api/ratings error:", e);
      return res.status(500).json({ error: "Failed to load ratings" });
    }
  });

  return router;
};
