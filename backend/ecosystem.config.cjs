module.exports = {
  apps: [
    {
      name: "snurfed-backend",
      script: "server.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      watch: false,
      env: {
        NODE_ENV: "production",
        PORT: process.env.PORT || 3001,
        DATABASE_URL: process.env.DATABASE_URL || "postgres://localhost:5432/surf_app_db",
        SENTRY_DSN: process.env.SENTRY_DSN || "",
        CORS_ORIGIN: process.env.CORS_ORIGIN || "http://localhost:3006",
      }
    }
  ]
};
