// backend/middleware/canViewPrivate.js
/**
 * Privacy gate for user-scoped routes.
 *
 * Allows access when:
 *   - The target account is public, OR
 *   - The requester is the target owner, OR
 *   - The requester follows the target AND the follow is accepted.
 *
 * Denies with 403 otherwise.
 *
 * How to use (examples):
 *   const canViewPrivate = require("./middleware/canViewPrivate");
 *
 *   // Protect media/favorites/follow lists:
 *   app.get("/api/videos/user/:id", authOptional, canViewPrivate(), controller.listUserMedia);
 *   app.get("/api/favorites/:id",   authOptional, canViewPrivate(), controller.listFavorites);
 *   app.get("/api/user/:id/followers", authOptional, canViewPrivate(), controller.listFollowers);
 *   app.get("/api/user/:id/following", authOptional, canViewPrivate(), controller.listFollowing);
 *
 * Notes:
 * - This middleware assumes you have an auth layer that (when available)
 *   sets `req.user = { id: <viewerId>, ... }`. It works even if req.user is missing,
 *   in which case the viewer is treated as "anonymous".
 * - It tries multiple data sources (Prisma, Knex, Sequelize).
 */

const STATUS_ACCEPTED_VALUES = new Set([
    "accepted",
    "approved",
    "active",
    "yes",
    "true",
    1,
    true,
  ]);
  
  /** Try to read a boolean-ish value safely. */
  function toBool(v, def = false) {
    if (v == null) return def;
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      if (["1", "true", "t", "yes", "y"].includes(s)) return true;
      if (["0", "false", "f", "no", "n"].includes(s)) return false;
    }
    return def;
  }
  
  /** Extract target userId from common param names. */
  function getTargetId(req, optParam) {
    const p = req.params || {};
    if (optParam && p[optParam]) return Number(p[optParam]);
    return Number(p.userId || p.id || p.targetUserId || p.uid);
  }
  
  /** Soft status checker */
  function isAcceptedStatus(status) {
    if (status == null) return false;
    const s = String(status).toLowerCase();
    return STATUS_ACCEPTED_VALUES.has(s) || STATUS_ACCEPTED_VALUES.has(status);
  }
  
  /** Pull db handles from typical locations. */
  function getHandles(req) {
    const app = req.app;
    const handles = {
      prisma:
        req.prisma ||
        (app && (app.get && app.get("prisma"))) ||
        (app && app.locals && app.locals.prisma) ||
        null,
      knex:
        req.knex ||
        (app && (app.get && app.get("knex"))) ||
        (app && app.locals && app.locals.knex) ||
        (req.db && req.db.client && req.db) ||
        null,
      sequelize:
        (app && (app.get && app.get("sequelize"))) ||
        (app && app.locals && app.locals.sequelize) ||
        null,
      models:
        (app && (app.get && app.get("models"))) ||
        (app && app.locals && app.locals.models) ||
        null,
    };
    return handles;
  }
  
  /** Fetch user privacy flag by id via Prisma/Knex/Sequelize. */
  async function fetchIsPrivate(handles, userId) {
    const { prisma, knex, sequelize, models } = handles;
  
    // Prisma
    if (prisma?.user?.findUnique) {
      const u = await prisma.user.findUnique({
        where: { id: Number(userId) },
        select: { is_private: true, private_account: true },
      });
      if (!u) return false;
      return toBool(u.is_private ?? u.private_account, false);
    }
  
    // Sequelize
    if (sequelize && models?.User) {
      const u = await models.User.findByPk(userId, {
        attributes: ["is_private", "private_account"],
        raw: true,
      });
      if (!u) return false;
      return toBool(u.is_private ?? u.private_account, false);
    }
  
    // Knex (assumes "users" table with either is_private or private_account)
    if (knex?.select) {
      const row = await knex("users")
        .select("is_private", "private_account")
        .where({ id: Number(userId) })
        .first();
      if (!row) return false;
      return toBool(row.is_private ?? row.private_account, false);
    }
  
    // Fallback: default public if we cannot check
    return false;
  }
  
  /** Check if viewer follows target and the follow is accepted. */
  async function fetchFollowAccepted(handles, viewerId, targetId) {
    if (!viewerId || !targetId) return false;
    const { prisma, knex, sequelize, models } = handles;
  
    // Prisma (assumes a Follow model with follower_id, followed_id, status)
    if (prisma?.follow?.findFirst) {
      const f = await prisma.follow.findFirst({
        where: { follower_id: Number(viewerId), followed_id: Number(targetId) },
        select: { status: true, accepted: true, isAccepted: true },
      });
      if (!f) return false;
      return (
        isAcceptedStatus(f.status) || toBool(f.accepted, false) || toBool(f.isAccepted, false)
      );
    }
  
    // Sequelize
    if (sequelize && models?.Follow) {
      const f = await models.Follow.findOne({
        where: { follower_id: Number(viewerId), followed_id: Number(targetId) },
        attributes: ["status", "accepted", "isAccepted"],
        raw: true,
      });
      if (!f) return false;
      return (
        isAcceptedStatus(f.status) || toBool(f.accepted, false) || toBool(f.isAccepted, false)
      );
    }
  
    // Knex (assumes "follows" with follower_id, followed_id, status OR accepted flag)
    if (knex?.select) {
      const f = await knex("follows")
        .select("status", "accepted", "isAccepted")
        .where({ follower_id: Number(viewerId), followed_id: Number(targetId) })
        .first();
      if (!f) return false;
      return (
        isAcceptedStatus(f.status) || toBool(f.accepted, false) || toBool(f.isAccepted, false)
      );
    }
  
    // Fallback: cannot verify -> deny
    return false;
  }
  
  /**
   * Factory: returns the middleware.
   *
   * @param {Object} opts
   * @param {string} [opts.param="id"] - which route param holds the target user id
   * @param {boolean} [opts.allowOwner=true] - always allow owner to view
   * @param {boolean} [opts.attachFlag=true] - attach req.canViewPrivate boolean
   * @param {boolean} [opts.hardDeny=true] - send 403 when not allowed
   */
  function canViewPrivate(opts = {}) {
    const {
      param = "id",
      allowOwner = true,
      attachFlag = true,
      hardDeny = true,
    } = opts;
  
    return async function canViewPrivateMiddleware(req, res, next) {
      try {
        const targetId = getTargetId(req, param);
        if (!Number.isFinite(targetId) || targetId <= 0) {
          // If no target, allow through (route might handle its own 404)
          if (attachFlag) req.canViewPrivate = true;
          return next();
        }
  
        const viewerId = Number(req.user?.id || 0) || null;
        const handles = getHandles(req);
  
        const isPrivate = await fetchIsPrivate(handles, targetId);
  
        // Public account? allow.
        if (!isPrivate) {
          if (attachFlag) req.canViewPrivate = true;
          return next();
        }
  
        // Private: owner?
        if (allowOwner && viewerId && String(viewerId) === String(targetId)) {
          if (attachFlag) req.canViewPrivate = true;
          return next();
        }
  
        // Private: follower accepted?
        const accepted = await fetchFollowAccepted(handles, viewerId, targetId);
        if (accepted) {
          if (attachFlag) req.canViewPrivate = true;
          return next();
        }
  
        // Not allowed
        if (attachFlag) req.canViewPrivate = false;
        if (!hardDeny) return next();
  
        return res.status(403).json({
          error: "PRIVATE_ACCOUNT",
          message: "Follow request must be accepted to view this content.",
        });
      } catch (err) {
        // Fail closed for safety
        console.error("canViewPrivate error:", err);
        return res.status(500).json({ error: "INTERNAL", message: "Privacy check failed." });
      }
    };
  }
  
  module.exports = canViewPrivate;
  