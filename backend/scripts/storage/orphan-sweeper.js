#!/usr/bin/env node
/**
 * Orphan Sweeper
 * - Finds files under ./uploads that are NOT referenced by DB (videos table).
 * - Moves them to ./uploads/_quarantine/YYYY-MM-DD/...
 * - Deletes items in ./uploads/_quarantine older than 7 days.
 *
 * Run: node scripts/storage/orphan-sweeper.js [--dry-run]
 */
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { Pool } = require("pg");

const DRY = process.argv.includes("--dry-run");
const ROOT = process.cwd();
const UPLOADS_DIR = path.resolve(ROOT, "uploads");
const QUAR_ROOT = path.join(UPLOADS_DIR, "_quarantine");
const db = new Pool({ connectionString: process.env.DATABASE_URL || "postgres:///surf_app_db" });

const todayStamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
const QUAR_DIR = path.join(QUAR_ROOT, todayStamp);
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const normRel = (abs) => {
  const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
  return rel.replace(/^\/+/, "");
};
const normStore = (p) => String(p || "").trim().replace(/^\/+/, "").replace(/\\/g, "/");
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function listRec(dir, out = []) {
  const ents = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of ents) {
    const abs = path.join(dir, e.name);
    if (abs.startsWith(QUAR_ROOT)) continue; // skip quarantine
    if (e.isDirectory()) {
      await listRec(abs, out);
    } else {
      out.push(abs);
    }
  }
  return out;
}

async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true }).catch(() => {});
}

async function addDirChildrenToSet(dirAbs, set) {
  try {
    const ents = await fsp.readdir(dirAbs, { withFileTypes: true });
    for (const e of ents) {
      const childAbs = path.join(dirAbs, e.name);
      if (e.isDirectory()) {
        await addDirChildrenToSet(childAbs, set);
      } else {
        set.add(normRel(childAbs));
      }
    }
  } catch {}
}

async function referencedPathsFromDB() {
  const refs = new Set();
  const sql = `
    SELECT id, video_url, hls_master_url, poster_url
    FROM public.videos
    ORDER BY id DESC
  `;
  const { rows } = await db.query(sql);
  for (const v of rows) {
    const video = normStore(v.video_url);
    const master = normStore(v.hls_master_url);
    const poster = normStore(v.poster_url);
    if (video) refs.add(video);
    if (poster) refs.add(poster);

    // If we have a master.m3u8, mark the whole directory as referenced (all HLS segments/posters there)
    if (master) {
      refs.add(master);
      const masterAbs = path.resolve(ROOT, master);
      const dirAbs = path.dirname(masterAbs);
      await addDirChildrenToSet(dirAbs, refs);
    }
  }
  return refs;
}

async function sweep() {
  // 1) build referenced set
  const refs = await referencedPathsFromDB();

  // 2) walk all files under uploads
  const allFiles = await listRec(UPLOADS_DIR);

  // 3) pick orphans (not referenced and not in _quarantine)
  const orphans = [];
  for (const abs of allFiles) {
    const rel = normRel(abs);
    // Only consider items that live under "uploads/..."
    if (!/^uploads\//.test(rel)) continue;
    if (rel.startsWith("uploads/_quarantine/")) continue;
    if (!refs.has(rel)) orphans.push({ abs, rel });
  }

  // 4) move orphans to today's quarantine dir
  if (!DRY) await ensureDir(QUAR_DIR);
  let moved = 0;
  for (const f of orphans) {
    const destAbs = path.join(QUAR_DIR, path.relative("uploads", f.abs)); // keep substructure after uploads/
    if (!DRY) {
      await ensureDir(path.dirname(destAbs));
      await fsp.rename(f.abs, destAbs).catch(async (e) => {
        // cross-device or other failures: try copy+unlink
        try {
          await fsp.copyFile(f.abs, destAbs);
          await fsp.unlink(f.abs);
        } catch {}
      });
    }
    moved++;
  }

  // 5) purge quarantine older than 7 days
  let purged = 0;
  try {
    const days = await fsp.readdir(QUAR_ROOT, { withFileTypes: true });
    const now = Date.now();
    for (const d of days) {
      if (!d.isDirectory()) continue;
      const dAbs = path.join(QUAR_ROOT, d.name);
      const stat = await fsp.stat(dAbs).catch(() => null);
      if (!stat) continue;
      if (now - stat.mtimeMs > SEVEN_DAYS_MS) {
        // rm -rf
        if (!DRY) {
          await fsp.rm(dAbs, { recursive: true, force: true });
        }
        purged++;
      }
    }
  } catch {}

  return { total: allFiles.length, referenced: refs.size, orphans: orphans.length, moved, purged, dryRun: DRY };
}

(async () => {
  try {
    await ensureDir(UPLOADS_DIR);
    await ensureDir(QUAR_ROOT);
    const res = await sweep();
    console.log(`Orphan sweep finished:`, res);
    process.exit(0);
  } catch (e) {
    console.error("Orphan sweeper failed:", e.message || e);
    process.exit(1);
  } finally {
    try { await db.end(); } catch {}
  }
})();
