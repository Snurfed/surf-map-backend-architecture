// backend/routes/mediaEnqueue.js
"use strict";

const express = require("express");
const { Queue } = require("bullmq");
const IORedis = require("ioredis");

const router = express.Router();

const QUEUE_NAME = process.env.MEDIA_QUEUE_NAME || "media-jobs";
const REDIS_URL  = process.env.REDIS_URL;
if (!REDIS_URL) {
  console.error("[mediaEnqueue] Missing REDIS_URL");
}

const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue(QUEUE_NAME, { connection });

/**
 * POST /api/media/enqueue/:id
 * Enqueue a real processing job for an existing videos.id
 */
router.post("/media/enqueue/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ status: "error", error: "invalid id" });
  }
  try {
    const job = await queue.add("upload", { mediaId: id }, {
      removeOnComplete: 100,
      removeOnFail: 100,
    });
    res.json({ status: "ok-inline", enqueued: 1, jobId: String(job.id) });
  } catch (e) {
    res.status(500).json({ status: "error", error: e?.message || String(e) });
  }
});

module.exports = router;
