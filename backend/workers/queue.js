// backend/workers/queue.js
"use strict";

/**
 * BullMQ v4-compatible minimal helpers.
 * - No QueueScheduler in v4 — we only use Queue + QueueEvents.
 * - Exports:
 *    - queue                (shared instance)
 *    - getQueueCounts()     -> { queue, waiting, active, delayed, completed, failed, paused, workers }
 *    - getQueueStats()      -> alias to getQueueCounts() for backward compatibility
 *    - enqueueUpload(job)   -> convenience for media/upload jobs (used by routes/media.js)
 */

const os = require("os");
const { Queue, QueueEvents } = require("bullmq");

/* ────────────────────────────────────────────────────────────
   Redis connection
   IMPORTANT: Do NOT default to localhost in production.
   Render provides REDIS_URL (e.g. redis://red-xxxx:6379).
   ──────────────────────────────────────────────────────────── */
const REDIS_URL = process.env.REDIS_URL;
if (!REDIS_URL) {
  // Fail early/visibly — this prevents silent fallback to 127.0.0.1
  console.error(
    "[workers/queue] Missing REDIS_URL. Set it in Render (Environment → REDIS_URL)."
  );
}

/* BullMQ accepts an ioredis connection options object.
   Using { url: REDIS_URL } is the simplest portable form. */
const connection = { url: REDIS_URL };

/* Queue name (stable default) */
const queueName = process.env.MEDIA_QUEUE_NAME || "media-jobs";

/* Shared queue + events */
const queue = new Queue(queueName, { connection });
const queueEvents = new QueueEvents(queueName, { connection });

/* Optional: log when Redis connection is ready */
queueEvents.on("ready", () => {
  try {
    console.log(
      JSON.stringify({
        level: 30,
        name: "queue",
        msg: "redis.connected",
        queue: queueName,
        redis_url_host: (() => {
          try { return new URL(REDIS_URL).hostname; } catch { return "unknown"; }
        })(),
        time: Date.now(),
        pid: process.pid,
        hostname: os.hostname(),
      })
    );
  } catch {}
});

/**
 * Return basic job counts in a stable shape
 */
async function getQueueCounts() {
  // BullMQ v4 getJobCounts accepts categories by name:
  // ('active','completed','delayed','failed','paused','waiting','waiting-children')
  const counts = await queue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "completed",
    "failed",
    "paused"
  );

  // workers count: BullMQ doesn’t expose this directly.
  // If you run workers in a separate process, you can expose a metric there.
  const workers = null;

  return {
    queue: queueName,
    waiting: counts.waiting || 0,
    active: counts.active || 0,
    delayed: counts.delayed || 0,
    completed: counts.completed || 0,
    failed: counts.failed || 0,
    paused: counts.paused || 0,
    workers,
  };
}

/**
 * Backward-compatible alias used by older health routes.
 */
async function getQueueStats() {
  return getQueueCounts();
}

/**
 * Convenience enqueue helper for media uploads.
 * Route code can call:
 *   await enqueueUpload({ type: 'thumbnail', path: '/uploads/...' })
 */
async function enqueueUpload(data, opts = {}) {
  return queue.add("upload", data, {
    removeOnComplete: 100,
    removeOnFail: 100,
    attempts: 1,
    ...opts,
  });
}

module.exports = {
  queue,
  queueEvents,
  getQueueCounts,
  getQueueStats, // alias for older routes
  enqueueUpload,
};
