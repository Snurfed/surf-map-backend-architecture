"use strict";

/**
 * Purge trash folders older than N days:
 *   /mnt/snurfed-uploads/.trash/orphans/<timestamp>/
 *   /mnt/snurfed-uploads/.trash/dupes/<timestamp>/        (optional)
 *   /mnt/snurfed-uploads/.trash/manual/<anything>/        (optional, off by default)
 *
 * Safe-by-default:
 *  - DRY RUN default ON unless --no-dry-run
 *  - Purges ONLY inside .trash
 *  - Uses a lock file to prevent concurrent runs
 *
 * Examples:
 *   node scripts/storage/purgeTrash.js --days 7 --dry-run --include-dupes --verbose
 *   node scripts/storage/purgeTrash.js --days 0 --no-dry-run --include-dupes
 */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const util = require("util");
const { execFile } = require("child_process");
const execFileP = util.promisify(execFile);

function argHas(flag) {
  return process.argv.includes(flag);
}
function argValue(flag, fallback = null) {
  const i = process.argv.indexOf(flag);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  if (!v || v.startsWith("--")) return fallback;
  return v;
}

const UPLOADS_ROOT =
  (process.env.UPLOADS_ROOT && process.env.UPLOADS_ROOT.trim()) ||
  "/mnt/snurfed-uploads";

const TRASH_ROOT =
  (process.env.TRASH_ROOT && process.env.TRASH_ROOT.trim()) ||
  path.join(UPLOADS_ROOT, ".trash");

const daysRaw = argValue("--days", process.env.TRASH_PURGE_DAYS || "7");
const days = Math.max(0, Number(daysRaw || 0));

const dryRun =
  argHas("--no-dry-run") ? false : argHas("--dry-run") ? true : true;

const includeDupes =
  argHas("--include-dupes") ||
  String(process.env.TRASH_PURGE_INCLUDE_DUPES || "0") === "1";

const includeManual =
  argHas("--include-manual") ||
  String(process.env.TRASH_PURGE_INCLUDE_MANUAL || "0") === "1";

const verbose =
  argHas("--verbose") || String(process.env.TRASH_PURGE_VERBOSE || "0") === "1";

const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
const cutoffISO = new Date(cutoffMs).toISOString();

function mb(nBytes) {
  return Math.round((nBytes / 1024 / 1024) * 10) / 10;
}

async function pathExists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Best-effort fast size using `du` (Linux), fallback to walking */
async function dirSizeBytes(dir) {
  try {
    const { stdout } = await execFileP("du", ["-sk", dir]);
    // stdout like: "12345\t/path\n" => KB
    const kb = Number(String(stdout).trim().split(/\s+/)[0] || 0);
    if (Number.isFinite(kb) && kb >= 0) return kb * 1024;
  } catch {}
  // fallback: recursive walk
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let ents;
    try {
      ents = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const full = path.join(cur, e.name);
      try {
        if (e.isDirectory()) stack.push(full);
        else {
          const st = await fsp.stat(full);
          total += st.size || 0;
        }
      } catch {}
    }
  }
  return total;
}

async function withLock(lockPath, fn) {
  let fd = null;
  try {
    fd = await fsp.open(lockPath, "wx");
    await fd.writeFile(`${process.pid}\n${new Date().toISOString()}\n`);
  } catch (e) {
    console.log("🧹 [trash-purge] another instance holds the lock; exiting.", {
      lockPath,
      err: e?.message,
    });
    return;
  }

  const cleanup = async () => {
    try {
      await fd.close();
    } catch {}
    try {
      await fsp.unlink(lockPath);
    } catch {}
  };

  const onSig = async (sig) => {
    if (verbose) console.log("🧹 [trash-purge] signal:", sig);
    await cleanup();
    process.exit(0);
  };

  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);

  try {
    await fn();
  } finally {
    await cleanup();
  }
}

function assertSafeTrashRoot(trashRoot) {
  const norm = path.resolve(trashRoot);
  if (!norm.includes(path.sep + ".trash")) {
    throw new Error(`Refusing to run: TRASH_ROOT does not include ".trash": ${norm}`);
  }
  if (!norm.startsWith(path.resolve(UPLOADS_ROOT))) {
    throw new Error(`Refusing to run: TRASH_ROOT is not under UPLOADS_ROOT: ${norm}`);
  }
}

(async () => {
  try {
    assertSafeTrashRoot(TRASH_ROOT);

    const hasTrash = await pathExists(TRASH_ROOT);
    if (!hasTrash) {
      console.log("🗑️ [trash-purge] nothing to purge (trash root missing):", TRASH_ROOT);
      process.exit(0);
    }

    const bases = [
      path.join(TRASH_ROOT, "orphans"),
      ...(includeDupes ? [path.join(TRASH_ROOT, "dupes")] : []),
      ...(includeManual ? [path.join(TRASH_ROOT, "manual")] : []),
    ];

    const lockPath = path.join(TRASH_ROOT, ".purge.lock");

    await withLock(lockPath, async () => {
      let candidates = [];
      let totalBytes = 0;

      for (const base of bases) {
        if (!(await pathExists(base))) continue;

        let ents = [];
        try {
          ents = await fsp.readdir(base, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const e of ents) {
          if (!e.isDirectory()) continue;

          const full = path.join(base, e.name);
          let st;
          try {
            st = await fsp.stat(full);
          } catch {
            continue;
          }

          // Use mtime/ctime as the ground truth
          const t = Math.min(st.mtimeMs || Infinity, st.ctimeMs || Infinity);
          if (!Number.isFinite(t)) continue;

          if (t <= cutoffMs) {
            const bytes = await dirSizeBytes(full);
            totalBytes += bytes;

            candidates.push({
              full,
              base,
              mtimeISO: new Date(st.mtimeMs).toISOString(),
              bytes,
            });
          }
        }
      }

      candidates.sort((a, b) => (a.mtimeISO < b.mtimeISO ? -1 : 1));

      console.log("🗑️ [trash-purge] plan:", {
        trashRoot: TRASH_ROOT,
        uploadsRoot: UPLOADS_ROOT,
        days,
        dryRun,
        cutoffISO,
        includeDupes,
        includeManual,
        candidates: candidates.length,
        totalMB: mb(totalBytes),
      });

      if (verbose && candidates.length) {
        for (const c of candidates) {
          console.log(
            `  - ${c.mtimeISO}  ${mb(c.bytes)}MB  ${c.full}`
          );
        }
      }

      if (dryRun) {
        console.log("✅ DRY RUN — no files changed.");
        process.exit(0);
      }

      let purged = 0;
      let purgedBytes = 0;

      for (const c of candidates) {
        try {
          // extra safety: ensure inside TRASH_ROOT
          const resolved = path.resolve(c.full);
          if (!resolved.startsWith(path.resolve(TRASH_ROOT) + path.sep)) {
            console.warn("⚠️ [trash-purge] refusing to delete outside trash:", resolved);
            continue;
          }

          await fsp.rm(resolved, { recursive: true, force: true });
          purged++;
          purgedBytes += c.bytes;
        } catch (e) {
          console.warn("⚠️ [trash-purge] failed to delete:", c.full, e?.message);
        }
      }

      console.log("✅ [trash-purge] complete:", {
        purged,
        purgedMB: mb(purgedBytes),
        remainingTrashRoot: TRASH_ROOT,
      });
    });
  } catch (e) {
    console.error("Trash purge failed:", e?.message || e);
    process.exit(1);
  }
})();
