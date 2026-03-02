// backend/routes/authExtra.js
"use strict";

const express = require("express");
const pool = require("../db");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const authMod = require("../middleware/authMiddleware");
const multer = require("multer");

// Normalize auth export shape
const AUTH = authMod?.authenticateToken || authMod?.default || authMod;
const parseFormFieldsOnly = multer().none();

const router = express.Router({ mergeParams: true });

/* Frontend base used only for final redirects after success */
const FRONTEND_BASE =
  process.env.FRONTEND_BASE_URL ||
  process.env.CLIENT_ORIGIN ||
  "http://localhost:3000";

const uid = (req) => req.user?.userId ?? req.user?.id ?? null;

const isJwt = (str) =>
  typeof str === "string" &&
  /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(str);

const isEmail = (s) =>
  typeof s === "string" &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/* ──────────────────────────────────────────────
   Mail transport
   - MAIL_TRANSPORT=console → log emails (dev)
   - Otherwise Gmail SMTP on 587 (STARTTLS)
   ────────────────────────────────────────────── */
function makeTransport() {
  if (process.env.MAIL_TRANSPORT === "console") {
    return { sendMail: async (opts) => console.log("[MAIL:console]", opts) };
  }
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASSWORD; // use an App Password
  if (!user || !pass) return null;

  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    auth: { user, pass },
  });
}

/* ──────────────────────────────────────────────
   Utility: build a public API origin for links
   ────────────────────────────────────────────── */
function getApiPublicBase(req) {
  const fromEnv = process.env.API_PUBLIC_BASE;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host =
    req.headers["x-forwarded-host"] ||
    req.headers.host ||
    "localhost:3001";
  return `${proto}://${host}`.replace(/\/+$/, "");
}

/* ──────────────────────────────────────────────────────────
   POST /api/auth/change-password  (also /api/change-password)
   body: { oldPassword|currentPassword, newPassword }
   ────────────────────────────────────────────────────────── */
router.post(
  ["/auth/change-password", "/change-password"],
  AUTH,
  async (req, res) => {
    try {
      if (process.env.NODE_ENV !== "production") {
        console.log("[change-password] ctype:", req.headers["content-type"]);
        console.log("[change-password] body keys:", Object.keys(req.body || {}));
      }

      const me = uid(req);
      if (!me) return res.status(401).json({ error: "Unauthorized" });

      const b = req.body || {};
      const s = (v) => (typeof v === "string" ? v : undefined);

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

      // Handle nested object { newPassword: { oldPassword, newPassword } }
      if (!newPw && b.newPassword && typeof b.newPassword === "object") {
        oldPw =
          s(b.newPassword.oldPassword) ||
          s(b.newPassword.currentPassword) ||
          oldPw;
        newPw =
          s(b.newPassword.newPassword) ||
          s(b.newPassword.passwordNew) ||
          newPw;
      }

      // If oldPw looks like a JWT, discard it (accidental token)
      if (isJwt(oldPw)) oldPw = undefined;

      // Deep fallback: scan nested strings (ignore JWT-looking strings)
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
      if (newPw.length < 8) {
        return res
          .status(400)
          .json({ error: "New password must be at least 8 characters" });
      }
      if (newPw === oldPw) {
        return res
          .status(400)
          .json({ error: "New password must be different from current password" });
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

/* ──────────────────────────────────────────────────────────
   POST /api/auth/change-email  (also /api/change-email)
   body: { newEmail } → sends verification link to BACKEND confirm endpoint
   ────────────────────────────────────────────────────────── */
router.post(
  ["/auth/change-email", "/change-email"],
  AUTH,
  // accept JSON (express.json in app.js) and multipart forms:
  (req, res, next) => {
    const ct = String(req.headers["content-type"] || "");
    if (ct.startsWith("multipart/form-data")) {
      return parseFormFieldsOnly(req, res, next);
    }
    return next();
  },
  async (req, res) => {
    let { newEmail } = req.body || {};
    if (typeof newEmail === "string") newEmail = newEmail.trim().toLowerCase();

    if (!isEmail(newEmail)) {
      return res.status(400).json({ error: "Invalid email" });
    }

    try {
      const me = uid(req);
      if (!me) return res.status(401).json({ error: "Unauthorized" });

      // Optional: prevent switching to an email that already exists
      const dup = await pool.query(
        "SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1",
        [newEmail]
      );
      if (dup.rowCount) {
        return res.status(400).json({ error: "Email already in use" });
      }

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

      // Build BACKEND confirm URL (SPA won't mount → no /api/me 401 spam)
      const apiOrigin = getApiPublicBase(req);
      const link = `${apiOrigin}/api/auth/confirm-email-change?token=${encodeURIComponent(
        token
      )}`;

      if (process.env.NODE_ENV !== "production") {
        console.log("[change-email] verification link:", link);
      }

      const transport = makeTransport();
      if (transport) {
        await transport.sendMail({
          from: process.env.EMAIL_USER || "no-reply@snurfed.local",
          to: newEmail,
          subject: "Confirm your new email",
          html: `
            <p>Aloha! Click the button below to confirm your new email.</p>
            <p><a href="${link}" style="display:inline-block;padding:10px 14px;background:#00B4D8;color:#fff;border-radius:8px;text-decoration:none">Confirm email change</a></p>
            <p>If you didn’t request this, you can ignore this message.</p>
          `,
        });
      } else {
        // In dev without mail creds, surface the link for testing
        console.log("[change-email] (no SMTP) Confirmation link:", link);
      }

      res.json({ ok: true });
    } catch (e) {
      console.error("change-email", e);
      res.status(500).json({ error: "Failed to send verification" });
    }
  }
);

/* ──────────────────────────────────────────────────────────
   GET /api/auth/confirm-email-change?token=...
   (also /api/confirm-email-change)
   ────────────────────────────────────────────────────────── */
router.get(
  ["/auth/confirm-email-change", "/confirm-email-change"],
  async (req, res) => {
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

      // Redirect back to your app — you can show a toast there via ?emailChanged=1
      res.redirect(`${FRONTEND_BASE.replace(/\/+$/,"")}/login?emailChanged=1`);
    } catch (e) {
      console.error("confirm-email-change", e);
      res.status(500).send("Server error");
    }
  }
);

/* ──────────────────────────────────────────────────────────
   POST /api/auth/logout-all  (also /api/logout-all)
   ────────────────────────────────────────────────────────── */
router.post(["/auth/logout-all", "/logout-all"], AUTH, async (req, res) => {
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
