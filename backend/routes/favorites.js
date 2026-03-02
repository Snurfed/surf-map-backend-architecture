// backend/routes/favorites.js
const express = require("express");
const pool = require("../db");
const authenticateToken = require("../middleware/authMiddleware");

const router = express.Router();

function normSport(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "ski" || s === "snow" || s === "snowboard") return "ski";
  return "surf";
}

/**
 * GET /api/favorites/:userId
 * Public read of a user's favorites (no auth required).
 */
router.get("/favorites/:userId", async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isFinite(userId)) return res.status(400).send("invalid id");

    const { rows } = await pool.query(
      `SELECT id, spot_name, lat, lng, region, sport
         FROM user_favorites
        WHERE user_id = $1
        ORDER BY sport ASC, spot_name ASC, lat NULLS LAST, lng NULLS LAST`,
      [userId]
    );

    res.json(rows);
  } catch (e) {
    console.error("❌ /api/favorites/:userId", e.message);
    res.status(500).send("Failed to fetch favorites");
  }
});

/**
 * GET /api/favorites
 * Authenticated list of the current user's favorites.
 */
router.get("/favorites", authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, spot_name, lat, lng, region, sport
         FROM user_favorites
        WHERE user_id = $1
        ORDER BY sport ASC, spot_name ASC, lat NULLS LAST, lng NULLS LAST`,
      [req.user.id]
    );
    res.json(rows);
  } catch (e) {
    console.error("❌ /api/favorites", e.message);
    res.status(500).send("Failed to fetch favorites");
  }
});

/**
 * POST /api/favorites
 * Body: { spot_name, lat?, lng?, region?, sport? }
 * Creates or updates a favorite for the authenticated user (unique by user_id + sport + spot_name).
 */
router.post("/favorites", authenticateToken, async (req, res) => {
  const { spot_name, lat, lng, region, sport } = req.body || {};
  if (!spot_name) return res.status(400).send("spot_name required");

  const latNum =
    lat === undefined || lat === null || isNaN(+lat) ? null : +lat;
  const lngNum =
    lng === undefined || lng === null || isNaN(+lng) ? null : +lng;
  const sportNorm = normSport(sport);

  try {
    const insert = await pool.query(
      `INSERT INTO user_favorites (user_id, spot_name, lat, lng, region, sport)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, sport, spot_name) DO UPDATE
         SET lat = EXCLUDED.lat,
             lng = EXCLUDED.lng,
             region = EXCLUDED.region
       RETURNING id, spot_name, lat, lng, region, sport`,
      [req.user.id, spot_name, latNum, lngNum, region ?? null, sportNorm]
    );
    return res.json(insert.rows[0]);
  } catch (e) {
    console.error("❌ POST /api/favorites", e.message);
    // If you created a named unique index, you can alternatively use:
    // ON CONFLICT ON CONSTRAINT user_fav_unique_user_sport_spot DO UPDATE ...
    res.status(500).send("Failed to add favorite");
  }
});

/**
 * DELETE /api/favorites/:id
 * Deletes one of the authenticated user's favorites by id.
 */
router.delete("/favorites/:id", authenticateToken, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).send("invalid id");
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM user_favorites WHERE id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    if (!rowCount) return res.status(404).send("Favorite not found");
    res.json({ ok: true });
  } catch (e) {
    console.error("❌ DELETE /api/favorites/:id", e.message);
    res.status(500).send("Failed to remove favorite");
  }
});

/**
 * DELETE /api/favorites
 * Body: { spot_name, sport?, lat?, lng? }
 * Legacy/alternate deletion when client doesn't have server id.
 * We match by (user_id, sportNorm, spot_name). lat/lng are optional hints.
 */
router.delete("/favorites", authenticateToken, async (req, res) => {
  try {
    const { spot_name, sport, lat, lng } = req.body || {};
    if (!spot_name) return res.status(400).send("spot_name required");

    const sportNorm = normSport(sport);

    // Primary delete by (user, sport, spot_name)
    let del = await pool.query(
      `DELETE FROM user_favorites
        WHERE user_id = $1 AND sport = $2 AND spot_name = $3`,
      [req.user.id, sportNorm, spot_name]
    );

    // If not found and coords provided, try a more specific match (tolerant to nulls)
    if (del.rowCount === 0 && lat !== undefined && lng !== undefined) {
      const latNum =
        lat === undefined || lat === null || isNaN(+lat) ? null : +lat;
      const lngNum =
        lng === undefined || lng === null || isNaN(+lng) ? null : +lng;

      del = await pool.query(
        `DELETE FROM user_favorites
          WHERE user_id = $1 AND sport = $2 AND spot_name = $3
            AND ( (lat IS NULL AND $4 IS NULL) OR lat = $4 )
            AND ( (lng IS NULL AND $5 IS NULL) OR lng = $5 )`,
        [req.user.id, sportNorm, spot_name, latNum, lngNum]
      );
    }

    if (!del.rowCount) return res.status(404).send("Favorite not found");
    res.json({ ok: true, deleted: del.rowCount });
  } catch (e) {
    console.error("❌ DELETE /api/favorites (body)", e.message);
    res.status(500).send("Failed to remove favorite");
  }
});

module.exports = router;
