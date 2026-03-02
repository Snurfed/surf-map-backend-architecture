// backend/routes/messages.js
"use strict";

const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const pool = require("../db");
const auth = require("../middleware/authMiddleware"); // authenticateToken
const { createNotification } = require("../services/notify");

const router = express.Router();

/* ------------------------------------------------------------------ */
/* JSON & CORS (router-level)                                         */
/* ------------------------------------------------------------------ */
router.use(express.json());
router.use((req, res, next) => {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept"
  );
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, DELETE, OPTIONS"
  );
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* ------------------------------------------------------------------ */
/* Helpers to handle schema variations                                */
/* ------------------------------------------------------------------ */
async function tableExists(table, schema = "public") {
  const { rows } = await pool.query(
    `SELECT 1
       FROM information_schema.tables
      WHERE table_schema = $1 AND table_name = $2`,
    [schema, table]
  );
  return rows.length > 0;
}

async function columnExists(table, column, schema = "public") {
  const { rows } = await pool.query(
    `SELECT 1
       FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2 AND column_name = $3`,
    [schema, table, column]
  );
  return rows.length > 0;
}

// Quote an identifier (simple)
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

async function detectMessageColumns() {
  const schema = "public";
  const table = "messages";

  if (!(await tableExists(table, schema))) {
    throw new Error(`[messages] Table "${schema}.${table}" not found.`);
  }

  const receiver =
    (await columnExists(table, "receiver_id", schema)) ? "receiver_id" :
    (await columnExists(table, "recipient_user_id", schema)) ? "recipient_user_id" :
    (await columnExists(table, "recipient_id", schema)) ? "recipient_id" :
    null;

  const textCol =
    (await columnExists(table, "message_text", schema)) ? "message_text" :
    (await columnExists(table, "content", schema)) ? "content" :
    (await columnExists(table, "body", schema)) ? "body" :
    (await columnExists(table, "text", schema)) ? "text" :
    null;

  const createdAt =
    (await columnExists(table, "created_at", schema)) ? "created_at" :
    (await columnExists(table, "timestamp", schema)) ? "timestamp" :
    "created_at";

    const hasListing = await columnExists(table, "listing_id", schema);
    const hasShop    = await columnExists(table, "shop_id", schema);
    const hasIsRead  = await columnExists(table, "is_read", schema);
    const hasReadAt  = await columnExists(table, "read_at", schema);
    const hasMedia   = await columnExists(table, "media_url", schema);
    const hasDeletedSender = await columnExists(
      table,
      "deleted_for_sender",
      schema
    );
    const hasDeletedRecipient = await columnExists(
      table,
      "deleted_for_recipient",
      schema
    );
  

  if (!receiver || !textCol) {
    throw new Error("[messages] Missing essential columns (receiver/text).");
  }

  return {
    schema,
    table,
    receiver,
    textCol,
    createdAt,
    hasListing,
    hasShop,
    hasIsRead,
    hasReadAt,
    hasMedia,
    hasDeletedSender,
    hasDeletedRecipient,

  };
}

/* ------------------------------------------------------------------ */
/* Minimal schema/indexes (ensure unread columns & index)             */
/* ------------------------------------------------------------------ */
(async () => {
  try {
    const md = await detectMessageColumns().catch(() => null);
    if (!md) return; // table not ready, skip bootstrap silently

    const {
      table,
      receiver,
      createdAt,
      hasIsRead,
      hasReadAt,
      hasMedia,
      hasDeletedSender,
      hasDeletedRecipient,
    } = md;

    // media_url for attachments
    if (!hasMedia) {
      await pool.query(
        `ALTER TABLE ${q(table)} ADD COLUMN IF NOT EXISTS media_url TEXT`
      );
    }

    // Ensure unread tracking columns exist
    if (!hasIsRead) {
      await pool.query(
        `ALTER TABLE ${q(table)}
           ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE`
      );
    }
    if (!hasReadAt) {
      await pool.query(
        `ALTER TABLE ${q(table)}
           ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ NULL`
      );
    }

    // NEW: per-user delete flags
    if (!hasDeletedSender) {
      await pool.query(
        `ALTER TABLE ${q(table)}
           ADD COLUMN IF NOT EXISTS deleted_for_sender BOOLEAN NOT NULL DEFAULT FALSE`
      );
    }
    if (!hasDeletedRecipient) {
      await pool.query(
        `ALTER TABLE ${q(table)}
           ADD COLUMN IF NOT EXISTS deleted_for_recipient BOOLEAN NOT NULL DEFAULT FALSE`
      );
    }


    // Helpful unread index on detected receiver column
    const unreadIdx = `idx_${table}_${receiver}_unread`.slice(0, 60);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${unreadIdx}
         ON ${q(table)}(${q(receiver)})
       WHERE is_read = FALSE`
    );

    // Pair + created_at index (expression index on LEAST/GREATEST)
    const pairIdx = `idx_${table}_pair_${receiver}_${createdAt}`.slice(0, 60);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${pairIdx}
         ON ${q(table)} (
           LEAST(sender_id, ${q(receiver)}),
           GREATEST(sender_id, ${q(receiver)}),
           ${q(createdAt)}
         )`
    );
    // NEW: partial indexes on visible (not deleted) messages
    const visSenderIdx = `idx_${table}_sender_visible`.slice(0, 60);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${visSenderIdx}
         ON ${q(table)} (sender_id, ${q(receiver)}, ${q(createdAt)})
       WHERE deleted_for_sender = FALSE`
    );

    const visRecipientIdx = `idx_${table}_recipient_visible`.slice(0, 60);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${visRecipientIdx}
         ON ${q(table)} (${q(receiver)}, sender_id, ${q(createdAt)})
       WHERE deleted_for_recipient = FALSE`
    );
  } catch (e) {
    console.error("[messages] ensureSchema error:", e.message);
  }
})();

/* ------------------------------------------------------------------ */
/* Uploads                                                            */
/* ------------------------------------------------------------------ */

const ABS_BASE =
  process.env.PUBLIC_BASE_URL ||
  process.env.API_BASE ||
  ""; // may be "" → relative URLs

// ✅ Use EXACTLY the same uploads root as server.js
//    Fallback to "<project-root>/uploads"
const UPLOADS_ROOT =
  (process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()) ||
  path.join(__dirname, "..", "uploads");

// Debug so we can see where chat files are written in Render logs
console.log("[messages] UPLOADS_ROOT =", UPLOADS_ROOT);

fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

const CHAT_DIR = path.join(UPLOADS_ROOT, "chat");
fs.mkdirSync(CHAT_DIR, { recursive: true });
console.log("[messages] CHAT_DIR =", CHAT_DIR);


const chatStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, CHAT_DIR),
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}-${String(file.originalname || "file").replace(
      /[^\w.\-]/g,
      "_"
    )}`;
    cb(null, safe);
  },
});

/**
 * Allow image + audio + video (for photos, voice memos, and clips)
 */
const uploadChat = multer({
  storage: chatStorage,
  fileFilter: (_req, file, cb) => {
    const type = file.mimetype || "";
    const ok =
      type.startsWith("image/") || // photos (JPEG/HEIC/etc)
      type.startsWith("audio/") || // voice memos
      type.startsWith("video/") || // video clips
      type === "application/ogg" ||
      type === "application/octet-stream"; // some iOS audio weirdness

    cb(ok ? null : new Error("Only image/audio/video in chat"), ok);
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
});


router.post("/media", auth, uploadChat.single("media"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file" });

  // Build URL relative to UPLOADS_ROOT, which is mounted at /uploads
  const rel = path.relative(UPLOADS_ROOT, req.file.path).replace(/\\/g, "/");
  const base = ABS_BASE.replace(/\/+$/, "");
  const url =
    base && !base.startsWith("http")
      ? `${base}/uploads/${rel}`
      : `${base || ""}/uploads/${rel}`;

  // 🔍 Debug: see exactly where the file was written and what URL we send
  console.log("[messages] saved chat file", {
    filePath: req.file.path,
    rel,
    url,
  });

  res.json({ url });
});


/* ------------------------------------------------------------------ */
/* Send message (generic)                                             */
/* ------------------------------------------------------------------ */
router.post("/", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const toUserId = Number(
      req.body.toUserId ?? req.body.receiver_id ?? req.body.recipient_id
    );
    const mediaUrl = req.body.mediaUrl ?? req.body.media_url ?? null;
    const rawText = req.body.text ?? req.body.message_text ?? "";
    const textBody =
      String(rawText).trim() || (mediaUrl ? String(mediaUrl) : "[Media]");

    const listingId = req.body.listingId ?? req.body.listing_id ?? null;
    const shopId = req.body.shopId ?? req.body.shop_id ?? null;

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!toUserId || (!textBody && !mediaUrl)) {
      return res
        .status(400)
        .json({ error: "toUserId and (text or mediaUrl) required" });
    }
    if (listingId && shopId) {
      return res.status(400).json({ error: "Use listingId OR shopId" });
    }

    const { table, receiver, textCol, createdAt } =
      await detectMessageColumns();

    const sql = `
      INSERT INTO ${q(table)} (
        sender_id,
        ${q(receiver)},
        ${q(textCol)},
        media_url,
        listing_id,
        shop_id,
        is_read,
        ${q(createdAt)}
      )
      VALUES ($1,$2,$3,$4,$5,$6,FALSE,NOW())
      RETURNING
        id,
        sender_id,
        ${q(receiver)} AS receiver_id,
        ${q(textCol)} AS message_text,
        media_url,
        listing_id,
        shop_id,
        is_read,
        read_at,
        ${q(createdAt)} AS created_at
    `;
    const vals = [
      me,
      toUserId,
      textBody || null,
      mediaUrl || null,
      listingId || null,
      shopId || null,
    ];
    const { rows } = await pool.query(sql, vals);
    const saved = rows[0];

    // Optional sockets + notification
    try {
      const io = req.app?.get?.("io");
      io?.to(`user:${toUserId}`).emit("message:new", saved);
      io?.to(`user:${toUserId}`).emit("messages:new", saved);
      io?.to(`user:${toUserId}`).emit("alerts:update", { messages: +1 });
      io?.to(`user_${toUserId}`).emit("alerts:update", { messages: +1 }); // legacy

      await createNotification(
        pool,
        io,
        toUserId,
        "message",
        "New message",
        textBody && textBody !== "[Media]"
          ? textBody.slice(0, 120)
          : "You received a new message",
        {
          sender_id: me,
          message_id: saved.id,
          listing_id: listingId ?? null,
          shop_id: shopId ?? null,
          // back-compat keys
          from_user_id: me,
          messageId: saved.id,
          listingId,
          shopId,
        }
      );
    } catch (notifyErr) {
      console.error("notify error:", notifyErr.message);
    }

    res.status(201).json(saved);
  } catch (e) {
    console.error("POST /api/messages error:", e);
    res.status(500).json({ error: "Failed to send" });
  }
});

/* ------------------------------------------------------------------ */
/* Conversation helpers                                               */
/* ------------------------------------------------------------------ */
async function fetchConversation(me, peer, listingId, shopId) {
  const md = await detectMessageColumns();
  const {
    table,
    receiver,
    textCol,
    createdAt,
    hasListing,
    hasShop,
    hasDeletedSender,
    hasDeletedRecipient,
  } = md;


  let where = `((sender_id=$1 AND ${receiver}=$2) OR (sender_id=$2 AND ${receiver}=$1))`;
  const vals = [me, peer];

  if (listingId && hasListing) {
    where += ` AND listing_id=$3`;
    vals.push(Number(listingId));
  } else if (shopId && hasShop) {
    where += ` AND shop_id=$3`;
    vals.push(Number(shopId));
  } else {
    if (hasListing) where += ` AND listing_id IS NULL`;
    if (hasShop) where += ` AND shop_id IS NULL`;
  }

  // Hide messages that this user has deleted
  if (hasDeletedSender && hasDeletedRecipient) {
    where += `
      AND NOT (
        (sender_id = $1 AND deleted_for_sender = TRUE) OR
        (${receiver} = $1 AND deleted_for_recipient = TRUE)
      )
    `;
  }


  const sql = `
    SELECT
      id,
      sender_id,
      ${receiver} AS receiver_id,
      ${textCol} AS message_text,
      media_url,
      ${hasListing ? "listing_id" : "NULL::int AS listing_id"},
      ${hasShop ? "shop_id" : "NULL::int AS shop_id"},
      is_read,
      read_at,
      ${createdAt} AS created_at
    FROM ${q(table)}
    WHERE ${where}
    ORDER BY ${createdAt} ASC, id ASC
  `;
  const { rows } = await pool.query(sql, vals);
  return rows;
}

/* ------------------------------------------------------------------ */
/* Conversation endpoints                                             */
/* ------------------------------------------------------------------ */
router.get("/conversation/:peerId", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.peerId);
    const listingId = req.query.listingId ? Number(req.query.listingId) : null;
    const shopId = req.query.shopId ? Number(req.query.shopId) : null;

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) {
      return res.status(400).json({ error: "Invalid partner" });
    }
    if (listingId && shopId) {
      return res.status(400).json({ error: "Use listingId OR shopId" });
    }

    const rows = await fetchConversation(me, peer, listingId, shopId);
    res.json(rows);
  } catch (e) {
    console.error("GET /conversation error:", e);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

/* Delete / hide an entire conversation (for THIS user only) */
router.delete("/conversation/:peerId", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.peerId);
    const listingId = req.query.listingId ? Number(req.query.listingId) : null;
    const shopId = req.query.shopId ? Number(req.query.shopId) : null;

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) {
      return res.status(400).json({ error: "Invalid partner" });
    }
    if (listingId && shopId) {
      return res.status(400).json({ error: "Use listingId OR shopId" });
    }

    const md = await detectMessageColumns();
    const {
      table,
      receiver,
      hasListing,
      hasShop,
      hasDeletedSender,
      hasDeletedRecipient,
    } = md;

    if (!hasDeletedSender || !hasDeletedRecipient) {
      return res
        .status(500)
        .json({ error: "Delete flags not available on messages table" });
    }

    let where = `((sender_id=$1 AND ${receiver}=$2) OR (sender_id=$2 AND ${receiver}=$1))`;
    const vals = [me, peer];

    if (listingId && hasListing) {
      where += ` AND listing_id=$3`;
      vals.push(Number(listingId));
    } else if (shopId && hasShop) {
      where += ` AND shop_id=$3`;
      vals.push(Number(shopId));
    } else {
      if (hasListing) where += ` AND listing_id IS NULL`;
      if (hasShop) where += ` AND shop_id IS NULL`;
    }

    const sql = `
      UPDATE ${q(table)}
      SET
        deleted_for_sender = CASE
          WHEN sender_id = $1 THEN TRUE
          ELSE deleted_for_sender
        END,
        deleted_for_recipient = CASE
          WHEN ${receiver} = $1 THEN TRUE
          ELSE deleted_for_recipient
        END
      WHERE ${where}
    `;

    const result = await pool.query(sql, vals);

    res.json({ ok: true, updated: result.rowCount || 0 });
  } catch (e) {
    console.error("DELETE /conversation/:peerId error:", e);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});



// Aliases used by some UIs
router.get("/user/:userId", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.userId);
    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) {
      return res.status(400).json({ error: "Invalid user" });
    }
    const rows = await fetchConversation(me, peer, null, null);
    res.json(rows);
  } catch (e) {
    console.error("GET /user/:userId error:", e);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

router.post("/user/:userId", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.userId);
    const rawText =
      req.body?.text ?? req.body?.message_text ?? "";
    const mediaUrl = req.body?.mediaUrl ?? req.body?.media_url ?? null;
    const textBody =
      String(rawText).trim() || (mediaUrl ? String(mediaUrl) : "[Media]");

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) {
      return res.status(400).json({ error: "Invalid user" });
    }
    if (!textBody && !mediaUrl) {
      return res
        .status(400)
        .json({ error: "Message text or mediaUrl required" });
    }

    const { table, receiver, textCol, createdAt } =
      await detectMessageColumns();

    const sql = `
      INSERT INTO ${q(table)} (
        sender_id,
        ${q(receiver)},
        ${q(textCol)},
        media_url,
        is_read,
        ${q(createdAt)}
      )
      VALUES ($1,$2,$3,$4,FALSE,NOW())
      RETURNING
        id,
        sender_id,
        ${q(receiver)} AS receiver_id,
        ${q(textCol)} AS message_text,
        media_url,
        is_read,
        read_at,
        ${q(createdAt)} AS created_at
    `;
    const vals = [me, peer, textBody || null, mediaUrl || null];
    const { rows } = await pool.query(sql, vals);
    const saved = rows[0];

    // Optional sockets + notification
    try {
      const io = req.app?.get?.("io");
      io?.to(`user:${peer}`).emit("message:new", saved);
      io?.to(`user:${peer}`).emit("messages:new", saved);
      io?.to(`user:${peer}`).emit("alerts:update", { messages: +1 });
      io?.to(`user_${peer}`).emit("alerts:update", { messages: +1 }); // legacy

      await createNotification(
        pool,
        io,
        peer,
        "message",
        "New message",
        textBody ? textBody.slice(0, 120) : "You received a new message",
        {
          sender_id: me,
          message_id: saved.id,
          from_user_id: me,
          messageId: saved.id,
        }
      );
    } catch (notifyErr) {
      console.error("notify error:", notifyErr.message);
    }

    res.status(201).json(saved);
  } catch (e) {
    console.error("POST /user/:userId error:", e);
    res.status(500).json({ error: "Failed to send" });
  }
});

/* ------------------------------------------------------------------ */
/* Inbox (incoming to me)                                             */
/* ------------------------------------------------------------------ */
/* Inbox (incoming to me)                                             */
/* ------------------------------------------------------------------ */
router.get("/inbox", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const md = await detectMessageColumns();
    const {
      table,
      receiver,
      textCol,
      createdAt,
      hasListing,
      hasShop,
      hasDeletedRecipient,
    } = md;

    const listingId = req.query.listingId ? Number(req.query.listingId) : null;
    const shopId = req.query.shopId ? Number(req.query.shopId) : null;

    let where = `${receiver} = $1`;
    const vals = [me];

    // Hide messages this user has deleted as recipient, if column exists
    if (hasDeletedRecipient) {
      where += ` AND deleted_for_recipient = FALSE`;
    }

    if (listingId && hasListing) {
      where += ` AND listing_id = $2`;
      vals.push(listingId);
    } else if (shopId && hasShop) {
      where += ` AND shop_id = $2`;
      vals.push(shopId);
    } else {
      if (hasListing) where += ` AND listing_id IS NULL`;
      if (hasShop) where += ` AND shop_id IS NULL`;
    }

    const sql = `
      SELECT
        m.id,
        m.sender_id,
        m.${receiver} AS receiver_id,
        m.${textCol} AS message_text,
        m.media_url,
        ${hasListing ? "m.listing_id" : "NULL::int AS listing_id"},
        ${hasShop ? "m.shop_id" : "NULL::int AS shop_id"},
        m.is_read,
        m.read_at,
        m.${createdAt} AS created_at,
        u.username AS sender_username
      FROM ${q(table)} m
      JOIN users u ON u.id = m.sender_id
      WHERE ${where}
      ORDER BY m.${createdAt} DESC, m.id DESC
    `;
    const { rows } = await pool.query(sql, vals);
    res.json(rows);
  } catch (e) {
    console.error("GET /inbox error:", e);
    res.status(500).json({ error: "Failed to load inbox" });
  }
});


/* ------------------------------------------------------------------ */
/* Summary (latest message per distinct thread)                       */
/* ------------------------------------------------------------------ */
router.get("/summary", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const md = await detectMessageColumns();
    const {
      table,
      receiver,
      textCol,
      createdAt,
      hasListing,
      hasShop,
      hasDeletedSender,
      hasDeletedRecipient,
    } = md;

    const listExpr = hasListing ? "listing_id" : "NULL::int";
    const shopExpr = hasShop ? "shop_id" : "NULL::int";

    // "Peer" is the other person in the conversation relative to me ($1)
    const peerExpr = `CASE WHEN m.sender_id = $1 THEN m.${receiver} ELSE m.sender_id END`;

    // Hide threads that this user has deleted (if columns exist)
    const notDeletedClause =
      hasDeletedSender && hasDeletedRecipient
        ? `
        AND NOT (
          (m.sender_id = $1 AND m.deleted_for_sender = TRUE) OR
          (m.${receiver} = $1 AND m.deleted_for_recipient = TRUE)
        )`
        : "";

    const sql = `
      SELECT DISTINCT ON (
        LEAST(m.sender_id, m.${receiver}),
        GREATEST(m.sender_id, m.${receiver}),
        ${listExpr},
        ${shopExpr}
      )
        m.id,
        m.sender_id,
        m.${receiver} AS receiver_id,
        m.${textCol} AS message_text,
        m.media_url,
        ${listExpr} AS listing_id,
        ${shopExpr} AS shop_id,
        m.is_read,
        m.read_at,
        m.${createdAt} AS created_at,
        ${peerExpr} AS peer_id,
        u.username AS peer_username,
        u.profile_pic AS peer_profile_pic
      FROM ${q(table)} m
      JOIN users u ON u.id = ${peerExpr}
      WHERE
        $1 IN (m.sender_id, m.${receiver})
        AND ${peerExpr} <> $1
        ${notDeletedClause}
      ORDER BY
        LEAST(m.sender_id, m.${receiver}),
        GREATEST(m.sender_id, m.${receiver}),
        ${listExpr},
        ${shopExpr},
        m.${createdAt} DESC,
        m.id DESC
      LIMIT 200
    `;
    const { rows } = await pool.query(sql, [me]);
    res.json(rows);
  } catch (e) {
    console.error("GET /summary error:", e);
    res.status(500).json({ error: "Failed to load summary" });
  }
});



/* ------------------------------------------------------------------ */
/* Mark a thread as read (per peer, optional listing/shop context)    */
/* ------------------------------------------------------------------ */
router.post("/threads/:peerId/read", auth, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.peerId);
    const listingId = req.body?.listingId ?? req.body?.listing_id ?? null;
    const shopId = req.body?.shopId ?? req.body?.shop_id ?? null;

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) {
      return res.status(400).json({ error: "Invalid partner" });
    }
    if (listingId && shopId) {
      return res.status(400).json({ error: "Use listingId OR shopId" });
    }

    const md = await detectMessageColumns();
    const { table, receiver, hasListing, hasShop } = md;

    let where = `sender_id=$1 AND ${receiver}=$2 AND is_read=FALSE`;
    const vals = [peer, me];

    if (listingId && hasListing) {
      where += ` AND listing_id=$3`;
      vals.push(Number(listingId));
    } else if (shopId && hasShop) {
      where += ` AND shop_id=$3`;
      vals.push(Number(shopId));
    } else {
      if (hasListing) where += ` AND listing_id IS NULL`;
      if (hasShop) where += ` AND shop_id IS NULL`;
    }

    const sql = `
      UPDATE ${q(table)}
         SET is_read=TRUE, read_at=NOW()
       WHERE ${where}
    `;
    const result = await pool.query(sql, vals);
    const changed = result.rowCount || 0;

    // Emit badge delta for the READER (their unread count goes down)
    try {
      const io = req.app?.get?.("io");
      if (changed > 0) {
        io?.to(`user:${me}`).emit("alerts:update", { messages: -changed });
        io?.to(`user_${me}`).emit("alerts:update", { messages: -changed }); // legacy
        io?.to(`user:${me}`).emit("messages:read", {
          peerId: peer,
          count: changed,
        });
      }
    } catch (e2) {
      console.warn("emit read delta failed:", e2.message);
    }

    res.json({ marked: changed });
  } catch (e) {
    console.error("POST /threads/:peerId/read error:", e);
    res.status(500).json({ error: "Failed to mark read" });
  }
});

module.exports = router;
