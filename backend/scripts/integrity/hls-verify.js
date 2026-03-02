#!/usr/bin/env node
// Verifies each video's HLS master and poster exist & look valid.
// Usage: node scripts/integrity/hls-verify.js  [--limit 1000]
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const limit = Number(process.argv.find(a => a.startsWith("--limit"))?.split("=")[1] || 2000);
const db = new Pool({ connectionString: process.env.DATABASE_URL || "postgres:///surf_app_db" });

const toAbs = (p) => {
  if (!p) return null;
  const clean = String(p).replace(/^\/+/, "");
  return path.resolve(process.cwd(), clean);
};

(async () => {
  let bad = 0, total = 0;
  try {
    const sql = `
      SELECT id, hls_master_url, poster_url
      FROM public.videos
      ORDER BY id DESC
      LIMIT $1
    `;
    const { rows } = await db.query(sql, [limit]);

    for (const v of rows) {
      total++;
      const masterAbs = toAbs(v.hls_master_url);
      const posterAbs = toAbs(v.poster_url);

      const hasMaster = !!masterAbs && fs.existsSync(masterAbs);
      const hasPoster = !!posterAbs && fs.existsSync(posterAbs);

      let masterOk = false;
      if (hasMaster) {
        try {
          const txt = fs.readFileSync(masterAbs, "utf8");
          masterOk = /#EXTM3U/.test(txt);
        } catch {}
      }

      if (!hasMaster || !masterOk || !hasPoster) {
        bad++;
        console.log(
          `✖ video ${v.id}: master=${hasMaster ? (masterOk ? "ok" : "invalid") : "missing"} | poster=${hasPoster ? "ok" : "missing"}`
        );
      }
    }

    console.log(`\nIntegrity summary: checked=${total} | problems=${bad}`);
    process.exit(bad > 0 ? 2 : 0);
  } catch (e) {
    console.error("Integrity error:", e.message || e);
    process.exit(1);
  } finally {
    try { await db.end(); } catch {}
  }
})();
