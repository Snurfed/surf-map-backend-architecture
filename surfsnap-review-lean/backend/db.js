// backend/db.js
const { Pool } = require("pg");

const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        // enable this if your hosted Postgres requires SSL:
        ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false,
      }
    : {
        user: process.env.DB_USER || "postgres",
        host: process.env.DB_HOST || "localhost",
        database: process.env.DB_NAME || "surf_app_db",
        password: process.env.DB_PASSWORD || "yourpassword",
        port: Number(process.env.DB_PORT) || 5432,
      }
);

module.exports = pool;
