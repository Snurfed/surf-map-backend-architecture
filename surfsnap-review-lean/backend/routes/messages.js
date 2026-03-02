// backend/routes/messages.js
const express = require("express");
const { Pool } = require("pg");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const authenticateToken = require("../authMiddleware");

const router = express.Router();

/* ------------------------------------------------------------------ */
/* CORS (router-level, covers all /api/messages/*)                    */
/* ------------------------------------------------------------------ */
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
/* DB Pool                                                             */
/* ------------------------------------------------------------------ */
const pool = new Pool({
  user:     process.env.DB_USER || "postgres",
  host:     process.env.DB_HOST || "localhost",
  database: process.env.DB_NAME || "surf_app_db",
  password: process.env.DB_PASSWORD || "",
  port:     Number(process.env.DB_PORT || 5432),
});

/* ------------------------------------------------------------------ */
/* Helpers to handle schema variations                                 */
/* ------------------------------------------------------------------ */
async function columnExists(table, column) {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name=$1 AND column_name=$2`,
    [table, column]
  );
  return rows.length > 0;
}

async function detectMessageColumns() {
  const table = "messages";

  const receiver =
    (await columnExists(table, "receiver_id")) ? "receiver_id" :
    (await columnExists(table, "recipient_user_id")) ? "recipient_user_id" :
    (await columnExists(table, "recipient_id")) ? "recipient_id" :
    null;

  const textCol =
    (await columnExists(table, "message_text")) ? "message_text" :
    (await columnExists(table, "content")) ? "content" :
    (await columnExists(table, "body")) ? "body" :
    (await columnExists(table, "text")) ? "text" :
    null;

  const createdAt =
    (await columnExists(table, "created_at")) ? "created_at" :
    (await columnExists(table, "timestamp")) ? "timestamp" :
    "created_at";

  const hasListing = await columnExists(table, "listing_id");
  const hasShop    = await columnExists(table, "shop_id");

  if (!receiver || !textCol) {
    throw new Error("[messages] Missing essential columns (receiver/text).");
  }
  return { table, receiver, textCol, createdAt, hasListing, hasShop };
}

const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

/* ------------------------------------------------------------------ */
/* Minimal schema/indexes (no '//' inside SQL strings)                 */
/* ------------------------------------------------------------------ */
(async () => {
  try {
    if (!(await columnExists("messages", "media_url"))) {
      await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS media_url TEXT`);
    }
    const { receiver, createdAt } = await detectMessageColumns();
    const idxName = `idx_pair_${receiver}_${createdAt}`.slice(0, 60);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${idxName}
         ON messages (LEAST(sender_id, ${q(receiver)}),
                      GREATEST(sender_id, ${q(receiver)}),
                      ${q(createdAt)})`
    );
  } catch (e) {
    console.error("[messages] ensureSchema error:", e);
  }
})();

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */
const ABS_BASE = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
const CHAT_DIR = path.join(__dirname, "..", "uploads", "chat");
if (!fs.existsSync(CHAT_DIR)) fs.mkdirSync(CHAT_DIR, { recursive: true });

const chatStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, CHAT_DIR),
  filename: (_req, file, cb) => {
    const safe = `${Date.now()}-${String(file.originalname || "file").replace(/[^\w.\-]/g, "_")}`;
    cb(null, safe);
  },
});
const uploadChat = multer({
  storage: chatStorage,
  fileFilter: (_req, file, cb) => {
    const ok = (file.mimetype || "").startsWith("image/") || (file.mimetype || "").startsWith("audio/");
    cb(ok ? null : new Error("Only image/audio in chat"), ok);
  },
  limits: { fileSize: 50 * 1024 * 1024 },
});

router.post("/media", authenticateToken, uploadChat.single("media"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file" });
  const rel = path.relative(path.join(__dirname, ".."), req.file.path).replace(/\\/g, "/");
  res.json({ url: `${ABS_BASE}/${rel}` });
});

/* ------------------------------------------------------------------ */
/* Send message (generic)                                              */
/* ------------------------------------------------------------------ */
router.post("/", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const toUserId  = Number(req.body.toUserId ?? req.body.receiver_id ?? req.body.recipient_id);
    const mediaUrl  = req.body.mediaUrl ?? null;
const rawText   = (req.body.text ?? req.body.message_text ?? "");
const textBody  = (String(rawText).trim() || (mediaUrl ? String(mediaUrl) : "[Media]"));

    const listingId = req.body.listingId ?? req.body.listing_id ?? null;
    const shopId    = req.body.shopId ?? req.body.shop_id ?? null;

    console.log(`[POST /messages] me=${me} → to=${toUserId} listing=${listingId} shop=${shopId}`);

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!toUserId || (!textBody && !mediaUrl)) {
      return res.status(400).json({ error: "toUserId and (text or mediaUrl) required" });
    }
    if (listingId && shopId) return res.status(400).json({ error: "Use listingId OR shopId" });

    const { table, receiver, textCol, createdAt } = await detectMessageColumns();
    const sql = `
      INSERT INTO ${table} (sender_id, ${q(receiver)}, ${q(textCol)}, media_url, listing_id, shop_id, ${q(createdAt)})
      VALUES ($1,$2,$3,$4,$5,$6,NOW())
      RETURNING id, sender_id, ${q(receiver)} AS receiver_id, ${q(textCol)} AS message_text,
                media_url, listing_id, shop_id, ${q(createdAt)} AS created_at
    `;
    const vals = [me, toUserId, textBody || null, mediaUrl || null, listingId || null, shopId || null];
    const { rows } = await pool.query(sql, vals);
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error("POST /api/messages error:", e);
    res.status(500).json({ error: "Failed to send" });
  }
});

/* ------------------------------------------------------------------ */
async function fetchConversation(me, peer, listingId, shopId) {
  const { table, receiver, textCol, createdAt, hasListing, hasShop } = await detectMessageColumns();

  let where = `((sender_id=$1 AND ${q(receiver)}=$2) OR (sender_id=$2 AND ${q(receiver)}=$1))`;
  const vals = [me, peer];

  if (listingId && hasListing) { where += ` AND listing_id=$3`; vals.push(Number(listingId)); }
  else if (shopId && hasShop) { where += ` AND shop_id=$3`; vals.push(Number(shopId)); }
  else {
    if (hasListing) where += ` AND listing_id IS NULL`;
    if (hasShop)    where += ` AND shop_id IS NULL`;
  }

  const sql = `
    SELECT id, sender_id, ${q(receiver)} AS receiver_id, ${q(textCol)} AS message_text,
           media_url,
           ${hasListing ? "listing_id" : "NULL::int AS listing_id"},
           ${hasShop    ? "shop_id"    : "NULL::int AS shop_id"},
           ${q(createdAt)} AS created_at
      FROM ${table}
     WHERE ${where}
     ORDER BY ${q(createdAt)} ASC, id ASC
  `;
  const { rows } = await pool.query(sql, vals);
  return rows;
}

/* ------------------------------------------------------------------ */
/* Conversation endpoints                                              */
/* ------------------------------------------------------------------ */
router.get("/conversation/:peerId", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.peerId);
    const listingId = req.query.listingId ? Number(req.query.listingId) : null;
    const shopId    = req.query.shopId    ? Number(req.query.shopId)    : null;

    console.log(`[GET /messages/conversation] me=${me} peer=${req.params.peerId} listing=${listingId} shop=${shopId}`);

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) return res.status(400).json({ error: "Invalid partner" });
    if (listingId && shopId) return res.status(400).json({ error: "Choose listingId OR shopId" });

    const rows = await fetchConversation(me, peer, listingId, shopId);
    res.json(rows);
  } catch (e) {
    console.error("GET /conversation error:", e);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

/* Aliases used by some UIs */
router.get("/user/:userId", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.userId);
    console.log(`[GET /messages/user/:userId] me=${me} peer=${req.params.userId}`);
    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) return res.status(400).json({ error: "Invalid user" });
    const rows = await fetchConversation(me, peer, null, null);
    res.json(rows);
  } catch (e) {
    console.error("GET /user/:userId error:", e);
    res.status(500).json({ error: "Failed to load conversation" });
  }
});

router.post("/user/:userId", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const peer = Number(req.params.userId);
    const textBody = (req.body?.text ?? req.body?.message_text ?? "").toString().trim();
    const mediaUrl = req.body?.mediaUrl ?? null;

    console.log(`[POST /messages/user/:userId] me=${me} → peer=${req.params.userId}`);

    if (!me) return res.status(401).json({ error: "Unauthorized" });
    if (!Number.isFinite(peer) || me === peer) return res.status(400).json({ error: "Invalid user" });
    if (!textBody && !mediaUrl) return res.status(400).json({ error: "Message text or mediaUrl required" });

    const { table, receiver, textCol, createdAt } = await detectMessageColumns();
    const sql = `
      INSERT INTO ${table} (sender_id, ${q(receiver)}, ${q(textCol)}, media_url, ${q(createdAt)})
      VALUES ($1,$2,$3,$4,NOW())
      RETURNING id, sender_id, ${q(receiver)} AS receiver_id, ${q(textCol)} AS message_text,
                media_url, ${q(createdAt)} AS created_at
    `;
    const vals = [me, peer, textBody || null, mediaUrl || null];
    const { rows } = await pool.query(sql, vals);
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error("POST /user/:userId error:", e);
    res.status(500).json({ error: "Failed to send" });
  }
});

/* ------------------------------------------------------------------ */
/* Inbox (incoming)                                                    */
/* ------------------------------------------------------------------ */
router.get("/inbox", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    const { table, receiver, textCol, createdAt, hasListing, hasShop } = await detectMessageColumns();

    const listingId = req.query.listingId ? Number(req.query.listingId) : null;
    const shopId    = req.query.shopId    ? Number(req.query.shopId)    : null;

    console.log(`[GET /messages/inbox] me=${me} listing=${listingId} shop=${shopId}`);

    let where = `${q(receiver)}=$1`;
    const vals = [me];

    if (listingId && hasListing) { where += ` AND listing_id=$2`; vals.push(listingId); }
    else if (shopId && hasShop)  { where += ` AND shop_id=$2`;    vals.push(shopId);   }

    const sql = `
      SELECT m.id, m.sender_id, ${q(receiver)} AS receiver_id, ${q(textCol)} AS message_text,
             m.media_url,
             ${hasListing ? "m.listing_id" : "NULL::int AS listing_id"},
             ${hasShop    ? "m.shop_id"    : "NULL::int AS shop_id"},
             m.${q(createdAt)} AS created_at,
             u.username AS sender_username
        FROM ${table} m
        JOIN users u ON u.id = m.sender_id
       WHERE ${where}
       ORDER BY m.${q(createdAt)} DESC, m.id DESC
    `;
    const { rows } = await pool.query(sql, vals);
    res.json(rows);
  } catch (e) {
    console.error("GET /inbox error:", e);
    res.status(500).json({ error: "Failed to load inbox" });
  }
});

/* ------------------------------------------------------------------ */
/* Summary (distinct threads)                                          */
/* ------------------------------------------------------------------ */
router.get("/summary", authenticateToken, async (req, res) => {
  try {
    const me = req.user?.id ?? req.user?.userId;
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    const { table, receiver, textCol, createdAt, hasListing, hasShop } = await detectMessageColumns();
    const listExpr = hasListing ? "listing_id" : "NULL::int";
    const shopExpr = hasShop    ? "shop_id"    : "NULL::int";

    console.log(`[GET /messages/summary] me=${me}`);

    const sql = `
      SELECT DISTINCT ON (
        LEAST(sender_id, ${q(receiver)}),
        GREATEST(sender_id, ${q(receiver)}),
        ${listExpr},
        ${shopExpr}
      )
        id,
        sender_id,
        ${q(receiver)} AS receiver_id,
        ${q(textCol)}  AS message_text,
        media_url,
        ${listExpr}  AS listing_id,
        ${shopExpr}  AS shop_id,
        ${q(createdAt)} AS created_at
      FROM ${table}
      WHERE $1 IN (sender_id, ${q(receiver)})
      ORDER BY
        LEAST(sender_id, ${q(receiver)}),
        GREATEST(sender_id, ${q(receiver)}),
        ${listExpr},
        ${shopExpr},
        ${q(createdAt)} DESC,
        id DESC
      LIMIT 200
    `;
    const { rows } = await pool.query(sql, [me]);
    res.json(rows);
  } catch (e) {
    console.error("GET /summary error:", e);
    res.status(500).json({ error: "Failed to load summary" });
  }
});

module.exports = router;
