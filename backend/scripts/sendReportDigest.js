#!/usr/bin/env node
"use strict";

// backend/scripts/sendReportDigest.js
// Run manually or via scheduler (Render Cron Job, node-cron, etc.)

const { sendReportDigest } = require("../services/reportDigest");

function hasArg(name) {
  return process.argv.includes(name);
}

async function main() {
  const dryRun = hasArg("--dry-run") || hasArg("--dryrun") || process.env.DRY_RUN === "1";
  const forceSendEmpty = hasArg("--send-empty") || hasArg("--force-empty") || process.env.REPORT_DIGEST_SEND_EMPTY === "1";

  const res = await sendReportDigest({ dryRun, forceSendEmpty });
  if (dryRun) {
    console.log("[report-digest] DRY RUN:", res);
  } else {
    console.log("[report-digest] DONE:", res);
  }
}

main().catch((e) => {
  console.error("[report-digest] FAILED:", e?.message || e);
  process.exit(1);
});