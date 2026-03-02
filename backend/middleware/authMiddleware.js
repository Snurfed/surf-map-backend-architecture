// backend/middleware/authMiddleware.js
'use strict';

const jwt = require('jsonwebtoken');

/**
 * Auth middleware:
 * - Accepts Authorization: Bearer <token>, X-Auth-Token, or cookie "token"
 * - Never throws when headers/cookies are missing (returns 401 instead)
 * - Lets CORS preflight (OPTIONS) pass without auth
 * - Verifies JWT with JWT_SECRET (fallback only for local dev)
 * - Normalizes req.user.id (from decoded.id | decoded.userId | decoded.user_id)
 * - Keeps req.user.userId for backward compatibility
 * - Clear 401 reasons: MISSING_TOKEN / TOKEN_EXPIRED / INVALID_TOKEN
 */
module.exports = function authenticateToken(req, res, next) {
  try {
    // 0) Allow preflight through (avoid noisy errors before real request)
    if (req.method === 'OPTIONS') return res.sendStatus(204);

    // 1) Nil-safe header/cookie extraction
    const headers = (req && req.headers) ? req.headers : {};
    const authHeader =
      (typeof headers.authorization === 'string' && headers.authorization) ||
      (typeof headers.Authorization === 'string' && headers.Authorization) ||
      '';
    const xAuth = (typeof headers['x-auth-token'] === 'string' && headers['x-auth-token']) || undefined;

    let token = null;
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (xAuth && xAuth.trim()) {
      token = xAuth.trim();
    } else if (req && req.cookies && req.cookies.token) {
      token = req.cookies.token;
    }

    if (!token) {
      return res.status(401).json({ error: 'MISSING_TOKEN' });
    }

    // 2) Verify JWT
    const secret = process.env.JWT_SECRET || 'supersecretkey'; // set JWT_SECRET in prod
    let decoded;
    try {
      decoded = jwt.verify(token, secret);
    } catch (err) {
      if (err && err.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'TOKEN_EXPIRED' });
      }
      return res.status(401).json({ error: 'INVALID_TOKEN' });
    }

    // 3) Normalize user id
    const rawId = decoded.id ?? decoded.userId ?? decoded.user_id ?? null;
    const normId = rawId != null && Number.isFinite(Number(rawId)) ? Number(rawId) : rawId;

    req.user = {
      ...decoded,
      id: normId,                       // canonical
      userId: normId ?? decoded.userId, // backward compat
      token,                            // sometimes useful downstream
    };

    return next();
  } catch (e) {
    // Don’t leak stack traces; treat as generic auth failure
    console.error('authMiddleware error:', e);
    return res.status(401).json({ error: 'INVALID_TOKEN' });
  }
};
