// backend/routes/follow.js
const express = require("express");
const authMod = require("../middleware/authMiddleware");

// Notifications used by AlertsBell/Center
const {
  createNotification,       // generic helper
  notifyFollowRequest,      // ensures data.actorId = requester
  notifyFollowApproved,     // ensures data.actorId = approver
} = require("../services/notify");

const authenticateToken =
  (authMod && (authMod.authenticateToken || authMod.default || authMod)) ||
  ((req, _res, next) => next());

module.exports = function buildFollowRouter(pool, io) {
  const router = express.Router();

  /* ------------------------------ utils ------------------------------ */
  const PUBLIC_BASE =
    process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
  const IS_PROD = process.env.NODE_ENV === "production";

  const toPublicUrl = (u) => {
    if (!u) return null;
    if (/^https?:\/\//i.test(u)) return u;
    return `${PUBLIC_BASE}/${String(u).replace(/^\/+/, "")}`;
  };
  const toNum = (v) => (v == null ? null : Number(v));
  const isNum = (v) => Number.isFinite(toNum(v));

  const toPerson = (row) => {
    if (!row) return null;
    const username = row.username || `user${row.id}`;
    const avatar = row.profile_pic ? toPublicUrl(row.profile_pic) : toPublicUrl("uploads/default-profile.png");
    return {
      id: row.id,
      username,
      display_name: username,
      avatar_url: avatar,
    };
  };

  // Detect whether DB uses 'followee_id' or 'followed_id'
  let FOLLOWED_COL = null;
  async function getFollowedCol() {
    if (FOLLOWED_COL) return FOLLOWED_COL;
    const { rows } = await pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name='follows'
    `);
    const cols = rows.map((r) => r.column_name);
    if (cols.includes("followed_id")) FOLLOWED_COL = "followed_id";
    else if (cols.includes("followee_id")) FOLLOWED_COL = "followee_id";
    else throw new Error("follows table missing 'followed_id' or 'followee_id'");
    if (!IS_PROD) console.log(`✅ Using follows column: ${FOLLOWED_COL}`);
    return FOLLOWED_COL;
  }

  function isPrivateFlag(userRow) {
    const v = userRow?.is_private ?? userRow?.private_account ?? false;
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string")
      return ["1", "true", "yes", "y", "on"].includes(v.toLowerCase());
    return false;
  }

  async function getTargetUser(id) {
    const { rows } = await pool.query(
      `SELECT id, username, profile_pic, COALESCE(is_private, FALSE) AS is_private
         FROM users
        WHERE id = $1
        LIMIT 1`,
      [toNum(id)]
    );
    return rows[0] || null;
  }

  async function getUserBasic(id) {
    const { rows } = await pool.query(
      `SELECT id, username, profile_pic
         FROM users
        WHERE id = $1
        LIMIT 1`,
      [toNum(id)]
    );
    return rows[0] || null;
  }

  async function getFollowStatus(me, targetId) {
    const col = await getFollowedCol();
    const f = await pool.query(
      `SELECT 1 FROM follows WHERE follower_id=$1 AND ${col}=$2 LIMIT 1`,
      [toNum(me), toNum(targetId)]
    );
    if (f.rowCount > 0) return "accepted";

    const r = await pool.query(
      `SELECT 1
         FROM follow_requests
        WHERE requester_id=$1
          AND target_id=$2
          AND status='pending'
        LIMIT 1`,
      [toNum(me), toNum(targetId)]
    );
    if (r.rowCount > 0) return "pending";
    return "none";
  }

  async function insertFollow(followerId, targetId) {
    const col = await getFollowedCol();
    return pool.query(
      `INSERT INTO follows (follower_id, ${col})
       VALUES ($1, $2)
       ON CONFLICT (follower_id, ${col}) DO NOTHING`,
      [toNum(followerId), toNum(targetId)]
    );
  }

  async function deleteFollow(followerId, targetId) {
    const col = await getFollowedCol();
    return pool.query(
      `DELETE FROM follows
        WHERE follower_id=$1
          AND ${col}=$2`,
      [toNum(followerId), toNum(targetId)]
    );
  }

  /* ----------------------- create/cancel follow ----------------------- */

  // POST /api/users/:targetId/follow -> follow or create follow_request
  router.post("/users/:targetId/follow", authenticateToken, async (req, res) => {
    const me = req.user?.userId ?? req.user?.id;
    const targetId = toNum(req.params.targetId);

    console.log(`Received follow request: user ${me} wants to follow user ${targetId}`);

    if (!isNum(me) || !isNum(targetId)) {
      return res.status(400).json({ error: "bad_request" });
    }
    if (toNum(me) === targetId) {
      return res.status(400).json({ error: "cannot_follow_self" });
    }

    try {
      const target = await getTargetUser(targetId);
      if (!target) return res.status(404).json({ error: "user_not_found" });

      const existing = await getFollowStatus(me, targetId);
      if (existing === "accepted") return res.json({ status: "accepted" });
      if (existing === "pending") return res.json({ status: "pending" });

      const meUser = await getUserBasic(me);

      if (isPrivateFlag(target)) {
        const { rows: already } = await pool.query(
          `SELECT id, status
             FROM follow_requests
            WHERE requester_id=$1
              AND target_id=$2
            LIMIT 1`,
          [toNum(me), targetId]
        );

        const { rows } = await pool.query(
          `INSERT INTO follow_requests (requester_id, target_id, status)
           VALUES ($1, $2, 'pending')
           ON CONFLICT (requester_id, target_id)
           DO UPDATE SET status='pending', updated_at=NOW()
           RETURNING *`,
          [toNum(me), targetId]
        );
        const fr = rows[0];

        io?.to(`user:${targetId}`).emit("follow:request", {
          requestId: fr.id,
          fromUserId: toNum(me),
        });

        const wasNew = !already.length || already[0]?.status !== "pending";
        if (wasNew) {
          await notifyFollowRequest(pool, io, targetId, me);
        }

        return res.status(202).json({ status: "pending", requestId: fr.id });
      } else {
        await insertFollow(me, targetId);

        await createNotification(
          pool,
          io,
          targetId,
          "new_follower",
          `${meUser?.username || "Someone"} started following you`,
          null,
          {
            kind: "new_follower",
            sender_id: toNum(me),
            sender_username: meUser?.username || null,
            sender_profile_pic: meUser?.profile_pic ? toPublicUrl(meUser.profile_pic) : null,
            href: `/users/${encodeURIComponent(meUser?.username || String(me))}`,
          }
        );

        return res.status(201).json({ status: "accepted" });
      }
    } catch (e) {
      console.error("POST /users/:id/follow error:", e);
      return res.status(500).json({ error: "server_error" });
    }
  });

  // DELETE /api/users/:targetId/follow -> unfollow or cancel pending
  router.delete("/users/:targetId/follow", authenticateToken, async (req, res) => {
    const me = req.user?.userId ?? req.user?.id;
    const targetId = toNum(req.params.targetId);
    if (!isNum(me) || !isNum(targetId) || toNum(me) === targetId) {
      return res.status(400).json({ error: "bad_request" });
    }
    try {
      const delFollow = await deleteFollow(me, targetId);
      const delPending = await pool.query(
        `DELETE FROM follow_requests
          WHERE requester_id=$1
            AND target_id=$2
            AND status='pending'`,
        [toNum(me), targetId]
      );
      res.json({ ok: true, removed: delFollow.rowCount, cancelled: delPending.rowCount });
    } catch (e) {
      console.error("DELETE /users/:id/follow error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  // GET /api/is-following/:targetId
  router.get("/is-following/:targetId", authenticateToken, async (req, res) => {
    const me = req.user?.userId ?? req.user?.id;
    const targetId = toNum(req.params.targetId);
    if (!isNum(me) || !isNum(targetId)) return res.status(400).json({ error: "bad_request" });
    try {
      const status = await getFollowStatus(me, targetId);
      res.json({ status, isFollowing: status === "accepted" });
    } catch (e) {
      console.error("GET /is-following/:id error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* --------------------- accept / deny follow requests --------------------- */
  // POST /api/follow/accept/:requestId
  router.post("/follow/accept/:requestId", authenticateToken, async (req, res) => {
    const me = req.user?.userId ?? req.user?.id;
    const requestId = toNum(req.params.requestId);
    if (!isNum(me) || !isNum(requestId)) {
      return res.status(400).json({ error: "bad_request" });
    }

    try {
      const { rows } = await pool.query(
        `SELECT *
           FROM follow_requests
          WHERE id = $1
            AND status = 'pending'
          LIMIT 1`,
        [requestId]
      );
      const fr = rows[0];
      if (!fr) return res.status(404).json({ error: "not_found" });
      if (toNum(fr.target_id) !== toNum(me)) {
        return res.status(403).json({ error: "forbidden" });
      }

      // Mark as accepted
      await pool.query(
        `UPDATE follow_requests
            SET status='accepted', updated_at=NOW()
          WHERE id=$1`,
        [requestId]
      );

      // Create follow row
      await insertFollow(fr.requester_id, fr.target_id);

      // Notify requester
      await notifyFollowApproved(pool, io, fr.requester_id, fr.target_id);

      res.json({ ok: true, status: "accepted" });
    } catch (e) {
      console.error("POST /follow/accept/:id error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  // POST /api/follow/deny/:requestId
  router.post("/follow/deny/:requestId", authenticateToken, async (req, res) => {
    const me = req.user?.userId ?? req.user?.id;
    const requestId = toNum(req.params.requestId);
    if (!isNum(me) || !isNum(requestId)) {
      return res.status(400).json({ error: "bad_request" });
    }

    try {
      const { rows } = await pool.query(
        `SELECT *
           FROM follow_requests
          WHERE id = $1
            AND status = 'pending'
          LIMIT 1`,
        [requestId]
      );
      const fr = rows[0];
      if (!fr) return res.status(404).json({ error: "not_found" });
      if (toNum(fr.target_id) !== toNum(me)) {
        return res.status(403).json({ error: "forbidden" });
      }

      await pool.query(
        `UPDATE follow_requests
            SET status='denied', updated_at=NOW()
          WHERE id=$1`,
        [requestId]
      );

      res.json({ ok: true, status: "denied" });
    } catch (e) {
      console.error("POST /follow/deny/:id error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* ----------------------- followers / following lists ----------------------- */

  // GET /api/users/:userId/followers
  router.get("/users/:userId/followers", authenticateToken, async (req, res) => {
    const userId = toNum(req.params.userId);
    if (!isNum(userId)) {
      return res.status(400).json({ error: "bad_request" });
    }
    try {
      const col = await getFollowedCol();
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.profile_pic
           FROM follows f
           JOIN users u ON u.id = f.follower_id
          WHERE f.${col} = $1
          ORDER BY u.username ASC
          LIMIT 500`,
        [userId]
      );
      const out = rows.map(toPerson);
      res.json(out);
    } catch (e) {
      console.error("GET /users/:id/followers error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  // GET /api/users/:userId/following
  router.get("/users/:userId/following", authenticateToken, async (req, res) => {
    const userId = toNum(req.params.userId);
    if (!isNum(userId)) {
      return res.status(400).json({ error: "bad_request" });
    }
    try {
      const col = await getFollowedCol();
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.profile_pic
           FROM follows f
           JOIN users u ON u.id = f.${col}
          WHERE f.follower_id = $1
          ORDER BY u.username ASC
          LIMIT 500`,
        [userId]
      );
      const out = rows.map(toPerson);
      res.json(out);
    } catch (e) {
      console.error("GET /users/:id/following error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  /* -------------------------- follow requests list -------------------------- */

  async function listFollowRequests(meId, type) {
    const me = toNum(meId);
    if (!isNum(me)) return { incoming: [], outgoing: [] };

    const baseQuery = `
      SELECT fr.*,
             ru.username    AS requester_username,
             ru.profile_pic AS requester_profile_pic,
             tu.username    AS target_username,
             tu.profile_pic AS target_profile_pic
        FROM follow_requests fr
        JOIN users ru ON ru.id = fr.requester_id
        JOIN users tu ON tu.id = fr.target_id
    `;

    const normReq = (r) => ({
      id: r.id,
      requesterId: r.requester_id,
      targetId: r.target_id,
      status: r.status,
      createdAt: r.created_at,
      requester: toPerson({
        id: r.requester_id,
        username: r.requester_username,
        profile_pic: r.requester_profile_pic,
      }),
      target: toPerson({
        id: r.target_id,
        username: r.target_username,
        profile_pic: r.target_profile_pic,
      }),
    });

    if (type === "incoming") {
      const { rows } = await pool.query(
        `${baseQuery}
         WHERE fr.target_id = $1
           AND fr.status    = 'pending'
         ORDER BY fr.created_at DESC, fr.id DESC`,
        [me]
      );
      return { incoming: rows.map(normReq), outgoing: [] };
    }

    if (type === "outgoing") {
      const { rows } = await pool.query(
        `${baseQuery}
         WHERE fr.requester_id = $1
           AND fr.status       = 'pending'
         ORDER BY fr.created_at DESC, fr.id DESC`,
        [me]
      );
      return { incoming: [], outgoing: rows.map(normReq) };
    }

    // no type -> both
    const [inc, out] = await Promise.all([
      pool.query(
        `${baseQuery}
         WHERE fr.target_id = $1
           AND fr.status    = 'pending'
         ORDER BY fr.created_at DESC, fr.id DESC`,
        [me]
      ),
      pool.query(
        `${baseQuery}
         WHERE fr.requester_id = $1
           AND fr.status       = 'pending'
         ORDER BY fr.created_at DESC, fr.id DESC`,
        [me]
      ),
    ]);

    return {
      incoming: inc.rows.map(normReq),
      outgoing: out.rows.map(normReq),
    };
  }

  function attachFollowRequestsRoute(path) {
    router.get(path, authenticateToken, async (req, res) => {
      const me = req.user?.userId ?? req.user?.id;
      if (!isNum(me)) {
        return res.status(401).json({ error: "unauthorized" });
      }
      const typeRaw = String(req.query.type || "").toLowerCase();
      const type =
        typeRaw === "incoming" || typeRaw === "outgoing" ? typeRaw : "";

      try {
        const { incoming, outgoing } = await listFollowRequests(me, type || null);
        if (type === "incoming") {
          return res.json(incoming);
        }
        if (type === "outgoing") {
          return res.json(outgoing);
        }
        // No type → structured object (RequestsCenter supports this too)
        return res.json({ incoming, outgoing });
      } catch (e) {
        console.error(`GET ${path} error:`, e);
        res.status(500).json({ error: "server_error" });
      }
    });
  }

  // Main + legacy aliases to satisfy RequestsCenter.jsx listCandidates
  attachFollowRequestsRoute("/follow/requests");
  attachFollowRequestsRoute("/requests/follow");

  /* ---------------------- basic user lookup for RequestsCenter ---------------------- */
  // GET /api/users/basic?ids=1,4,7
  router.get("/users/basic", authenticateToken, async (req, res) => {
    const idsParam = String(req.query.ids || "").trim();
    if (!idsParam) return res.json({});
    const rawIds = idsParam.split(",").map((s) => s.trim()).filter(Boolean);
    const ids = rawIds.map((s) => Number(s)).filter((n) => Number.isFinite(n));
    if (!ids.length) return res.json({});

    try {
      const { rows } = await pool.query(
        `SELECT id, username, profile_pic
           FROM users
          WHERE id = ANY($1::int[])`,
        [ids]
      );
      const out = {};
      for (const u of rows) {
        out[u.id] = toPerson(u);
      }
      res.json(out);
    } catch (e) {
      console.error("GET /users/basic error:", e);
      res.status(500).json({ error: "server_error" });
    }
  });

  return router;
};
