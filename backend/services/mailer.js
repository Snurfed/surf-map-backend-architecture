// backend/services/mailer.js
"use strict";

const nodemailer = require("nodemailer");
const {
  EMAIL_USER,
  EMAIL_PASSWORD,
  CLIENT_ORIGIN,
  IS_PROD,
} = require("../config/env");

// ─────────────────────────────────────────────────────────────────────────────
// Utils
// ─────────────────────────────────────────────────────────────────────────────
const mask = (str, opts = { showStart: 2, showEnd: 2 }) => {
  if (!str || typeof str !== "string") return str;
  const s = str.trim();
  if (s.length <= opts.showStart + opts.showEnd) return "****";
  return `${s.slice(0, opts.showStart)}…${s.slice(-opts.showEnd)}`;
};

function baseOrigin() {
  return (CLIENT_ORIGIN || "http://localhost:3000").replace(/\/+$/, "");
}

function buildVerifyLink(token) {
  return `${baseOrigin()}/verify-email?token=${encodeURIComponent(token)}`;
}

function buildResetLink(token) {
  return `${baseOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Transport (Gmail by default; supports custom SMTP via env)
// Env (optional): SMTP_HOST, SMTP_PORT, SMTP_SECURE ("true"/"false"), SMTP_USER, SMTP_PASS
// If nothing is configured, a no-op transport logs the message in dev and returns.
// ─────────────────────────────────────────────────────────────────────────────
function createTransport() {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_SECURE,
    SMTP_USER,
    SMTP_PASS,
  } = process.env;

  // Prefer explicit SMTP if provided
  if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
    if (!IS_PROD) {
      console.log(
        `✉️  SMTP via ${SMTP_HOST}:${SMTP_PORT || 587} (secure=${
          SMTP_SECURE || "false"
        }) as ${mask(SMTP_USER)}`
      );
    }
    return nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT || 587),
      secure: String(SMTP_SECURE || "false") === "true",
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
  }

  // Fallback: Gmail service if EMAIL_USER/PASSWORD present
  if (EMAIL_USER && EMAIL_PASSWORD) {
    if (!IS_PROD) {
      console.log(`✉️  Gmail transport as ${mask(EMAIL_USER)}`);
    }
    return nodemailer.createTransport({
      service: "gmail",
      auth: { user: EMAIL_USER, pass: EMAIL_PASSWORD },
    });
  }

  // Final fallback: no-op transport (dev-safe)
  if (!IS_PROD) {
    console.warn(
      "⚠️  Mailer not configured. Emails will be logged (dev only)."
    );
  }
  return {
    // Mimic nodemailer API enough for our helpers
    async sendMail(opts) {
      if (!IS_PROD) {
        console.log("📤 [NO-OP EMAIL] ->", opts.to);
        console.log("Subject:", opts.subject);
        if (opts.text) console.log("Text:", opts.text.slice(0, 500));
        if (opts.html) console.log("HTML:", opts.html.slice(0, 500));
      }
      // resolve with a shape similar to nodemailer’s result
      return { accepted: [opts.to], rejected: [], messageId: "noop-dev" };
    },
    // health check compatibility
    async verify() {
      return true;
    },
  };
}

const transporter = createTransport();

// Optional: verify on boot in dev to catch config issues early
if (!IS_PROD && transporter.verify) {
  transporter.verify().then(
    () => console.log("✅ Mailer ready"),
    (e) => console.warn("⚠️  Mailer verify failed:", e?.message || e)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Low-level sender
// ─────────────────────────────────────────────────────────────────────────────
async function sendMail({ to, subject, html, text, from }) {
  const fromAddr =
    from ||
    (EMAIL_USER
      ? `"Snurfed" <${EMAIL_USER}>`
      : '"Snurfed" <no-reply@snurfed.local>');
  return transporter.sendMail({ from: fromAddr, to, subject, html, text });
}

// ─────────────────────────────────────────────────────────────────────────────
// High-level helpers
// ─────────────────────────────────────────────────────────────────────────────
async function sendVerificationEmail(email, token) {
  const link = buildVerifyLink(token);
  const subject = "Verify your Snurfed account";
  const html = `
    <p>Tap the link below to verify your Snurfed account:</p>
    <p><a href="${link}">${link}</a></p>
    <p>If you didn’t request this, you can safely ignore this email.</p>
  `;
  const text = `Tap the link below to verify your Snurfed account:\n${link}\n\nIf you didn’t request this, you can safely ignore this email.`;
  return sendMail({ to: email, subject, html, text });
}

async function sendPasswordResetEmail(email, token) {
  const link = buildResetLink(token);
  const subject = "Reset your Snurfed password";
  const html = `
    <p>Click the link below to reset your Snurfed password:</p>
    <p><a href="${link}">${link}</a></p>
    <p>This link will expire in 1 hour.</p>
  `;
  const text = `Reset your Snurfed password:\n${link}\n\nThis link will expire in 1 hour.`;
  return sendMail({ to: email, subject, html, text });
}

async function sendLoginAlert(email, meta = {}) {
  const subject = "New login to your Snurfed account";
  const html = `
    <p>We noticed a new login to your Snurfed account.</p>
    <ul>
      <li>IP: ${meta.ip || "unknown"}</li>
      <li>User Agent: ${meta.ua || "unknown"}</li>
      <li>Time: ${new Date().toISOString()}</li>
    </ul>
    <p>If this wasn’t you, update your password immediately.</p>
  `;
  const text = `New login detected on your Snurfed account.
IP: ${meta.ip || "unknown"}
UA: ${meta.ua || "unknown"}
Time: ${new Date().toISOString()}

If this wasn’t you, change your password immediately.`;
  return sendMail({ to: email, subject, html, text });
}

module.exports = {
  transporter,
  sendMail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendLoginAlert,
  // utils (used elsewhere)
  buildVerifyLink,
  buildResetLink,
};
