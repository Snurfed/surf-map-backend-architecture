// backend/routes/authExtra.js
const express = require("express");
const pool = require("../db");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const authenticateToken = require("../authMiddleware");
const multer = require("multer");                 // ← add
const parseFormFieldsOnly = multer().none();      // ← add

const router = express.Router({ mergeParams: true });

const FRONTEND_BASE =
  process.env.FRONTEND_BASE_URL ||
  process.env.CLIENT_ORIGIN ||
  "http://localhost:3000";

const uid = (req) => req.user?.userId ?? req.user?.id ?? null;

/* helper: mailer */
function makeTransport() {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASSWORD,
    },
  });
}
// ⬇︎ keep all your existing requires & setup above

/* POST /api/auth/change-password  (also /api/change-password) */
/* POST /api/auth/change-password  (also /api/change-password) */
router.post(
    ["/auth/change-password", "/change-password"],
    authenticateToken,
    async (req, res) => {
      try {
        if (process.env.NODE_ENV !== "production") {
          console.log("🔧 change-password ctype:", req.headers["content-type"]);
          console.log("🔧 change-password body keys:", Object.keys(req.body || {}));
          console.log("🔧 change-password raw body:", req.body);
        }
  
        const me = uid(req);
        if (!me) return res.status(401).json({ error: "Unauthorized" });
  
        const b = req.body || {};
        const s = (v) => (typeof v === "string" ? v : undefined);
        const isJwt = (str) =>
          typeof str === "string" &&
          /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(str);
  
        // Top-level candidates
        let oldPw =
          s(b.oldPassword) ||
          s(b.currentPassword) ||
          s(b.password) ||
          s(b.old_password) ||
          s(b.current_password);
        let newPw =
          s(b.newPassword) ||
          s(b.passwordNew) ||
          s(b.new_password) ||
          s(b.password_new);
  
        // Handle your case: newPassword is an object with { oldPassword, newPassword }
        if (!newPw && typeof b.newPassword === "object" && b.newPassword) {
          oldPw =
            s(b.newPassword.oldPassword) ||
            s(b.newPassword.currentPassword) ||
            oldPw;
          newPw =
            s(b.newPassword.newPassword) ||
            s(b.newPassword.passwordNew) ||
            newPw;
        }
  
        // If oldPw looks like a JWT, discard it (client accidentally sent token here)
        if (isJwt(oldPw)) oldPw = undefined;
  
        // Deep fallback: scan any nested strings (ignore JWT-looking strings)
        if (!oldPw || !newPw) {
          const collectStrings = (obj, out = []) => {
            if (!obj || typeof obj !== "object") return out;
            for (const v of Object.values(obj)) {
              if (typeof v === "string") {
                if (!isJwt(v)) out.push(v);
              } else if (v && typeof v === "object") {
                collectStrings(v, out);
              }
              if (out.length >= 8) break;
            }
            return out;
          };
          const strings = collectStrings(b, []);
          if (!oldPw && strings[0]) oldPw = strings[0];
          if (!newPw && strings[1]) newPw = strings[1];
        }
  
        if (!oldPw || !newPw) {
          return res.status(400).json({ error: "Missing fields" });
        }
  
        // Fetch stored password (hash or legacy)
        const r = await pool.query(
          `SELECT id,
                  COALESCE(NULLIF(password_hash,''), NULLIF(password,'')) AS pw
             FROM users
            WHERE id = $1
            LIMIT 1`,
          [me]
        );
        const user = r.rows[0];
        if (!user) return res.status(404).json({ error: "User not found" });
  
        const stored = user.pw || "";
        const hashed = /^\$2[aby]\$/.test(stored);
        const ok = hashed
          ? await bcrypt.compare(String(oldPw), stored)
          : String(oldPw) === stored;
  
        if (!ok) return res.status(400).json({ error: "Incorrect password" });
  
        const hash = await bcrypt.hash(String(newPw), 12);
        await pool.query(
          `UPDATE users
              SET password_hash = $1,
                  password      = $1,
                  auth_revoked_after = NOW(),
                  updated_at    = NOW()
            WHERE id = $2`,
          [hash, me]
        );
  
        return res.json({ ok: true });
      } catch (e) {
        console.error("change-password", e);
        return res.status(500).json({ error: "Failed to change password" });
      }
    }
  );
  

/* POST /api/auth/change-email  (also /api/change-email) – sends verification link */
router.post(
  ["/auth/change-email", "/change-email"],
  authenticateToken,
  parseFormFieldsOnly, // also accept FormData for this one
  async (req, res) => {
    const { newEmail } = req.body || {};
    if (!newEmail) return res.status(400).json({ error: "Missing email" });

    try {
      const me = uid(req);
      if (!me) return res.status(401).json({ error: "Unauthorized" });

      const token = crypto.randomBytes(32).toString("hex");
      const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h

      await pool.query(
        `UPDATE users SET
           pending_email = $1,
           email_change_token = $2,
           email_change_expires = $3,
           updated_at = NOW()
         WHERE id = $4`,
        [newEmail, token, expires, me]
      );

      const link = `${FRONTEND_BASE}/verify-email?change=1&token=${encodeURIComponent(token)}`;
      const transport = makeTransport();
      await transport.sendMail({
        from: process.env.EMAIL_USER,
        to: newEmail,
        subject: "Confirm your new email",
        html: `
          <p>Aloha! Click the button below to confirm your new email for SurfSnap.</p>
          <p><a href="${link}" style="display:inline-block;padding:10px 14px;background:#00B4D8;color:#fff;border-radius:8px;text-decoration:none">Confirm email change</a></p>
          <p>If you didn’t request this, you can ignore this message.</p>
        `,
      });

      res.json({ ok: true });
    } catch (e) {
      console.error("change-email", e);
      res.status(500).json({ error: "Failed to send verification" });
    }
  }
);

/* GET /api/auth/confirm-email-change?token=...  (also /api/confirm-email-change) */
router.get(["/auth/confirm-email-change", "/confirm-email-change"], async (req, res) => {
  const { token } = req.query || {};
  if (!token) return res.status(400).send("Missing token");
  try {
    const r = await pool.query(
      `SELECT id, pending_email, email_change_expires
         FROM users
        WHERE email_change_token = $1
        LIMIT 1`,
      [token]
    );
    const row = r.rows[0];
    if (!row) return res.status(400).send("Invalid token");
    if (row.email_change_expires && new Date(row.email_change_expires) < new Date()) {
      return res.status(400).send("Token expired");
    }

    await pool.query(
      `UPDATE users SET
         email = pending_email,
         pending_email = NULL,
         email_change_token = NULL,
         email_change_expires = NULL,
         updated_at = NOW()
       WHERE id = $1`,
      [row.id]
    );

    res.redirect(`${FRONTEND_BASE}/login?emailChanged=1`);
  } catch (e) {
    console.error("confirm-email-change", e);
    res.status(500).send("Server error");
  }
});

/* POST /api/auth/logout-all  (also /api/logout-all) */
router.post(["/auth/logout-all", "/logout-all"], authenticateToken, async (req, res) => {
  try {
    const me = uid(req);
    if (!me) return res.status(401).json({ error: "Unauthorized" });

    await pool.query(
      `UPDATE users SET auth_revoked_after = NOW(), updated_at = NOW() WHERE id=$1`,
      [me]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error("logout-all", e);
    res.status(500).json({ error: "Failed to revoke sessions" });
  }
});

module.exports = router;
