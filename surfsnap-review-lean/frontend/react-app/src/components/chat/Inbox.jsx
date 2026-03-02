// src/components/chat/Inbox.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import styles from "../market/styles";
import { API_BASE, toAbsoluteUrl } from "../market/utils";
import UserAvatar from "../common/UserAvatar"; // ✅ NEW

/* helpers */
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
const trim = (s, n = 120) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s) || "";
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
  if (u.endsWith(".webm")) return "🎤 Voice message";
  if (/\.(png|jpg|jpeg|webp|gif|heic|heif)$/.test(u)) return "🖼️ Photo";
  return "📎 Attachment";
};

export default function Inbox() {
  const navigate = useNavigate();
  const token = localStorage.getItem("token") || null;

  const [me, setMe] = useState(null);
  const [rows, setRows] = useState([]);
  const [decorated, setDecorated] = useState([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);

  /* 1) who am I */
  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const meJson = await r.json();
          setMe(meJson);
          console.log("👤 /api/user-profile →", meJson);
        }
      } catch (e) {
        console.warn("⚠️ failed /api/user-profile", e);
      }
    })();
  }, [token]);

  /* 2) summary */
  useEffect(() => {
    if (!token) return;
    (async () => {
      setLoading(true);
      try {
        const r = await fetch(`${API_BASE}/api/messages/summary`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = r.ok ? await r.json() : [];
        console.log("📥 /messages/summary →", data);
        setRows(Array.isArray(data) ? data : []);
      } catch (e) {
        console.warn("⚠️ failed /messages/summary", e);
        setRows([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  /* util: fetch users (batch then per-id fallback) */
  const fetchUserMap = async (ids) => {
    const out = new Map();
    const uniq = [...new Set(ids.filter((x) => Number.isFinite(x)))];
    if (!uniq.length) return out;

    // try batch; ok if 404 (route might not exist)
    try {
      const qs = uniq.join(",");
      const r = await fetch(
        `${API_BASE}/api/users/basic?ids=${encodeURIComponent(qs)}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (r.ok) {
        const list = await r.json(); // accept array or map-like
        if (Array.isArray(list)) {
          for (const u of list) out.set(Number(u.id), u);
        } else if (list && typeof list === "object") {
          for (const [k, v] of Object.entries(list)) out.set(Number(k), v);
        }
      }
    } catch (_) {
      /* ignore */
    }

    // fill gaps per-id
    const missing = uniq.filter((id) => !out.has(id));
    for (const id of missing) {
      try {
        const r = await fetch(`${API_BASE}/api/users/${id}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (r.ok) {
          const u = await r.json();
          out.set(Number(u.id), u);
        }
      } catch (_) {
        /* ignore */
      }
    }
    return out;
  };

  /* util: fetch shops */
  const fetchShopMap = async (shopIds) => {
    const out = new Map();
    const uniq = [...new Set(shopIds.filter(Boolean))];
    for (const id of uniq) {
      try {
        const r = await fetch(`${API_BASE}/api/shops/${id}`);
        if (r.ok) out.set(id, await r.json());
      } catch (_) {}
    }
    return out;
  };

  /* 3) decorate AFTER we know me + rows */
  useEffect(() => {
    if (!me || !rows.length) {
      setDecorated([]);
      return;
    }

    (async () => {
      // compute peer id; drop self→self rows
      const withPeer = rows
        .map((r) => {
          const peer_id = r.sender_id === me.id ? r.receiver_id : r.sender_id;
          return { ...r, peer_id, is_shop: !!r.shop_id };
        })
        .filter((r) => Number.isFinite(r.peer_id) && r.peer_id !== me.id);

      const userIds = withPeer
        .filter((r) => !r.is_shop)
        .map((r) => r.peer_id)
        .filter(Boolean);
      const shopIds = withPeer
        .filter((r) => r.is_shop)
        .map((r) => r.shop_id)
        .filter(Boolean);

      // fetch maps
      const [users, shops] = await Promise.all([
        fetchUserMap(userIds),
        fetchShopMap(shopIds),
      ]);

      const dec = withPeer.map((r) => {
        let title = "Conversation";
        let imgUrl = null;
        let fallbackInitial = "C";

        if (r.is_shop) {
          const s = shops.get(r.shop_id) || null;
          title = s?.name || `Shop #${r.shop_id}`;
          fallbackInitial = "S";
          imgUrl = s?.logo_url ? toAbsoluteUrl(s.logo_url) : null;
        } else {
          const u = users.get(Number(r.peer_id)) || null;
          title = u?.username || "User";
          fallbackInitial = (u?.username?.[0] || "U").toUpperCase();
          imgUrl = u?.profile_pic ? toAbsoluteUrl(u.profile_pic) : null;
        }

        const mediaPreview = previewFromMedia(r.media_url);
        const preview =
          mediaPreview || trim(r.message_text || "") || "Tap to open chat";

        return {
          ...r,
          _title: title,
          _preview: preview,
          _imgUrl: imgUrl, // may be null
          _initial: fallbackInitial,
          _otherId: r.peer_id,
        };
      });

      setDecorated(dec);
    })();
  }, [me, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  /* search */
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return decorated;
    return decorated.filter((r) =>
      `${r._title} ${r._preview} ${r._otherId ?? ""} ${r.shop_id ?? ""}`
        .toLowerCase()
        .includes(n)
    );
  }, [decorated, q]);

  /* render */
  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <button onClick={() => navigate("/profile")} style={styles.backBtn}>
          ←
        </button>
        <div style={styles.headerTitle}>Messages</div>
        <div style={{ width: 40 }} />
      </div>

      <div style={styles.tabsWrap}>
        <div style={{ position: "relative", width: "100%" }}>
          <span style={styles.searchIcon}>🔎</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by user, shop, or listing…"
            style={styles.marketSearch}
          />
        </div>
      </div>

      <div style={{ padding: 10 }}>
        {loading && <div style={styles.info}>Loading…</div>}
        {!loading && filtered.length === 0 && (
          <div style={styles.info}>No conversations yet.</div>
        )}

        <div style={{ display: "grid", gap: 8 }}>
          {filtered
            .filter((r) => Number.isFinite(r._otherId) && r._otherId !== me?.id)
            .map((r) => (
              <button
                key={`row-${r.id}-${r._otherId}-${r.shop_id || "nos"}-${
                  r.created_at
                }`}
                onClick={() =>
                  navigate(`/chat/${r._otherId}`, {
                    state: r.is_shop ? { shopId: r.shop_id } : {},
                  })
                }
                style={{
                  ...styles.marketCard,
                  display: "grid",
                  gridTemplateColumns: "52px 1fr auto",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                {/* avatar */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {r.is_shop ? (
                    // Keep shops using logo or 🏬 fallback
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
                  ) : (
                    // ✅ Users use the shared avatar with silhouette fallback
                    <UserAvatar
                      src={r._imgUrl /* absolute ok; fallback handled */}
                      size={44}
                      alt={`${r._title} avatar`}
                    />
                  )}
                </div>

                {/* text */}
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
                    {r.is_shop && <span title="Shop">🏬</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                    {r._preview}
                  </div>
                </div>

                {/* time */}
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  {timeAgo(r.created_at)}
                </div>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
