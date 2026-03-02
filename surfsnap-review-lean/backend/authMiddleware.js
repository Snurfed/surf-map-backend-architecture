// backend/authMiddleware.js
const jwt = require("jsonwebtoken");

module.exports = function authenticateToken(req, res, next) {
  try {
    const bearer = req.headers.authorization || "";
    const xauth  = req.headers["x-auth-token"];
    const token  = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : (xauth || "").trim();

    if (!token) return res.status(401).json({ error: "MISSING_TOKEN" });

    const payload = jwt.verify(token, process.env.JWT_SECRET || "supersecretkey");
    req.user = { userId: payload.userId };
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      console.warn("🔒 JWT expired");
      return res.status(401).json({ error: "TOKEN_EXPIRED" });
    }
    console.warn("🔒 JWT verify failed:", err.message);
    return res.status(401).json({ error: "INVALID_TOKEN" });
  }
};
