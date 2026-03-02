"use strict";

const express = require("express");
const { sendApns } = require("../services/apns");

/**
 * Push routes
 * Mounted at: /api/push
 * Endpoints:
 *  - POST /register (auth required)
 *      body: { platform: "ios"|"android"|"web", token: "<apnsToken>" }
 *      NOTE: also accepts { deviceToken } for backward compatibility
 *
 *  - POST /test (admin key required)
 *      headers: x-admin-key: <ADMIN_API_KEY>
 *      body: { title?, body?, badge? }
 */
module.exports = function pushRoutes({ pool, authenticateToken }) {
  if (!pool) throw new Error("pushRoutes requires pool");

  const authFn =
    (authenticateToken &&
      (authenticateToken.authenticateToken ||
        authenticateToken.default ||
        authenticateToken)) ||
    authenticateToken;

  if (typeof authFn !== "function") {
    throw new Error("pushRoutes requires authenticateToken middleware");
  }

  const router = express.Router();

  function getUserId(req) {
    const candidates = [
      req.user?.id,
      req.user?.userId,
      req.user?.user_id,
      req.userId,
      req.user_id,
      req.auth?.id,
      req.auth?.userId,
      req.decoded?.id,
      req.decoded?.userId,
    ];
    const id = candidates.find((v) => v !== undefined && v !== null && v !== "");
    const n = Number(id);
    return Number.isFinite(n) ? n : null;
  }

  function normalizePlatform(platform) {
    const plat = String(platform || "").trim().toLowerCase();
    if (plat === "iphone" || plat === "ipad") return "ios";
    if (plat === "capacitor" || plat === "ios") return "ios";
    if (plat === "android") return "android";
    if (plat === "web") return "web";
    return plat;
  }

  function normalizeToken(body) {
    const tok =
      body?.token ??
      body?.deviceToken ??
      body?.apnsToken ??
      body?.apns_token ??
      null;
    return tok ? String(tok).trim() : "";
  }

  /* ---------------------------- REGISTER ---------------------------- */
  router.post("/register", authFn, async (req, res) => {
    try {
      const userId = getUserId(req);
      if (!userId) return res.status(401).json({ ok: false, error: "unauthorized" });

      const plat = normalizePlatform(req.body?.platform);
      const tok = normalizeToken(req.body);

      if (!plat || !tok) {
        return res.status(400).json({ ok: false, error: "platform and token required" });
      }
      if (!["ios", "android", "web"].includes(plat)) {
        return res.status(400).json({ ok: false, error: "invalid platform" });
      }
      if (tok.length < 32) {
        return res.status(400).json({ ok: false, error: "token looks invalid" });
      }

      await pool.query(
        `
        INSERT INTO push_devices (user_id, platform, token)
        VALUES ($1, $2, $3)
        ON CONFLICT (token)
        DO UPDATE SET
          user_id = EXCLUDED.user_id,
          platform = EXCLUDED.platform,
          updated_at = now()
        `,
        [userId, plat, tok]
      );

      return res.json({ ok: true });
    } catch (err) {
      console.error("[push] register failed:", err);
      return res.status(500).json({ ok: false, error: "server error" });
    }
  });

  /* ------------------------------ TEST ------------------------------ */
  router.post("/test", async (req, res) => {
    try {
      const adminKey = String(process.env.ADMIN_API_KEY || "").trim();
      const got = String(req.headers["x-admin-key"] || "").trim();
      if (!adminKey || got !== adminKey) {
        return res.status(401).json({ ok: false, error: "unauthorized" });
      }

      const title = req.body?.title || "Snurfed Test";
      const body = req.body?.body || "This should show as a banner + badge";
      const badge = typeof req.body?.badge === "number" ? req.body.badge : 1;

      const { rows } = await pool.query(
        `
        SELECT token, user_id
        FROM push_devices
        WHERE platform = 'ios'
        ORDER BY updated_at DESC
        LIMIT 1
        `
      );

      if (!rows.length) {
        return res.status(404).json({ ok: false, error: "no ios devices registered" });
      }

      const deviceToken = rows[0].token;

      const apnsRes = await sendApns({
        deviceToken,
        title,
        body,
        badge,
        data: { type: "test" },
      });

      return res.json({
        ok: apnsRes.status === 200,
        apns: apnsRes,
      });
    } catch (err) {
      console.error("[push] test failed:", err);
      return res.status(500).json({ ok: false, error: err?.message || "server error" });
    }
  });

  return router;
};
