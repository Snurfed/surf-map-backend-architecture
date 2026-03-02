// backend/routes/mediaTestJob.js
"use strict";

const express = require("express");
const { Queue } = require("bullmq");
const IORedis = require("ioredis");

const router = express.Router();

const QUEUE_NAME = process.env.MEDIA_QUEUE_NAME || "media-jobs";
const REDIS_URL  = process.env.REDIS_URL;
if (!REDIS_URL) {
  console.error("[mediaTestJob] Missing REDIS_URL");
}

// BullMQ wants an ioredis connection instance.
const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue(QUEUE_NAME, { connection });

/**
 * POST /api/media/test-job
 * Enqueue a small "test" job so the worker's quick path runs
 * and you can watch counters move in /api/queuez + PM2 logs.
 */
router.post("/media/test-job", async (req, res) => {
  try {
    // Allow optional ?n=5 to enqueue multiple
    const n = Math.max(1, Math.min(50, Number(req.query.n) || 1));

    const jobs = Array.from({ length: n }, (_, i) => ({
      name: "test",               // <-- worker recognizes this via data.test or name
      data: { test: true, i, at: Date.now() },
      opts: { removeOnComplete: 100, removeOnFail: 100 },
    }));

    const results = await queue.addBulk(jobs);

    res.json({
      status: "ok-inline",
      enqueued: results.length,
      results: results.map(r => ({ ok: true, jobId: String(r.id), name: r.name })),
    });
  } catch (e) {
    res.status(500).json({ status: "error", error: e?.message || String(e) });
  }
});

module.exports = router;
