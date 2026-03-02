// backend/services/reportDigest.js
"use strict";

/**
 * Daily moderation digest for Apple UGC compliance / ops visibility.
 *
 * Reads new rows from public.content_reports and emails an admin digest.
 * Uses a small state table (public.report_digest_state) to avoid duplicates,
 * and an advisory lock to prevent concurrent sends when multiple instances run.
 */

const pool = require("../db");
const { sendMail } = require("./mailer");

const DEFAULT_TO = "jason@snurfed.com";

function envBool(name, def = false) {
  const v = process.env[name];
  if (v == null) return def;
  return String(v).toLowerCase() === "true" || String(v) === "1";
}

function fmtTs(ts) {
  try {
    return new Date(ts).toISOString();
  } catch {
    return String(ts);
  }
}

async function ensureReportsTable() {
  const r = await pool.query(
    "SELECT to_regclass('public.content_reports') AS t"
  );
  const exists = !!r.rows?.[0]?.t;
  if (exists) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.content_reports (
      id BIGSERIAL PRIMARY KEY,
      reporter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT,
      context JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS content_reports_target_idx
      ON public.content_reports (target_type, target_id);
    CREATE INDEX IF NOT EXISTS content_reports_reporter_idx
      ON public.content_reports (reporter_user_id);
  `);
}

async function ensureStateTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.report_digest_state (
      id SMALLINT PRIMARY KEY,
      last_sent_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch'
    );
    INSERT INTO public.report_digest_state (id, last_sent_at)
    VALUES (1, 'epoch')
    ON CONFLICT (id) DO NOTHING;
  `);
}

async function tryAdvisoryLock(client, key) {
  // pg_try_advisory_lock(hashtext(...)) is stable across processes
  const { rows } = await client.query(
    "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
    [key]
  );
  return !!rows?.[0]?.locked;
}

async function releaseAdvisoryLock(client, key) {
  try {
    await client.query("SELECT pg_advisory_unlock(hashtext($1))", [key]);
  } catch {
    // ignore
  }
}

function buildEmail({ reports, windowStart, windowEnd }) {
  const count = reports.length;
  const subject = `Snurfed: Daily report digest (${count} new) — ${
    fmtTs(windowEnd).slice(0, 10)
  }`;

  const lines = [];
  lines.push(`Daily report digest`);
  lines.push(`Window: ${fmtTs(windowStart)} → ${fmtTs(windowEnd)}`);
  lines.push(`New reports: ${count}`);
  lines.push("");

  for (const r of reports) {
    lines.push(
      `#${r.id}  ${fmtTs(r.created_at)}  target=${r.target_type}:${r.target_id}`
    );
    lines.push(`  reporter_user_id: ${r.reporter_user_id}`);
    lines.push(`  reason: ${r.reason || ""}`);
    if (r.details) lines.push(`  details: ${String(r.details).slice(0, 2000)}`);
    lines.push("");
  }

  const text = lines.join("\n");

  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;");

  const htmlItems = reports
    .map(
      (r) => `
      <li style="margin: 10px 0;">
        <div><b>#${esc(r.id)}</b> — ${esc(fmtTs(r.created_at))}</div>
        <div>Target: <code>${esc(r.target_type)}:${esc(r.target_id)}</code></div>
        <div>Reporter user_id: <code>${esc(r.reporter_user_id)}</code></div>
        <div>Reason: ${esc(r.reason)}</div>
        ${r.details ? `<div>Details: <pre style="white-space: pre-wrap;">${esc(r.details)}</pre></div>` : ""}
      </li>`
    )
    .join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
      <h2 style="margin: 0 0 8px;">Snurfed — Daily report digest</h2>
      <div style="margin-bottom: 12px; color: #444;">
        Window: <code>${esc(fmtTs(windowStart))}</code> → <code>${esc(
    fmtTs(windowEnd)
  )}</code>
      </div>
      <div style="margin-bottom: 12px;">New reports: <b>${esc(count)}</b></div>
      <ol style="padding-left: 18px;">${htmlItems || "<li>No new reports.</li>"}</ol>
    </div>
  `;

  return { subject, text, html };
}

/**
 * Sends an email digest (if there are new reports) and advances the state cursor.
 *
 * Options:
 *   - dryRun: prints what it would send, does NOT advance state
 *   - forceSendEmpty: if true, sends even when 0 new reports
 */
async function sendReportDigest({ dryRun = false, forceSendEmpty = false } = {}) {
  const to = (process.env.REPORT_DIGEST_TO || DEFAULT_TO).trim();
  const from = process.env.REPORT_DIGEST_FROM || undefined;
  const lockKey = process.env.REPORT_DIGEST_LOCK_KEY || "snurfed_report_digest";

  // Use a dedicated client so we can hold a transaction + advisory lock cleanly.
  const client = await pool.connect();
  try {
    await ensureReportsTable();
    await ensureStateTable();

    const locked = await tryAdvisoryLock(client, lockKey);
    if (!locked) {
      return { ok: true, skipped: true, reason: "lock_not_acquired" };
    }

    const windowEnd = new Date();

    await client.query("BEGIN");
    const state = await client.query(
      "SELECT last_sent_at FROM public.report_digest_state WHERE id=1 FOR UPDATE"
    );
    const lastSentAt = state.rows?.[0]?.last_sent_at || new Date(0);
    const windowStart = new Date(lastSentAt);

    const q = await client.query(
      `
        SELECT id, reporter_user_id, target_type, target_id, reason, details, created_at
        FROM public.content_reports
        WHERE created_at > $1 AND created_at <= $2
        ORDER BY created_at ASC
      `,
      [windowStart, windowEnd]
    );

    const reports = q.rows || [];

    const shouldSend = forceSendEmpty || reports.length > 0;
    const { subject, text, html } = buildEmail({
      reports,
      windowStart,
      windowEnd,
    });

    if (dryRun) {
      await client.query("ROLLBACK");
      return {
        ok: true,
        dryRun: true,
        to,
        subject,
        preview: text.slice(0, 1200),
        count: reports.length,
        windowStart,
        windowEnd,
      };
    }

    if (shouldSend) {
      await sendMail({ to, from, subject, text, html });
    }

    // Advance cursor to windowEnd regardless of whether we sent (avoids re-scans).
    await client.query(
      "UPDATE public.report_digest_state SET last_sent_at=$1 WHERE id=1",
      [windowEnd]
    );

    await client.query("COMMIT");

    return {
      ok: true,
      sent: shouldSend,
      count: reports.length,
      windowStart,
      windowEnd,
    };
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw e;
  } finally {
    await releaseAdvisoryLock(client, process.env.REPORT_DIGEST_LOCK_KEY || "snurfed_report_digest");
    client.release();
  }
}

module.exports = {
  sendReportDigest,
  buildEmail,
  ensureReportsTable,
  ensureStateTable,
};