// services/objectStorage.js
"use strict";

const fs = require("fs");
const path = require("path");
const mime = require("mime-types");

let _client = null;

function storageDriver() {
  return String(process.env.STORAGE_DRIVER || "").trim().toLowerCase();
}

function objectStorageEnabled() {
  const d = storageDriver();
  if (!d) return false;
  // accept common values
  if (!["r2", "s3", "aws", "object"].includes(d)) return false;

  const bucket = String(process.env.S3_BUCKET || "").trim();
  const ak = String(process.env.S3_ACCESS_KEY_ID || "").trim();
  const sk = String(process.env.S3_SECRET_ACCESS_KEY || "").trim();
  const endpoint = String(process.env.S3_ENDPOINT || "").trim();

  // For R2 we need endpoint; for AWS S3 endpoint can be empty
  if (!bucket || !ak || !sk) return false;
  if (d === "r2" && !endpoint) return false;

  return true;
}

function getS3Client() {
  if (_client) return _client;

  const { S3Client } = require("@aws-sdk/client-s3");

  const d = storageDriver();
  const region = String(process.env.S3_REGION || (d === "r2" ? "auto" : "us-east-1")).trim();
  const endpoint = String(process.env.S3_ENDPOINT || "").trim();

  const cfg = {
    region,
    credentials: {
      accessKeyId: String(process.env.S3_ACCESS_KEY_ID || "").trim(),
      secretAccessKey: String(process.env.S3_SECRET_ACCESS_KEY || "").trim(),
    },
  };

  // R2 requires an endpoint; forcePathStyle is typically safest across providers
  if (endpoint) cfg.endpoint = endpoint;
  cfg.forcePathStyle = true;

  _client = new S3Client(cfg);
  return _client;
}

function normalizeKey(key) {
  return String(key || "")
    .replace(/^\/+/, "")
    .replace(/\\/g, "/")
    .trim();
}

function guessContentType(filePath) {
  const ct = mime.lookup(filePath);
  return ct || "application/octet-stream";
}

function defaultCacheControlForKey(key) {
  const k = String(key || "").toLowerCase();

  // HLS playlists often benefit from shorter caching if you update them,
  // but for VOD you can still cache long. This is a sensible default:
  if (k.endsWith(".m3u8")) return "public, max-age=300";
  if (k.endsWith(".ts")) return "public, max-age=31536000, immutable";

  // Most media/static assets:
  return "public, max-age=31536000, immutable";
}

/**
 * Convert DB value like "uploads/1766.mp4" -> object key "1766.mp4"
 * Convert "/uploads/chat/x.mov" -> "chat/x.mov"
 * If already a bare key like "chat/x.mov" or "1766.mp4", keep as-is.
 */
function keyFromDbUrl(dbUrl) {
  const s = String(dbUrl || "").trim();
  if (!s) return "";
  const noLead = s.replace(/^\/+/, "");
  if (noLead.startsWith("uploads/")) return noLead.slice("uploads/".length);
  if (noLead.startsWith("uploads%2F")) return decodeURIComponent(noLead).slice("uploads/".length);
  if (noLead.startsWith("uploads\\"))
    return noLead.replace(/^uploads\\+/, "").replace(/\\/g, "/");

  // If someone stored "/uploads/..." exactly:
  if (noLead.startsWith("uploads/")) return noLead.slice("uploads/".length);

  return noLead;
}

async function putFile({ key, filePath, contentType, cacheControl }) {
  if (!objectStorageEnabled()) return { ok: false, skipped: true };

  const { PutObjectCommand } = require("@aws-sdk/client-s3");

  const Bucket = String(process.env.S3_BUCKET || "").trim();
  const Key = normalizeKey(key);
  if (!Key) throw new Error("putFile missing key");

  const Body = fs.createReadStream(filePath);

  const ContentType = contentType || guessContentType(filePath);
  const CacheControl = cacheControl || defaultCacheControlForKey(Key);

  const client = getS3Client();

  await client.send(
    new PutObjectCommand({
      Bucket,
      Key,
      Body,
      ContentType,
      CacheControl,
    })
  );

  return { ok: true, key: Key, contentType: ContentType, cacheControl: CacheControl };
}

async function head(key) {
  if (!objectStorageEnabled()) return { ok: false, skipped: true };

  const { HeadObjectCommand } = require("@aws-sdk/client-s3");

  const Bucket = String(process.env.S3_BUCKET || "").trim();
  const Key = normalizeKey(key);
  const client = getS3Client();

  try {
    const out = await client.send(new HeadObjectCommand({ Bucket, Key }));
    return { ok: true, key: Key, head: out };
  } catch (e) {
    return { ok: false, key: Key, error: e?.name || e?.message || String(e) };
  }
}

async function mirrorLocalFile({ key, filePath, contentType, cacheControl, unlinkOnSuccess = false }) {
  if (!objectStorageEnabled()) return { ok: false, skipped: true };

  const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
  if (!stat || !stat.isFile()) return { ok: false, error: "file_missing", filePath };

  const res = await putFile({ key, filePath, contentType, cacheControl });

  if (res.ok && unlinkOnSuccess) {
    try {
      fs.unlinkSync(filePath);
      res.deletedLocal = true;
    } catch (e) {
      res.deletedLocal = false;
      res.deleteError = e?.message;
    }
  }

  return res;
}

module.exports = {
  objectStorageEnabled,
  storageDriver,
  normalizeKey,
  guessContentType,
  defaultCacheControlForKey,
  keyFromDbUrl,
  putFile,
  head,
  mirrorLocalFile,
};
