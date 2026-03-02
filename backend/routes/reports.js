"use strict";

/**
 * Content/User reporting endpoints (Apple UGC compliance helper)
 *
 * Mounted at /api/reports (see backend/app.js):
 *   POST /api/reports
 *
 * Body:
 *   {
 *     targetType: "media" | "user" | "comment" | "story" | string,
 *     targetId: number | string,
 *     reason: string,
 *     details?: string,
 *     context?: object
 *   }
 *
 * Storage: public.content_reports (auto-created if missing).
 */

const express = require("express");
const pool = require("../db");
const authenticateToken = require("../middleware/authMiddleware");

const router = express.Router();

const MAX_REASON_LEN = 64;
const MAX_DETAILS_LEN = 2000;
const MAX_CONTEXT_BYTES = 16_000;

const normalizeTargetType = (t) => {
  const s = String(t || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "video" || s === "reel" || s === "post") return "media";
  if (s === "profile") return "user";
  return s;
};

async function ensureReportsTable() {
  // Cheap existence check (works even without search_path surprises)
  const r = await pool.query(
    "SELECT to_regclass('public.content_reports') AS t"
  );
  const exists = !!r.rows?.[0]?.t;
  if (exists) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.content_reports (
      id BIGSERIAL PRIMARY KEY,
      reporter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT,
      context JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS content_reports_target_idx
      ON public.content_reports (target_type, target_id);
    CREATE INDEX IF NOT EXISTS content_reports_reporter_idx
      ON public.content_reports (reporter_user_id);
  `);
}

/**
 * POST /api/reports
 */
router.post("/", authenticateToken, async (req, res) => {
  try {
    await ensureReportsTable();

    const reporterUserId = req.user?.id;
    if (!reporterUserId) return res.status(401).json({ error: "MISSING_TOKEN" });

    const targetType = normalizeTargetType(req.body?.targetType);
    const targetIdRaw = req.body?.targetId;
    const reasonRaw = req.body?.reason;
    const detailsRaw = req.body?.details;
    const contextRaw = req.body?.context;

    if (!targetType) return res.status(400).json({ error: "Missing targetType" });
    if (targetIdRaw == null || String(targetIdRaw).trim() === "") {
      return res.status(400).json({ error: "Missing targetId" });
    }
    if (!reasonRaw || !String(reasonRaw).trim()) {
      return res.status(400).json({ error: "Missing reason" });
    }

    const reason = String(reasonRaw).trim().slice(0, MAX_REASON_LEN);
    const details = detailsRaw != null ? String(detailsRaw).trim().slice(0, MAX_DETAILS_LEN) : null;
    const targetId = String(targetIdRaw).trim().slice(0, 128);

    let context = null;
    if (contextRaw != null) {
      try {
        const json = typeof contextRaw === "string" ? JSON.parse(contextRaw) : contextRaw;
        // Limit payload to prevent abuse
        const bytes = Buffer.byteLength(JSON.stringify(json || {}), "utf8");
        if (bytes <= MAX_CONTEXT_BYTES) context = json;
      } catch {
        // ignore bad context
        context = null;
      }
    }

    const { rows } = await pool.query(
      `
        INSERT INTO public.content_reports
          (reporter_user_id, target_type, target_id, reason, details, context)
        VALUES
          ($1, $2, $3, $4, $5, $6)
        RETURNING id
      `,
      [reporterUserId, targetType, targetId, reason, details, context]
    );

    return res.json({ ok: true, reportId: rows?.[0]?.id });
  } catch (e) {
    console.error("POST /api/reports failed:", e);
    return res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;