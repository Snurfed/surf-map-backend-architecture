// backend/routes/alerts.js
"use strict";

const express = require("express");
const authMod = require("../middleware/authMiddleware");

/**
 * Alerts / Notifications API
 *
 * Mount under /api/alerts (see app.js).
 * Endpoints:
 *   GET    /                → list latest notifications (with hydrated actor)
 *   POST   /read            → mark selected notifications as read  { ids:number[] }
 *   DELETE /:id             → delete a single notification
 *   DELETE /                → bulk delete { ids:number[] }
 *   GET    /unread-count    → total unread badge (now also returns byType)
 *   GET    /unread-counts   → backwards compatible alias (returns { total, byType })
 *   GET    /counts          → bucketed unread summary
 *   GET    /health          → lightweight health probe
 *
 * Factory signature: alertsRoutesFactory(pool, io)
 */
module.exports = function alertsRoutesFactory(pool, io) {
  const router = express.Router();

  // Normalize auth export shapes safely
  const authenticateToken = (() => {
    const candidate =
      (authMod && (authMod.authenticateToken || authMod.default || authMod)) || null;
    return typeof candidate === "function"
      ? candidate
      : (_req, _res, next) => next();
  })();

  /* ───────────────────────────────── helpers ───────────────────────────────── */

  const ABS_BASE =
    (process.env.PUBLIC_BASE_URL && process.env.PUBLIC_BASE_URL.replace(/\/+$/, "")) ||
    `http://localhost:${process.env.PORT || 3001}`;

  const toPublicUrl = (u) => {
    if (!u) return null;
    if (/^https?:\/\//i.test(u)) return u;
    return `${ABS_BASE}/${String(u).replace(/^\/+/, "")}`;
  };

  const safeJson = (v) => {
    if (v == null) return {};
    if (typeof v === "object") return v;
    try {
      return JSON.parse(String(v));
    } catch {
      return {};
    }
  };

  // Pull a plausible "actor" id from many legacy/new payload keys
  const extractSenderId = (d) => {
    const x = d || {};
    return (
      x.actorId ??
      x.sender_id ??
      x.senderId ??
      x.from_user_id ??
      x.fromUserId ??
      x.from_id ??
      x.requester_id ??
      x.follower_id ??
      x.approved_by ??
      x.approver_id ??
      x.approverId ??
      null
    );
  };

  const normType = (t) => {
    const s = String(t || "").toLowerCase();
    if (!s) return "other";
    if (["msg", "message", "messages", "dm", "chat"].includes(s)) return "message";

    // fold follow variants into follow
    if (
      s === "follow_request" ||
      s === "follow.accepted" ||
      s === "follow_accept" ||
      s === "follow_accepted" ||
      s === "follow_approved" ||
      s === "follow_declined" ||
      s === "follow_denied" ||
      s === "new_follower" ||
      s === "follow"
    )
      return "follow";

    if (["comment", "reply"].includes(s)) return "comment";
    if (["offer", "bid"].includes(s)) return "offer";
    if (["listing", "post_listing", "market_listing"].includes(s)) return "listing";
    if (["like", "heart", "wave", "react", "reaction"].includes(s)) return "like";
    if (["market", "marketplace"].includes(s)) return "market";
    return s;
  };

  async function computeCounts(userId) {
    const [{ rows: grouped }, { rows: tot }] = await Promise.all([
      pool.query(
        `SELECT COALESCE(type,'other') AS type, COUNT(*)::int AS c
           FROM notifications
          WHERE user_id = $1 AND is_read = FALSE
          GROUP BY COALESCE(type,'other')`,
        [userId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM notifications
          WHERE user_id = $1 AND is_read = FALSE`,
        [userId]
      ),
    ]);

    const buckets = {};
    for (const r of grouped) {
      const key = normType(r.type);
      buckets[key] = (buckets[key] || 0) + (r.c || 0);
    }

    const byType = {
      ...buckets,

      // aggregates (frontends love these)
      social:
        (buckets.follow || 0) +
        (buckets.comment || 0) +
        (buckets.like || 0) +
        (buckets.social || 0),

      market:
        (buckets.offer || 0) +
        (buckets.listing || 0) +
        (buckets.market || 0),
    };

    return { total: tot[0]?.total || 0, byType };
  }

  async function emitSummaryToUser(userId) {
    try {
      const summary = await computeCounts(userId);

      // support both legacy and current room naming schemes
      io?.to(`user:${userId}`).emit("alerts:counts", summary);
      io?.to(`user:${userId}`).emit("alerts:summary", summary);
      io?.to(`user_${userId}`).emit("alerts:counts", summary);

      // some older clients listen to alerts:unread {count}
      io?.to(`user:${userId}`).emit("alerts:unread", { count: summary.total });

      return summary;
    } catch (e) {
      console.warn("[alerts] emit failed:", e?.message || e);
      return null;
    }
  }

  /* ─────────────────────────────── routes ─────────────────────────────── */

  // Lightweight health probe
  router.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // GET /api/alerts → latest 100 notifications with hydrated actor
  router.get("/", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

      const { rows } = await pool.query(
        `SELECT id, user_id, type, title, body, data, is_read, created_at
           FROM notifications
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 100`,
        [me]
      );

      // Collect possible actor ids
      const senderIds = new Set();
      for (const n of rows) {
        const d = safeJson(n.data);
        const sid = extractSenderId(d);
        if (sid && Number.isFinite(+sid)) senderIds.add(+sid);
      }

      // Fetch all actors in one go
      let userMap = {};
      if (senderIds.size) {
        const ids = Array.from(senderIds);
        const { rows: users } = await pool.query(
          `SELECT id, username, profile_pic
             FROM users
            WHERE id = ANY($1::int[])`,
          [ids]
        );

        userMap = users.reduce((acc, u) => {
          const uname = u.username || "User";
          acc[u.id] = {
            id: u.id,
            username: uname,
            display_name: uname,
            avatar_url: u.profile_pic
              ? toPublicUrl(u.profile_pic)
              : toPublicUrl("uploads/default-profile.png"),
          };
          return acc;
        }, {});
      }

      const out = rows.map((n) => {
        const data = safeJson(n.data);
        const sender_user_id = extractSenderId(data);
        const base = sender_user_id ? userMap[Number(sender_user_id)] || {} : {};

        // Fallbacks from payload if DB lacks avatar/username
        const payloadPic =
          data.sender_profile_pic || data.actor_profile_pic || data.avatar_url || null;
        const payloadName = data.sender_username || data.username || base.username || "User";

        const actor = sender_user_id
          ? {
              id: Number(sender_user_id),
              username: payloadName,
              display_name: payloadName,
              avatar_url:
                base.avatar_url || payloadPic || toPublicUrl("uploads/default-profile.png"),
            }
          : null;

        return {
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          is_read: n.is_read,
          created_at: n.created_at,
          data,
          sender_user_id: sender_user_id ? Number(sender_user_id) : null,
          actor,
        };
      });

      res.json(out);
    } catch (e) {
      console.error("GET /api/alerts error:", e);
      res.status(500).json({ error: "Failed to load alerts" });
    }
  });

  // POST /api/alerts/read  { ids:number[] }
  router.post("/read", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map((x) => Number(x)).filter(Number.isFinite)
        : [];
      if (!ids.length) return res.json({ updated: 0 });

      const { rowCount } = await pool.query(
        `UPDATE notifications
            SET is_read = TRUE
          WHERE user_id = $1
            AND id = ANY($2::bigint[])
            AND is_read = FALSE`,
        [me, ids]
      );

      const summary = await emitSummaryToUser(me);
      res.json({ updated: rowCount, summary });
    } catch (e) {
      console.error("POST /api/alerts/read error:", e);
      res.status(500).json({ error: "Failed to mark read" });
    }
  });

  // DELETE /api/alerts/:id
  router.delete("/:id", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      const id = Number(req.params.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });
      if (!Number.isFinite(id)) return res.status(400).json({ error: "bad_id" });

      const del = await pool.query(
        `DELETE FROM notifications WHERE id = $1 AND user_id = $2`,
        [id, me]
      );

      const summary = await emitSummaryToUser(me);
      return res.json({ deleted: del.rowCount, summary });
    } catch (e) {
      console.error("DELETE /api/alerts/:id error:", e);
      res.status(500).json({ error: "delete_failed" });
    }
  });

  // DELETE /api/alerts  (bulk)  { ids:number[] }
  router.delete("/", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map(Number).filter(Number.isFinite)
        : [];
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });
      if (!ids.length) return res.json({ deleted: 0 });

      const del = await pool.query(
        `DELETE FROM notifications WHERE user_id = $1 AND id = ANY($2::bigint[])`,
        [me, ids]
      );

      const summary = await emitSummaryToUser(me);
      return res.json({ deleted: del.rowCount, summary });
    } catch (e) {
      console.error("DELETE /api/alerts error:", e);
      res.status(500).json({ error: "bulk_delete_failed" });
    }
  });

  // GET /api/alerts/unread-count  (badge)
  // NOTE: now returns { total, byType } to support newer clients, but older clients are fine.
  router.get("/unread-count", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

      const summary = await computeCounts(me);
      res.json({ total: summary.total || 0, byType: summary.byType || {} });
    } catch (e) {
      console.error("GET /api/alerts/unread-count error:", e);
      res.status(500).json({ error: "Failed to load counts" });
    }
  });

  // GET /api/alerts/unread-counts  (plural) — BACKCOMPAT alias for older builds
  router.get("/unread-counts", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

      const summary = await computeCounts(me);
      res.json({ total: summary.total || 0, byType: summary.byType || {} });
    } catch (e) {
      console.error("GET /api/alerts/unread-counts error:", e);
      res.status(500).json({ error: "Failed to load counts" });
    }
  });

  // GET /api/alerts/counts (bucketed summary)
  router.get("/counts", authenticateToken, async (req, res) => {
    try {
      const me = Number(req.user?.userId ?? req.user?.id);
      if (!Number.isFinite(me)) return res.status(401).json({ error: "Unauthorized" });

      const summary = await computeCounts(me);
      res.json(summary);
    } catch (e) {
      console.error("GET /api/alerts/counts error:", e);
      res.status(500).json({ error: "Failed to load counts" });
    }
  });

  return router;
};
