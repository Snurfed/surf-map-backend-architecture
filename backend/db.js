"use strict";

const { Pool } = require("pg");

/** Force IPv4 only for local dev to avoid ::1 */
function ipv4Host(h) {
  if (!h) return "127.0.0.1";
  const t = String(h).trim();
  return (t === "localhost" || t === "::1") ? "127.0.0.1" : t;
}

function buildConfig() {
  const isProd = process.env.NODE_ENV === "production";
  const cn = process.env.DATABASE_URL;

  // In production (Render), DATABASE_URL must be set. Do not fall back to localhost.
  if (isProd && !cn) {
    throw new Error(
      "[db] DATABASE_URL is not set in production. Add it in Render → Environment."
    );
  }

  if (cn) {
    // Prefer the single URL everywhere (Render, staging, even local if you want)
    let connectionString = cn;
    let sslRequired = false;

    try {
      const u = new URL(cn);

      // In local dev only, avoid ::1 surprises by forcing 127.0.0.1
      if (!isProd && (u.hostname === "localhost" || u.hostname === "::1")) {
        u.hostname = "127.0.0.1";
        connectionString = u.toString();
      }

      const sslMode = u.searchParams.get("sslmode");
      // Render Postgres requires TLS. Enforce it.
      sslRequired =
        process.env.PGSSL === "true" ||
        sslMode === "require" ||
        isProd; // default to SSL in prod if not explicitly disabled
    } catch {
      // If URL parsing fails, still enforce SSL in prod.
      sslRequired = isProd || process.env.PGSSL === "true";
    }

    // Log the configuration to verify SSL settings
    console.log(`[db] Using Postgres at ${connectionString} | SSL=${sslRequired}`);

    return {
      connectionString,
      ssl: sslRequired ? { rejectUnauthorized: false } : false,
      idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000),
      connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS || 10_000),
    };
  }

  // ---- Discrete fields path (primarily for local dev without DATABASE_URL) ----
  return {
    host: ipv4Host(process.env.DB_HOST || process.env.PGHOST || "127.0.0.1"),
    port: Number(process.env.DB_PORT || process.env.PGPORT || 5432),
    user: process.env.DB_USER || process.env.PGUSER || "postgres",
    password: process.env.DB_PASSWORD || process.env.PGPASSWORD || "postgres",
    database: process.env.DB_NAME || process.env.PGDATABASE || "surf_app_db",
    ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false, // SSL setting for local dev
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000),
    connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS || 10_000),
  };
}

const cfg = buildConfig();
const pool = new Pool(cfg);

// Helpful diagnostics (non-fatal idle client errors)
pool.on("error", (err) => {
  console.error("🚨 [pg] pool idle client error:", err?.message || err);
});

// Small startup log with sanitized target (no creds)
try {
  const shown =
    cfg.connectionString
      ? (() => {
          const u = new URL(cfg.connectionString);
          u.username = u.username ? "***" : "";
          u.password = u.password ? "***" : "";
          return `${u.protocol}//${u.hostname}:${u.port || 5432}${u.pathname}`;
        })()
      : `${cfg.host}:${cfg.port}/${cfg.database}`;
  console.log(`[db] Using Postgres at ${shown} | SSL=${!!cfg.ssl}`);
} catch {
  // ignore
}

// Export compat
module.exports = pool;
module.exports.pool = pool;
