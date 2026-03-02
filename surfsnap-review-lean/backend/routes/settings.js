// backend/routes/settings.js
const express = require("express");
const authenticateToken = require("../authMiddleware");
const pool = require("../db");

const router = express.Router();

const ABS_BASE = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
const toPublicUrl = (u) =>
  !u ? null : /^https?:\/\//i.test(u) ? u : `${ABS_BASE}/${String(u).replace(/^\/+/, "")}`;
const uid = (req) => req.user?.userId ?? req.user?.id ?? null;

const DEFAULTS = {
  privacy: {
    isPrivate: false,
    showActivity: true,
    allowMessageRequests: "everyone",
    whoCanComment: "everyone",
    blurSensitive: false,
  },
  notifications: {
    emailMessages: true,
    emailFollows: true,
    pushMessages: true,
    pushMentions: true,
    quietHours: { start: null, end: null },
    digest: "off",
  },
  security: {
    twoFactorEnabled: false,
    loginAlerts: true,
    requireVerificationForEmailChange: true,
  },
  content: {
    defaultVisibility: "public",
    autoplay: "wifi",
    dataSaver: false,
    autoGeotag: false,
    watermark: { enabled: false, position: "bottom-right" },
  },
  location: {
    nearbyVisible: true,
    sharePrecision: "approximate",
    defaultRadiusKm: 25,
    mapStyle: "satellite",
    overlays: [],
  },
  preferences: {
    units: { length: "ft", temp: "F", wind: "mph" },
    timeFormat: "12h",
    language: "en",
    theme: "auto",
    reducedMotion: false,
  },
  payments: { plan: "Free", status: "inactive" },
};

function rowToSettings(row = {}) {
  return {
    privacy: {
      isPrivate: !!row.is_private,
      showActivity: !!row.show_activity,
      allowMessageRequests: row.message_requests ?? DEFAULTS.privacy.allowMessageRequests,
      whoCanComment: DEFAULTS.privacy.whoCanComment, // not stored in DB yet
      blurSensitive: DEFAULTS.privacy.blurSensitive, // not stored in DB yet
    },
    notifications: { ...DEFAULTS.notifications },
    security: {
      twoFactorEnabled: !!row.two_factor_enabled,
      loginAlerts: !!row.login_alerts,
      requireVerificationForEmailChange: !!row.require_verification_for_email_change,
    },
    content: { ...DEFAULTS.content },
    location: { ...DEFAULTS.location },
    preferences: { ...DEFAULTS.preferences },
    payments: { ...DEFAULTS.payments },
  };
}

/* GET /api/settings/me */
router.get("/settings/me", authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const { rows } = await pool.query(
      `SELECT
         is_private,
         show_activity,
         message_requests,
         blocked_users,
         two_factor_enabled,
         login_alerts,
         require_verification_for_email_change
       FROM users
       WHERE id=$1
       LIMIT 1`,
      [me]
    );
    if (!rows.length) return res.status(404).json({ error: "User not found" });
    res.json(rowToSettings(rows[0]));
  } catch (e) {
    console.error("GET /settings/me failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* PATCH /api/settings/me */
router.patch("/settings/me", authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body || {};
    const privacy = body.privacy || {};
    const security = body.security || {};

    // Accept both nested and flat forms
    const getBool = (v) =>
      typeof v === "boolean" ? v : (typeof v === "string" && /^(true|false)$/i.test(v) ? /true/i.test(v) : undefined);

    const flat = {
      is_private:
        getBool(privacy.isPrivate) ??
        getBool(body.isPrivate) ??
        getBool(body.is_private),
      show_activity:
        getBool(privacy.showActivity) ??
        getBool(body.showActivity) ??
        getBool(body.show_activity),
      message_requests: (() => {
        const v =
          privacy.allowMessageRequests ??
          body.allowMessageRequests ??
          body.messageRequests ??
          body.message_requests;
        if (typeof v !== "string") return undefined;
        const norm = v.trim().toLowerCase();
        if (["everyone", "followers", "no_one", "none"].includes(norm)) {
          return norm === "none" ? "no_one" : norm;
        }
        return undefined;
      })(),
      two_factor_enabled:
        getBool(security.twoFactorEnabled) ??
        getBool(body.twoFactorEnabled) ??
        getBool(body.two_factor_enabled),
      login_alerts:
        getBool(security.loginAlerts) ??
        getBool(body.loginAlerts) ??
        getBool(body.login_alerts),
      require_verification_for_email_change:
        getBool(security.requireVerificationForEmailChange) ??
        getBool(body.requireVerificationForEmailChange) ??
        getBool(body.require_verification_for_email_change),
    };

    const sets = [];
    const vals = [];
    let i = 1;
    for (const [col, val] of Object.entries(flat)) {
      if (val === undefined) continue;
      sets.push(`${col} = $${i++}`);
      vals.push(val);
    }

    if (!sets.length) {
      // nothing to update → return current settings
      const cur = await pool.query(
        `SELECT
           is_private, show_activity, message_requests, blocked_users,
           two_factor_enabled, login_alerts, require_verification_for_email_change
         FROM users WHERE id=$1 LIMIT 1`,
        [me]
      );
      return res.json(rowToSettings(cur.rows[0] || {}));
    }

    vals.push(me);
    await pool.query(
      `UPDATE users
          SET ${sets.join(", ")},
              updated_at = NOW()
        WHERE id = $${i}`,
      vals
    );

    const { rows } = await pool.query(
      `SELECT
         is_private, show_activity, message_requests, blocked_users,
         two_factor_enabled, login_alerts, require_verification_for_email_change
       FROM users WHERE id=$1 LIMIT 1`,
      [me]
    );

    res.json(rowToSettings(rows[0] || {}));
  } catch (e) {
    console.error("PATCH /settings/me failed:", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* Blocked users */
router.get("/users/blocked", authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    const r = await pool.query(`SELECT blocked_users FROM users WHERE id=$1`, [me]);
    const ids = r.rows[0]?.blocked_users || [];
    if (!ids.length) return res.json([]);
    const r2 = await pool.query(
      `SELECT id, username, profile_pic FROM users WHERE id = ANY($1::int[]) ORDER BY username ASC`,
      [ids]
    );
    res.json(
      r2.rows.map((u) => ({
        id: u.id,
        username: u.username,
        profile_pic: u.profile_pic ? toPublicUrl(u.profile_pic) : null,
      }))
    );
  } catch (e) {
    console.error("GET /users/blocked", e);
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/users/:id/block", authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    const targetId = Number(req.params.id);
    if (!Number.isFinite(targetId) || targetId === me) {
      return res.status(400).json({ error: "Bad user id" });
    }
    const { rows } = await pool.query(
      `UPDATE users
          SET blocked_users = (
            SELECT ARRAY(
              SELECT DISTINCT x FROM unnest(COALESCE(blocked_users, '{}'::int[]) || $1::int[]) t(x)
            )
          ),
              updated_at = NOW()
        WHERE id=$2
        RETURNING blocked_users`,
      [[targetId], me]
    );
    res.json({ ok: true, blocked_users: rows[0].blocked_users });
  } catch (e) {
    console.error("POST /users/:id/block", e);
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/users/:id/block", authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    const targetId = Number(req.params.id);
    if (!Number.isFinite(targetId)) return res.status(400).json({ error: "Bad user id" });
    const { rows } = await pool.query(
      `UPDATE users
         SET blocked_users = array_remove(COALESCE(blocked_users, '{}'::int[]), $1::int),
             updated_at = NOW()
       WHERE id=$2
       RETURNING blocked_users`,
      [targetId, me]
    );
    res.json({ ok: true, blocked_users: rows[0].blocked_users });
  } catch (e) {
    console.error("DELETE /users/:id/block", e);
    res.status(500).json({ error: "Server error" });
  }
});

/* Optional stubs your UI might call */
router.get("/settings/spot-alerts", authenticateToken, async (_req, res) => {
  res.json([]); // keep as simple stub unless you have the table
});
router.post("/settings/spot-alerts", authenticateToken, async (_req, res) => {
  res.json({ ok: true }); // stub
});
router.delete("/settings/spot-alerts/:id", authenticateToken, async (_req, res) => {
  res.json({ ok: true }); // stub
});
router.post("/settings/export", authenticateToken, async (_req, res) => {
  res.json({ ok: true, message: "Export enqueued (stub)." });
});

module.exports = router;
