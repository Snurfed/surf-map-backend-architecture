// repairThumbnails.js
const fs = require("fs");
const path = require("path");
const ffmpeg = require("fluent-ffmpeg");
const pool = require("./db");

const THUMB_DIR = path.join(__dirname, "uploads");
const UPLOAD_DIR = path.join(__dirname, "uploads");

const generateThumbnail = (videoPath, thumbPath) => {
  return new Promise((resolve, reject) => {
    ffmpeg(videoPath)
      .on("end", () => resolve())
      .on("error", reject)
      .screenshots({
        timestamps: ["50%"],
        filename: path.basename(thumbPath),
        folder: path.dirname(thumbPath),
        size: "320x?",
      });
  });
};

async function repair() {
  const { rows } = await pool.query("SELECT * FROM videos");
  console.log(`🔍 Checking ${rows.length} videos…`);

  for (const video of rows) {
    const videoUrl = video.video_url;
    const parsed = path.parse(videoUrl);
    const videoFile = path.join(UPLOAD_DIR, parsed.base);
    const thumbFile = path.join(THUMB_DIR, `${parsed.name}.jpg`);

    if (!fs.existsSync(videoFile)) {
      console.warn(`🚫 Missing video: ${parsed.base}`);
      continue;
    }

    if (fs.existsSync(thumbFile)) {
      console.log(`✅ Thumbnail exists: ${path.basename(thumbFile)}`);
      continue;
    }

    console.log(`🛠️ Generating missing thumbnail: ${path.basename(thumbFile)}`);
    try {
      await generateThumbnail(videoFile, thumbFile);
      console.log(`✅ Fixed: ${path.basename(thumbFile)}`);
    } catch (err) {
      console.error(`❌ Failed to create thumbnail for ${parsed.base}:`, err.message);
    }
  }

  console.log("🏁 Repair complete.");
  process.exit(0);
}

repair().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
