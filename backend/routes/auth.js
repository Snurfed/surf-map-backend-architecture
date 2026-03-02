// backend/routes/auth.js
"use strict";

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const { body, validationResult } = require("express-validator");

const {
  IS_PROD,
  SECRET_KEY,
  CLIENT_ORIGIN,
  TURNSTILE_SECRET,
  EMAIL_USER,
  EMAIL_PASSWORD,
} = require("../config/env");

// ../db exports the Pool instance directly (module.exports = pool)
const pool = require("../db");

// Rate limiters
const {
  signupLimiter,
  resendLimiter,
  loginLimiter,
} = require("../config/rateLimiters");

/* ────────────────────────────────────────────────────────────
 * Helpers
 * ──────────────────────────────────────────────────────────── */

const canonicalEmail = (e) => (e || "").trim().toLowerCase();

function makeVerifyToken() {
  const token = crypto.randomBytes(32).toString("hex");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h
  return { token, hash, expires };
}

function buildVerifyLink(token) {
  const base = (CLIENT_ORIGIN || "").replace(/\/+$/, "");
  return `${base}/verify-email?token=${encodeURIComponent(token)}`;
}

// ---- Username helpers (backend-only; no frontend changes required) ----
function canonicalUsername(u) {
  const raw = String(u || "").trim();
  if (!raw) return "";
  return raw
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

function deriveUsernameFromEmail(email) {
  const local = String(email || "").split("@")[0] || "";
  const base = local.split("+")[0] || local; // strip gmail +alias
  return canonicalUsername(base) || `surfer${Math.floor(Math.random() * 1e6)}`;
}

async function ensureUniqueUsername(desired) {
  let base = canonicalUsername(desired);
  if (!base) base = `surfer${Math.floor(Math.random() * 1e6)}`;

  // Try base, then base_1234, base_5678...
  let candidate = base.slice(0, 30);
  for (let i = 0; i < 25; i++) {
    const { rows } = await pool.query(
      "SELECT id FROM users WHERE username = $1 LIMIT 1",
      [candidate]
    );
    if (rows.length === 0) return candidate;

    const suffix = Math.floor(1000 + Math.random() * 9000);
    candidate = `${base}_${suffix}`;
    if (candidate.length > 30) candidate = candidate.slice(0, 30);
  }

  // Very unlikely fallback
  return `surfer${Date.now()}`.slice(0, 30);
}

// optional fetch fallback (Node < 18)
let fetchFn = globalThis.fetch;
if (!fetchFn) {
  fetchFn = (...args) => import("node-fetch").then((m) => m.default(...args));
}

async function verifyTurnstile(responseToken, ip) {
  if (!TURNSTILE_SECRET) return true; // no captcha locally if not configured
  try {
    const params = new URLSearchParams();
    params.append("secret", TURNSTILE_SECRET);
    params.append("response", responseToken || "");
    if (ip) params.append("remoteip", ip);

    const r = await fetchFn(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: params,
      }
    );
    const data = await r.json().catch(() => ({}));
    return !!data.success;
  } catch {
    // Fail-open in dev, fail-closed in prod
    return !IS_PROD;
  }
}

/* ────────────────────────────────────────────────────────────
 * Mailer
 * ──────────────────────────────────────────────────────────── */

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: { user: EMAIL_USER, pass: EMAIL_PASSWORD },
});

async function sendVerificationEmail(email, token) {
  const link = buildVerifyLink(token);
  const fromAddr = EMAIL_USER
    ? `"Snurfed" <${EMAIL_USER}>`
    : '"Snurfed" <no-reply@snurfed.com>';

  await transporter.sendMail({
    from: fromAddr,
    to: email,
    subject: "Verify your Snurfed account",
    html: `
      <p>Tap the link below to verify your Snurfed account:</p>
      <p><a href="${link}">${link}</a></p>
      <p>If you didn’t request this, you can safely ignore this email.</p>
    `,
  });
}

/* ────────────────────────────────────────────────────────────
 * Routes factory (mounted at /api in app.js)
 * ──────────────────────────────────────────────────────────── */

module.exports = function authRoutesFactory() {
  const router = express.Router();

  /**
   * POST /api/auth/signup
   */
  router.post(
    "/auth/signup",
    signupLimiter,
    [body("email").isEmail(), body("password").isLength({ min: 8 })],
    async (req, res) => {
      const errors = validationResult(req);
      if (!errors.isEmpty())
        return res.status(400).json({ errors: errors.array() });

      const email = canonicalEmail(req.body.email);
      const password = String(req.body.password || "");
      const { latitude = null, longitude = null, captchaToken } = req.body;

      try {
        const okCaptcha = await verifyTurnstile(captchaToken, req.ip);
        if (!okCaptcha)
          return res.status(400).json({ message: "Captcha failed" });

        // Basic password complexity (3 of 4 classes)
        const mix = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) =>
          r.test(password)
        ).length;
        if (mix < 3)
          return res
            .status(400)
            .json({ message: "Use a stronger password" });

        // Derive username if frontend doesn't send one
        const desiredUsername =
          req.body.username || deriveUsernameFromEmail(email);
        const username = await ensureUniqueUsername(desiredUsername);

        const { rows: existing } = await pool.query(
          "SELECT id, is_verified FROM users WHERE email = $1",
          [email]
        );
        const { token, hash, expires } = makeVerifyToken();

        if (existing.length) {
          // Existing but unverified → refresh token & re-send email
          if (!existing[0].is_verified) {
            await pool.query(
              "UPDATE users SET verify_token_hash=$1, verify_token_expiry=$2 WHERE email=$3",
              [hash, expires, email]
            );
            await sendVerificationEmail(email, token).catch((e) =>
              console.warn("sendMail:", e.message)
            );
          }
          return res.json({
            ok: true,
            message: "Check your email to verify your account.",
          });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        await pool.query(
          `INSERT INTO users (
             email,
             password,
             username,
             latitude,
             longitude,
             is_verified,
             verify_token_hash,
             verify_token_expiry
           )
           VALUES ($1,$2,$3,$4,$5,false,$6,$7)`,
          [email, hashedPassword, username, latitude, longitude, hash, expires]
        );

        await sendVerificationEmail(email, token).catch((e) =>
          console.warn("sendMail:", e.message)
        );
        return res.status(201).json({
          ok: true,
          message: "Check your email to verify your account.",
        });
      } catch (error) {
        console.error("✖ Error in Sign Up:", error.message);
        res.status(500).json({ message: "Server error" });
      }
    }
  );

  /**
   * GET /api/auth/verify?token=...
   * (older style; kept for backwards-compat)
   */
  router.get("/auth/verify", async (req, res) => {
    try {
      const token = String(req.query.token || "");
      if (!token)
        return res
          .status(400)
          .json({ ok: false, message: "Missing token" });

      const hash = crypto.createHash("sha256").update(token).digest("hex");
      const { rows } = await pool.query(
        "SELECT id, email, is_verified, verify_token_expiry FROM users WHERE verify_token_hash=$1",
        [hash]
      );
      if (!rows.length)
        return res
          .status(400)
          .json({ ok: false, message: "Invalid or used verification link" });

      const u = rows[0];
      if (u.is_verified) {
        const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, {
          expiresIn: "7d",
        });
        return res.json({
          ok: true,
          token: tokenJWT,
          message: "Already verified",
        });
      }
      if (new Date(u.verify_token_expiry) < new Date()) {
        return res
          .status(400)
          .json({ ok: false, message: "Verification link expired" });
      }

      await pool.query(
        "UPDATE users SET is_verified=true, verify_token_hash=NULL, verify_token_expiry=NULL WHERE id=$1",
        [u.id]
      );

      const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, {
        expiresIn: "7d",
      });
      return res.json({ ok: true, token: tokenJWT });
    } catch (e) {
      console.error("verify error:", e.message);
      return res.status(500).json({ ok: false });
    }
  });

  /**
   * POST /api/auth/verify-email
   * (used by the React /verify-email page)
   */
  router.post("/auth/verify-email", async (req, res) => {
    const { token } = req.body || {};
    if (!token) {
      return res
        .status(400)
        .json({ ok: false, message: "Missing verification token" });
    }

    try {
      const hash = crypto.createHash("sha256").update(token).digest("hex");
      const { rows } = await pool.query(
        "SELECT id, email, is_verified, verify_token_expiry FROM users WHERE verify_token_hash=$1",
        [hash]
      );

      if (!rows.length) {
        return res
          .status(400)
          .json({ ok: false, message: "Invalid or used verification link" });
      }

      const u = rows[0];

      // Already verified → just log them in
      if (u.is_verified) {
        const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, {
          expiresIn: "7d",
        });
        return res.json({
          ok: true,
          token: tokenJWT,
          message: "Already verified",
        });
      }

      // Token expired?
      if (new Date(u.verify_token_expiry) < new Date()) {
        return res
          .status(400)
          .json({ ok: false, message: "Verification link expired" });
      }

      // Mark verified and clear token
      await pool.query(
        "UPDATE users SET is_verified=true, verify_token_hash=NULL, verify_token_expiry=NULL WHERE id=$1",
        [u.id]
      );

      const tokenJWT = jwt.sign({ userId: u.id }, SECRET_KEY, {
        expiresIn: "7d",
      });
      return res.json({ ok: true, token: tokenJWT });
    } catch (e) {
      console.error("verify error:", e.message);
      return res.status(500).json({ ok: false });
    }
  });

  /**
   * POST /api/auth/resend-verification
   */
  router.post(
    "/auth/resend-verification",
    resendLimiter,
    async (req, res) => {
      try {
        const email = canonicalEmail(req.body.email);
        const { rows } = await pool.query(
          "SELECT id, is_verified FROM users WHERE email=$1",
          [email]
        );
        if (!rows.length || rows[0].is_verified) {
          // generic response (don't leak existence)
          return res.json({ ok: true });
        }

        const { token, hash, expires } = makeVerifyToken();
        await pool.query(
          "UPDATE users SET verify_token_hash=$1, verify_token_expiry=$2 WHERE email=$3",
          [hash, expires, email]
        );
        await sendVerificationEmail(email, token).catch((e) =>
          console.warn("sendMail:", e.message)
        );
        return res.json({ ok: true });
      } catch (e) {
        console.error("resend error:", e.message);
        return res.status(500).json({ ok: false });
      }
    }
  );

  /**
   * POST /api/auth/login
   */
  router.post("/auth/login", loginLimiter, async (req, res) => {
    const email = canonicalEmail(req.body.email);
    const password = String(req.body.password || "");
    try {
      const user = await pool.query(
        "SELECT id, email, password, is_verified, username FROM users WHERE email = $1",
        [email]
      );
      if (user.rows.length === 0)
        return res
          .status(400)
          .json({ message: "Invalid email or password" });

      const u = user.rows[0];
      const validPassword = await bcrypt.compare(password, u.password);
      if (!validPassword)
        return res
          .status(400)
          .json({ message: "Invalid email or password" });

      if (!u.is_verified) {
        return res.status(403).json({
          ok: false,
          code: "EMAIL_UNVERIFIED",
          message: "Please verify your email to continue",
        });
      }

      const token = jwt.sign({ userId: u.id }, SECRET_KEY, {
        expiresIn: "7d",
      });
      res.json({
        token,
        user: { id: u.id, username: u.username, email: u.email },
      });
    } catch (error) {
      console.error("✖ Error in Login:", error.message);
      res.status(500).json({ message: "Server error" });
    }
  });

  /**
   * POST /api/auth/forgot-password
   */
  router.post("/auth/forgot-password", async (req, res) => {
    const email = canonicalEmail(req.body.email);
    try {
      const result = await pool.query(
        "SELECT id FROM users WHERE email = $1",
        [email]
      );
      if (result.rows.length === 0) {
        // don't reveal user existence
        return res.json({
          message: "✅ If an account exists, a reset link has been sent.",
        });
      }

      const resetToken = crypto.randomBytes(32).toString("hex");
      const expiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await pool.query(
        `UPDATE users
         SET reset_token = $1, reset_token_expiry = $2
         WHERE email = $3`,
        [resetToken, expiry, email]
      );

      const base = (CLIENT_ORIGIN || "").replace(/\/+$/, "");
      const resetLink = `${base}/reset-password?token=${resetToken}`;

      const fromAddr = EMAIL_USER
        ? `"Snurfed Support" <${EMAIL_USER}>`
        : '"Snurfed Support" <support@snurfed.com>';

      await transporter.sendMail({
        from: fromAddr,
        to: email,
        subject: "Reset your Snurfed password",
        html: `
          <p>Click the link below to reset your Snurfed password:</p>
          <p><a href="${resetLink}">${resetLink}</a></p>
          <p>This link will expire in 1 hour.</p>
        `,
      });

      res.json({
        message: "✅ If an account exists, a reset link has been sent.",
      });
    } catch (error) {
      console.error("✖ Forgot password error:", error.message);
      res.status(500).json({ message: "Server error." });
    }
  });

  /**
   * POST /api/auth/reset-password
   */
  router.post("/auth/reset-password", async (req, res) => {
    const { token, newPassword } = req.body || {};
    if (!token || !newPassword) {
      return res
        .status(400)
        .json({ message: "Token and newPassword are required." });
    }

    try {
      const result = await pool.query(
        `SELECT id
         FROM users
         WHERE reset_token = $1 AND reset_token_expiry > NOW()`,
        [token]
      );
      if (result.rows.length === 0) {
        return res.status(400).json({ message: "Invalid or expired token." });
      }

      const hashedPassword = await bcrypt.hash(newPassword, 12);
      await pool.query(
        `UPDATE users
         SET password = $1,
             reset_token = NULL,
             reset_token_expiry = NULL
         WHERE reset_token = $2`,
        [hashedPassword, token]
      );

      res.json({
        message: "✅ Password reset successful! You can now log in.",
      });
    } catch (error) {
      console.error("✖ Reset password error:", error.message);
      res.status(500).json({ message: "Server error." });
    }
  });

  return router;
};
