// src/hooks/useUnreadCounts.js
import { useEffect, useMemo, useRef, useState, useCallback } from "react";

const DEFAULT_API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  ""; // same-origin by default

// Normalize any server payload into a single shape we can use everywhere.
function mapCountsPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { total: 0, byType: {} };
  }
  // Accept shapes:
  // - { total }
  // - { total, byType: {...} }
  // - { count } (some sockets send this)
  const total = Number(
    payload.total ?? payload.count ?? payload.all ?? 0
  );

  const byType = payload.byType || {};
  return { total, byType };
}

export default function useUnreadCounts({
  socket,
  authToken,
  apiBase = DEFAULT_API_BASE,
  pollMs = 60000, // pass 0 to disable polling
} = {}) {
  const [total, setTotal] = useState(0);
  const [byType, setByType] = useState({});
  const [error, setError] = useState("");
  const abortRef = useRef(null);
  const timerRef = useRef(null);

  const apply = useCallback((payload) => {
    const { total: t, byType: bt } = mapCountsPayload(payload);
    setTotal(t);
    setByType(bt);
  }, []);

  const fetchCounts = useCallback(async () => {
    if (!authToken) return;

    // cancel any in-flight request
    abortRef.current?.abort?.();
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      setError("");
      const res = await fetch(
        `${apiBase.replace(/\/+$/, "")}/api/alerts/unread-count`,
        { headers: { Authorization: `Bearer ${authToken}` }, signal: ac.signal }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      apply(json);
    } catch (e) {
      if (e?.name !== "AbortError") setError(e?.message || "Failed to load counts");
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
    }
  }, [apiBase, authToken, apply]);

  // Bootstrap + polling + visibility refresh
  useEffect(() => {
    fetchCounts();

    if (pollMs > 0) {
      timerRef.current = setInterval(fetchCounts, pollMs);
    }
    const onVis = () => {
      if (document.visibilityState === "visible") fetchCounts();
    };
    window.addEventListener("visibilitychange", onVis);

    return () => {
      abortRef.current?.abort?.();
      if (timerRef.current) clearInterval(timerRef.current);
      window.removeEventListener("visibilitychange", onVis);
    };
  }, [fetchCounts, pollMs, authToken]);

  // Realtime socket updates
  useEffect(() => {
    if (!socket) return;

    // Full summaries/counters
    const onCounts = (c) => apply(c);

    // Minimal unread badge payload: { count }
    const onUnread = (p = {}) => {
      // Don’t drop byType if we don’t have it; just set total.
      if (typeof p.count === "number") setTotal(p.count);
    };

    // New content → re-fetch
    const onPing = () => fetchCounts();

    socket.on?.("alerts:counts", onCounts);
    socket.on?.("alerts:summary", onCounts);
    socket.on?.("alerts:update", onCounts);
    socket.on?.("alerts:unread", onUnread);
    socket.on?.("notification:new", onPing);
    socket.on?.("message:new", onPing);

    return () => {
      socket.off?.("alerts:counts", onCounts);
      socket.off?.("alerts:summary", onCounts);
      socket.off?.("alerts:update", onCounts);
      socket.off?.("alerts:unread", onUnread);
      socket.off?.("notification:new", onPing);
      socket.off?.("message:new", onPing);
    };
  }, [socket, fetchCounts, apply]);

  // If you still need the legacy shape:
  const legacyShape = useMemo(
    () => ({
      all: total,
      message: Number(byType.message || 0),
      wave_alert: Number(byType.wave || 0),
      system: Number(byType.system || 0),
    }),
    [total, byType]
  );

  return {
    // preferred
    total,
    byType,
    error,

    // legacy compatibility (optional)
    legacy: legacyShape,

    // manual refresh
    refresh: fetchCounts,
  };
}
