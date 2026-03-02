// src/components/social/RequestsCenter.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { API_BASE } from "../../utils/apiBase"; // ← canonical API base

function getToken() {
  try {
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("authToken") ||
      localStorage.getItem("jwt") ||
      sessionStorage.getItem("token") ||
      sessionStorage.getItem("authToken") ||
      sessionStorage.getItem("jwt") ||
      (document.cookie.match(/(?:^|; )token=([^;]+)/)?.[1] ?? null)
    );
  } catch {
    return null;
  }
}

async function safeJSON(res) {
  try {
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("application/json")) return await res.json();
    return null;
  } catch {
    return null;
  }
}

/* ---------------- Normalizers ---------------- */

function normalizeOne(x, kindHint /* 'incoming'|'outgoing'|null */) {
  const requestId = x.id ?? x.request_id ?? x.req_id ?? null;
  const requesterId =
    x.requester_id ?? x.from_user_id ?? x.user_id ?? x.requesterId ?? null;
  const targetId = x.target_id ?? x.to_user_id ?? x.targetId ?? null;

  const rawStatus = x.status ?? x.state ?? "pending";
  const status = String(rawStatus).trim().toLowerCase();

  const requester_username =
    x.requester_username ?? x.from_username ?? x.user_name ?? null;
  const target_username = x.target_username ?? x.to_username ?? null;

  const requester_profile_pic =
    x.requester_profile_pic ?? x.from_profile_pic ?? x.requester_avatar ?? null;
  const target_profile_pic =
    x.target_profile_pic ?? x.to_profile_pic ?? x.target_avatar ?? null;

  return {
    requestId,
    requesterId,
    targetId,
    status,
    kind: kindHint ?? null,
    requester_username,
    target_username,
    requester_profile_pic,
    target_profile_pic,
  };
}

function normalizeRows(rows, kindHint) {
  const arr = Array.isArray(rows) ? rows : [];
  return arr
    .map((x) => normalizeOne(x, kindHint))
    .filter((r) => r.requestId && r.requesterId && r.targetId);
}

/* ---------------- Pending detector ---------------- */

function isPendingLike(status) {
  const s = String(status || "").trim().toLowerCase();
  return (
    s === "" ||
    s === "pending" ||
    s === "request" ||
    s === "requested" ||
    s === "awaiting" ||
    s === "await" ||
    s === "open"
  );
}

/* ---------------- tap guard (prevents ghost-click/bubbling) ---------------- */

function useTapGuard() {
  const last = useRef(0);
  return (fn) => (ev) => {
    const stop = (e) => {
      try {
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
      } catch {}
    };
    stop(ev?.nativeEvent || ev);
    stop(ev);

    const now = Date.now();
    if (now - last.current < 350) return;
    last.current = now;

    try {
      fn?.(ev);
    } catch {}
  };
}

/* ---------------- Component ---------------- */

export default function RequestsCenter() {
  const navigate = useNavigate();
  const token = getToken();

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const [incoming, setIncoming] = useState([]); // pending only
  const [outgoing, setOutgoing] = useState([]); // pending only
  const [users, setUsers] = useState({}); // id -> { id, username, profile_pic }
  const [meId, setMeId] = useState(null);

  const tap = useTapGuard();

  const auth = useMemo(
    () =>
      token
        ? { Authorization: `Bearer ${token}`, Accept: "application/json" }
        : { Accept: "application/json" },
    [token]
  );

  // endpoints we’ll try for listing
  const listCandidates = [
    "/api/follow/requests",
    "/follow/requests",
    "/api/requests/follow",
    "/requests/follow",
  ];

  // endpoints we’ll try to fetch "me"
  const meCandidates = ["/api/me", "/api/user-profile", "/me", "/user-profile"];

  async function fetchMeId() {
    for (const p of meCandidates) {
      try {
        const r = await fetch(`${API_BASE}${p}`, { headers: auth, credentials: "include" });
        if (!r.ok) continue;
        const j = await safeJSON(r);
        if (!j) continue;
        const id = j.id ?? j.user_id ?? j.userId ?? j.uid ?? null;
        if (id) return Number(id);
      } catch {}
    }
    return null;
  }

  async function probe(path, type /* 'incoming' | 'outgoing' | '' */) {
    const url = `${API_BASE}${path}${type ? `?type=${type}` : ""}`;
    try {
      const r = await fetch(url, { headers: auth, credentials: "include" });
      if (!r.ok) return null;
      const data = await safeJSON(r);
      if (!data) return null;

      if (Array.isArray(data)) return data;
      if (Array.isArray(data.requests)) return data.requests;
      if (type && Array.isArray(data[type])) return data[type];
      if (!type) {
        if (Array.isArray(data.incoming) || Array.isArray(data.outgoing)) {
          return data;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async function load() {
    if (!token) {
      navigate("/login", { replace: true });
      return;
    }
    setLoading(true);
    setErr("");

    const myId = await fetchMeId();
    setMeId(myId);

    let inc = null;
    let out = null;

    for (const path of listCandidates) {
      const rows = await probe(path, "incoming");
      if (rows) {
        inc = normalizeRows(rows, "incoming");
        break;
      }
    }
    for (const path of listCandidates) {
      const rows = await probe(path, "outgoing");
      if (rows) {
        out = normalizeRows(rows, "outgoing");
        break;
      }
    }

    if (inc == null && out == null) {
      for (const path of listCandidates) {
        const data = await probe(path, "");
        if (!data) continue;

        if (data && (Array.isArray(data.incoming) || Array.isArray(data.outgoing))) {
          inc = normalizeRows(data.incoming || [], "incoming");
          out = normalizeRows(data.outgoing || [], "outgoing");
          break;
        }

        if (Array.isArray(data)) {
          const all = normalizeRows(data, null);
          if (myId) {
            inc = all.filter((r) => Number(r.targetId) === Number(myId));
            out = all.filter((r) => Number(r.requesterId) === Number(myId));
          } else {
            inc = all;
            out = [];
          }
          break;
        }
      }
    }

    if (inc == null && out == null) {
      setErr("Couldn’t load follow requests.");
      setIncoming([]);
      setOutgoing([]);
      setLoading(false);
      return;
    }

    const onlyPending = (xs) => (xs || []).filter((r) => isPendingLike(r.status));
    inc = onlyPending(inc || []);
    out = onlyPending(out || []);

    setIncoming(inc);
    setOutgoing(out);

    const ids = new Set();
    inc.forEach((r) => {
      ids.add(r.requesterId);
      ids.add(r.targetId);
    });
    out.forEach((r) => {
      ids.add(r.requesterId);
      ids.add(r.targetId);
    });

    if (ids.size) {
      const idParam = encodeURIComponent(Array.from(ids).join(","));
      const userBasicsCandidates = [
        `/users/basic?ids=${idParam}`,
        `/api/users/basic?ids=${idParam}`,
        `/api/users-basic?ids=${idParam}`,
        `/users-basic?ids=${idParam}`,
      ];
      for (const path of userBasicsCandidates) {
        try {
          const r = await fetch(`${API_BASE}${path}`, { headers: auth, credentials: "include" });
          if (!r.ok) continue;
          const data = await safeJSON(r);
          if (data && typeof data === "object") {
            setUsers(data || {});
            break;
          }
        } catch {
          // continue
        }
      }
    }

    setLoading(false);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      await load();
      if (!alive) return;
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /* ---------------- actions (wrapped with tap guard) ---------------- */

  const accept = async (requestId) => {
    if (!token || !requestId) return;
    try {
      const r = await fetch(`${API_BASE}/api/follow/accept/${encodeURIComponent(requestId)}`, {
        method: "POST",
        headers: auth,
        credentials: "include",
      });
      if (!r.ok) {
        const j = await safeJSON(r);
        throw new Error(j?.error || `HTTP ${r.status}`);
      }
      setIncoming((xs) => xs.filter((x) => x.requestId !== requestId));
    } catch (e) {
      alert(`Couldn’t accept request.${e?.message ? `\n\n${e.message}` : ""}`);
    }
  };

  const decline = async (requestId) => {
    if (!token || !requestId) return;
    try {
      const r = await fetch(`${API_BASE}/api/follow/deny/${encodeURIComponent(requestId)}`, {
        method: "POST",
        headers: auth,
        credentials: "include",
      });
      if (!r.ok) {
        const j = await safeJSON(r);
        throw new Error(j?.error || `HTTP ${r.status}`);
      }
      setIncoming((xs) => xs.filter((x) => x.requestId !== requestId));
    } catch (e) {
      alert(`Couldn’t decline request.${e?.message ? `\n\n${e.message}` : ""}`);
    }
  };

  const cancelOutgoing = async (requestId, targetId) => {
    if (!token || !targetId) return;
    try {
      const r = await fetch(
        `${API_BASE}/api/users/${encodeURIComponent(targetId)}/follow`,
        { method: "DELETE", headers: auth, credentials: "include" }
      );
      if (!r.ok) {
        const j = await safeJSON(r);
        throw new Error(j?.error || `HTTP ${r.status}`);
      }
      setOutgoing((xs) => xs.filter((x) => x.requestId !== requestId));
    } catch (e) {
      alert(`Couldn’t cancel request.${e?.message ? `\n\n${e.message}` : ""}`);
    }
  };

  /* ---------------- render helpers ---------------- */

  function displayFor(row) {
    const id = row.kind === "incoming" ? row.requesterId : row.targetId;
    const u = users[id] || {};
    const username =
      (row.kind === "incoming"
        ? row.requester_username
        : row.target_username) ||
      u.username ||
      "user";
    const avatar =
      (row.kind === "incoming"
        ? row.requester_profile_pic
        : row.target_profile_pic) ||
      u.profile_pic ||
      "/default-profile.png";
    return { username, avatar };
  }

  /* ---------------- render ---------------- */

  if (loading) return <div style={s.wrap}>Loading…</div>;
  if (err)
    return (
      <div style={s.wrap}>
        <div style={{ marginBottom: 8 }}>{err}</div>
        <button type="button" style={s.reload} onClick={tap(load)}>
          Reload
        </button>
      </div>
    );

  return (
    <div style={s.page} data-page="requests">
      <header style={s.header}>
        <button
          type="button"
          style={s.backBtn}
          onPointerDown={tap(() => navigate(-1))}
          onTouchStart={tap(() => navigate(-1))}
          onClick={tap(() => navigate(-1))}
          aria-label="Back"
        >
          ←
        </button>
        <h2 style={s.title}>Follow Requests</h2>
        <button
          type="button"
          style={s.reload}
          onPointerDown={tap(load)}
          onTouchStart={tap(load)}
          onClick={tap(load)}
          title="Reload"
        >
          ⟳
        </button>
      </header>

      <section style={s.section}>
        <h3 style={s.h3}>Incoming</h3>
        {incoming.length === 0 ? (
          <div style={s.empty}>No pending requests.</div>
        ) : (
          incoming.map((r) => {
            const { username, avatar } = displayFor(r);
            return (
              <div
                key={r.requestId}
                style={s.row}
                onClick={(e) => {
                  e.stopPropagation?.();
                }}
              >
                <img
                  src={avatar}
                  alt=""
                  style={s.avatar}
                  onError={(e) => {
                    if (!e.currentTarget.dataset.fallback) {
                      e.currentTarget.src = "/default-profile.png";
                      e.currentTarget.dataset.fallback = "1";
                    }
                  }}
                />
                <div style={{ flex: 1 }}>
                  <div style={s.uname}>@{username}</div>
                </div>
                <button
                  type="button"
                  onPointerDown={tap(() => decline(r.requestId))}
                  onTouchStart={tap(() => decline(r.requestId))}
                  onClick={tap(() => decline(r.requestId))}
                  style={s.decline}
                  title="Decline"
                >
                  ✖️
                </button>
                <button
                  type="button"
                  onPointerDown={tap(() => accept(r.requestId))}
                  onTouchStart={tap(() => accept(r.requestId))}
                  onClick={tap(() => accept(r.requestId))}
                  style={s.accept}
                  title="Accept"
                >
                  ✔️
                </button>
              </div>
            );
          })
        )}
      </section>

      <section style={s.section}>
        <h3 style={s.h3}>Sent</h3>
        {outgoing.length === 0 ? (
          <div style={s.empty}>No pending sent requests.</div>
        ) : (
          outgoing.map((r) => {
            const { username, avatar } = displayFor(r);
            return (
              <div
                key={`out-${r.requestId}`}
                style={s.row}
                onClick={(e) => e.stopPropagation?.()}
              >
                <img
                  src={avatar}
                  alt=""
                  style={s.avatar}
                  onError={(e) => {
                    if (!e.currentTarget.dataset.fallback) {
                      e.currentTarget.src = "/default-profile.png";
                      e.currentTarget.dataset.fallback = "1";
                    }
                  }}
                />
                <div style={{ flex: 1 }}>
                  <div style={s.uname}>@{username}</div>
                </div>
                <button
                  type="button"
                  onPointerDown={tap(() => cancelOutgoing(r.requestId, r.targetId))}
                  onTouchStart={tap(() => cancelOutgoing(r.requestId, r.targetId))}
                  onClick={tap(() => cancelOutgoing(r.requestId, r.targetId))}
                  style={s.decline}
                  title="Cancel request"
                >
                  Cancel
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}

/* ---------------- styles ---------------- */

const s = {
  page: {
    padding: 12,
    paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
    touchAction: "manipulation",
    WebkitUserSelect: "none",
    userSelect: "none",
    background: "#f8fafc",
    minHeight: "var(--vvh, 100dvh)",
  },
  header: {
    display: "grid",
    gridTemplateColumns: "32px 1fr 32px",
    alignItems: "center",
    padding: "6px 4px 10px",
    position: "sticky",
    top: 0,
    background: "#fff",
    zIndex: 2,
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
    touchAction: "manipulation",
    WebkitTapHighlightColor: "transparent",
  },
  reload: {
    width: 32,
    height: 32,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
    touchAction: "manipulation",
    WebkitTapHighlightColor: "transparent",
  },
  title: { margin: 0, textAlign: "center", fontSize: 18 },
  section: {
    background: "#fff",
    borderRadius: 12,
    padding: 12,
    margin: "8px 0",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },
  h3: { margin: "4px 0 10px 0", fontSize: 16 },
  empty: { color: "#6b7280", padding: "8px 0 8px 4px" },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: 10,
    border: "1px solid #eee",
    borderRadius: 12,
    background: "#fff",
    marginBottom: 8,
    touchAction: "manipulation",
    WebkitTapHighlightColor: "transparent",
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: "50%",
    objectFit: "cover",
    pointerEvents: "none",
  },
  uname: { fontWeight: 700, fontSize: 14, color: "#0f172a" },
  accept: {
    border: "1px solid #10b981",
    background: "#ecfdf5",
    borderRadius: 10,
    padding: "6px 10px",
    cursor: "pointer",
    touchAction: "manipulation",
    WebkitTapHighlightColor: "transparent",
  },
  decline: {
    border: "1px solid #ef4444",
    background: "#fef2f2",
    borderRadius: 10,
    padding: "6px 10px",
    cursor: "pointer",
    marginRight: 6,
    touchAction: "manipulation",
    WebkitTapHighlightColor: "transparent",
  },
  wrap: { padding: 16 },
};
