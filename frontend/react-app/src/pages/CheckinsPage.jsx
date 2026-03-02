// src/pages/CheckinsPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

function timeAgo(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function getMediaUrl(path) {
  if (!path) return "";
  const p = String(path).trim();
  if (!p) return "";
  if (p.startsWith("http://") || p.startsWith("https://")) return p;
  const clean = p.startsWith("/") ? p.slice(1) : p;
  return `${API_BASE}/${encodeURI(clean)}`;
}

function pickUsers(payload) {
  // ✅ supports: [...] OR {users:[...]} OR {data:{users:[...]}}
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.users)) return payload.users;
  if (Array.isArray(payload?.data?.users)) return payload.data.users;
  return [];
}

/**
 * CheckinsPage (improved)
 *
 * - Removes redundant header section by NOT using SpotCheckinsCard here
 * - Fetches from /api/public/check-ins first; falls back to /api/surfers/check-ins if logged in
 * - Fixes iPhone overflow with safe-area padding + maxWidth + overflowX hidden + boxSizing
 */
export default function CheckinsPage() {
  const location = useLocation();
  const navigate = useNavigate();

  const qs = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const sportRaw = (qs.get("sport") || qs.get("type") || "surf").toLowerCase();
  const sport = ["ski", "snow", "snowboard", "snowboarding"].includes(sportRaw) ? "ski" : "surf";

  const spotKey =
    qs.get("spotKey") || qs.get("spot_key") || qs.get("spot") || qs.get("id") || "";
  const spotName = qs.get("spotName") || qs.get("name") || "Spot";
  const windowHours = Number(qs.get("windowHours") || qs.get("hours") || 4);

  const from = qs.get("from") || "";
  const checkedInFlag = qs.get("checkedIn") === "1" || qs.get("checkedIn") === "true";

  const [bannerOpen, setBannerOpen] = useState(checkedInFlag);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const safeBack = () => {
    if (from && from.startsWith("/")) {
      navigate(from, { replace: true });
      return;
    }
    navigate(sport === "ski" ? "/skimap" : "/surfmap", { replace: true });
  };

  async function fetchPublic({ showSpinner } = { showSpinner: false }) {
    const hours = Number.isFinite(windowHours) ? windowHours : 4;

    const url = new URL(`${API_BASE}/api/public/check-ins`);
    url.searchParams.set("spotKey", spotKey);
    url.searchParams.set("hours", String(hours));

    const res = await fetch(url.toString(), { method: "GET" });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function fetchAuthed({ showSpinner } = { showSpinner: false }) {
    const token = localStorage.getItem("token");
    if (!token) return { ok: false, status: 401, data: {} };

    const hours = Number.isFinite(windowHours) ? windowHours : 4;

    const url = new URL(`${API_BASE}/api/surfers/check-ins`);
    url.searchParams.set("spotKey", spotKey);
    url.searchParams.set("hours", String(hours));
    url.searchParams.set("includeSelf", "true");

    const res = await fetch(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function fetchCheckins({ showSpinner = false } = {}) {

    if (!spotKey) return;

    try {
      setError("");
      if (showSpinner) setRefreshing(true);
      else setLoading(true);

      // 1) Try public endpoint first
      const pub = await fetchPublic({ showSpinner });
      let list = pickUsers(pub.data);

      // If public endpoint failed OR returned empty, try authed endpoint (if logged in)
      if ((!pub.ok || list.length === 0) && localStorage.getItem("token")) {
        const authed = await fetchAuthed({ showSpinner });
        if (authed.ok) {
          const authedList = pickUsers(authed.data);
          if (authedList.length) list = authedList;
        }
      }

      // If the public endpoint returns non-200, show meaningful error (unless we got authed data)
      if (list.length === 0 && !pub.ok) {
        throw new Error(pub.data?.error || "Failed to load check-ins");
      }

      setRows(list);
    } catch (e) {
      setError(e?.message || "Failed to load check-ins");
      setRows([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function handleCheckout() {
    const token = localStorage.getItem("token");
    if (!token) {
      alert("⚠️ Please log in first.");
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/surfers/check-out`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ spotKey }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Check out failed");

      setBannerOpen(true);
      await fetchCheckins({ showSpinner: true });
    } catch (e) {
      alert(e?.message || "Check out failed");
    }
  }

  useEffect(() => {
    fetchCheckins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotKey, windowHours]);

  if (!spotKey) {
    return (
      <div style={styles.page}>
        <div style={styles.container}>
          <h2 style={{ margin: 0 }}>Check-ins</h2>
          <p style={{ marginTop: 8, opacity: 0.75 }}>
            Missing spotKey. Please open Check-ins from a spot.
          </p>
          <button onClick={safeBack} style={styles.primaryBtn}>
            Back to map
          </button>
        </div>
      </div>
    );
  }

  const count = rows.length;

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        {/* Header */}
        <div style={styles.headerRow}>
          <button onClick={safeBack} aria-label="Back" style={styles.backBtn}>
            ←
          </button>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={styles.kicker}>Check-ins</div>
            <div style={styles.title} title={spotName}>
              {spotName}
            </div>
          </div>
        </div>

        {/* Banner */}
        {bannerOpen && (
          <div style={styles.banner} role="status" aria-live="polite">
            <div style={{ fontWeight: 900 }}>
              {checkedInFlag ? "✅ You’re checked in" : "✅ Updated"}
            </div>
            <div style={{ opacity: 0.85, fontSize: 13 }}>
              This page only shows users who choose to be visible.
            </div>
            <button onClick={() => setBannerOpen(false)} style={styles.bannerClose} aria-label="Dismiss">
              ✕
            </button>
          </div>
        )}

        {/* Main Card */}
        <div style={styles.card}>
          <div style={styles.cardTop}>
            <div style={{ minWidth: 0 }}>
              <div style={styles.cardTitle}>Who’s here now</div>
              <div style={styles.cardSub}>
                {loading ? "Loading…" : `${count} ${count === 1 ? "person" : "people"} checked in`}
              </div>
            </div>

            <div style={styles.actions}>
              <button
                onClick={handleCheckout}
                style={{ ...styles.pillBtn, ...styles.dangerPill }}
                disabled={refreshing || loading}
              >
                Check out
              </button>
              <button
                onClick={() => fetchCheckins({ showSpinner: true })}
                style={styles.pillBtn}
                disabled={refreshing || loading}
              >
                {refreshing ? "Refreshing…" : "↻ Refresh"}
              </button>
            </div>
          </div>

          {/* Body */}
          {error ? (
            <div style={styles.stateText}>
              <div style={{ fontWeight: 900, marginBottom: 6 }}>Couldn’t load check-ins</div>
              <div style={{ opacity: 0.8 }}>{error}</div>
              <button
                onClick={() => fetchCheckins({ showSpinner: true })}
                style={{ ...styles.pillBtn, marginTop: 12 }}
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <div style={styles.stateText}>Loading check-ins…</div>
          ) : rows.length === 0 ? (
            <div style={styles.stateText}>
              Nobody visible right now.
              <div style={{ marginTop: 6, opacity: 0.75, fontSize: 13 }}>
                (Users can choose whether they appear here.)
              </div>
            </div>
          ) : (
            <div style={styles.list}>
              {rows.map((u) => {
                const userId = u?.id;
                const username = u?.username || "Surfer";
                const pic = getMediaUrl(u?.profile_pic);
                const ago = timeAgo(u?.last_seen_at);

                return (
                  <button
                    key={String(userId ?? username)}
                    type="button"
                    onClick={() => userId && navigate(`/profile/${userId}`)}
                    style={styles.rowBtn}
                  >
                    <img
                      src={pic || `${API_BASE}/uploads/default-profile.png`}
                      alt=""
                      style={styles.avatar}
                      onError={(e) => {
                        e.currentTarget.src = `${API_BASE}/uploads/default-profile.png`;
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                      <div style={styles.rowName}>{username}</div>
                      <div style={styles.rowMeta}>{ago}</div>
                    </div>
                    <div style={styles.chev}>›</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ height: 90 }} />
      </div>
    </div>
  );
}

const styles = {
  page: {
    width: "100%",
    minHeight: "100vh",
    overflowX: "hidden",
    boxSizing: "border-box",
    paddingLeft: "max(16px, env(safe-area-inset-left))",
    paddingRight: "max(16px, env(safe-area-inset-right))",
    paddingTop: "max(12px, env(safe-area-inset-top))",
  },
  container: {
    width: "100%",
    maxWidth: 560,
    margin: "0 auto",
    boxSizing: "border-box",
  },

  headerRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    marginBottom: 12,
    boxSizing: "border-box",
    width: "100%",
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    border: "1px solid #ddd",
    background: "#fff",
    fontSize: 18,
    cursor: "pointer",
    flex: "0 0 auto",
  },
  kicker: { fontSize: 12, opacity: 0.7, marginBottom: 2 },
  title: {
    fontSize: 22,
    fontWeight: 900,
    lineHeight: 1.15,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },

  banner: {
    position: "relative",
    borderRadius: 16,
    border: "1px solid #d1fae5",
    background: "#ecfdf5",
    padding: "12px 44px 12px 12px",
    marginBottom: 12,
    boxSizing: "border-box",
  },
  bannerClose: {
    position: "absolute",
    right: 10,
    top: 10,
    width: 28,
    height: 28,
    borderRadius: 10,
    border: "1px solid #bbf7d0",
    background: "#fff",
    cursor: "pointer",
    fontWeight: 900,
    lineHeight: "26px",
  },

  card: {
    width: "100%",
    borderRadius: 18,
    border: "1px solid #e5e7eb",
    background: "#fff",
    boxShadow: "0 10px 24px rgba(0,0,0,.06)",
    boxSizing: "border-box",
    overflow: "hidden",
  },
  cardTop: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: 14,
    borderBottom: "1px solid #f1f5f9",
    boxSizing: "border-box",
  },
  cardTitle: { fontSize: 16, fontWeight: 900 },
  cardSub: { fontSize: 13, opacity: 0.75, marginTop: 2 },

  actions: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flex: "0 0 auto",
  },
  pillBtn: {
    padding: "10px 12px",
    borderRadius: 999,
    border: "1px solid #e5e7eb",
    background: "#fff",
    fontWeight: 900,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  dangerPill: {
    border: "1px solid #fecaca",
    background: "#fff1f2",
    color: "#9f1239",
  },

  stateText: {
    padding: 16,
    textAlign: "center",
    opacity: 0.85,
    boxSizing: "border-box",
  },

  list: {
    display: "flex",
    flexDirection: "column",
    padding: 12,
    gap: 10,
    boxSizing: "border-box",
  },
  rowBtn: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    border: "1px solid #eef2f7",
    background: "#fff",
    cursor: "pointer",
    boxSizing: "border-box",
    textAlign: "left",
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 999,
    objectFit: "cover",
    border: "1px solid #e5e7eb",
    flex: "0 0 auto",
  },
  rowName: {
    fontWeight: 900,
    fontSize: 16,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  rowMeta: { fontSize: 13, opacity: 0.7, marginTop: 2 },
  chev: { fontSize: 22, opacity: 0.5, paddingLeft: 6 },

  primaryBtn: {
    marginTop: 12,
    padding: "10px 12px",
    borderRadius: 12,
    border: "1px solid #ddd",
    background: "#fff",
    fontWeight: 800,
    cursor: "pointer",
  },
};
