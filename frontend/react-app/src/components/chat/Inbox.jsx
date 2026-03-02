// src/components/chat/Inbox.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import styles from "../market/styles";
import { API_BASE, toAbsoluteUrl } from "../market/utils";
import UserAvatar from "../common/UserAvatar";

/* ------------- small helpers ------------- */
const circle = {
  width: 44,
  height: 44,
  borderRadius: "50%",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: "#e2e8f0",
  color: "#334155",
  fontWeight: 800,
  fontSize: 16,
  overflow: "hidden",
};

const trim = (s, n = 120) =>
  (s && s.length > n ? s.slice(0, n - 1) + "…" : s) || "";

const timeAgo = (iso) => {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};

const previewFromMedia = (url) => {
  if (!url) return null;
  const u = url.toLowerCase();
  if (u.match(/\.(mp4|mov|m4v|webm|mkv|m3u8)$/)) return "🎥 Video";
  if (u.match(/\.(png|jpg|jpeg|webp|gif|heic|heif)$/)) return "🖼️ Photo";
  return "📎 Attachment";
};

const SAT = "env(safe-area-inset-top, 0px)";
const SAB = "env(safe-area-inset-bottom, 0px)";

/* Normalize any backend row into a consistent shape */
function normalizeRow(r) {
  return {
    id: r.id,
    sender_id: r.sender_id ?? r.from_user_id ?? r.from_id ?? r.user_id ?? null,
    recipient_id:
      r.recipient_id ?? r.receiver_id ?? r.to_user_id ?? r.to_id ?? null,
    text: r.text ?? r.message_text ?? r.body ?? "",
    media_url: r.media_url ?? r.attachment_url ?? null,
    created_at: r.created_at ?? r.sent_at ?? r.updated_at ?? null,
    listing_id: r.listing_id ?? null,
    shop_id: r.shop_id ?? null,

    // NEW: peer info coming directly from /summary
    peer_id: r.peer_id ?? null,
    peer_username: r.peer_username ?? null,
    peer_profile_pic: r.peer_profile_pic ?? null,
  };
}

export default function Inbox() {
  const navigate = useNavigate();
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("token") || null
      : null;

  const [me, setMe] = useState(null);
  const [rows, setRows] = useState([]);
  const [decorated, setDecorated] = useState([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [deletingId, setDeletingId] = useState(null);

  /* -------- load current user -------- */
  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) throw new Error(`user-profile ${r.status}`);
        const data = await r.json();
        setMe(data);
      } catch (e) {
        console.error("[Inbox] load me failed:", e);
        setMe(null);
      }
    })();
  }, [token]);

  /* -------- load thread summary (latest message per conversation) -------- */
  useEffect(() => {
    if (!token) return;
    (async () => {
      setLoading(true);
      setErr("");
      try {
        // Use /summary so we see threads where we're sender OR receiver
        const r = await fetch(`${API_BASE}/api/messages/summary`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) {
          setRows([]);
          setErr(`Failed to load inbox (${r.status})`);
          return;
        }
        const data = await r.json();
        const list = Array.isArray(data)
          ? data
          : Array.isArray(data.rows)
          ? data.rows
          : [];
        setRows(list.map(normalizeRow));
      } catch (e) {
        console.error("[Inbox] load summary error:", e);
        setRows([]);
        setErr(e.message || "Failed to load inbox");
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  /* -------- helper: fetch user map (fallback) -------- */
  const fetchUserMap = async (ids) => {
    const out = new Map();
    const uniq = [...new Set(ids)].filter((x) => x != null);

    if (!uniq.length) return out;
    try {
      const qs = uniq.join(",");
      const r = await fetch(
        `${API_BASE}/api/users/basic?ids=${encodeURIComponent(qs)}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (r.ok) {
        const list = await r.json();
        if (Array.isArray(list)) {
          for (const u of list) out.set(Number(u.id), u);
        } else if (list && typeof list === "object") {
          for (const [k, v] of Object.entries(list)) out.set(Number(k), v);
        }
      }
    } catch {
      /* fall through */
    }

    // Fallback: fetch individually for any missing id
    const missing = uniq.filter((id) => !out.has(Number(id)));
    for (const id of missing) {
      try {
        const r = await fetch(`${API_BASE}/api/users/${id}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (r.ok) out.set(Number(id), await r.json());
      } catch {
        /* ignore */
      }
    }

    return out;
  };

  /* -------- helper: fetch shop map -------- */
  const fetchShopMap = async (shopIds) => {
    const out = new Map();
    const uniq = [...new Set(shopIds)].filter((x) => x != null);
    for (const id of uniq) {
      try {
        const r = await fetch(`${API_BASE}/api/shops/${id}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (r.ok) out.set(Number(id), await r.json());
      } catch {
        /* ignore */
      }
    }
    return out;
  };

  /* -------- decorate rows once we have rows (and maybe me) -------- */
  useEffect(() => {
    if (!rows.length) {
      setDecorated([]);
      return;
    }
    (async () => {
      const meId = me?.id ?? me?.userId ?? null;

      const withPeer = rows.map((r) => {
        // Prefer backend-provided peer_id if present
        if (r.peer_id != null) {
          const peerNum = Number(r.peer_id);
          const peer_id = Number.isFinite(peerNum) ? peerNum : r.peer_id;
          return {
            ...r,
            peer_id,
            is_shop: !!r.shop_id,
            is_listing: !!r.listing_id && !r.shop_id,
          };
        }

        // Fallback: compute peer from sender/recipient like before
        const sender = r.sender_id;
        const recipient = r.recipient_id;

        let peerRaw = null;
        if (meId != null) {
          if (sender === meId || Number(sender) === Number(meId)) {
            peerRaw = recipient;
          } else {
            peerRaw = sender;
          }
        } else {
          peerRaw = recipient ?? sender;
        }

        const peerNum = Number(peerRaw);
        const peer_id = Number.isFinite(peerNum) ? peerNum : peerRaw;

        return {
          ...r,
          peer_id,
          is_shop: !!r.shop_id,
          is_listing: !!r.listing_id && !r.shop_id,
        };
      });

      // 🔹 extra guard: never show self-threads
      const noSelf = withPeer.filter((r) => {
        if (meId == null || r.peer_id == null) return true;
        const peerNum = Number(r.peer_id);
        const meNum = Number(meId);
        return !(
          Number.isFinite(peerNum) &&
          Number.isFinite(meNum) &&
          peerNum === meNum
        );
      });

      const filteredWithPeer = noSelf.filter((r) => r.peer_id != null);

      const userIds = filteredWithPeer
        .filter((r) => !r.is_shop)
        .map((r) => r.peer_id);
      const shopIds = filteredWithPeer
        .filter((r) => r.is_shop)
        .map((r) => r.shop_id);

      const [users, shops] = await Promise.all([
        fetchUserMap(userIds),
        fetchShopMap(shopIds),
      ]);

      const dec = filteredWithPeer.map((r) => {
        let title = "Conversation";
        let imgUrl = null;
        let fallbackInitial = "C";

        if (r.is_shop) {
          const s = shops.get(Number(r.shop_id)) || null;
          title = s?.name || `Shop #${r.shop_id}`;
          fallbackInitial = "S";
          imgUrl = s?.logo_url ? toAbsoluteUrl(s.logo_url) : null;
        } else {
          // Prefer peer_* from backend; fall back to users map
          let u = null;
          if (r.peer_username || r.peer_profile_pic) {
            u = {
              username: r.peer_username,
              profile_pic: r.peer_profile_pic,
            };
          } else {
            u = users.get(Number(r.peer_id)) || null;
          }

          title = u?.username || u?.display_name || "User";
          fallbackInitial = (title?.[0] || "U").toUpperCase();
          imgUrl = u?.profile_pic ? toAbsoluteUrl(u.profile_pic) : null;
        }

        const mediaPreview = previewFromMedia(r.media_url);
        const preview =
          mediaPreview || trim(r.text || "") || "Tap to open chat";

        const peerNum = Number(r.peer_id);
        const otherId = Number.isFinite(peerNum) ? peerNum : r.peer_id;

        return {
          ...r,
          _title: title,
          _preview: preview,
          _imgUrl: imgUrl,
          _initial: fallbackInitial,
          _otherId: otherId,
        };
      });

      setDecorated(dec);
    })();
  }, [me, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  /* -------- delete a conversation -------- */
  const handleDelete = async (event, row) => {
    event.stopPropagation();

    if (!token) {
      window.alert("Please sign in again to delete conversations.");
      return;
    }

    const confirmed = window.confirm(
      "Delete this conversation for you? This will remove it from your inbox."
    );
    if (!confirmed) return;

    try {
      setErr("");
      setDeletingId(row.id);

      const qs = row.shop_id
        ? `?shopId=${encodeURIComponent(row.shop_id)}`
        : row.listing_id
        ? `?listingId=${encodeURIComponent(row.listing_id)}`
        : "";

      const resp = await fetch(
        `${API_BASE}/api/messages/conversation/${row._otherId}${qs}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!resp.ok) {
        throw new Error(`Failed to delete conversation (${resp.status})`);
      }

      const meId = me?.id ?? me?.userId ?? null;

      // Optimistically remove from local state
      setRows((prev) =>
        prev.filter((x) => {
          const sender = x.sender_id;
          const recipient = x.recipient_id;
          let xPeer = null;
          if (meId != null) {
            if (sender === meId || Number(sender) === Number(meId)) {
              xPeer = recipient;
            } else {
              xPeer = sender;
            }
          } else {
            xPeer = recipient ?? sender;
          }
          const xPeerNum = Number(xPeer);
          const xPeerNorm = Number.isFinite(xPeerNum) ? xPeerNum : xPeer;

          const samePeer =
            xPeerNorm != null &&
            row._otherId != null &&
            String(xPeerNorm) === String(row._otherId);
          const sameShop = (x.shop_id || null) === (row.shop_id || null);
          const sameListing =
            (x.listing_id || null) === (row.listing_id || null);

          return !(samePeer && sameShop && sameListing);
        })
      );
    } catch (e) {
      console.error("delete conversation failed:", e);
      setErr(e.message || "Failed to delete conversation");
    } finally {
      setDeletingId(null);
    }
  };

  /* -------- search filter -------- */
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return decorated;
    return decorated.filter((r) =>
      `${r._title} ${r._preview} ${r._otherId ?? ""} ${r.shop_id ?? ""} ${
        r.listing_id ?? ""
      }`
        .toLowerCase()
        .includes(n)
    );
  }, [decorated, q]);

  /* -------- layout styles -------- */
  const pageStyle = {
    ...styles.page,
    paddingBottom: `calc(${SAB} + 80px)`,
    background: "#f1f5f9",
  };

  const headerStyle = {
    ...styles.header,
    position: "sticky",
    top: 0,
    zIndex: 100,
    paddingTop: `calc(${SAT} + 8px)`,
    paddingBottom: 8,
    minHeight: `calc(44px + ${SAT})`,
    marginBottom: 8,
    background: "linear-gradient(to bottom, #ffffff, #f8fafc)",
    borderBottom: "1px solid #e2e8f0",
  };

  const backBtnStyle = {
    ...styles.backBtn,
    position: "relative",
    top: "auto",
    marginTop: 0,
    marginBottom: 0,
    height: 44,
    width: 44,
    borderRadius: 22,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 22,
    lineHeight: 1,
    background: "rgba(15,23,42,0.04)",
    border: "none",
    boxShadow: "none",
    WebkitTapHighlightColor: "transparent",
    zIndex: 101,
  };

  const headerTitleStyle = {
    ...styles.headerTitle,
    lineHeight: "44px",
  };

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 640, margin: "0 auto" }}>
        {/* Header */}
        <div style={headerStyle}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={backBtnStyle}
            aria-label="Back"
          >
            ←
          </button>
          <div style={headerTitleStyle}>Messages</div>
          <div style={{ width: 40 }} />
        </div>

        {/* Search */}
        <div style={{ ...styles.tabsWrap, paddingTop: 0 }}>
          <div style={{ position: "relative", width: "100%" }}>
            <span
              style={{
                ...styles.searchIcon,
                left: 14,
                fontSize: 15,
                opacity: 0.7,
              }}
            >
              🔎
            </span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search…"
              style={{
                ...styles.marketSearch,
                fontSize: 15,
                minHeight: 40,
                borderRadius: 999,
                paddingLeft: 40,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
              }}
              inputMode="search"
              autoCorrect="off"
              autoCapitalize="none"
            />
          </div>
        </div>

        {/* List */}
        <div style={{ padding: 10 }}>
          {loading && <div style={styles.info}>Loading…</div>}

          {!!err && !loading && (
            <div
              style={{
                ...styles.info,
                color: "#b91c1c",
                background: "#fef2f2",
                borderRadius: 12,
                border: "1px solid #fecaca",
                padding: "8px 12px",
                textAlign: "center",
                marginBottom: 8,
              }}
            >
              {err}
            </div>
          )}

          {!loading && !err && filtered.length === 0 && (
            <div
              style={{
                ...styles.info,
                textAlign: "center",
                padding: "40px 20px",
                color: "#64748b",
              }}
            >
              <div style={{ fontSize: 32, marginBottom: 8 }}>💬</div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                No conversations yet
              </div>
              <div style={{ fontSize: 13 }}>
                Start chatting by opening a profile and tapping “Message”.
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: 8 }}>
            {filtered
              .filter((r) => r._otherId != null)
              .map((r) => {
                const qs = r.shop_id
                  ? `?shopId=${encodeURIComponent(r.shop_id)}`
                  : r.listing_id
                  ? `?listingId=${encodeURIComponent(r.listing_id)}`
                  : "";

                const isDeleting = deletingId === r.id;

                return (
                  <div
                    key={`row-${r.id}-${r._otherId}-${r.shop_id || "nos"}-${
                      r.listing_id || "nol"
                    }-${r.created_at}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`/chat/user/${r._otherId}${qs}`)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate(`/chat/user/${r._otherId}${qs}`);
                      }
                    }}
                    style={{
                      ...styles.marketCard,
                      display: "grid",
                      gridTemplateColumns: "52px 1fr auto",
                      alignItems: "center",
                      gap: 10,
                      cursor: "pointer",
                      padding: 10,
                      borderRadius: 16,
                      background: "#ffffff",
                      border: "1px solid #e2e8f0",
                      boxShadow: "0 1px 2px rgba(15,23,42,0.04)",
                    }}
                  >
                    {/* Avatar */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {r.shop_id ? (
                        <div style={circle}>
                          {r._imgUrl ? (
                            <img
                              src={r._imgUrl}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                              }}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.style.display = "none";
                              }}
                            />
                          ) : (
                            <span title="Shop">🏬</span>
                          )}
                        </div>
                      ) : r._imgUrl ? (
                        <div style={circle}>
                          <img
                            src={r._imgUrl}
                            alt=""
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                            }}
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        </div>
                      ) : (
                        <UserAvatar
                          src={r._imgUrl}
                          size={44}
                          alt={`${r._title} avatar`}
                        />
                      )}
                    </div>

                    {/* Text */}
                    <div style={{ textAlign: "left" }}>
                      <div
                        style={{
                          fontWeight: 800,
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{r._title}</span>
                        {r.shop_id && <span title="Shop">🏬</span>}
                        {r.listing_id && <span title="Listing">🛒</span>}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: "#64748b",
                          marginTop: 2,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          maxWidth: "100%",
                        }}
                      >
                        {r._preview}
                      </div>
                    </div>

                    {/* Time + delete */}
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "flex-end",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <div style={{ color: "#94a3b8" }}>
                        {timeAgo(r.created_at)}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleDelete(e, r)}
                        disabled={isDeleting}
                        style={{
                          border: "none",
                          padding: "4px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          cursor: isDeleting ? "default" : "pointer",
                          backgroundColor: "#fee2e2",
                          color: "#b91c1c",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isDeleting ? "Deleting…" : "Delete"}
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}
