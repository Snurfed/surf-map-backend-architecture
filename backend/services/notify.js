// backend/services/notify.js
"use strict";

const defaultPool = require("../db");

// Optional APNs sender (your services/apns.js)
let sendApns = null;
try {
  // This file lives in /backend/services, same folder as apns.js
  ({ sendApns } = require("./apns"));
} catch {
  // If apns.js isn't present in some envs, we just skip APNs sending.
  sendApns = null;
}

/* ───────────────── helpers ───────────────── */

function coerceStr(v, fallback = "") {
  if (v == null) return String(fallback);
  try {
    return String(v).trim();
  } catch {
    return String(fallback);
  }
}

function toJson(v) {
  if (v == null) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return {};
  }
}

function mergeData(base, extra) {
  const a = toJson(base);
  const b = toJson(extra);
  return { ...a, ...b };
}

/**
 * Normalize possible legacy keys into { actorId }
 * (alerts.js uses actorId to hydrate the actor profile)
 */
function withActorId(data) {
  const d = toJson(data);
  const actorId =
    d.actorId ??
    d.sender_id ??
    d.senderId ??
    d.from_user_id ??
    d.fromUserId ??
    d.from_id ??
    d.requester_id ??
    d.follower_id ??
    d.approved_by ??
    d.approver_id ??
    d.approverId ??
    null;

  if (actorId != null) d.actorId = Number(actorId);
  return d;
}

function isApnsConfigured() {
  return Boolean(
    sendApns &&
      process.env.APNS_KEY_ID &&
      process.env.APNS_TEAM_ID &&
      process.env.APNS_BUNDLE_ID &&
      process.env.APNS_P8_BASE64
  );
}

async function getIosDeviceTokens(db, userId) {
  try {
    const { rows } = await db.query(
      `
      SELECT token
      FROM push_devices
      WHERE user_id = $1 AND platform = 'ios'
      ORDER BY updated_at DESC
      `,
      [Number(userId)]
    );

    const out = [];
    const seen = new Set();
    for (const r of rows) {
      const t = String(r.token || "").trim();
      if (!t) continue;
      if (seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
    return out;
  } catch (e) {
    console.warn("[notify] getIosDeviceTokens failed:", e?.message || e);
    return [];
  }
}

async function safeSendApnsToUser(db, userId, { title, body, badge, data }) {
  if (!isApnsConfigured()) return { attempted: false, sent: 0, failed: 0 };

  const uid = Number(userId);
  if (!Number.isFinite(uid)) return { attempted: false, sent: 0, failed: 0 };

  const tokens = await getIosDeviceTokens(db, uid);
  if (!tokens.length) return { attempted: false, sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;

  for (const deviceToken of tokens) {
    try {
      const res = await sendApns({
        deviceToken,
        title,
        body,
        badge: typeof badge === "number" ? badge : 1,
        data: data && typeof data === "object" ? data : {},
      });

      // APNs: 200 is success
      if (res && Number(res.status) === 200) {
        sent += 1;
      } else {
        failed += 1;
        console.warn("[notify] APNs send non-200:", {
          uid,
          status: res?.status,
          body: res?.body,
          apnsId: res?.apnsId,
        });
      }
    } catch (e) {
      failed += 1;
      console.warn("[notify] APNs send error:", uid, e?.message || e);
    }
  }

  return { attempted: true, sent, failed };
}

/* ───────────────── unread counts ───────────────── */

async function unreadCounts(db = defaultPool, userId) {
  if (!db || typeof db.query !== "function") {
    throw new Error("unreadCounts: invalid pool passed");
  }
  const uid = Number(userId);
  if (!Number.isFinite(uid)) throw new Error("unreadCounts: invalid userId");

  const totalQ = await db.query(
    `SELECT COUNT(*)::int AS total
       FROM notifications
      WHERE user_id = $1 AND is_read = FALSE`,
    [uid]
  );

  const byTypeQ = await db.query(
    `SELECT COALESCE(type,'other') AS type, COUNT(*)::int AS count
       FROM notifications
      WHERE user_id = $1 AND is_read = FALSE
      GROUP BY COALESCE(type,'other')`,
    [uid]
  );

  const byType = {};
  for (const r of byTypeQ.rows) byType[r.type] = r.count;

  return { total: totalQ.rows[0]?.total || 0, byType };
}

/* ───────────────── create notification ───────────────── */
/**
 * Insert a notification and emit it over Socket.IO.
 *
 * Call as:
 *   createNotification(db, io, userId, type, title, body?, data?)
 * or:
 *   createNotification(db, io, { userId, type, title, body, data })
 */
async function createNotification(
  dbOrOpts = defaultPool,
  io,
  userId,
  type,
  title,
  body = null,
  data = null
) {
  // Object form support: (db, io, { userId, type, title, body, data })
  if (userId && typeof userId === "object" && !Array.isArray(userId)) {
    const o = userId;
    userId = o.userId ?? o.user_id ?? o.to_user_id;
    type = o.type;
    title = o.title;
    body = o.body ?? null;
    data = o.data ?? null;
  }

  const db = dbOrOpts || defaultPool;
  if (!db || typeof db.query !== "function") {
    throw new Error("createNotification: invalid pool passed");
  }

  const uid = Number(userId);
  if (!Number.isFinite(uid)) {
    throw new Error("createNotification: missing/invalid userId");
  }

  const nType = coerceStr(type || "system").slice(0, 64);
  const nTitle = coerceStr(title || "Notification").slice(0, 200);

  // Merge & normalize payload; ensure actorId if any legacy keys exist
  const dataObj = withActorId(data);

  // Ensure body is never null (DB NOT NULL) — use passed body, data.body, or title
  const fallbackBody = dataObj && dataObj.body != null ? dataObj.body : "";
  const nBody = coerceStr(body ?? (fallbackBody || nTitle)).slice(0, 2000);

  const jsonPayload = JSON.stringify(dataObj);

  try {
    const { rows } = await db.query(
      `INSERT INTO notifications (user_id, type, title, body, data, is_read, created_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,FALSE,NOW())
       RETURNING *`,
      [uid, nType, nTitle, nBody, jsonPayload]
    );
    const notif = rows[0];

    // Helpful server log
    console.log("🔔 createNotification →", {
      id: notif?.id,
      user_id: notif?.user_id,
      type: notif?.type,
      title: notif?.title,
      body: notif?.body,
      is_read: notif?.is_read,
      created_at: notif?.created_at,
    });

    // Compute counts once (used for socket + badge)
    let counts = null;
    try {
      counts = await unreadCounts(db, uid);
    } catch (e) {
      console.warn("[notify] unreadCounts failed:", e?.message || e);
      counts = { total: 0, byType: {} };
    }

    // Realtime fanout (support both old/new room & event names)
    if (io) {
      try {
        // Rooms
        io.to(`user:${uid}`).emit("alert:new", notif);          // legacy
        io.to(`user_${uid}`).emit("alert:new", notif);          // legacy alt
        io.to(`${uid}`).emit("alert:new", notif);              // raw id fallback

        io.to(`user:${uid}`).emit("notification:new", notif);   // explicit
        io.to(`user_${uid}`).emit("notification:new", notif);
        io.to(`${uid}`).emit("notification:new", notif);

        // Counts
        io.to(`user:${uid}`).emit("alerts:counts", counts);
        io.to(`user_${uid}`).emit("alerts:counts", counts);
        io.to(`${uid}`).emit("alerts:counts", counts);
      } catch (e) {
        console.warn("⚠️ socket emit error:", e.message);
      }
    }

    // ✅ APNs push (banner + badge) for iOS devices
    // IMPORTANT NOTE:
    // - iOS will NOT show a banner if the app is in the foreground.
    // - Badge should still update when APNs is delivered (depending on iOS settings).
    try {
      const pushData = mergeData(dataObj, {
        notification_id: notif?.id,
        notif_id: notif?.id,
        type: nType,
        href: dataObj?.href || dataObj?.link || dataObj?.url || null,
      });

      const apnsResult = await safeSendApnsToUser(db, uid, {
        title: nTitle,
        body: nBody,
        badge: Number(counts?.total || 0),
        data: pushData,
      });

      if (apnsResult.attempted) {
        console.log("[notify] APNs send summary:", { uid, ...apnsResult });
      }
    } catch (e) {
      console.warn("[notify] APNs send skipped/failed:", e?.message || e);
    }

    return notif;
  } catch (e) {
    console.error("❌ createNotification insert failed:", e);
    throw e;
  }
}

/* ───────────────── convenience helpers ───────────────── */

/**
 * Notify the TARGET user that someone requested to follow them.
 * Ensures actorId=requester so the AlertsBell hydrates the requester avatar.
 */
async function notifyFollowRequest(db = defaultPool, io, toUserId, fromUserId) {
  const uid = Number(toUserId);
  const rid = Number(fromUserId);
  if (!Number.isFinite(uid) || !Number.isFinite(rid)) throw new Error("bad ids");

  // fetch requester basics for nicer payload (optional)
  const { rows } = await db.query(
    `SELECT id, username, profile_pic FROM users WHERE id = $1 LIMIT 1`,
    [rid]
  );
  const from = rows[0] || {};

  return createNotification(db, io, {
    userId: uid,
    type: "follow_request", // allowed by your CHECK
    title: "Follow request",
    body: "Follow request",
    data: withActorId({
      actorId: rid,
      sender_id: rid,
      sender_username: from.username || null,
      sender_profile_pic: from.profile_pic || null,
      kind: "follow_request",
      href: "/follow-requests",
    }),
  });
}

/**
 * Notify the REQUESTER that their follow request was approved.
 * Ensures actorId=approver so the AlertsBell shows approver avatar.
 */
async function notifyFollowApproved(db = defaultPool, io, toUserId, approverId) {
  const uid = Number(toUserId); // requester (recipient)
  const aid = Number(approverId); // approver (actor)
  if (!Number.isFinite(uid) || !Number.isFinite(aid)) throw new Error("bad ids");

  const { rows } = await db.query(
    `SELECT id, username, profile_pic FROM users WHERE id = $1 LIMIT 1`,
    [aid]
  );
  const approver = rows[0] || {};

  return createNotification(db, io, {
    userId: uid,
    type: "follow_approved",
    title: "Follow approved",
    body: "Your follow request was approved.",
    data: withActorId({
      actorId: aid,
      sender_id: aid,
      sender_username: approver.username || null,
      sender_profile_pic: approver.profile_pic || null,
      kind: "follow_approved",
      href: "/users/" + encodeURIComponent(approver.username || String(aid)),
    }),
  });
}

/* ───────────────── mark read helpers ───────────────── */

async function markRead(db = defaultPool, userId, notificationId) {
  const uid = Number(userId);
  const nid = Number(notificationId);
  if (!Number.isFinite(uid) || !Number.isFinite(nid))
    return unreadCounts(db, uid);

  await db.query(
    `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2`,
    [nid, uid]
  );
  return unreadCounts(db, uid);
}

async function markAllRead(db = defaultPool, userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid)) return { total: 0, byType: {} };

  await db.query(
    `UPDATE notifications SET is_read = TRUE
      WHERE user_id = $1 AND is_read = FALSE`,
    [uid]
  );
  return unreadCounts(db, uid);
}

module.exports = {
  createNotification,
  notifyFollowRequest,
  notifyFollowApproved,
  unreadCounts,
  markRead,
  markAllRead,
};
