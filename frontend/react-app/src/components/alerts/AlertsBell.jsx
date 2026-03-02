// src/components/alerts/AlertsBell.jsx
import React, { useEffect, useRef, useState, useCallback } from "react";
import BadgeIcon from "../common/BadgeIcon";
import { useAlertCounts } from "../../hooks/useAlertCounts";
import { get, post, del } from "../../lib/http";

/* -------------------------------- routes -------------------------------- */
/**
 * IMPORTANT:
 * Your App.jsx sets:
 *   window.APP_CHAT_ROUTE_BASE    = "/chat"
 *   window.APP_PROFILE_ROUTE_BASE = "/profile"
 *
 * Your router supports:
 *   /chat/:userId  AND  /chat/user/:userId
 *   /profile/:userId
 *
 * So the safest base is "/chat" and "/profile".
 */
const CHAT_ROUTE_BASE =
  (typeof window !== "undefined" && window.APP_CHAT_ROUTE_BASE) ||
  process.env.REACT_APP_CHAT_ROUTE_BASE ||
  "/chat";

const PROFILE_ROUTE_BASE =
  (typeof window !== "undefined" && window.APP_PROFILE_ROUTE_BASE) ||
  process.env.REACT_APP_PROFILE_ROUTE_BASE ||
  "/profile";

const FOLLOW_REQUESTS_ROUTE =
  (typeof window !== "undefined" && window.APP_FOLLOW_REQUESTS_ROUTE) ||
  process.env.REACT_APP_FOLLOW_REQUESTS_ROUTE ||
  "/requests"; // your App.jsx routes /requests, and redirects /follow-requests -> /requests

/* --------------------------- notifications gate -------------------------- */
/** Read notifications.enabled from localStorage(ui_settings) and keep it in sync.
 * Default ON when missing or parse fails (important for fresh installs / TestFlight).
 */
function useNotificationsEnabled() {
  const [enabled, setEnabled] = React.useState(() => {
    try {
      const raw = localStorage.getItem("ui_settings");
      if (!raw) return true;
      const j = JSON.parse(raw || "{}");
      if (typeof j?.notifications?.enabled === "boolean") return j.notifications.enabled;
      return true;
    } catch {
      return true;
    }
  });

  React.useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "ui_settings") {
        try {
          const j = JSON.parse(e.newValue || "{}");
          if (typeof j?.notifications?.enabled === "boolean") {
            setEnabled(!!j.notifications.enabled);
          } else {
            setEnabled(true);
          }
        } catch {
          setEnabled(true);
        }
      }
    };
    window.addEventListener("storage", onStorage);

    // Also re-check when app returns to foreground (iOS TestFlight)
    const onVis = () => {
      if (document.visibilityState === "visible") {
        try {
          const raw = localStorage.getItem("ui_settings");
          if (!raw) return setEnabled(true);
          const j = JSON.parse(raw || "{}");
          if (typeof j?.notifications?.enabled === "boolean") setEnabled(!!j.notifications.enabled);
          else setEnabled(true);
        } catch {
          setEnabled(true);
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return enabled;
}

/* ------------------------------ small utils ----------------------------- */

function toTotalCount(p = {}) {
  if (!p || typeof p !== "object") return 0;
  if (typeof p.count === "number") return p.count;
  if (typeof p.total === "number") return p.total;
  if (typeof p.unread === "number") return p.unread;
  if (p.byType && typeof p.byType === "object") {
    const by = p.byType;
    return (
      Number(by.message || 0) +
      Number(by.follow || 0) +
      Number(by.comment || 0) +
      Number(by.like || 0) +
      Number(by.offer || 0) +
      Number(by.listing || 0) +
      Number(by.market || 0) +
      Number(by.social || 0)
    );
  }
  return 0;
}

const safeJSON = (v) => {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return {};
  }
};

const extractSenderId = (n) => {
  if (n?.sender_user_id) return n.sender_user_id;
  const d = safeJSON(n?.data);
  return (
    d.actorId ??
    d.sender_id ??
    d.senderId ??
    d.from_user_id ??
    d.fromUserId ??
    d.from_id ??
    d.requester_id ??
    d.follower_id ??
    d.approved_by ??
    d.approver_id ??
    d.approverId ??
    null
  );
};

const actorName = (actor) =>
  (actor?.display_name && String(actor.display_name)) ||
  (actor?.username && String(actor.username)) ||
  "User";

const actorPic = (actor) => actor?.avatar_url || actor?.profile_pic || null;

const stripTrailing = (s) => String(s || "").replace(/\/+$/, "");
const joinRoute = (base, id) => {
  const b = stripTrailing(base);
  if (id == null || id === "") return b || "/";
  return `${b}/${encodeURIComponent(String(id))}`;
};

/* --------------------------------- UI ----------------------------------- */

const InitialAvatar = ({ username }) => {
  const letter = (username || "U").trim().charAt(0).toUpperCase() || "U";
  return (
    <div
      aria-hidden="true"
      style={{
        width: 44,
        height: 44,
        borderRadius: "50%",
        background: "#eef1f5",
        color: "#0f172a",
        display: "grid",
        placeItems: "center",
        fontWeight: 700,
        border: "1px solid #e5e7eb",
        flex: "0 0 44px",
      }}
    >
      {letter}
    </div>
  );
};

const ActionIconButton = ({ title, onClick, children }) => (
  <button
    title={title}
    onClick={(e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick?.();
    }}
    style={{
      width: 28,
      height: 28,
      borderRadius: 8,
      border: "1px solid #e5e7eb",
      background: "#fff",
      display: "grid",
      placeItems: "center",
      boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
      cursor: "pointer",
    }}
  >
    {children}
  </button>
);

/* =============================== Component ============================== */

export default function AlertsBell({ token, socketOverride }) {
  const notificationsEnabled = useNotificationsEnabled();

  const sock =
    socketOverride || (typeof window !== "undefined" ? window.socket : null);

  // Disable the hook’s socket subscription when notifications are OFF
  const { total: hookTotal } = useAlertCounts({
    socket: notificationsEnabled ? sock : null,
  });

  const [badge, setBadge] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [hoverId, setHoverId] = useState(null); // desktop toolbar
  const [touchSlide, setTouchSlide] = useState({ id: null, dx: 0, sx: 0 }); // mobile swipe

  const panelRef = useRef(null);
  const abortRef = useRef(null);

  /* ------------------------------ hrefs --------------------------------- */

  const buildChatHref = (n) => {
    const senderId = extractSenderId(n);
    const d = safeJSON(n.data);

    // prefer explicit target user id if provided
    const toId =
      d.to_user_id ??
      d.toUserId ??
      d.recipient_id ??
      d.recipientId ??
      senderId;

    if (!toId) return null;

    const params = new URLSearchParams();
    if (d.listing_id ?? d.listingId)
      params.set("listingId", d.listing_id ?? d.listingId);
    if (d.shop_id ?? d.shopId) params.set("shopId", d.shop_id ?? d.shopId);

    const base = joinRoute(CHAT_ROUTE_BASE, toId);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };

  const buildProfileHref = (n) => {
    const a = n.actor || null;
    const fallbackId = extractSenderId(n);
    const base = stripTrailing(PROFILE_ROUTE_BASE);

    // Prefer numeric id if present; username only if that’s all we have
    const id = a?.id ?? a?.user_id ?? a?.uid ?? null;
    if (id != null) return `${base}/${encodeURIComponent(String(id))}`;

    if (fallbackId != null) return `${base}/${encodeURIComponent(String(fallbackId))}`;

    const username = a?.username ? String(a.username) : null;
    if (username) return `${base}?handle=${encodeURIComponent(username)}`;

    return null;
  };

  const buildTargetHref = (n) => {
    const t = String(n.type || "").toLowerCase();
    const d = safeJSON(n.data);

    const rawHref = typeof d.href === "string" ? d.href : null;

    // Try to extract a media/post id from the payload
    const mediaIdFromData =
      d.media_id ??
      d.mediaId ??
      d.video_id ??
      d.videoId ??
      d.post_id ??
      d.postId ??
      d.item_id ??
      d.itemId ??
      d.id ??
      null;

    const hasMediaId = mediaIdFromData != null;

    // 1) If backend gave us a /reels/... href, transform to ReelViewer
    if (rawHref && rawHref.includes("/reels")) {
      try {
        const baseUrl =
          typeof window !== "undefined" && window.location
            ? window.location.origin
            : "https://snurfed.com";

        const u = new URL(rawHref, baseUrl);

        const parts = u.pathname.split("/").filter(Boolean);
        const reelsIdx = parts.indexOf("reels");
        let ctx = (reelsIdx >= 0 && parts[reelsIdx + 1]) || "surf";
        ctx = ctx === "snow" ? "snow" : "surf";

        const sp = u.searchParams;

        const idFromHref =
          sp.get("media") || sp.get("vid") || sp.get("id") || mediaIdFromData;

        if (idFromHref != null) {
          const params = new URLSearchParams(u.search);
          params.delete("media");
          params.delete("vid");
          params.delete("id");
          params.set("startId", String(idFromHref));

          if (!params.get("sport")) {
            params.set("sport", ctx === "snow" ? "ski" : "surf");
          }

          const base = `/reels/${encodeURIComponent(ctx)}/view`;
          const qs = params.toString();
          return qs ? `${base}?${qs}` : base;
        }
      } catch {
        // fall through
      }
    }

    // 2) Generic media alert: open ReelViewer with startId
    const isMediaAlert =
      hasMediaId ||
      t.includes("post") ||
      t.includes("reel") ||
      t.includes("media") ||
      t.includes("video") ||
      t.includes("upload") ||
      t.includes("tag");

    if (hasMediaId && isMediaAlert) {
      let ctx = (d.ctx || d.map_ctx || d.map || d.sport || "").toString().toLowerCase();
      if (ctx === "ski" || ctx === "snow") ctx = "snow";
      else if (ctx === "surf" || ctx === "wave" || ctx === "ocean") ctx = "surf";
      if (!ctx) {
        const s = (d.sport || d.activity || "").toString().toLowerCase();
        ctx = s.includes("ski") || s.includes("snow") ? "snow" : "surf";
      }
      const safeCtx = ctx === "snow" ? "snow" : "surf";
      return `/reels/${encodeURIComponent(safeCtx)}/view?startId=${encodeURIComponent(
        String(mediaIdFromData)
      )}`;
    }

    // 3) For NON-media alerts, explicit href beats everything else
    if (rawHref && !hasMediaId) return rawHref;

    // messages & chat
    if (
      t.includes("message") ||
      t.includes("chat") ||
      d.listing_id ||
      d.listingId ||
      d.shop_id ||
      d.shopId
    ) {
      return buildChatHref(n);
    }

    // follow request → open RequestsCenter
    if (t === "follow_request" || d.kind === "follow_request") {
      return FOLLOW_REQUESTS_ROUTE;
    }

    // follow approved/declined → go to actor profile
    if (t.includes("follow_approved") || t.includes("follow_accepted") || t.includes("follow_declined")) {
      return buildProfileHref(n);
    }

    // default: go to actor profile when we have a sender
    if (extractSenderId(n)) return buildProfileHref(n);

    return null;
  };

  const goTo = (href, e) => {
    if (!href) return;
    e?.preventDefault?.();
    e?.stopPropagation?.();

    const nav =
      (typeof window !== "undefined" && window.__APP_NAVIGATE) || null;

    setOpen(false);

    if (nav) {
      // Mark that we came from alerts so ReelViewer can handle close cleanly
      setTimeout(() => nav(href, { state: { from: "alerts" } }), 0);
    } else {
      try {
        window.history.pushState({}, "", href);
        window.dispatchEvent(new Event("popstate"));
      } catch {
        window.location.assign(href);
      }
    }
  };

  /* ------------------------------ load data ----------------------------- */

  const fetchAlerts = useCallback(async () => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    try {
      const listRaw = await get("/api/alerts", { signal: ctrl.signal });
      const list = Array.isArray(listRaw)
        ? listRaw
        : Array.isArray(listRaw?.alerts)
        ? listRaw.alerts
        : [];

      setBadge(list.filter((a) => !a.is_read).length);

      const normalized = list.map((n) => {
        const a = n.actor || {};
        const name = actorName(a);
        const pic = actorPic(a);
        if (a && (a.id || a.username || a.display_name)) {
          return { ...n, actor: { ...a, display_name: name, avatar_url: pic } };
        }
        const sid = extractSenderId(n);
        const d = safeJSON(n.data);
        const fbName =
          d.sender_username || d.username || n.title || String(sid || "User");
        const fbPic = d.sender_profile_pic || null;
        return {
          ...n,
          actor: sid
            ? {
                id: Number(sid),
                username: fbName,
                display_name: fbName,
                avatar_url: fbPic,
              }
            : { username: fbName, display_name: fbName, avatar_url: fbPic },
        };
      });

      setAlerts(normalized);
    } catch {
      setAlerts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial unread count — only when notifications are enabled
  useEffect(() => {
    if (!notificationsEnabled) {
      setBadge(0);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const j = await get("/api/alerts/unread-count");
        if (alive) setBadge(toTotalCount(j));
      } catch {
        /* ignore */
      }
    })();
    return () => {
      alive = false;
      if (abortRef.current) abortRef.current.abort();
    };
  }, [notificationsEnabled]);

  // Open panel always fetches
  useEffect(() => {
    if (open) fetchAlerts();
  }, [open, fetchAlerts]);

  // keep fresh via sockets — only when notifications are enabled
  useEffect(() => {
    if (!sock || !notificationsEnabled) return;

    const onCounts = (p = {}) => {
      const next = toTotalCount(p);
      if (Number.isFinite(next)) setBadge(Math.max(0, next));
      if (open) fetchAlerts();
    };

    const onNew = () => {
      setBadge((b) => b + 1);
      if (open) fetchAlerts();
    };

    const onUnread = (p = {}) => {
      const next = toTotalCount(p);
      if (Number.isFinite(next)) setBadge(next);
      if (open) fetchAlerts();
    };

    const onPing = () => {
      if (open) fetchAlerts();
      else setBadge((b) => b + 1);
    };

    // Bind to the widest set of likely events
    sock.on?.("alerts:counts", onCounts);
    sock.on?.("alerts:summary", onCounts);
    sock.on?.("alerts:update", onCounts);

    sock.on?.("alert:new", onNew);
    sock.on?.("alerts:new", onNew);
    sock.on?.("notification:new", onNew);

    sock.on?.("alerts:unread", onUnread);

    sock.on?.("follow:request", onPing);
    sock.on?.("follow:accepted", onPing);
    sock.on?.("follow:denied", onPing);

    // Also treat new messages as badge increment
    sock.on?.("message:new", onNew);
    sock.on?.("newMessage", onNew);

    return () => {
      sock.off?.("alerts:counts", onCounts);
      sock.off?.("alerts:summary", onCounts);
      sock.off?.("alerts:update", onCounts);

      sock.off?.("alert:new", onNew);
      sock.off?.("alerts:new", onNew);
      sock.off?.("notification:new", onNew);

      sock.off?.("alerts:unread", onUnread);

      sock.off?.("follow:request", onPing);
      sock.off?.("follow:accepted", onPing);
      sock.off?.("follow:denied", onPing);

      sock.off?.("message:new", onNew);
      sock.off?.("newMessage", onNew);
    };
  }, [sock, open, fetchAlerts, notificationsEnabled]);

  // close on ESC & outside click
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => {
      if (!panelRef.current) return;
      if (!panelRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  /* ----------------------------- server actions ---------------------------- */

  async function markRead(ids) {
    if (!ids?.length) return;
    try {
      const { updated } =
        (await post("/api/alerts/read", { ids })) || { updated: 0 };
      if (updated >= 0) {
        setAlerts((prev) =>
          prev.map((a) => (ids.includes(a.id) ? { ...a, is_read: true } : a))
        );
        setBadge((b) => Math.max(0, b - ids.length));
      }
    } catch {
      /* ignore */
    }
  }

  async function deleteOne(id) {
    try {
      await del(`/api/alerts/${id}`);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      setBadge((b) => Math.max(0, b - 1));
    } catch {
      /* ignore */
    }
  }

  /* -------------------------------- render -------------------------------- */

  const computedBadge = notificationsEnabled ? Math.max(0, badge || hookTotal || 0) : 0;
  const unreadIds = alerts.filter((a) => !a.is_read).map((a) => a.id);
  const panelTop = "calc(env(safe-area-inset-top, 0px) + 64px)";

  return (
    <div style={{ position: "relative", display: "inline-block" }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Notifications"
        style={{
          position: "relative",
          background: "transparent",
          border: 0,
          padding: 8,
          cursor: "pointer",
        }}
      >
        <BadgeIcon title="Notifications">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2a6 6 0 0 0-6 6v3.382l-.894 1.789A1 1 0 0 0 6 15h12a1 1 0 0 0 .894-1.829L18 11.382V8a6 6 0 0 0-6-6zm0 20a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3z" />
          </svg>
        </BadgeIcon>

        {computedBadge > 0 && (
          <span
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 2,
              right: 2,
              minWidth: 16,
              height: 16,
              padding: "0 4px",
              borderRadius: 999,
              background: "#ef4444",
              color: "#fff",
              fontSize: 10,
              fontWeight: 700,
              lineHeight: "16px",
              textAlign: "center",
              boxShadow: "0 0 0 2px #fff",
            }}
          >
            {Math.min(99, computedBadge)}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications"
          style={{
            position: "fixed",
            top: panelTop,
            left: "50%",
            transform: "translateX(-50%)",
            width: "min(620px, 94vw)",
            maxHeight: "min(68vh, 620px)",
            overflow: "auto",
            background: "#fff",
            borderRadius: 16,
            boxShadow: "0 16px 40px rgba(0,0,0,0.18)",
            border: "1px solid rgba(0,0,0,0.08)",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "14px 16px",
              borderBottom: "1px solid #eee",
              position: "sticky",
              top: 0,
              background: "#fff",
              zIndex: 1,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 18 }}>Notifications</strong>
            <span style={{ fontSize: 12, color: "#6b7280" }}>
              {alerts.length} total
            </span>
            <button
              disabled={!unreadIds.length}
              onClick={() => markRead(unreadIds)}
              style={{
                marginLeft: "auto",
                fontSize: 12,
                padding: "8px 12px",
                borderRadius: 10,
                border: "1px solid #ddd",
                background: unreadIds.length ? "#fafafa" : "#f5f5f5",
                cursor: unreadIds.length ? "pointer" : "default",
                opacity: unreadIds.length ? 1 : 0.55,
              }}
            >
              Mark all read
            </button>
          </div>

          {loading ? (
            <div style={{ padding: 16, fontSize: 13, color: "#555" }}>
              Loading…
            </div>
          ) : alerts.length === 0 ? (
            <div
              style={{
                padding: 24,
                textAlign: "center",
                color: "#666",
                fontSize: 13,
              }}
            >
              No notifications yet.
            </div>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {alerts.map((n) => {
                const a = n.actor || {};
                const name = actorName(a);
                const pic = actorPic(a);
                const href = buildTargetHref(n);
                const unread = !n.is_read;

                const onRowClick = (e) => {
                  if (!href) return;
                  goTo(href, e);
                  if (unread) markRead([n.id]);
                };

                const isSwiping = touchSlide.id === n.id && Math.abs(touchSlide.dx) > 0;
                const translateX =
                  touchSlide.id === n.id
                    ? Math.max(-84, Math.min(0, touchSlide.dx))
                    : 0;

                return (
                  <li
                    key={n.id}
                    onMouseEnter={() => setHoverId(n.id)}
                    onMouseLeave={() => setHoverId((id) => (id === n.id ? null : id))}
                    onTouchStart={(e) =>
                      setTouchSlide({
                        id: n.id,
                        dx: 0,
                        sx: e.touches[0]?.clientX || 0,
                      })
                    }
                    onTouchMove={(e) => {
                      const x = e.touches[0]?.clientX || 0;
                      setTouchSlide((s) => (s.id !== n.id ? s : { ...s, dx: x - s.sx }));
                    }}
                    onTouchEnd={() => {
                      if (touchSlide.id === n.id && touchSlide.dx < -60) deleteOne(n.id);
                      setTouchSlide({ id: null, dx: 0, sx: 0 });
                    }}
                    style={{
                      position: "relative",
                      overflow: "hidden",
                      background: unread ? "#f1f5ff" : "#fff",
                      borderBottom: "1px solid #f2f2f2",
                      touchAction: "pan-y",
                    }}
                  >
                    {/* delete backdrop for swipe */}
                    <div
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        inset: 0,
                        background: "#fee2e2",
                        display: isSwiping ? "block" : "none",
                      }}
                    />

                    <a
                      href={href || "#"}
                      onClick={onRowClick}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "56px 1fr auto",
                        gap: 12,
                        alignItems: "center",
                        padding: "12px 16px",
                        color: "inherit",
                        textDecoration: "none",
                        transform: `translateX(${translateX}px)`,
                        transition: isSwiping ? "none" : "transform 160ms ease",
                        cursor: href ? "pointer" : "default",
                      }}
                      title={n.body || ""}
                    >
                      <div>
                        {pic ? (
                          <img
                            src={pic}
                            alt={name}
                            style={{
                              width: 44,
                              height: 44,
                              borderRadius: "50%",
                              objectFit: "cover",
                              border: "1px solid #e5e7eb",
                            }}
                            loading="lazy"
                          />
                        ) : (
                          <InitialAvatar username={name} />
                        )}
                      </div>

                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            gap: 8,
                            alignItems: "baseline",
                            minWidth: 0,
                          }}
                        >
                          <strong
                            style={{
                              fontWeight: 800,
                              color: "#0f172a",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              maxWidth: 260,
                            }}
                            title={name}
                          >
                            {name}
                          </strong>
                          <span style={{ fontSize: 12, color: "#6b7280" }}>
                            {n.created_at ? timeAgo(n.created_at) : ""}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 15,
                            color: "#111827",
                            marginTop: 2,
                          }}
                        >
                          {n.title || n.body || "Notification"}
                        </div>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          gap: 8,
                          opacity: hoverId === n.id ? 1 : 0,
                          transition: "opacity 120ms ease",
                        }}
                      >
                        {!unread && (
                          <ActionIconButton
                            title="Mark unread"
                            onClick={() =>
                              setAlerts((lst) =>
                                lst.map((x) => (x.id === n.id ? { ...x, is_read: false } : x))
                              )
                            }
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24">
                              <circle cx="12" cy="12" r="6" />
                            </svg>
                          </ActionIconButton>
                        )}
                        {unread && (
                          <ActionIconButton title="Mark read" onClick={() => markRead([n.id])}>
                            <svg width="14" height="14" viewBox="0 0 24 24">
                              <path
                                d="M9 12l2 2 4-4"
                                stroke="currentColor"
                                strokeWidth="2"
                                fill="none"
                              />
                            </svg>
                          </ActionIconButton>
                        )}
                        <ActionIconButton title="Delete" onClick={() => deleteOne(n.id)}>
                          <svg width="14" height="14" viewBox="0 0 24 24">
                            <path
                              d="M3 6h18M9 6V4h6v2m-7 4l1 10h6l1-10"
                              stroke="currentColor"
                              strokeWidth="2"
                              fill="none"
                            />
                          </svg>
                        </ActionIconButton>
                      </div>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* -------- small helpers -------- */

function timeAgo(iso) {
  try {
    const now = Date.now();
    const t = new Date(iso).getTime();
    const diff = Math.max(0, now - t);
    const s = Math.round(diff / 1000);
    if (s < 60) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h`;
    const d = Math.round(h / 24);
    return `${d}d`;
  } catch {
    return "";
  }
}
