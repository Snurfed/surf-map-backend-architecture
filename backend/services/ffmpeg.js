// backend/services/ffmpeg.js
"use strict";

const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const { spawnSync } = require("child_process");

const ffmpeg = require("fluent-ffmpeg");
const ffmpegInstaller = require("@ffmpeg-installer/ffmpeg");
const ffprobeInstaller = require("@ffprobe-installer/ffprobe");

/* ----------------------- helpers ----------------------- */
function which(bin) {
  try {
    const r = spawnSync("which", [bin], { encoding: "utf8" });
    if (r.status === 0) {
      const p = String(r.stdout || "").trim();
      return p || null;
    }
    return null;
  } catch {
    return null;
  }
}

function pickBinary(binName, installerPath, envOverride) {
  if (envOverride && String(envOverride).trim()) return String(envOverride).trim();

  const p = which(binName);
  if (p) return p;

  // Fallback to bundled binary for local dev / CI where system binary may not exist
  return installerPath;
}

const FFMPEG_PATH = pickBinary("ffmpeg", ffmpegInstaller.path, process.env.FFMPEG_PATH);
const FFPROBE_PATH = pickBinary("ffprobe", ffprobeInstaller.path, process.env.FFPROBE_PATH);

ffmpeg.setFfmpegPath(FFMPEG_PATH);
ffmpeg.setFfprobePath(FFPROBE_PATH);

async function ensureDir(dirAbs) {
  await fsp.mkdir(dirAbs, { recursive: true });
}

async function statSafe(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

async function listFilesRecursive(dirAbs) {
  const out = [];
  async function walk(d) {
    let ents = [];
    try {
      ents = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) out.push(full);
    }
  }
  await walk(dirAbs);
  return out;
}

async function assertHlsOutputs(outDirAbs, masterAbs) {
  const masterSt = await statSafe(masterAbs);
  if (!masterSt || masterSt.size <= 0) {
    throw new Error(`HLS validation failed: missing/empty master playlist: ${masterAbs}`);
  }

  const files = await listFilesRecursive(outDirAbs);
  const ts = files.filter((f) => f.endsWith(".ts"));
  const m3u8 = files.filter((f) => f.endsWith(".m3u8"));

  if (m3u8.length === 0) {
    throw new Error(`HLS validation failed: no .m3u8 playlists found under ${outDirAbs}`);
  }

  const nonZeroTs = [];
  for (const f of ts) {
    const st = await statSafe(f);
    if (st && st.size > 0) nonZeroTs.push({ f, size: st.size });
  }

  if (nonZeroTs.length === 0) {
    throw new Error(`HLS validation failed: all .ts segments are zero bytes under ${outDirAbs}`);
  }
}

function attachFfmpegLogging(cmd, logAbs, label) {
  const buf = [];
  const push = (line) => {
    const s = String(line || "");
    if (!s) return;
    buf.push(s);
    if (buf.length > 400) buf.shift();
  };

  cmd.on("start", (commandLine) => {
    console.log(`▶️ ffmpeg (${label}) using: ${FFMPEG_PATH}`);
    console.log(`▶️ ffmpeg (${label}) cmd:`, commandLine);
  });

  cmd.on("stderr", (line) => push(line));

  const flush = () => {
    try {
      fs.writeFileSync(logAbs, buf.join("\n") + "\n", "utf8");
    } catch {
      // ignore
    }
  };

  cmd.on("end", flush);
  cmd.on("error", flush);

  return () => buf.slice(-80).join("\n");
}

/* ----------------------- main API ----------------------- */
/**
 * Encode an input video into HLS.
 * Tries a 4-variant ladder (360p/480p/720p/1080p). If that fails, falls back to a single 1080p stream.
 *
 * Why this improves quality:
 * - Your current streams are capped around ~3 Mbps; surf video needs more bitrate for motion detail.
 * - We downscale to 1080p max for a “good” top rung while keeping storage/egress reasonable.
 * - Keyframes aligned to 4s segments improve visual stability and seeking.
 *
 * @returns {Promise<{ masterAbs: string, downgraded: boolean }>}
 */
async function encodeToHls(inputAbs, outDirAbs, opts = {}) {
  const masterName = opts.masterName || "master.m3u8";
  const variantDir = opts.variantDir || "%v";

  const masterAbs = path.join(outDirAbs, masterName);
  const variantOut = path.join(outDirAbs, variantDir, "index.m3u8");
  const variantSeg = path.join(outDirAbs, variantDir, "seg_%05d.ts");
  const logAbs = path.join(outDirAbs, "ffmpeg_hls.log");

  await ensureDir(outDirAbs);
  // Ensure ladder variant dirs exist (ffmpeg will NOT create them)
  await ensureDir(path.join(outDirAbs, "0"));
  await ensureDir(path.join(outDirAbs, "1"));
  await ensureDir(path.join(outDirAbs, "2"));
  await ensureDir(path.join(outDirAbs, "3"));
  // Ensure fallback dir exists too (we also write a compatibility playlist there)
  await ensureDir(path.join(outDirAbs, "v0"));

  const run4Variant = () =>
    new Promise((resolve, reject) => {
      const cmd = ffmpeg(inputAbs);
      const tailStderr = attachFfmpegLogging(cmd, logAbs, "ladder");

      cmd.outputOptions([
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",

        "-filter_complex",
        "[0:v]split=4[v360][v480][v720][v1080];" +
          "[v360]scale=w=-2:h=360:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v360o];" +
          "[v480]scale=w=-2:h=480:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v480o];" +
          "[v720]scale=w=-2:h=720:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v720o];" +
          "[v1080]scale=w=-2:h=1080:flags=lanczos,setsar=1,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2[v1080o]",

        // Encode tuning
        "-preset",
        "veryfast",
        "-sc_threshold",
        "0",

        // Align keyframes with 4s segments (helps quality and seeking)
        "-g",
        "120",
        "-keyint_min",
        "120",
        "-force_key_frames",
        "expr:gte(t,n_forced*4)",

        // 360p
        "-map",
        "[v360o]",
        "-map",
        "0:a:0?",
        "-c:v:0",
        "libx264",
        "-profile:v:0",
        "baseline",
        "-level:v:0",
        "3.1",
        "-b:v:0",
        "900k",
        "-maxrate:v:0",
        "1200k",
        "-bufsize:v:0",
        "1800k",
        "-pix_fmt",
        "yuv420p",
        "-c:a:0",
        "aac",
        "-b:a:0",
        "96k",
        "-ac:a:0",
        "2",

        // 480p
        "-map",
        "[v480o]",
        "-map",
        "0:a:0?",
        "-c:v:1",
        "libx264",
        "-profile:v:1",
        "main",
        "-level:v:1",
        "4.0",
        "-b:v:1",
        "1500k",
        "-maxrate:v:1",
        "2000k",
        "-bufsize:v:1",
        "3000k",
        "-pix_fmt",
        "yuv420p",
        "-c:a:1",
        "aac",
        "-b:a:1",
        "96k",
        "-ac:a:1",
        "2",

        // 720p (bumped up for motion quality)
        "-map",
        "[v720o]",
        "-map",
        "0:a:0?",
        "-c:v:2",
        "libx264",
        "-profile:v:2",
        "high",
        "-level:v:2",
        "4.1",
        "-b:v:2",
        "4000k",
        "-maxrate:v:2",
        "5200k",
        "-bufsize:v:2",
        "8000k",
        "-pix_fmt",
        "yuv420p",
        "-c:a:2",
        "aac",
        "-b:a:2",
        "128k",
        "-ac:a:2",
        "2",

        // 1080p (new top rung)
        "-map",
        "[v1080o]",
        "-map",
        "0:a:0?",
        "-c:v:3",
        "libx264",
        "-profile:v:3",
        "high",
        "-level:v:3",
        "4.2",
        "-b:v:3",
        "6500k",
        "-maxrate:v:3",
        "8500k",
        "-bufsize:v:3",
        "13000k",
        "-pix_fmt",
        "yuv420p",
        "-c:a:3",
        "aac",
        "-b:a:3",
        "128k",
        "-ac:a:3",
        "2",

        // HLS
        "-f",
        "hls",
        "-hls_time",
        "4",
        "-hls_playlist_type",
        "vod",
        "-hls_flags",
        "independent_segments+temp_file",
        "-hls_segment_filename",
        variantSeg,
        "-master_pl_name",
        masterName,
        "-var_stream_map",
        "v:0,a:0 v:1,a:1 v:2,a:2 v:3,a:3",
      ]);

      cmd.output(variantOut)
        .on("end", async () => {
          try {
            await assertHlsOutputs(outDirAbs, masterAbs);
            resolve({ masterAbs, downgraded: false });
          } catch (e) {
            reject(
              new Error(
                `${e?.message || e}\n--- last ffmpeg stderr ---\n${tailStderr()}\n(see ${logAbs})`
              )
            );
          }
        })
        .on("error", (err) => {
          reject(
            new Error(
              `HLS ladder ffmpeg error: ${err?.message || err}\n--- last ffmpeg stderr ---\n${tailStderr()}\n(see ${logAbs})`
            )
          );
        })
        .run();
    });

  // Fallback: single 1080p, with file naming that matches your observed outputs:
  // - master.m3u8 points to v0.m3u8
  // - segments are v00.ts, v01.ts, ...
  const runFallback1080p = () =>
    new Promise((resolve, reject) => {
      const v0Dir = path.join(outDirAbs, "v0");
      const variantPlaylistAbs = path.join(outDirAbs, "v0.m3u8"); // matches what you saw
      const seg = path.join(outDirAbs, "v%02d.ts");              // v00.ts, v01.ts...

      const cmd = ffmpeg(inputAbs);
      const tailStderr = attachFfmpegLogging(cmd, logAbs, "fallback1080");

      cmd.outputOptions([
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",

        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",

        "-c:v",
        "libx264",
        "-preset",
        "veryfast",

        // Better quality than CRF 23 + 3Mbps cap
        "-crf",
        "20",
        "-maxrate",
        "8500k",
        "-bufsize",
        "16000k",

        // Cap resolution to 1080p height (good quality + reasonable bandwidth)
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "scale=-2:1080",

        // Keyframes aligned with segment length
        "-g",
        "120",
        "-keyint_min",
        "120",
        "-force_key_frames",
        "expr:gte(t,n_forced*4)",
        "-sc_threshold",
        "0",

        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ac",
        "2",

        "-f",
        "hls",
        "-hls_time",
        "4",
        "-hls_playlist_type",
        "vod",
        "-hls_flags",
        "independent_segments+temp_file",
        "-hls_segment_filename",
        seg,
      ]);

      cmd.output(variantPlaylistAbs)
        .on("end", async () => {
          try {
            // Master points at v0.m3u8 (observed behavior in your current outputs)
            const master = [
              "#EXTM3U",
              "#EXT-X-VERSION:6",
              "#EXT-X-INDEPENDENT-SEGMENTS",
              '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2"',
              "v0.m3u8",
              "",
            ].join("\n");
            await fsp.writeFile(masterAbs, master, "utf8");

            // Compatibility: also write v0/index.m3u8 that references ../v00.ts, ../v01.ts...
            // (some older templates expect variant playlist under v0/)
            await ensureDir(v0Dir);
            const raw = await fsp.readFile(variantPlaylistAbs, "utf8");
            const compat = raw
              .split("\n")
              .map((line) => {
                const s = String(line || "").trim();
                if (!s) return line;
                if (s.startsWith("#")) return line;
                // segment line like "v00.ts" -> "../v00.ts"
                if (/\.ts(\?.*)?$/.test(s)) return `../${s}`;
                return line;
              })
              .join("\n");
            await fsp.writeFile(path.join(v0Dir, "index.m3u8"), compat, "utf8");

            await assertHlsOutputs(outDirAbs, masterAbs);
            resolve({ masterAbs, downgraded: true });
          } catch (e) {
            reject(
              new Error(
                `${e?.message || e}\n--- last ffmpeg stderr ---\n${tailStderr()}\n(see ${logAbs})`
              )
            );
          }
        })
        .on("error", (err) => {
          reject(
            new Error(
              `HLS fallback ffmpeg error: ${err?.message || err}\n--- last ffmpeg stderr ---\n${tailStderr()}\n(see ${logAbs})`
            )
          );
        })
        .run();
    });

  try {
    return await run4Variant();
  } catch (e) {
    console.warn("⚠️ HLS ladder failed, falling back to single variant:", e?.message || e);
    return await runFallback1080p();
  }
}

/**
 * Extract a poster frame (JPEG) from the input video.
 */
function makePoster(inputAbs, outAbs, ss = "00:00:01") {
  return new Promise((resolve, reject) => {
    const cmd = ffmpeg(inputAbs);
    cmd.frames(1)
      .outputOptions(["-ss", ss, "-y", "-hide_banner", "-loglevel", "warning"])
      .output(outAbs)
      .on("end", () => resolve(outAbs))
      .on("error", (err) => reject(err))
      .run();
  });
}

module.exports = {
  ffmpeg,
  ffmpegInstaller,
  ffprobeInstaller,
  encodeToHls,
  makePoster,
};
