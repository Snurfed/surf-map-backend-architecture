// backend/config/rateLimiters.js
const rateLimit = require("express-rate-limit");
const { IS_PROD } = require("./env");

/**
 * NOTE:
 * - We avoid custom IP parsing and defer to express-rate-limit's built-in IPv6-safe key generator.
 * - If the installed version doesn't expose ipKeyGenerator, we fall back to the library default
 *   by omitting keyGenerator entirely.
 */

// Helper: parse integers with default
const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

// Prefer the library's IPv6-safe key generator when available
const safeKeyGenerator =
  typeof rateLimit.ipKeyGenerator === "function"
    ? (req, res) => rateLimit.ipKeyGenerator(req, res)
    : null;

const createLimiter = ({ windowMs, max, message = "Too many requests, please try again later." }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true, // send RateLimit-* headers
    legacyHeaders: false,
    // Only set keyGenerator if we have the helper; otherwise use the library default
    ...(safeKeyGenerator ? { keyGenerator: safeKeyGenerator } : {}),
    handler: (_req, res) => {
      res.status(429).json({
        ok: false,
        code: "RATE_LIMITED",
        message,
      });
    },
  });

/**
 * Defaults are safe; production can be tightened using env:
 *  - SIGNUP_MAX_PER_MIN
 *  - LOGIN_MAX_PER_MIN
 *  - RESEND_MAX_PER_10MIN
 *  - FORGOT_MAX_PER_10MIN
 *  - API_MAX_PER_15MIN
 */
const signupLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: int(process.env.SIGNUP_MAX_PER_MIN, 5),
  message: "Too many sign up attempts. Please wait a minute and try again.",
});

const loginLimiter = createLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: int(process.env.LOGIN_MAX_PER_MIN, 10),
  message: "Too many login attempts. Please wait a minute and try again.",
});

const resendVerificationLimiter = createLimiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: int(process.env.RESEND_MAX_PER_10MIN, 3),
  message: "Too many verification emails requested. Please try again in a few minutes.",
});

// Backwards-compatible alias some modules import as { resendLimiter }
const resendLimiter = resendVerificationLimiter;

const forgotPasswordLimiter = createLimiter({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: int(process.env.FORGOT_MAX_PER_10MIN, 5),
  message: "Too many password reset requests. Please try again in a few minutes.",
});

/**
 * Optional generic API limiter you can mount at `/api/` as a blanket limiter.
 * Keep this looser than auth-sensitive endpoints.
 */
const apiLimiter = createLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: int(process.env.API_MAX_PER_15MIN, IS_PROD ? 300 : 1000),
  message: "Too many requests. Please slow down.",
});

module.exports = {
  createLimiter,
  signupLimiter,
  loginLimiter,
  resendVerificationLimiter,
  resendLimiter, // alias
  forgotPasswordLimiter,
  apiLimiter,
};
