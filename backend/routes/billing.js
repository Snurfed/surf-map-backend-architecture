// backend/routes/billing.js
const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const { CLIENT_ORIGIN, IS_PROD } = require("../config/env");

// Lazy/optional Stripe init so local dev works without Stripe installed/configured
let stripe = null;
try {
  const SECRET = process.env.STRIPE_SECRET || "";
  if (SECRET) {
    // eslint-disable-next-line global-require
    stripe = require("stripe")(SECRET);
  }
} catch {
  // stripe not installed — routes will 501
}

const router = express.Router();

/**
 * POST /api/billing/portal
 * Returns { url } for the Stripe Billing Portal.
 * Currently uses a single env-provided customer id. Swap to a per-user lookup when ready.
 */
router.post("/billing/portal", authenticateToken, async (req, res) => {
  try {
    // NOTE: today we rely on a single env var; in the future, fetch a per-user id from DB:
    // const { rows } = await pool.query('SELECT stripe_customer_id FROM users WHERE id=$1',[req.user.id]);
    // const customerId = rows[0]?.stripe_customer_id;

    const customerId = process.env.STRIPE_CUSTOMER_ID || "";
    if (!stripe || !customerId) {
      return res.status(501).json({ error: "Billing not configured", url: null });
    }

    const returnBase = (CLIENT_ORIGIN || "http://localhost:3000").replace(/\/+$/, "");
    const returnUrl = `${returnBase}/profile`;

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });

    return res.json({ url: session?.url || null });
  } catch (e) {
    console.error("❌ /billing/portal error:", IS_PROD ? e.message : e);
    return res.status(500).json({ error: "Failed to create portal" });
  }
});

module.exports = router;
