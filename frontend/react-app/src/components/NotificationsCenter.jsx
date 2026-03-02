// src/components/NotificationsCenter.jsx
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { API_BASE as SHARED_API_BASE } from "../utils/apiBase";

/* ---------------------------- config / helpers --------------------------- */
const API_BASE = String(SHARED_API_BASE || process.env.REACT_APP_API_BASE || "http://localhost:3001")
  .replace(/\/+$/, "");

const hasWindow = typeof window !== "undefined";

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

function toAbsoluteUrl(p) {
  if (!p) return "";
  const s = String(p).trim();
  if (!s) return "";
  if (/^(data:|blob:|https?:)/i.test(s)) return s;
  if (s.startsWith("//")) return `${window.location.protocol}${s}`;
  const clean = s.replace(/^\/+/, "");
  return `${API_BASE}/${clean}`.replace(/([^:]\/)\/+/g, "$1");
}

function initials(n = "") {
  return String(n || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => (s && s[0] ? s[0].toUpperCase() : ""))
    .join("") || "U";
}

function safeJSON(v) {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return {};
  }
}

function pickUsername(u = {}) {
  return (
    u.username ||
    u.handle ||
    u.name ||
    u.display_name ||
    u.full_name ||
    (u.email ? String(u.email).split("@")[0] : "") ||
    "User"
  );
}

function pickPhoto(u = {}) {
  return (
    u.profile_pic ||
    u.profile_picture ||
    u.profile_picture_url ||
    u.profile_image ||
    u.avatar ||
    u.avatar_url ||
    u.photo ||
    u.image ||
    null
  );
}

// Try to find the actor/sender inside various shapes of alert rows
function extractSenderFromAlert(a) {
  const d = safeJSON(a?.data || a?.payload);
  const embedded =
    a?.actor ||
    a?.sender ||
    a?.actor_user ||
    a?.from_user ||
    a?.user ||
    a?.other_user ||
    a?.author ||
    d?.actor ||
    d?.sender;

  if (embedded && typeof embedded === "object") {
    return {
      id: embedded.id ?? embedded.user_id ?? embedded.uid ?? null,
      username: pickUsername(embedded),
      profile_pic: pickPhoto(embedded),
    };
  }

  const flat = [
    { id: a?.sender_id, username: a?.sender_username, profile_pic: a?.sender_profile_pic || a?.sender_avatar_url },
    { id: a?.from_user_id, username: a?.from_username, profile_pic: a?.from_profile_pic || a?.from_avatar_url },
    { id: a?.other_user_id, username: a?.other_username, profile_pic: a?.other_profile_pic || a?.other_avatar_url },
    { id: a?.user_id, username: a?.user_username, profile_pic: a?.user_profile_pic || a?.user_avatar_url },
    { id: d?.sender_id, username: d?.sender_username, profile_pic: d?.sender_profile_pic || d?.sender_avatar_url },
    { id: d?.fromUserId, username: d?.sender_username, profile_pic: d?.sender_profile_pic },
    { id: a?.sender_user_id, username: d?.sender_username, profile_pic: d?.sender_profile_pic },
  ].filter((x) => x.id != null);

  if (flat.length) {
    const s = flat[0];
    return {
      id: s.id,
      username: s.username || "User",
      profile_pic: s.profile_pic || null,
    };
  }

  return { id: null, username: "User", profile_pic: null };
}

function normalizeAlert(a) {
  const sender = extractSenderFromAlert(a);
  const d = safeJSON(a?.data || a?.payload);
  const createdAt = a?.created_at || a?.inserted_at || a?.timestamp || d?.created_at || Date.now();

  return {
    id: a?.id ?? `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: a?.type || d?.type || "system",
    title: a?.title || d?.title || "Notification",
    body: a?.body || d?.body || a?.preview || a?.text || d?.preview || "",
    is_read: !!(a?.is_read ?? a?.read ?? d?.is_read),
    created_at: createdAt,
    data: d,
    sender, // { id, username, profile_pic }
  };
}

function timeAgo(isoOrMs) {
  try {
    const now = Date.now();
    const t = typeof isoOrMs === "number" ? isoOrMs : new Date(isoOrMs).getTime();
    if (!Number.isFinite(t)) return "";
    const diff = Math.max(0, now - t);
    const s = Math.round(diff / 1000);
    if (s < 10) return "now";
    if (s < 60) return `${s}s`;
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

/* ------------------------------ Avatar ---------------------------------- */
function Avatar({ src, name, size = 44 }) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size,
        overflow: "hidden",
        background: "#eef2f7",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        border: "1px solid rgba(0,0,0,0.06)",
        flex: "0 0 auto",
      }}
      title={name}
      aria-label={`${name || "User"} avatar`}
    >
      {src && !failed ? (
        <img
          src={toAbsoluteUrl(src)}
          alt={name || "avatar"}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span style={{ fontWeight: 800, color: "#637081", fontSize: 16 }}>
          {initials(name)}
        </span>
      )}
    </div>
  );
}

/* ------------------------ routing for notifications ----------------------- */
function getChatBase() {
  // App.jsx sets: window.APP_CHAT_ROUTE_BASE = "/chat"
  const w = hasWindow ? window.APP_CHAT_ROUTE_BASE : null;
  return String(w || process.env.REACT_APP_CHAT_ROUTE_BASE || "/chat").replace(/\/+$/, "") || "/chat";
}

function getProfileBase() {
  // App.jsx sets: window.APP_PROFILE_ROUTE_BASE = "/profile"
  const w = hasWindow ? window.APP_PROFILE_ROUTE_BASE : null;
  return String(w || process.env.REACT_APP_PROFILE_ROUTE_BASE || "/profile").replace(/\/+$/, "") || "/profile";
}

function joinRoute(base, id) {
  const b = String(base || "").replace(/\/+$/, "");
  if (id == null || id === "") return b || "/";
  return `${b}/${encodeURIComponent(String(id))}`;
}

function buildHrefForAlert(n) {
  const t = String(n?.type || "").toLowerCase();
  const d = safeJSON(n?.data);

  // If backend sends explicit href, prefer it (but normalize reels → viewer when possible)
  const rawHref = typeof d.href === "string" ? d.href : null;
  if (rawHref) {
    // If it already targets /reels/... convert to /reels/:ctx/view?startId=
    if (rawHref.includes("/reels")) {
      try {
        const origin = hasWindow && window.location ? window.location.origin : "https://snurfed.com";
        const u = new URL(rawHref, origin);
        const parts = u.pathname.split("/").filter(Boolean);
        const idx = parts.indexOf("reels");
        const ctx = (idx >= 0 ? parts[idx + 1] : "surf") === "snow" ? "snow" : "surf";

        const sp = u.searchParams;
        const idFromHref =
          sp.get("startId") ||
          sp.get("media") ||
          sp.get("vid") ||
          sp.get("id") ||
          d.media_id ||
          d.mediaId ||
          d.video_id ||
          d.videoId ||
          d.post_id ||
          d.postId ||
          d.id ||
          null;

        if (idFromHref != null) {
          const params = new URLSearchParams(u.search);
          params.delete("media");
          params.delete("vid");
          params.delete("id");
          params.set("startId", String(idFromHref));
          if (!params.get("sport")) params.set("sport", ctx === "snow" ? "ski" : "surf");
          const base = `/reels/${encodeURIComponent(ctx)}/view`;
          const qs = params.toString();
          return qs ? `${base}?${qs}` : base;
        }
      } catch {
        // fall through
      }
    }
    return rawHref;
  }

  const chatBase = getChatBase();
  const profileBase = getProfileBase();

  const senderId =
    n?.sender?.id ??
    d.fromUserId ??
    d.sender_id ??
    d.senderId ??
    d.from_user_id ??
    d.requester_id ??
    n?.sender_user_id ??
    null;

  // Message/chat notifications
  if (t.includes("message") || t.includes("chat")) {
    return senderId ? joinRoute(chatBase, senderId) : chatBase;
  }

  // Follow requests / social
  if (t.includes("follow") || d.kind === "follow_request") {
    // if your app uses /requests center, prefer that
    return "/requests";
  }

  // Default: actor profile if we have an id
  if (senderId != null) return joinRoute(profileBase, senderId);

  return null;
}

/* ------------------------------ Component -------------------------------- */
export default function NotificationsCenter({ authToken }) {
  const navigate = useNavigate();

  const token = useMemo(() => authToken || getTokenStable(), [authToken]);
  const headers = useMemo(() => {
    const h = { "Content-Type": "application/json" };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(() => new Set());
  const [error, setError] = useState("");

  const abortRef = useRef(null);

  const load = useCallback(async () => {
    setError("");
    setLoading(true);

    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const res = await fetch(`${API_BASE}/api/alerts`, {
        method: "GET",
        headers,
        credentials: "include",
        signal: ctrl.signal,
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const raw = await res.json().catch(() => null);
      const base = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : Array.isArray(raw?.alerts) ? raw.alerts : [];
      const normalized = base.map(normalizeAlert);

      // Sort newest first
      normalized.sort((a, b) => {
        const ta = new Date(a.created_at).getTime();
        const tb = new Date(b.created_at).getTime();
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });

      setItems(normalized);

      // Optional hydrate: try to fill missing profile pics from a "basic" endpoint if you have one.
      // This is safe even if it doesn't exist (we just ignore errors).
      const missingIds = Array.from(
        new Set(
          normalized
            .filter((n) => !n.sender?.profile_pic && n.sender?.id != null)
            .map((n) => Number(n.sender.id))
            .filter((x) => Number.isFinite(x))
        )
      );

      if (missingIds.length) {
        try {
          const uRes = await fetch(
            `${API_BASE}/api/users/basic?ids=${encodeURIComponent(missingIds.join(","))}`,
            { headers, credentials: "include", signal: ctrl.signal }
          );
          if (uRes.ok) {
            const uRaw = await uRes.json().catch(() => null);
            const list = Array.isArray(uRaw) ? uRaw : Object.values(uRaw || {});
            const byId = new Map(list.map((u) => [Number(u.id), u]));
            setItems((prev) =>
              prev.map((n) => {
                const sid = n.sender?.id != null ? Number(n.sender.id) : null;
                if (!sid || !byId.has(sid) || n.sender?.profile_pic) return n;
                const u = byId.get(sid);
                return {
                  ...n,
                  sender: {
                    ...n.sender,
                    username: n.sender.username || u?.username || "User",
                    profile_pic: u?.profile_pic || u?.avatar_url || u?.profile_picture || null,
                  },
                };
              })
            );
          }
        } catch {
          /* ignore hydration errors */
        }
      }
    } catch (e) {
      if (e?.name === "AbortError") return;
      setError(e?.message || "Failed to load alerts");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    load();
    return () => {
      try {
        abortRef.current?.abort();
      } catch {}
    };
  }, [load]);

  const unreadIds = useMemo(() => items.filter((i) => !i.is_read).map((i) => i.id), [items]);

  async function markRead(ids) {
    if (!ids?.length) return;

    try {
      await fetch(`${API_BASE}/api/alerts/read`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({ ids }),
      }).catch(() => null);

      // Optimistic UI
      setItems((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n)));
      setSelected(new Set());
    } catch {
      // If anything fails, reload to resync
      await load();
      setSelected(new Set());
    }
  }

  const onRowClick = (n, e) => {
    const href = buildHrefForAlert(n);
    if (!href) return;

    e?.preventDefault?.();
    e?.stopPropagation?.();

    // close/open logic handled by routes; just navigate
    navigate(href, { state: { from: "notifications" } });

    if (!n.is_read) markRead([n.id]);
  };

  if (loading) return <div style={{ padding: 16 }}>Loading…</div>;

  return (
    <div style={{ padding: "12px 12px calc(12px + env(safe-area-inset-bottom))" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <h2 style={{ margin: 0 }}>Notifications</h2>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            onClick={() => load()}
            style={{
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid #e5e7eb",
              background: "#fff",
              cursor: "pointer",
              fontSize: 12,
            }}
            title="Refresh"
          >
            Refresh
          </button>

          <button
            onClick={() => markRead(unreadIds)}
            disabled={!unreadIds.length}
            style={{
              padding: "8px 12px",
              borderRadius: 10,
              border: "1px solid #e5e7eb",
              background: unreadIds.length ? "#111827" : "#f3f4f6",
              color: unreadIds.length ? "#fff" : "#6b7280",
              cursor: unreadIds.length ? "pointer" : "default",
              fontSize: 12,
            }}
          >
            Mark all read
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            marginBottom: 12,
            padding: 10,
            borderRadius: 10,
            background: "#fff7ed",
            border: "1px solid #fed7aa",
            color: "#9a3412",
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {items.length === 0 ? (
        <div style={{ padding: 12, color: "#64748b" }}>No notifications yet.</div>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {items.map((n) => {
            const href = buildHrefForAlert(n);
            const unread = !n.is_read;

            return (
              <li
                key={n.id}
                style={{
                  background: unread ? "rgba(46,140,255,0.08)" : "#fff",
                  border: "1px solid #e5e7eb",
                  borderRadius: 14,
                  padding: 12,
                  marginBottom: 10,
                }}
              >
                <a
                  href={href || "#"}
                  onClick={(e) => onRowClick(n, e)}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "auto 1fr auto",
                    gap: 12,
                    alignItems: "center",
                    color: "inherit",
                    textDecoration: "none",
                    cursor: href ? "pointer" : "default",
                  }}
                >
                  <Avatar src={n.sender?.profile_pic} name={n.sender?.username} />

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                      <div style={{ fontWeight: 800, color: "#0f172a" }}>
                        {n.sender?.username || "User"}
                      </div>
                      <div style={{ fontSize: 12, color: "#64748b" }}>
                        {n.created_at ? timeAgo(n.created_at) : ""}
                      </div>
                      {unread && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            color: "#1d4ed8",
                            background: "rgba(29,78,216,0.12)",
                            padding: "2px 8px",
                            borderRadius: 999,
                          }}
                        >
                          NEW
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 14,
                        color: "#111827",
                        marginTop: 4,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={n.body || n.title}
                    >
                      {n.title || "Notification"}{" "}
                      {n.body ? <span style={{ opacity: 0.85 }}>— {n.body}</span> : null}
                    </div>
                  </div>

                  <div style={{ textAlign: "right", display: "grid", gap: 6, justifyItems: "end" }}>
                    <input
                      type="checkbox"
                      checked={selected.has(n.id)}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) next.add(n.id);
                        else next.delete(n.id);
                        setSelected(next);
                      }}
                      aria-label="Select notification"
                    />

                    {!n.is_read && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          markRead([n.id]);
                        }}
                        style={{
                          fontSize: 12,
                          padding: "6px 10px",
                          borderRadius: 10,
                          border: "1px solid #e5e7eb",
                          background: "#fff",
                          cursor: "pointer",
                        }}
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {selected.size > 0 && (
        <div
          style={{
            position: "sticky",
            bottom: 12,
            display: "flex",
            justifyContent: "center",
            marginTop: 12,
          }}
        >
          <button
            onClick={() => markRead(Array.from(selected))}
            style={{
              padding: "10px 14px",
              borderRadius: 999,
              border: "none",
              background: "#111827",
              color: "#fff",
              cursor: "pointer",
              boxShadow: "0 10px 28px rgba(0,0,0,0.18)",
            }}
          >
            Mark selected read ({selected.size})
          </button>
        </div>
      )}
    </div>
  );
}
