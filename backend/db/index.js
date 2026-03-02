// backend/db/index.js
"use strict";

const { Pool } = require("pg");

// Only load .env for local/dev runs.
if ((process.env.NODE_ENV || "").toLowerCase() !== "production") {
  // Do not override existing env from the host
  require("dotenv").config({ override: false });
}

const {
  NODE_ENV,
  DATABASE_URL,
  PGHOST,
  PGPORT,
  PGUSER,
  PGPASSWORD,
  PGDATABASE,
  PGSSL,
} = process.env;

const isProd = (NODE_ENV || "").toLowerCase() === "production";

// In production we require DATABASE_URL. This prevents accidental localhost fallbacks on Render.
if (isProd && !DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is missing in production. Set it to your Render Postgres connection string."
  );
}

const baseConfig = DATABASE_URL
  ? {
      connectionString: DATABASE_URL,
      // Use TLS in prod. Render URLs usually include sslmode=require, but keep this for node-postgres:
      ssl: isProd ? { rejectUnauthorized: false } : false,
    }
  : {
      // Dev/local discrete vars
      host: PGHOST || "127.0.0.1",
      port: PGPORT ? Number(PGPORT) : 5432,
      user: PGUSER || "postgres",
      password: PGPASSWORD || "",
      database: PGDATABASE || "postgres",
      ssl: (PGSSL || "").toLowerCase() === "true" ? { rejectUnauthorized: false } : false,
    };

// Pool tuning
const pool = new Pool({
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000),
  connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS || 10_000),
  ...baseConfig,
});

pool.on("connect", () => {
  if (!isProd) console.log("🗄️  PG connection established");
});
pool.on("error", (err) => {
  console.error("❌ PG pool error:", err.message);
});

const query = (text, params) => pool.query(text, params);

module.exports = { pool, query, default: pool };
