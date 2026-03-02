// src/hooks/useAlertCounts.js
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSocket } from "../lib/socket";

const HAS_WINDOW = typeof window !== "undefined";

const API_BASE = String(
  process.env.REACT_APP_API_BASE ||
    process.env.REACT_APP_API_URL ||
    ""
).replace(/\/+$/, "");

/* ------------------------- token helpers ------------------------- */
function getToken() {
  if (!HAS_WINDOW) return null;

  // Common keys across old/new builds
  const keys = [
    "token",
    "authToken",
    "jwt",
    "accessToken",
    "snurfed_token",
    "snurfedToken",
    "snurfed_jwt",
  ];

  for (const k of keys) {
    const v = localStorage.getItem(k) || sessionStorage.getItem(k);
    if (v && String(v).trim()) return String(v).trim();
  }

  // Sometimes auth is stored as JSON
  try {
    const raw = localStorage.getItem("auth") || localStorage.getItem("user");
    if (raw) {
      const j = JSON.parse(raw);
      const t = j?.token || j?.jwt || j?.accessToken;
      if (t) return String(t).trim();
    }
  } catch {
    // ignore
  }

  return null;
}

function authHeaders() {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

/* ------------------------- count normalization ------------------------- */
function toInt(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Normalize server shapes into:
 *   { total, byType, buckets: { messages, social, market } }
 *
 * Handles:
 *  - { total }
 *  - { total, byType }
 *  - { count }
 *  - { unread }
 */
function normalizeCounts(payload) {
  const total = toInt(payload?.total ?? payload?.count ?? payload?.unread ?? 0);
  const byType = (payload?.byType && typeof payload.byType === "object")
    ? payload.byType
    : {};

  // messages keys
  const messages =
    toInt(byType.message) +
    toInt(byType.messages) +
    toInt(byType.msg) +
    toInt(byType.dm) +
    toInt(byType.chat);

  // market keys
  const market =
    toInt(byType.market) +
    toInt(byType.offer) +
    toInt(byType.listing);

  // social keys (include legacy variants like follow_approved/new_follower)
  let social =
    toInt(byType.social) +
    toInt(byType.follow) +
    toInt(byType.comment) +
    toInt(byType.like) +
    toInt(byType.wave);

  // Fold any byType keys that look like follow variants
  for (const [k, v] of Object.entries(byType)) {
    const key = String(k || "").toLowerCase();
    if (!key) continue;

    // add follow-ish variants that aren't already in byType.follow
    if (
      key !== "follow" &&
      (key.startsWith("follow") || key.includes("follower"))
    ) {
      social += toInt(v);
    }

    // add comment-ish variants
    if (key !== "comment" && (key.startsWith("comment") || key.includes("reply"))) {
      social += toInt(v);
    }

    // add like-ish variants
    if (
      key !== "like" &&
      (key.startsWith("like") || key.includes("heart") || key.includes("reaction"))
    ) {
      social += toInt(v);
    }
  }

  // If server didn’t send useful buckets, derive social as leftover
  // (only when it looks like bucket math is missing)
  if (!Object.keys(byType).length && total) {
    const derivedSocial = Math.max(0, total - messages - market);
    social = derivedSocial;
  }

  return {
    total,
    byType,
    buckets: { messages, social, market },
  };
}

/* ------------------------- REST fetch ------------------------- */
async function fetchCounts() {
  const base = API_BASE || ""; // allow same-origin if empty

  // Try endpoints in a safe order for mixed deployments:
  //  1) unread-count (now can return byType)
  //  2) unread-counts (older frontend)
  //  3) counts (bucketed)
  const endpoints = [
    "/api/alerts/unread-count",
    "/api/alerts/unread-counts",
    "/api/alerts/counts",
  ];

  let lastErr = null;

  for (const ep of endpoints) {
    try {
      const r = await fetch(`${base}${ep}`, {
        method: "GET",
        headers: { ...authHeaders() },
        credentials: "include",
      });

      if (r.status === 401) return { total: 0, byType: {} };
      if (!r.ok) throw new Error(`HTTP ${r.status}`);

      const j = await r.json().catch(() => ({}));
      return j || {};
    } catch (e) {
      lastErr = e;
    }
  }

  throw lastErr || new Error("Failed to load counts");
}

/**
 * useAlertCounts
 * - REST bootstrap (unread-count / unread-counts / counts)
 * - Live updates via socket ("alerts:counts", "alerts:summary", "alerts:unread", "notification:new")
 * - Gentle polling fallback
 *
 * Options:
 *  - enabled: boolean
 *  - pollMs: number (0 disables)
 *  - socket: socket.io client instance (optional; if omitted uses getSocket()/window.socket)
 */
export function useAlertCounts({ enabled = true, pollMs = 45000, socket = null } = {}) {
  const [total, setTotal] = useState(0);
  const [byType, setByType] = useState({});
  const [buckets, setBuckets] = useState({ messages: 0, social: 0, market: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const aliveRef = useRef(true);
  const inflightRef = useRef(null);

  const apply = useCallback((payload) => {
    const norm = normalizeCounts(payload);
    setTotal(norm.total);
    setByType(norm.byType || {});
    setBuckets(norm.buckets);
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    inflightRef.current?.abort?.();
    const ac = new AbortController();
    inflightRef.current = ac;

    try {
      setError("");
      const data = await fetchCounts();
      if (!aliveRef.current) return;
      apply(data);
    } catch (e) {
      if (!aliveRef.current) return;
      setError(e?.message || "Failed to load alert counts");
    } finally {
      if (aliveRef.current) setLoading(false);
      if (inflightRef.current === ac) inflightRef.current = null;
    }
  }, [enabled, apply]);

  // Bootstrap + polling + visibility refresh
  useEffect(() => {
    aliveRef.current = true;
    if (!enabled) {
      setTotal(0);
      setByType({});
      setBuckets({ messages: 0, social: 0, market: 0 });
      setLoading(false);
      return () => {
        aliveRef.current = false;
      };
    }

    refresh();

    let tId = null;
    if (pollMs > 0) tId = setInterval(refresh, pollMs);

    const onVis = () => {
      if (document.visibilityState === "visible") refresh();
    };
    if (HAS_WINDOW) window.addEventListener("visibilitychange", onVis);

    return () => {
      aliveRef.current = false;
      inflightRef.current?.abort?.();
      if (tId) clearInterval(tId);
      if (HAS_WINDOW) window.removeEventListener("visibilitychange", onVis);
    };
  }, [enabled, pollMs, refresh]);

  // Socket listeners
  useEffect(() => {
    if (!enabled || !HAS_WINDOW) return;

    const s = socket || getSocket?.() || window.socket;
    if (!s) return;

    const onCounts = (p) => apply(p || {});
    const onUnread = (p) => {
      // server sometimes sends {count} only
      const n = toInt(p?.count ?? p?.total ?? p?.unread ?? 0);
      apply({ total: n, byType: {} });
    };

    const onPing = () => refresh(); // when server doesn’t send payload

    s.on?.("alerts:counts", onCounts);
    s.on?.("alerts:summary", onCounts);
    s.on?.("alerts:update", onCounts);
    s.on?.("alerts:unread", onUnread);

    // Some services only emit a “new notification happened” signal
    s.on?.("notification:new", onPing);
    s.on?.("alert:new", onPing);
    s.on?.("alerts:new", onPing);

    return () => {
      s.off?.("alerts:counts", onCounts);
      s.off?.("alerts:summary", onCounts);
      s.off?.("alerts:update", onCounts);
      s.off?.("alerts:unread", onUnread);
      s.off?.("notification:new", onPing);
      s.off?.("alert:new", onPing);
      s.off?.("alerts:new", onPing);
    };
  }, [enabled, socket, apply, refresh]);

  return useMemo(
    () => ({
      total,
      byType,
      buckets,
      loading,
      error,
      refresh,
    }),
    [total, byType, buckets, loading, error, refresh]
  );
}

// Default export (helps older imports)
export default useAlertCounts;
