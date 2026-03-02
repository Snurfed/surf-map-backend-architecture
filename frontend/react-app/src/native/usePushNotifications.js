// src/native/usePushNotifications.js
import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";

// IMPORTANT: this plugin only exists on native builds
let PushNotifications;
try {
  // eslint-disable-next-line global-require
  PushNotifications = require("@capacitor/push-notifications").PushNotifications;
} catch {
  PushNotifications = null;
}

/* ---------------- token helpers (match App.jsx behavior) ---------------- */
function readCookieToken() {
  try {
    const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}
function getTokenStable() {
  return (
    localStorage.getItem("token") ||
    localStorage.getItem("authToken") ||
    localStorage.getItem("jwt") ||
    sessionStorage.getItem("token") ||
    sessionStorage.getItem("authToken") ||
    sessionStorage.getItem("jwt") ||
    readCookieToken()
  );
}

/* ---------------- small helpers ---------------- */
const isNative =
  typeof window !== "undefined" &&
  ((Capacitor?.isNativePlatform?.() ?? false) ||
    window.location.protocol === "capacitor:");

function safeObj(v) {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return {};
  }
}

function nowStamp() {
  try {
    return new Date().toISOString();
  } catch {
    return String(Date.now());
  }
}

/**
 * Debug logger:
 * - Logs to console
 * - Also stores the last ~250 log lines in localStorage as "pushDebugLog"
 * - Also exposes window.__PUSH_DEBUG_LOG__ for quick inspection
 */
function pushLog(...args) {
  const line = `[${nowStamp()}] ${args
    .map((a) => {
      if (a instanceof Error) return `${a.message}\n${a.stack || ""}`;
      if (typeof a === "string") return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ")}`;

  // eslint-disable-next-line no-console
  console.log(line);

  try {
    const key = "pushDebugLog";
    const prev = localStorage.getItem(key);
    const arr = prev ? JSON.parse(prev) : [];
    arr.push(line);
    const trimmed = arr.slice(-250);
    localStorage.setItem(key, JSON.stringify(trimmed));
    window.__PUSH_DEBUG_LOG__ = trimmed;
  } catch {}
}

/* ------------------------ push -> route resolution ------------------------ */

/**
 * Extract push data robustly because APNs/FCM/Capacitor can nest it:
 * - payload.data may be a string or object
 * - sometimes it's { data: {...} } or { payload: {...} }
 * - sometimes APNs wraps custom data under aps/custom keys
 */
function extractPushData(payload = {}) {
  const d0 = safeObj(payload?.data);

  // Unwrap common nesting
  const d1 =
    d0 && typeof d0 === "object" && (d0.data || d0.payload)
      ? d0.data || d0.payload
      : d0;

  if (d1 && typeof d1 === "object") return d1;

  return {};
}

/**
 * Resolve route for a push tap.
 *
 * Goals:
 * - Message push MUST open the conversation (chat with sender) if we have an id.
 * - If message push lacks sender id, open /chat/inbox (never an invalid route).
 * - Follow requests go to /requests or profile when possible.
 * - Never return "/notifications" because you don't have that route (it falls to * -> / -> /surfmap).
 */
function hrefFromPush(payload = {}) {
  const data = extractPushData(payload);

  const CHAT_BASE =
    (typeof window !== "undefined" && window.APP_CHAT_ROUTE_BASE) || "/chat";
  const PROFILE_BASE =
    (typeof window !== "undefined" && window.APP_PROFILE_ROUTE_BASE) || "/profile";

  const chatBase = String(CHAT_BASE || "/chat").replace(/\/+$/, "");
  const profileBase = String(PROFILE_BASE || "/profile").replace(/\/+$/, "");

  // 0) Explicit href always wins
  if (data?.href && typeof data.href === "string") return data.href;

  // Normalize common ids
  const fromUserId =
    data?.fromUserId ??
    data?.sender_id ??
    data?.senderId ??
    data?.from_user_id ??
    data?.user_id ??
    data?.userId ??
    null;

  const peerId =
    data?.peerId ??
    data?.peer_id ??
    data?.otherUserId ??
    data?.other_user_id ??
    data?.toUserId ??
    data?.to_user_id ??
    null;

  const conversationId =
    data?.conversationId ??
    data?.conversation_id ??
    data?.threadId ??
    data?.thread_id ??
    null;

  // Classification (be forgiving)
  const t = String(data?.type || payload?.type || "").toLowerCase();
  const kind = String(data?.kind || "").toLowerCase();
  const title = String(payload?.title || data?.title || "").toLowerCase();
  const body = String(payload?.body || data?.body || "").toLowerCase();

  const isFollowish =
    t.includes("follow") || kind.includes("follow") || kind === "follow_request";

  const hasMessageHints =
    t.includes("message") ||
    t.includes("chat") ||
    kind.includes("message") ||
    kind.includes("chat") ||
    title.includes("message") ||
    title.includes("chat") ||
    body.includes("message") ||
    body.includes("chat") ||
    data?.message_text != null ||
    data?.text != null ||
    data?.preview != null ||
    data?.chat != null ||
    conversationId != null;

  // Treat as message if it smells like a message AND isn't clearly follow
  const isMessageish = !isFollowish && (hasMessageHints || peerId != null || fromUserId != null);

  // ✅ Message routing: open chat with sender/peer
  if (isMessageish) {
    const target = peerId ?? fromUserId;
    if (target != null) {
      // Your App.jsx supports both /chat/:userId and /chat/user/:userId.
      // Using base + "/:id" works for both "/chat" and "/chat/user".
      return `${chatBase}/${encodeURIComponent(String(target))}`;
    }
    // Still acceptable fallback: inbox (never map)
    return `${chatBase}/inbox`;
  }

  // ✅ Follow routing
  if (isFollowish) {
    if (fromUserId != null) {
      return `${profileBase}/${encodeURIComponent(String(fromUserId))}`;
    }
    return "/requests";
  }

  // ✅ Safe default: go to inbox (never invalid route -> map)
  return `${chatBase}/inbox`;
}

async function postDeviceToken({ apiBase, token, platform, deviceToken }) {
  const base = String(apiBase || "").replace(/\/+$/, "");
  const url = `${base}/api/push/register`;
  const jwt = token || getTokenStable() || "";

  const headers = { "Content-Type": "application/json" };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;

  pushLog("[PUSH] posting device token to backend:", {
    url,
    platform,
    authTokenPresent: Boolean(jwt),
    deviceTokenPreview: deviceToken ? `${deviceToken.slice(0, 10)}…` : "",
  });

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      // IMPORTANT: backend expects { token, platform }
      body: JSON.stringify({
        platform: String(platform || "ios").toLowerCase(),
        token: String(deviceToken || ""),
      }),
    });

    const text = await res.text().catch(() => "");

    pushLog("[PUSH] /api/push/register response:", {
      status: res.status,
      ok: res.ok,
      body: text ? text.slice(0, 500) : "",
    });

    try {
      localStorage.setItem(
        "pushLastRegisterResult",
        JSON.stringify({
          at: nowStamp(),
          status: res.status,
          ok: res.ok,
          body: text ? text.slice(0, 500) : "",
        })
      );
    } catch {}
  } catch (err) {
    pushLog("[PUSH] /api/push/register failed:", err);
    try {
      localStorage.setItem(
        "pushLastRegisterResult",
        JSON.stringify({
          at: nowStamp(),
          status: "NETWORK_ERROR",
          ok: false,
          error: String(err?.message || err),
        })
      );
    } catch {}
  }
}

export default function usePushNotifications({
  apiBase = "",
  enabled = true,
  onForegroundToast,
} = {}) {
  const startedRef = useRef(false);

  useEffect(() => {
    pushLog("[PUSH] hook mount", {
      enabled,
      isNative,
      hasPlugin: Boolean(PushNotifications),
      platform: Capacitor?.getPlatform?.() || "unknown",
      protocol: typeof window !== "undefined" ? window.location.protocol : "unknown",
    });

    if (!enabled) return pushLog("[PUSH] disabled -> skipping init");
    if (!isNative) return pushLog("[PUSH] not native -> skipping init");
    if (!PushNotifications) return pushLog("[PUSH] plugin missing -> skipping init");
    if (startedRef.current) return pushLog("[PUSH] already started -> skipping init");
    startedRef.current = true;

    let subReg, subRegErr, subRecv, subAction;

    (async () => {
      try {
        pushLog("[PUSH] checkPermissions()...");
        const perm = await PushNotifications.checkPermissions();
        pushLog("[PUSH] checkPermissions result:", perm);

        let receive = perm?.receive;

        if (receive !== "granted") {
          pushLog("[PUSH] requestPermissions()...");
          const req = await PushNotifications.requestPermissions();
          pushLog("[PUSH] requestPermissions result:", req);
          receive = req?.receive;
        }

        if (receive !== "granted") {
          pushLog("[PUSH] permissions NOT granted. receive =", receive);
          return;
        }

        pushLog("[PUSH] register() starting...");
        await PushNotifications.register();
        pushLog("[PUSH] register() called (APNs registration requested)");

        subReg = await PushNotifications.addListener("registration", async (token) => {
          const deviceToken = token?.value || "";
          pushLog("[PUSH] registration event (token):", {
            tokenPresent: Boolean(deviceToken),
            tokenPreview: deviceToken ? `${deviceToken.slice(0, 10)}…` : "",
            tokenLength: deviceToken ? deviceToken.length : 0,
          });

          if (!deviceToken) return;

          try {
            localStorage.setItem("apnsDeviceToken", deviceToken);
            localStorage.setItem("apnsDeviceTokenSavedAt", nowStamp());
          } catch {}

          await postDeviceToken({
            apiBase,
            token: getTokenStable(),
            platform: Capacitor.getPlatform?.() || "ios",
            deviceToken,
          });
        });

        subRegErr = await PushNotifications.addListener("registrationError", (err) => {
          pushLog("[PUSH] registrationError:", err);
          try {
            localStorage.setItem(
              "pushRegistrationError",
              JSON.stringify({ at: nowStamp(), err: safeObj(err) })
            );
          } catch {}
        });

        subRecv = await PushNotifications.addListener("pushNotificationReceived", (notif) => {
          const title = notif?.title || "Notification";
          const body = notif?.body || "";
          const data = extractPushData(notif);

          pushLog("[PUSH] pushNotificationReceived (foreground):", { title, body, data, raw: notif });

          if (typeof onForegroundToast === "function") {
            try {
              onForegroundToast(title, body, data);
            } catch (e) {
              pushLog("[PUSH] onForegroundToast threw:", e);
            }
          }
        });

        subAction = await PushNotifications.addListener(
          "pushNotificationActionPerformed",
          (action) => {
            const notif = action?.notification || {};
            const data = extractPushData(notif);
            const href = hrefFromPush(notif);

            // Persist href so cold-start taps still navigate after router boots
            try {
              if (href) localStorage.setItem("pendingPushHref", String(href));
            } catch {}

            pushLog("[PUSH] computed hrefFromPush:", { href, data, notif });

            try {
              pushLog("[PUSH] tap data keys:", Object.keys(data || {}));
            } catch {}

            pushLog("[PUSH] pushNotificationActionPerformed (tap):", { href, data, action, notif });

            const nav = (typeof window !== "undefined" && window.__APP_NAVIGATE) || null;

            if (nav && href) {
              try {
                nav(href, { state: { from: "push" } });
                return;
              } catch (e) {
                pushLog("[PUSH] nav() failed, falling back:", e);
              }
            }

            // Fallback (may be overridden on cold start by App boot). That's why we store pendingPushHref above.
            if (href && typeof window !== "undefined") {
              window.history.pushState({}, "", href);
              window.dispatchEvent(new Event("popstate"));
            }
          }
        );

        pushLog("[PUSH] listeners attached successfully");
      } catch (e) {
        pushLog("[PUSH] init failed:", e);
      }
    })();

    return () => {
      pushLog("[PUSH] hook cleanup");
      try {
        subReg?.remove?.();
        subRegErr?.remove?.();
        subRecv?.remove?.();
        subAction?.remove?.();
      } catch (e) {
        pushLog("[PUSH] cleanup error:", e);
      }
    };
  }, [apiBase, enabled, onForegroundToast]);
}
