// backend/routes/billing.js
const express = require("express");
const authenticateToken = require("../authMiddleware");

let stripe = null;
try {
  // requires: npm i stripe
  // and env STRIPE_SECRET + STRIPE_CUSTOMER_ID (or look it up by user)
  // eslint-disable-next-line global-require
  stripe = require("stripe")(process.env.STRIPE_SECRET || "");
} catch {
  /* no stripe installed / configured */
}

const router = express.Router();

router.post("/billing/portal", authenticateToken, async (_req, res) => {
  try {
    if (!stripe || !process.env.STRIPE_CUSTOMER_ID) {
      return res.status(501).json({ error: "Billing not configured", url: null });
    }
    const session = await stripe.billingPortal.sessions.create({
      customer: process.env.STRIPE_CUSTOMER_ID,
      return_url:
        process.env.FRONTEND_BASE_URL ||
        process.env.CLIENT_ORIGIN ||
        "http://localhost:3000/profile",
    });
    res.json({ url: session.url || null });
  } catch (e) {
    console.error("billing portal", e);
    res.status(500).json({ error: "Failed to create portal" });
  }
});

module.exports = router;
