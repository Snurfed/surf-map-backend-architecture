"use strict";

const express = require("express");

/**
 * Factory: provides /me, /users/me, /user-profile (legacy) endpoints.
 * Requires: { pool, authenticateToken }
 */
module.exports = function meRoutes({ pool, authenticateToken }) {
  const router = express.Router();

  // Unified “me” handler used by all endpoints
  const getMeHandler = async (req, res) => {
    try {
      // Support both token shapes: { userId } and { id }
      const userId = req.user?.userId ?? req.user?.id;
      if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { rows } = await pool.query(
        `
        SELECT
          id,
          username,
          bio,
          email,
          profile_pic,
          home_spot,
          home_surf_spot,
          home_snow_spot,
          latitude,
          longitude
        FROM users
        WHERE id = $1
        `,
        [userId]
      );

      if (!rows.length) {
        return res.status(404).json({ error: "User not found." });
      }

      const u = rows[0];

      res.json({
        id: u.id,
        username: u.username,
        bio: u.bio,
        email: u.email,

        // client builds absolute URL if needed
        profile_pic: u.profile_pic || null,

        // Legacy generic home spot (used by older UIs + Discover label)
        home_spot: u.home_spot || "Not Set",

        // Explicit surf home spot (newer UIs & Profile page use this first)
        home_surf_spot: u.home_surf_spot || null,

        // Explicit snow home spot
        home_snow_spot: u.home_snow_spot || null,

        // Coords for Discover/home spot
        latitude: u.latitude != null ? Number(u.latitude) : null,
        longitude: u.longitude != null ? Number(u.longitude) : null,
      });
    } catch (e) {
      console.error("GET /api/me error:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  };

  // Current canonical
  router.get("/me", authenticateToken, getMeHandler);
  // Legacy alias used by parts of the frontend
  router.get("/users/me", authenticateToken, getMeHandler);
  // Legacy “profile” endpoint (same data shape)
  router.get("/user-profile", authenticateToken, getMeHandler);

  return router;
};
