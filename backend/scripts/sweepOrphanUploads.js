"use strict";

/**
 * sweepOrphanUploads.js
 *
 * Deletes/moves files on disk that are NOT referenced by DB and are older than N days.
 *
 * Usage:
 *   node scripts/sweepOrphanUploads.js --days 14 --dry-run --move-to-trash
 *   node scripts/sweepOrphanUploads.js --days 30 --no-dry-run --delete
 *
 * Env:
 *   UPLOADS_ROOT=/mnt/snurfed-uploads
 *   ORPHAN_TRASH_ROOT=/mnt/snurfed-trash   (optional; default: <UPLOADS_ROOT>/.trash)
 */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const pool = require("../db"); // ✅ IMPORTANT: re-use your already-working pool (SSL etc.)

/* ----------------------------- args parsing ----------------------------- */
function parseArgs(argv) {
  const out = {
    days: 14,
    dryRun: true,
    moveToTrash: true,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--days") {
      const v = Number(argv[i + 1]);
      if (Number.isFinite(v) && v >= 0) out.days = v;
      i++;
      continue;
    }
    if (a === "--dry-run") out.dryRun = true;
    if (a === "--no-dry-run") out.dryRun = false;
    if (a === "--move-to-trash") out.moveToTrash = true;
    if (a === "--delete") out.moveToTrash = false;
    if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

const ARGS = parseArgs(process.argv);
if (ARGS.help) {
  console.log(`
Usage:
  node scripts/sweepOrphanUploads.js --days 14 --dry-run --move-to-trash
  node scripts/sweepOrphanUploads.js --days 14 --no-dry-run --delete
`);
  process.exit(0);
}

/* ----------------------------- config ----------------------------- */
const UPLOADS_ROOT =
  (process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()) ||
  "/mnt/snurfed-uploads";

const CHAT_DIR = path.join(UPLOADS_ROOT, "chat");
const HLS_DIR = path.join(UPLOADS_ROOT, "hls");

// safest default: keep trash under uploads (but we’ll recommend blocking dotfiles in server.js)
const TRASH_ROOT =
  (process.env.ORPHAN_TRASH_ROOT && process.env.ORPHAN_TRASH_ROOT.trim()) ||
  path.join(UPLOADS_ROOT, ".trash");

const NOW = Date.now();
const MAX_AGE_MS = ARGS.days * 24 * 60 * 60 * 1000;

/* ----------------------------- helpers ----------------------------- */
const stripQueryHash = (s) => String(s || "").split("?")[0].split("#")[0];

function extractUploadsPath(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const clean = stripQueryHash(s);

  // If it contains "uploads/" anywhere, keep the substring from there
  const idx = clean.toLowerCase().indexOf("uploads/");
  if (idx >= 0) return clean.slice(idx); // "uploads/...."

  // If it already looks like a relative uploads path
  if (/^(chat|hls|profile|profile_pics|profile_pictures|shops|market)\//i.test(clean)) {
    return "uploads/" + clean.replace(/^\/+/, "");
  }

  // If it starts with "/uploads/..."
  if (clean.startsWith("/uploads/")) return clean.slice(1);

  return null;
}

function toRelFromUploads(u) {
  // "uploads/abc.jpg" -> "abc.jpg"
  return String(u || "").replace(/^\/?uploads\//i, "");
}

function isVideoFile(name) {
  return /\.(mp4|mov|m4v|webm)$/i.test(name);
}

function derivedThumb(name) {
  // "123.mov" -> "123-thumb.jpg"
  return name.replace(/\.[^.]+$/, "-thumb.jpg");
}

async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true });
}

async function safeStat(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

async function moveFile(src, dstDir) {
  await ensureDir(dstDir);
  const dst = path.join(dstDir, path.basename(src));
  try {
    await fsp.rename(src, dst);
    return dst;
  } catch (e) {
    // cross-device rename fallback: copy + unlink
    await fsp.copyFile(src, dst);
    await fsp.unlink(src);
    return dst;
  }
}

async function rmPath(p) {
  // Node 20+: rm supports recursive
  await fsp.rm(p, { recursive: true, force: true });
}

function olderThan(stat) {
  if (!stat) return false;
  const t = stat.mtimeMs || stat.mtime?.getTime?.() || 0;
  return NOW - t > MAX_AGE_MS;
}

/* ----------------------------- advisory lock ----------------------------- */
async function withAdvisoryLock(fn) {
  // two-int lock key (stable)
  const k1 = 812345;
  const k2 = 678901;

  const { rows } = await pool.query(
    "SELECT pg_try_advisory_lock($1,$2) AS locked",
    [k1, k2]
  );
  const locked = !!rows?.[0]?.locked;

  if (!locked) {
    console.log("🧹 [orphan-sweeper] another instance holds the lock; exiting.");
    return;
  }

  try {
    await fn();
  } finally {
    try {
      await pool.query("SELECT pg_advisory_unlock($1,$2)", [k1, k2]);
    } catch {}
  }
}

/* ----------------------------- DB keep-set ----------------------------- */
async function fetchDbRefs() {
  // Pull any string values that include uploads/ from relevant tables/columns.
  // Keep it simple + resilient: return raw strings, then normalize in JS.
  const sql = `
    WITH u AS (
      SELECT video_url AS url FROM videos WHERE COALESCE(video_url,'') ILIKE '%uploads/%'
      UNION ALL SELECT image_url FROM videos WHERE COALESCE(image_url,'') ILIKE '%uploads/%'
      UNION ALL SELECT poster_url FROM videos WHERE COALESCE(poster_url,'') ILIKE '%uploads/%'
      UNION ALL SELECT thumbnail_url FROM videos WHERE COALESCE(thumbnail_url,'') ILIKE '%uploads/%'
      UNION ALL SELECT hls_master_url FROM videos WHERE COALESCE(hls_master_url,'') ILIKE '%uploads/%'

      UNION ALL SELECT media_url FROM messages WHERE COALESCE(media_url,'') ILIKE '%uploads/%'

      UNION ALL SELECT logo_url FROM shops WHERE COALESCE(logo_url,'') ILIKE '%uploads/%'
      UNION ALL SELECT logo_path FROM shops WHERE COALESCE(logo_path,'') ILIKE '%uploads/%'

      UNION ALL
      SELECT img AS url
      FROM market_listings ml, unnest(ml.images) AS img
      WHERE COALESCE(img,'') ILIKE '%uploads/%'
    )
    SELECT DISTINCT url
    FROM u
    WHERE COALESCE(url,'') <> ''
    ORDER BY 1;
  `;

  const { rows } = await pool.query(sql);
  return rows.map((r) => r.url).filter(Boolean);
}

function buildKeepSets(dbUrls) {
  const keepRel = new Set();       // relative to uploads/ (e.g. "abc.jpg", "chat/x.m4a", "hls/505/master.m3u8")
  const keepRoot = new Set();      // root files only (no "/")
  const keepChat = new Set();      // chat filenames only
  const keepHlsIds = new Set();    // "505", "506"

  for (const raw of dbUrls) {
    const up = extractUploadsPath(raw);
    if (!up) continue;
    const rel = toRelFromUploads(up);
    if (!rel) continue;

    keepRel.add(rel);

    // root file
    if (!rel.includes("/")) {
      keepRoot.add(rel);
      if (isVideoFile(rel)) keepRoot.add(derivedThumb(rel));
    }

    // chat file
    if (rel.toLowerCase().startsWith("chat/")) {
      const fn = rel.split("/").slice(1).join("/");
      if (fn && !fn.includes("/")) keepChat.add(fn);
    }

    // HLS id extraction
    const m = rel.match(/^hls\/([^/]+)\//i);
    if (m && m[1]) keepHlsIds.add(String(m[1]));
  }

  // also derive thumbs for videos referenced under subpaths (rare, but safe)
  for (const rel of keepRel) {
    if (!rel.includes("/") && isVideoFile(rel)) keepRel.add(derivedThumb(rel));
  }

  return { keepRel, keepRoot, keepChat, keepHlsIds };
}

/* ----------------------------- disk scan ----------------------------- */
async function listRootFiles() {
  const ents = await fsp.readdir(UPLOADS_ROOT, { withFileTypes: true });
  return ents
    .filter((d) => d.isFile())
    .map((d) => d.name)
    .sort();
}

async function listChatFiles() {
  const st = await safeStat(CHAT_DIR);
  if (!st || !st.isDirectory()) return [];
  const ents = await fsp.readdir(CHAT_DIR, { withFileTypes: true });
  return ents
    .filter((d) => d.isFile())
    .map((d) => d.name)
    .sort();
}

async function listHlsIds() {
  const st = await safeStat(HLS_DIR);
  if (!st || !st.isDirectory()) return [];
  const ents = await fsp.readdir(HLS_DIR, { withFileTypes: true });
  return ents
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

async function filterOlder(fullPaths) {
  const out = [];
  for (const p of fullPaths) {
    const st = await safeStat(p);
    if (olderThan(st)) out.push(p);
  }
  return out;
}

/* ----------------------------- main sweep ----------------------------- */
async function main() {
  console.log("🧹 [orphan-sweeper] config:", {
    uploadsRoot: UPLOADS_ROOT,
    days: ARGS.days,
    dryRun: ARGS.dryRun,
    mode: ARGS.moveToTrash ? "move-to-trash" : "delete",
    trashRoot: TRASH_ROOT,
  });

  await ensureDir(UPLOADS_ROOT);

  const dbUrls = await fetchDbRefs();
  const { keepRoot, keepChat, keepHlsIds } = buildKeepSets(dbUrls);

  console.log("DB refs (raw urls):", dbUrls.length);
  console.log("KEEP root files:", keepRoot.size);
  console.log("KEEP chat files:", keepChat.size);
  console.log("KEEP hls ids:", keepHlsIds.size);

  /* ---------- ROOT FILES ---------- */
  const diskRoot = await listRootFiles();
  const rootOrphans = diskRoot.filter((f) => !keepRoot.has(f));

  const rootOrphansFull = rootOrphans.map((f) => path.join(UPLOADS_ROOT, f));
  const rootDeleteCandidates = await filterOlder(rootOrphansFull);

  console.log("Disk root files:", diskRoot.length);
  console.log("Root true orphans:", rootOrphans.length);
  console.log("Root delete candidates (older than days):", rootDeleteCandidates.length);

  /* ---------- CHAT FILES ---------- */
  const diskChat = await listChatFiles();
  const chatOrphans = diskChat.filter((f) => !keepChat.has(f));
  const chatOrphansFull = chatOrphans.map((f) => path.join(CHAT_DIR, f));
  const chatDeleteCandidates = await filterOlder(chatOrphansFull);

  console.log("Disk chat files:", diskChat.length);
  console.log("Chat true orphans:", chatOrphans.length);
  console.log("Chat delete candidates (older than days):", chatDeleteCandidates.length);

  /* ---------- HLS DIRS ---------- */
  const diskHls = await listHlsIds();

  // ignore internal test dirs starting with "_" unless you explicitly want to sweep them
  const hlsCandidateIds = diskHls.filter((id) => !keepHlsIds.has(id));

  const hlsCandidateFull = hlsCandidateIds.map((id) => path.join(HLS_DIR, id));

  // for dirs, check the directory mtime (good enough for cleanup)
  const hlsDeleteCandidates = [];
  for (const p of hlsCandidateFull) {
    const st = await safeStat(p);
    if (olderThan(st)) hlsDeleteCandidates.push(p);
  }

  console.log("Disk HLS dirs:", diskHls.length);
  console.log("HLS orphan ids:", hlsCandidateIds.length);
  console.log("HLS delete candidates (older than days):", hlsDeleteCandidates.length);

  /* ---------- ACTION PLAN ---------- */
  const plan = [
    ...rootDeleteCandidates.map((p) => ({ kind: "root", path: p })),
    ...chatDeleteCandidates.map((p) => ({ kind: "chat", path: p })),
    ...hlsDeleteCandidates.map((p) => ({ kind: "hls", path: p })),
  ];

  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const manifestPath = path.join("/tmp", `orphan_sweep_manifest_${ts}.txt`);

  await fsp.writeFile(
    manifestPath,
    plan.map((x) => `${x.kind}\t${x.path}`).join("\n") + "\n",
    "utf8"
  );

  console.log("Manifest:", manifestPath);
  console.log("TOTAL candidates:", plan.length);

  if (ARGS.dryRun) {
    console.log("✅ DRY RUN — no files changed.");
    return;
  }

  if (plan.length === 0) {
    console.log("✅ Nothing to sweep.");
    return;
  }

  /* ---------- EXECUTE ---------- */
  const actionTsDir = path.join(TRASH_ROOT, "orphans", ts);
  const movedManifestPath = path.join("/tmp", `orphan_sweep_moved_${ts}.txt`);
  const movedLines = [];

  for (const item of plan) {
    const p = item.path;

    // Safety: never touch profiles/shops/market directories in this script version
    if (
      p.includes(`${path.sep}profile${path.sep}`) ||
      p.includes(`${path.sep}profile_pics${path.sep}`) ||
      p.includes(`${path.sep}profile_pictures${path.sep}`) ||
      p.includes(`${path.sep}shops${path.sep}`) ||
      p.includes(`${path.sep}market${path.sep}`)
    ) {
      continue;
    }

    try {
      if (ARGS.moveToTrash) {
        const dst = await moveFile(p, actionTsDir);
        movedLines.push(`${item.kind}\t${p}\t=>\t${dst}`);
      } else {
        await rmPath(p);
        movedLines.push(`${item.kind}\t${p}\tDELETED`);
      }
    } catch (e) {
      console.warn("⚠️ failed:", p, e.message);
    }
  }

  await fsp.writeFile(movedManifestPath, movedLines.join("\n") + "\n", "utf8");
  console.log("✅ Sweep complete. Moved/deleted manifest:", movedManifestPath);
}

/* ----------------------------- run ----------------------------- */
(async () => {
  try {
    await withAdvisoryLock(main);
  } catch (e) {
    console.error("❌ Sweeper crashed:", e);
    process.exitCode = 1;
  } finally {
    // important so it exits when called from cron/spawn
    try {
      await pool.end();
    } catch {}
  }
})();
