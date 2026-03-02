// src/hooks/useAlertsFeed.js
import { useEffect, useRef, useState, useCallback } from "react";

const HAS_WINDOW = typeof window !== "undefined";

const DEFAULT_API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  ""; // same-origin default

export default function useAlertsFeed({
  token,
  socket,
  apiBase = DEFAULT_API_BASE,
} = {}) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const aliveRef = useRef(true);
  const inflightRef = useRef(null);

  const authHdr = useCallback(() => {
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
  }, [token]);

  const parseAlertsPayload = (raw) => {
    // backend returns an array; fallback to .alerts/.items for future-proofing
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.alerts)) return raw.alerts;
    if (raw && Array.isArray(raw.items)) return raw.items;
    return [];
  };

  const load = useCallback(async () => {
    // cancel any in-flight request
    inflightRef.current?.abort?.();
    const ac = new AbortController();
    inflightRef.current = ac;

    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        `${apiBase.replace(/\/+$/, "")}/api/alerts`,
        { headers: authHdr(), signal: ac.signal }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      if (!aliveRef.current) return;
      setAlerts(parseAlertsPayload(raw));
    } catch (e) {
      if (e?.name !== "AbortError") {
        setError(e?.message || "Failed to load alerts");
        if (aliveRef.current) setAlerts([]);
      }
    } finally {
      if (aliveRef.current) setLoading(false);
      if (inflightRef.current === ac) inflightRef.current = null;
    }
  }, [apiBase, authHdr]);

  const markRead = useCallback(async (ids) => {
    if (!ids?.length) return 0;
    try {
      const res = await fetch(
        `${apiBase.replace(/\/+$/, "")}/api/alerts/read`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHdr() },
          body: JSON.stringify({ ids }),
        }
      );
      const { updated = 0 } = await res.json().catch(() => ({ updated: 0 }));
      if (updated > 0) {
        setAlerts((prev) =>
          prev.map((a) => (ids.includes(a.id) ? { ...a, is_read: true } : a))
        );
      }
      return updated;
    } catch {
      return 0;
    }
  }, [apiBase, authHdr]);

  // mount/unmount & token reactions
  useEffect(() => {
    aliveRef.current = true;
    load();
    return () => {
      aliveRef.current = false;
      inflightRef.current?.abort?.();
    };
  }, [load, token]); // reload when token changes

  // realtime updates
  useEffect(() => {
    if (!HAS_WINDOW || !socket) return;

    // Any server signal that implies "alerts changed" → reload
    const refresh = () => load();

    // Specific events:
    // - alerts:counts / alerts:summary → counts changed (safe to reload)
    // - alerts:update                → some systems send full/partial payloads; reload
    // - alerts:unread                → unread badge changed; reload to stay in sync
    // - alert:new / alerts:new       → single new notification; optimistic append
    // - notification:new             → alias sometimes used by services
    socket.on("alerts:counts", refresh);
    socket.on("alerts:summary", refresh);
    socket.on("alerts:update", refresh);
    socket.on("alerts:unread", refresh);
    socket.on("notification:new", refresh);

    const onNew = (n) => {
      // If server sends the full notification row, prepend optimistically.
      // If it’s only a ping, refresh will catch it anyway.
      if (n && (n.id || n.title || n.body)) {
        setAlerts((prev) => [n, ...prev]);
      } else {
        refresh();
      }
    };

    socket.on("alert:new", onNew);
    socket.on("alerts:new", onNew);

    return () => {
      socket.off?.("alerts:counts", refresh);
      socket.off?.("alerts:summary", refresh);
      socket.off?.("alerts:update", refresh);
      socket.off?.("alerts:unread", refresh);
      socket.off?.("notification:new", refresh);
      socket.off?.("alert:new", onNew);
      socket.off?.("alerts:new", onNew);
    };
  }, [socket, load]);

  return { alerts, loading, error, load, markRead, setAlerts };
}
