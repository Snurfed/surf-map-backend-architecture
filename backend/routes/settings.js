// backend/routes/settings.js
"use strict";

const express = require("express");
const router = express.Router();

const authMod = require("../middleware/authMiddleware");
const AUTH =
  (authMod && (authMod.authenticateToken || authMod.default || authMod)) ||
  ((req, _res, next) => next());

const pool = require("../db");

const DEBUG = String(process.env.DEBUG_SETTINGS || "").trim() === "1";

const ABS_BASE =
  process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
const toPublicUrl = (u) =>
  !u ? null : /^https?:\/\//i.test(u) ? u : `${ABS_BASE}/${String(u).replace(/^\/+/, "")}`;
const uid = (req) => req.user?.userId ?? req.user?.id ?? null;

/* ───────────────── defaults ───────────────── */

const DEFAULTS = {
  privacy: {
    isPrivate: false,
    showActivity: true,
    allowMessageRequests: "everyone", // "everyone" | "followers" | "no_one"
    whoCanComment: "everyone",
    blurSensitive: false,
  },
  interactions: {
    allowLikes: true,
    allowComments: true,
  },
  notifications: { enabled: false },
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
  preferences: {
    units: { length: "ft", temp: "F", wind: "mph" },
    timeFormat: "12h",
    language: "en",
    theme: "auto",
    reducedMotion: false,
  },
  payments: { plan: "Free", status: "inactive" },
};

/* ─────────────── helpers: DB mappers ─────────────── */

function rowToSettings({ usersRow = {}, settingsRow = {} } = {}) {
  const out = {
    privacy: {
      isPrivate:
        usersRow.is_private !== undefined && usersRow.is_private !== null
          ? !!usersRow.is_private
          : DEFAULTS.privacy.isPrivate,
      showActivity:
        usersRow.show_activity !== undefined && usersRow.show_activity !== null
          ? !!usersRow.show_activity
          : DEFAULTS.privacy.showActivity,
      allowMessageRequests:
        usersRow.message_requests ??
        settingsRow.privacy_allow_message_requests ??
        DEFAULTS.privacy.allowMessageRequests,
      whoCanComment: DEFAULTS.privacy.whoCanComment,
      blurSensitive: DEFAULTS.privacy.blurSensitive,
    },

    interactions: {
      allowLikes:
        settingsRow.interactions_allow_likes !== undefined &&
        settingsRow.interactions_allow_likes !== null
          ? !!settingsRow.interactions_allow_likes
          : DEFAULTS.interactions.allowLikes,
      allowComments:
        settingsRow.interactions_allow_comments !== undefined &&
        settingsRow.interactions_allow_comments !== null
          ? !!settingsRow.interactions_allow_comments
          : DEFAULTS.interactions.allowComments,
    },

    notifications: {
      enabled:
        usersRow.notifications_enabled !== undefined &&
        usersRow.notifications_enabled !== null
          ? !!usersRow.notifications_enabled
          : settingsRow.notif_email_messages ||
            settingsRow.notif_email_follows ||
            settingsRow.notif_push_messages ||
            settingsRow.notif_push_mentions
          ? true
          : DEFAULTS.notifications.enabled,
    },

    security: {
      twoFactorEnabled: !!usersRow.two_factor_enabled,
      loginAlerts: !!usersRow.login_alerts,
      requireVerificationForEmailChange: !!usersRow.require_verification_for_email_change,
    },

    content: { ...DEFAULTS.content },
    preferences: { ...DEFAULTS.preferences },

    payments: {
      plan: settingsRow.payments_plan || DEFAULTS.payments.plan,
      status: settingsRow.payments_status || DEFAULTS.payments.status,
    },
  };

  if (DEBUG) console.log("[settings.rowToSettings] interactions ->", out.interactions);
  return out;
}

async function fetchUsersRow(userId) {
  const q = await pool.query(
    `SELECT
       is_private,
       show_activity,
       message_requests,
       two_factor_enabled,
       login_alerts,
       require_verification_for_email_change,
       notifications_enabled
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [userId]
  );
  return q.rows[0] || {};
}

async function fetchUserSettingsRow(userId) {
  try {
    const q = await pool.query(
      `SELECT * FROM user_settings WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    return q.rows[0] || {};
  } catch (e) {
    if (DEBUG) console.warn("[settings.fetchUserSettingsRow] fallback {} due to:", e?.message || e);
    return {};
  }
}

async function ensureUserSettingsColumns() {
  try {
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='user_settings' AND column_name='interactions_allow_likes'
        ) THEN
          ALTER TABLE user_settings ADD COLUMN interactions_allow_likes boolean;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='user_settings' AND column_name='interactions_allow_comments'
        ) THEN
          ALTER TABLE user_settings ADD COLUMN interactions_allow_comments boolean;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='user_settings' AND column_name='updated_at'
        ) THEN
          ALTER TABLE user_settings ADD COLUMN updated_at timestamptz;
        END IF;
      END
      $$;
    `);
  } catch (e) {
    if (DEBUG) console.warn("[settings.ensureUserSettingsColumns] ignored:", e?.message || e);
  }
}

async function upsertUserSettings(userId, cols) {
  const keys = Object.keys(cols).filter((k) => cols[k] !== undefined);
  if (keys.length === 0) return;

  await ensureUserSettingsColumns();

  const fields = ["user_id", ...keys, "updated_at"];
  const placeholders = fields.map((_, i) => `$${i + 1}`);
  const values = [userId, ...keys.map((k) => cols[k]), new Date()];
  const updates = keys.map((k) => `${k} = EXCLUDED.${k}`).concat("updated_at = EXCLUDED.updated_at");

  if (DEBUG) console.log("[settings.upsertUserSettings] cols:", cols);

  await pool.query(
    `
      INSERT INTO user_settings (${fields.join(", ")})
      VALUES (${placeholders.join(", ")})
      ON CONFLICT (user_id)
      DO UPDATE SET ${updates.join(", ")}
    `,
    values
  );
}

/* ───────────── routes: /api/settings/me only ───────────── */

// GET /api/settings/me
router.get("/settings/me", AUTH, async (req, res) => {
  try {
    const me = uid(req);
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const [usersRow, settingsRow] = await Promise.all([
      fetchUsersRow(me),
      fetchUserSettingsRow(me).catch(() => ({})),
    ]);

    if (!usersRow || Object.keys(usersRow).length === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    return res.json(rowToSettings({ usersRow, settingsRow }));
  } catch (e) {
    console.error("GET /settings/me failed:", e);
    return res.status(200).json(DEFAULTS); // fail-soft
  }
});

// PATCH /api/settings/me
router.patch("/settings/me", AUTH, express.json(), async (req, res) => {
  try {
    const me = uid(req);
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body || {};
    const privacy = body.privacy || {};
    const security = body.security || {};
    const notifications = body.notifications || {};
    const interactions = body.interactions || {};

    if (DEBUG) console.log("[PATCH /settings/me] body:", JSON.stringify(body));

    const getBool = (v) =>
      typeof v === "boolean"
        ? v
        : typeof v === "string" && /^(true|false|1|0)$/i.test(v)
        ? /^(true|1)$/i.test(v)
        : undefined;

    // USERS table updates
    const normalizedUsers = {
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
      notifications_enabled: getBool(notifications.enabled),
    };

    const sets = [];
    const vals = [];
    let i = 1;
    for (const [col, val] of Object.entries(normalizedUsers)) {
      if (val === undefined) continue;
      sets.push(`${col} = $${i++}`);
      vals.push(val);
    }
    if (sets.length) {
      vals.push(me);
      await pool.query(
        `UPDATE users
           SET ${sets.join(", ")},
               updated_at = NOW()
         WHERE id = $${i}`,
        vals
      );
    }

    // USER_SETTINGS upsert (interactions toggles)
    const interactionsPatch = {
      interactions_allow_likes: getBool(interactions.allowLikes),
      interactions_allow_comments: getBool(interactions.allowComments),
    };
    await upsertUserSettings(me, interactionsPatch);

    // Return fresh snapshot
    const [usersRow, settingsRow] = await Promise.all([
      fetchUsersRow(me),
      fetchUserSettingsRow(me).catch(() => ({})),
    ]);

    const out = rowToSettings({ usersRow, settingsRow });

    // reflect immediate client intent
    if (notifications.enabled !== undefined) {
      out.notifications.enabled = !!notifications.enabled;
    }
    if (privacy.isPrivate !== undefined) {
      out.privacy.isPrivate = !!privacy.isPrivate;
    }
    if (interactions.allowLikes !== undefined || interactions.allowComments !== undefined) {
      out.interactions = {
        ...out.interactions,
        ...(interactions.allowLikes !== undefined ? { allowLikes: !!interactions.allowLikes } : {}),
        ...(interactions.allowComments !== undefined ? { allowComments: !!interactions.allowComments } : {}),
      };
    }

    if (DEBUG) console.log("[PATCH /settings/me] response interactions:", out.interactions);

    return res.json(out);
  } catch (e) {
    console.error("PATCH /settings/me failed:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

/* IMPORTANT:
   No /api/users/* block routes live in this file anymore.
   Those are handled exclusively by backend/routes/usersBlock.js
*/

module.exports = router;
