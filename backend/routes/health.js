// backend/routes/health.js
"use strict";

const os = require("os");
const cp = require("child_process");
const express = require("express");
const router = express.Router();

// DB is optional: if missing, we report degraded but don't crash
let pool = null;
try { pool = require("../db"); } catch {}

/* ───────────────── helpers ───────────────── */

function diskFreeCwd() {
  try {
    const out = cp.execSync("df -k .", { encoding: "utf8" })
      .trim()
      .split("\n")
      .slice(-1)[0];
    // Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on
    const parts = out.trim().split(/\s+/);
    const kbTotal = parseInt(parts[1], 10);
    const kbUsed  = parseInt(parts[2], 10);
    const kbFree  = parseInt(parts[3], 10);
    return {
      size_gb: kbTotal ? +(kbTotal / (1024 * 1024)).toFixed(2) : null,
      used_gb: kbUsed  ? +(kbUsed  / (1024 * 1024)).toFixed(2) : null,
      free_gb: kbFree  ? +(kbFree  / (1024 * 1024)).toFixed(2) : null,
    };
  } catch {
    return { size_gb: null, used_gb: null, free_gb: null };
  }
}

/* ───────────────── routes ───────────────── */

/**
 * Lightweight liveness endpoint.
 * Always 200; body carries quick status + timestamp.
 */
router.get("/healthz", async (_req, res) => {
  const mem = process.memoryUsage();
  const base = {
    status: "ok-inline",
    ts: Date.now(),
    node: process.version,
    pid: process.pid,
    uptime_s: Math.floor(process.uptime()),
    loadavg: os.loadavg(),
    mem_mb: {
      rss: +(mem.rss / 1048576).toFixed(1),
      heapUsed: +(mem.heapUsed / 1048576).toFixed(1),
    },
    disk: diskFreeCwd(),
  };

  // Optional DB ping (doesn't flip HTTP status)
  if (pool) {
    try {
      await pool.query("SELECT 1");
      base.db = { status: "ok" };
    } catch (e) {
      base.db = { status: "degraded", error: e?.message || String(e) };
    }
  } else {
    base.db = { status: "degraded", error: "db module not loaded" };
  }

  res.status(200).json(base);
});

/**
 * Queue health endpoint.
 * Uses the new workers/queue helper: getQueueStats()
 * Returns 200 even when degraded, so uptime checks don’t flap.
 */
router.get("/queuez", async (_req, res) => {
  try {
    let qmod;
    try {
      qmod = require("../workers/queue"); // lazy require to avoid hard dependency
    } catch (e) {
      return res.status(200).json({
        status: "degraded",
        reason: `queue module not available: ${e?.message || e}`,
      });
    }

    const getStats = qmod && qmod.getQueueStats;
    if (typeof getStats !== "function") {
      return res.status(200).json({
        status: "degraded",
        reason: "getQueueStats() not exported by workers/queue",
      });
    }

    try {
      const stats = await getStats(); // { queue, connected, counts: { waiting, active, ... }, ... }
      return res.json({ status: "ok-inline", ...stats });
    } catch (e) {
      return res.status(200).json({
        status: "degraded",
        reason: `failed to read queue stats: ${e?.message || e}`,
      });
    }
  } catch (e) {
    // Final safety net
    return res.status(200).json({
      status: "degraded",
      reason: `queue route error: ${e?.message || e}`,
    });
  }
});

module.exports = router;
