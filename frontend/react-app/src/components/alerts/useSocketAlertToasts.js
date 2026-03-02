// src/components/alerts/useSocketAlertToasts.js
import { useEffect, useRef } from "react";
import { showToast } from "./toastBus";

const hasWindow = typeof window !== "undefined";

/* ------------------------------ tiny helpers ----------------------------- */
const sanitize = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .replace(/[^\S\r\n]+/g, " ")
    .trim();

const parseMaybeJson = (v) => {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return {};
  }
};

function readCookieToken() {
  try {
    const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

function getTokenStable() {
  try {
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("authToken") ||
      localStorage.getItem("jwt") ||
      sessionStorage.getItem("token") ||
      sessionStorage.getItem("authToken") ||
      sessionStorage.getItem("jwt") ||
      readCookieToken() ||
      ""
    );
  } catch {
    return "";
  }
}

/** Default ON when ui_settings missing/broken. */
function getNotificationsEnabled() {
  try {
    const raw = localStorage.getItem("ui_settings");
    if (!raw) return true;
    const j = JSON.parse(raw || "{}");
    if (typeof j?.notifications?.enabled === "boolean")
      return j.notifications.enabled;
    return true;
  } catch {
    return true;
  }
}

/* -------------------------- route base resolution ------------------------- */
/**
 * IMPORTANT (matches your App.jsx):
 * - window.APP_CHAT_ROUTE_BASE = "/chat"
 * - routes: /chat/:userId and /chat/user/:userId both exist
 *   We'll use "/chat" as base and append "/:userId".
 *
 * - window.APP_PROFILE_ROUTE_BASE = "/profile"
 * - routes: /profile/:userId
 */
function getChatBase() {
  if (!hasWindow) return "/chat";
  const w = window.APP_CHAT_ROUTE_BASE;
  return (
    String(w || process.env.REACT_APP_CHAT_ROUTE_BASE || "/chat").replace(
      /\/+$/,
      ""
    ) || "/chat"
  );
}

function getProfileBase() {
  if (!hasWindow) return "/profile";
  const w = window.APP_PROFILE_ROUTE_BASE;
  return (
    String(w || process.env.REACT_APP_PROFILE_ROUTE_BASE || "/profile").replace(
      /\/+$/,
      ""
    ) || "/profile"
  );
}

function joinRoute(base, id) {
  const b = String(base || "").replace(/\/+$/, "");
  const suffix = id != null ? `/${encodeURIComponent(String(id))}` : "";
  return `${b}${suffix}` || "/";
}

/* ------------------------------- de-dupe --------------------------------- */
const RECENT_TTL = 3500;

/* ------------------------------- main hook -------------------------------- */
export default function useSocketAlertToasts({ apiBase = "" } = {}) {
  const aliveRef = useRef(true);
  const recentRef = useRef(new Map()); // key -> ts
  const cleanupRef = useRef(null); // current socket unbinder
  const waitTimerRef = useRef(null); // socket wait interval id
  const lastCountRef = useRef(null); // unread count tracking
  const enabledRef = useRef(true);
  const apiBaseRef = useRef(String(apiBase || ""));

  // keep apiBase fresh (without re-binding sockets on every render)
  useEffect(() => {
    apiBaseRef.current = String(apiBase || "");
  }, [apiBase]);

  // compact dedupe by type|title|body|href
  const dedupe = (t) => {
    const k = `${t?.type ?? ""}|${t?.title ?? ""}|${t?.body ?? ""}|${
      t?.href ?? ""
    }`;
    const now = Date.now();

    for (const [key, ts] of recentRef.current) {
      if (now - ts > RECENT_TTL) recentRef.current.delete(key);
    }
    if (recentRef.current.has(k)) return true;
    recentRef.current.set(k, now);
    return false;
  };

  // lifecycle guard
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;

      try {
        cleanupRef.current?.();
      } catch {}
      cleanupRef.current = null;

      if (waitTimerRef.current) {
        clearInterval(waitTimerRef.current);
        waitTimerRef.current = null;
      }
    };
  }, []);

  // track notifications enabled, and respond to changes
  useEffect(() => {
    if (!hasWindow) return;

    const update = () => {
      enabledRef.current = !!getNotificationsEnabled();

      // If user turns off notifications, clear state + unbind immediately
      if (!enabledRef.current) {
        lastCountRef.current = null;
        recentRef.current.clear();
        try {
          cleanupRef.current?.();
        } catch {}
        cleanupRef.current = null;
      } else {
        // If user turns on notifications, bind if socket exists
        tryBind();
      }
    };

    update();

    const onStorage = (e) => {
      if (e.key === "ui_settings") update();
    };
    const onFocus = () => update();
    const onVis = () => {
      if (document.visibilityState === "visible") update();
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Core: bind to window.socket (created in App.jsx)
  useEffect(() => {
    if (!hasWindow) return;

    // Attempt immediate bind + wait for socket to appear
    tryBind();

    if (!window.socket) {
      let tries = 0;
      waitTimerRef.current = setInterval(() => {
        if (!aliveRef.current) {
          clearInterval(waitTimerRef.current);
          waitTimerRef.current = null;
          return;
        }

        if (window.socket) {
          clearInterval(waitTimerRef.current);
          waitTimerRef.current = null;
          tryBind();
        } else if (++tries > 24) {
          // ~12s (24 * 500ms)
          clearInterval(waitTimerRef.current);
          waitTimerRef.current = null;
        }
      }, 500);
    }

    // Re-bind on connect (covers auth refresh / reconnect)
    const onReconnect = () => tryBind();
    window.socket?.on?.("connect", onReconnect);

    return () => {
      window.socket?.off?.("connect", onReconnect);

      try {
        cleanupRef.current?.();
      } catch {}
      cleanupRef.current = null;

      if (waitTimerRef.current) {
        clearInterval(waitTimerRef.current);
        waitTimerRef.current = null;
      }
    };
    // Re-run only when apiBase changes meaningfully
  }, [apiBase]);

  function tryBind() {
    if (!hasWindow) return;
    if (!enabledRef.current) return;

    const s = window.socket;
    if (!s) return;

    // Clear old bindings first
    try {
      cleanupRef.current?.();
    } catch {}
    cleanupRef.current = null;

    cleanupRef.current = bindToSocket(s);
  }

  function bindToSocket(s) {
    if (!s) return () => {};

    const chatBase = getChatBase();
    const profileBase = getProfileBase();

    // ---------- toast helpers ----------
    const toastMessage = (m = {}) => {
      if (!enabledRef.current) return;

      const preview = sanitize(
        m.message_text || m.text || m.preview || "[Media]"
      );
      const senderId =
        m.sender_id ??
        m.from_user_id ??
        m.fromUserId ??
        m.user_id ??
        m.senderUserId;

      const href = senderId ? joinRoute(chatBase, senderId) : chatBase;

      const t = {
        type: "message",
        title: "New message",
        body: preview.slice(0, 140),
        href,
        color: "#10b981",
      };

      if (!dedupe(t)) showToast(t);
    };

    const toastFollow = (payload = {}) => {
      if (!enabledRef.current) return;

      const fromUserId =
        payload.fromUserId ??
        payload.requester_id ??
        payload.sender_id ??
        payload.user_id ??
        payload.from_user_id;

      const href = fromUserId ? joinRoute(profileBase, fromUserId) : profileBase;

      const t = {
        type: "follow",
        title: payload.title || "Follow request",
        body: payload.body || "Someone requested to follow you.",
        href,
      };

      if (!dedupe(t)) showToast(t);
    };

    const toastGenericAlert = (n = {}) => {
      if (!enabledRef.current) return;

      const data = parseMaybeJson(n.data);
      const type = String(n.type || data.type || "system").toLowerCase();

      let href = null;
      const fromUserId =
        data.fromUserId ??
        data.sender_id ??
        data.requester_id ??
        data.from_user_id ??
        n.sender_user_id ??
        null;

      // 1) If backend gave us an explicit href, use it first
      if (data && typeof data.href === "string") {
        href = data.href;
      }
      // 2) Otherwise route by type
      else if (type.includes("message") || type.includes("chat")) {
        href = fromUserId ? joinRoute(chatBase, fromUserId) : chatBase;
      } else if (type.includes("follow") || data.kind === "follow_request") {
        href = fromUserId ? joinRoute(profileBase, fromUserId) : profileBase;
      }

      const t = {
        type,
        title: n.title || data.title || "Notification",
        body: sanitize(n.body || data.body || ""),
        href,
      };

      if (!dedupe(t)) showToast(t);
    };

    // When counts increase, fetch latest alert and toast it
    const onCounts = async (counts) => {
      if (!enabledRef.current) return;

      const prev = lastCountRef.current;
      const nextTotal = Number(
        counts?.total ?? counts?.count ?? counts?.unread ?? 0
      );
      lastCountRef.current = nextTotal;

      // Only toast when it increases
      if (prev == null || nextTotal <= prev) return;

      const token = getTokenStable();
      const base = String(apiBaseRef.current || "").replace(/\/+$/, "");
      if (!base) return;

      try {
        const r = await fetch(`${base}/api/alerts`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: "include",
        });

        const arr = await r.json().catch(() => null);
        const latest = Array.isArray(arr) ? arr[0] : null;
        if (!latest || !aliveRef.current) return;

        toastGenericAlert(latest);
      } catch {
        /* ignore */
      }
    };

    // Messages
    s.on?.("message:new", toastMessage);
    s.on?.("newMessage", toastMessage); // legacy
    s.on?.("chat:new", toastMessage);

   // Alerts / notifications
s.on?.("alert:new", toastGenericAlert);
s.on?.("alerts:new", toastGenericAlert);
s.on?.("alerts:update", toastGenericAlert);
s.on?.("alerts:summary", toastGenericAlert);

// ✅ NEW: some backends emit notification:new (your bell already listens to this)
s.on?.("notification:new", toastGenericAlert);
s.on?.("notifications:new", toastGenericAlert);


    // Counts
    s.on?.("alerts:counts", onCounts);
    s.on?.("alerts:unread", onCounts);

    // Follow events
    s.on?.("follow:request", toastFollow);
    s.on?.("follow:accepted", toastFollow);
    s.on?.("follow:denied", toastFollow);

    // On connect, reset lastCount so the first counts update doesn't get suppressed
    const onConnect = () => {
      lastCountRef.current = null;
    };
    s.on?.("connect", onConnect);

    // return unbinder
    return () => {
      try {
        s.off?.("message:new", toastMessage);
        s.off?.("newMessage", toastMessage);
        s.off?.("chat:new", toastMessage);

        s.off?.("alert:new", toastGenericAlert);
        s.off?.("alerts:new", toastGenericAlert);
        s.off?.("alerts:update", toastGenericAlert);
        s.off?.("alerts:summary", toastGenericAlert);
        
        // ✅ NEW cleanup for notification:* events
        s.off?.("notification:new", toastGenericAlert);
        s.off?.("notifications:new", toastGenericAlert);
        

        s.off?.("alerts:counts", onCounts);
        s.off?.("alerts:unread", onCounts);

        s.off?.("follow:request", toastFollow);
        s.off?.("follow:accepted", toastFollow);
        s.off?.("follow:denied", toastFollow);

        s.off?.("connect", onConnect);
      } catch {
        /* noop */
      }
    };
  }
}
