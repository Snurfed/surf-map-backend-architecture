-- Nightly maintenance: light bloat cleanup + stats refresh
-- Run with: psql "$DATABASE_URL" -f scripts/db/vacuum_analyze.sql

-- Keep it safe for live systems (no FULL)
SET maintenance_work_mem = '256MB';
SET statement_timeout = '15min';

VACUUM (ANALYZE, VERBOSE) public.users;
VACUUM (ANALYZE, VERBOSE) public.videos;
VACUUM (ANALYZE, VERBOSE) public.video_comments;
VACUUM (ANALYZE, VERBOSE) public.video_likes;
VACUUM (ANALYZE, VERBOSE) public.saved_media;
VACUUM (ANALYZE, VERBOSE) public.messages;
VACUUM (ANALYZE, VERBOSE) public.notifications;
VACUUM (ANALYZE, VERBOSE) public.follow_requests;
VACUUM (ANALYZE, VERBOSE) public.follows;

-- Global stats refresh as a safety net
ANALYZE VERBOSE;

-- Optional: touch hot indexes to keep plans fresh
-- REINDEX (VERBOSE) TABLE CONCURRENTLY public.videos;  -- uncomment if you detect heavy bloat
