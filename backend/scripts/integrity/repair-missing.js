#!/usr/bin/env node
/**
 * Finds videos with missing/invalid HLS master or missing poster and
 * POSTs /api/media/enqueue/:id to regenerate them.
 *
 * Usage: node scripts/integrity/repair-missing.js [--limit=2000] [--api=http://127.0.0.1:3001]
 * Env:   SLACK_WEBHOOK_URL (optional)
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { Pool } = require("pg");

const limit = Number(process.argv.find(a => a.startsWith("--limit="))?.split("=")[1] || 2000);
const API_BASE = (process.argv.find(a => a.startsWith("--api="))?.split("=")[1]) || "http://127.0.0.1:3001";
const db = new Pool({ connectionString: process.env.DATABASE_URL || "postgres:///surf_app_db" });

const toAbs = (p) => p ? path.resolve(process.cwd(), String(p).replace(/^\/+/, "")) : null;

function post(urlPath) {
  return new Promise((resolve) => {
    const u = new URL(API_BASE);
    const isHttps = u.protocol === "https:";
    const req = (isHttps ? https : http).request({
      hostname: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: urlPath,
      method: "POST",
    }, (res) => {
      res.resume(); // drain
      resolve(res.statusCode);
    });
    req.on("error", () => resolve(0));
    req.end();
  });
}

async function notifySlack(text) {
  const hook = process.env.SLACK_WEBHOOK_URL;
  if (!hook) return;
  try {
    const u = new URL(hook);
    const payload = JSON.stringify({ text });
    const req = (u.protocol === "https:" ? https : http).request({
      method: "POST",
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + (u.search || ""),
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
    }, (res) => res.resume());
    req.on("error", () => {});
    req.write(payload);
    req.end();
  } catch {}
}

(async () => {
  let total = 0, broken = 0, enqOK = 0, enqFail = 0;
  const badIds = [];
  try {
    const { rows } = await db.query(`
      SELECT id, hls_master_url, poster_url
      FROM public.videos
      ORDER BY id DESC
      LIMIT $1
    `, [limit]);

    for (const v of rows) {
      total++;
      const masterAbs = toAbs(v.hls_master_url);
      const posterAbs = toAbs(v.poster_url);

      const hasMaster = !!masterAbs && fs.existsSync(masterAbs);
      let masterOk = false;
      if (hasMaster) {
        try { masterOk = /#EXTM3U/.test(fs.readFileSync(masterAbs, "utf8")); } catch {}
      }
      const hasPoster = !!posterAbs && fs.existsSync(posterAbs);

      const needsFix = !hasMaster || !masterOk || !hasPoster;
      if (!needsFix) continue;

      broken++;
      badIds.push(v.id);

      // enqueue rebuild
      const code = await post(`/api/media/enqueue/${v.id}`);
      if (code >= 200 && code < 300) enqOK++;
      else enqFail++;
      // small pace delay
      await new Promise(r => setTimeout(r, 80));
    }

    const summary = `Auto-repair: scanned=${total}, broken=${broken}, enqueued_ok=${enqOK}, enqueued_fail=${enqFail}` +
                    (badIds.length ? `, ids=[${badIds.slice(0,10).join(",")}${badIds.length>10?"…":""}]` : "");
    console.log(summary);

    if (broken > 0 && process.env.SLACK_WEBHOOK_URL) {
      await notifySlack(`🔁 Snurfed media auto-repair\n${summary}`);
    }

    process.exit(enqFail > 0 ? 2 : 0);
  } catch (e) {
    console.error("repair-missing failed:", e.message || e);
    await notifySlack(`❌ Snurfed media auto-repair FAILED\nError: ${e.message || e}`);
    process.exit(1);
  } finally {
    try { await db.end(); } catch {}
  }
})();
