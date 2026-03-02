// src/components/SpotCheckinsCard.jsx
import React, { useEffect, useMemo, useState } from "react";
import { get } from "../lib/http";
import { API_BASE } from "../utils/apiBase";

function timeAgo(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMs = Date.now() - ts;
  const s = Math.floor(diffMs / 1000);
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function normalizeUrl(path) {
  if (!path) return "";
  const p = String(path).trim();
  if (!p) return "";
  if (p.startsWith("http://") || p.startsWith("https://")) return p;
  const clean = p.startsWith("/") ? p : `/${p}`;
  return `${API_BASE}${clean}`;
}

function AvatarStack({ users }) {
  const list = Array.isArray(users) ? users.slice(0, 5) : [];
  const size = 22;
  const overlap = 8;

  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      {list.map((u, idx) => (
        <div
          key={u.id ?? idx}
          style={{
            width: size,
            height: size,
            borderRadius: 999,
            overflow: "hidden",
            border: "2px solid #fff",
            background: "#f3f4f6",
            marginLeft: idx === 0 ? 0 : -overlap,
            boxShadow: "0 2px 6px rgba(0,0,0,.05)",
            flex: "0 0 auto",
          }}
          title={String(u.username || "User")}
        >
          {u.profile_pic ? (
            <img
              src={normalizeUrl(u.profile_pic)}
              alt={String(u.username || "User")}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function SkeletonRow() {
  return (
    <div
      style={{
        border: "1px solid #eef2f7",
        borderRadius: 14,
        padding: 10,
        display: "flex",
        alignItems: "center",
        gap: 10,
        background: "#fff",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 999,
          background: "#f3f4f6",
          flex: "0 0 auto",
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ height: 12, width: "55%", background: "#f3f4f6", borderRadius: 8 }} />
        <div
          style={{
            height: 10,
            width: "30%",
            background: "#f3f4f6",
            borderRadius: 8,
            marginTop: 8,
          }}
        />
      </div>
    </div>
  );
}

/**
 * SpotCheckinsCard
 *
 * Default behavior now hides the redundant summary header (live/last 4h/etc).
 *
 * Props:
 * - hideSummaryHeader (default true): removes the big collapsible header section entirely
 * - defaultExpanded (default true): keeps panel open
 */
export default function SpotCheckinsCard({
  spotKey,
  spotName,
  windowHours = 4,
  onOpenProfile,
  defaultExpanded = true,
  hideSummaryHeader = true, // ✅ NEW default: hides the redundant section
}) {
  const [expanded, setExpanded] = useState(!!defaultExpanded);

  const [users, setUsers] = useState([]);
  const [selfInfo, setSelfInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const [busyCheckout, setBusyCheckout] = useState(false);
  const [infoToast, setInfoToast] = useState("");

  const label = useMemo(() => String(spotName || spotKey || "").trim(), [spotName, spotKey]);

  async function fetchCheckins() {
    if (!spotKey) return;
    setLoading(true);
    setErr("");

    try {
      const qs = new URLSearchParams({
        spotKey: String(spotKey),
        includeSelf: "true",
        hours: String(windowHours),
      });

      const data = await get(`/api/surfers/check-ins?${qs.toString()}`);

      const list = Array.isArray(data?.users)
        ? data.users
        : Array.isArray(data)
        ? data
        : [];
      setUsers(list);

      const self =
        data?.self ||
        (typeof data?.selfCheckedIn === "boolean"
          ? { isCheckedIn: data.selfCheckedIn }
          : null);

      setSelfInfo(self || null);
    } catch (e) {
      const status = e?.status;
      if (status === 401 || status === 403) {
        setUsers([]);
        setSelfInfo(null);
        setErr("");
      } else {
        setUsers([]);
        setSelfInfo(null);
        setErr("Couldn’t load check-ins.");
      }
    } finally {
      setLoading(false);
    }
  }

  async function postJson(path, body) {
    const token =
      localStorage.getItem("token") ||
      localStorage.getItem("authToken") ||
      localStorage.getItem("jwt") ||
      sessionStorage.getItem("token") ||
      sessionStorage.getItem("authToken") ||
      sessionStorage.getItem("jwt") ||
      "";

    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body || {}),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const error = new Error(text || `Request failed (${res.status})`);
      error.status = res.status;
      throw error;
    }

    return res.json().catch(() => ({}));
  }

  async function handleCheckout() {
    if (!spotKey) return;
    if (busyCheckout) return;

    setBusyCheckout(true);
    setErr("");
    setInfoToast("");

    try {
      await postJson("/api/surfers/check-out", { spotKey: String(spotKey) });
      setInfoToast("✅ Checked out");
      await fetchCheckins();
    } catch (e) {
      const status = e?.status;
      if (status === 404) setErr("Check-out isn’t enabled yet (missing backend endpoint).");
      else if (status === 401 || status === 403) setErr("Please log in again to check out.");
      else setErr("Couldn’t check out. Try again.");
    } finally {
      setBusyCheckout(false);
      // ✅ clear toast reliably
      setTimeout(() => setInfoToast(""), 2000);
    }
  }

  useEffect(() => {
    setExpanded(!!defaultExpanded);
    setUsers([]);
    setSelfInfo(null);
    setErr("");
    setInfoToast("");
    if (spotKey) fetchCheckins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotKey, windowHours]);

  if (!spotKey) return null;

  const count = users?.length || 0;

  // infer self checked-in if needed
  let inferredSelfCheckedIn = false;
  try {
    const myId = localStorage.getItem("userId") || sessionStorage.getItem("userId") || "";
    if (myId && users?.some((u) => String(u.id) === String(myId))) inferredSelfCheckedIn = true;
  } catch {}
  const selfCheckedIn =
    typeof selfInfo?.isCheckedIn === "boolean" ? selfInfo.isCheckedIn : inferredSelfCheckedIn;

  // ✅ If we hide the summary header, we still want the panel open
  const showPanel = hideSummaryHeader ? true : expanded;

  return (
    <section
      style={{
        margin: "12px 0 14px",
        width: "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        overflowX: "hidden",
      }}
      aria-label="Check-ins"
    >
      {/* ✅ OPTIONAL summary header (removed by default) */}
      {!hideSummaryHeader && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{
            width: "100%",
            padding: "12px 12px",
            borderRadius: 16,
            border: "1px solid #e5e7eb",
            background: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            cursor: "pointer",
            textAlign: "left",
            WebkitTapHighlightColor: "transparent",
            boxShadow: "0 6px 16px rgba(0,0,0,.04)",
            boxSizing: "border-box",
          }}
          aria-expanded={expanded}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 900, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              📍 Check-ins · {label || "Spot"}
            </div>
            <div style={{ marginTop: 6, fontSize: 12, opacity: 0.75 }}>
              {loading ? "Loading…" : `${count} checked in`}
              {selfCheckedIn ? " · you’re checked in" : ""}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {!loading && users?.length ? <AvatarStack users={users} /> : null}
            <span style={{ fontSize: 12, fontWeight: 900, opacity: 0.7 }}>
              {expanded ? "Hide" : "View"}{" "}
              <span aria-hidden style={{ marginLeft: 4 }}>
                {expanded ? "▲" : "▼"}
              </span>
            </span>
          </div>
        </button>
      )}

      {/* Panel */}
      {showPanel && (
        <div
          style={{
            marginTop: hideSummaryHeader ? 0 : 10,
            border: "1px solid #e5e7eb",
            borderRadius: 16,
            background: "#ffffff",
            overflow: "hidden",
            boxShadow: "0 10px 28px rgba(0,0,0,.08)",
            boxSizing: "border-box",
          }}
        >
          {/* Top bar */}
          <div
            style={{
              padding: "12px 12px",
              borderBottom: "1px solid #eef2f7",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              boxSizing: "border-box",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 900, fontSize: 13 }}>Who’s here now</div>
              <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
                Tap a profile to view · updates on refresh
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" }}>
              {selfCheckedIn ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleCheckout();
                  }}
                  disabled={busyCheckout}
                  style={{
                    borderRadius: 999,
                    border: "1px solid #fecaca",
                    background: busyCheckout ? "#fff" : "#fff1f2",
                    padding: "7px 10px",
                    fontSize: 12,
                    fontWeight: 900,
                    cursor: busyCheckout ? "default" : "pointer",
                    whiteSpace: "nowrap",
                    color: "#9f1239",
                    opacity: busyCheckout ? 0.7 : 1,
                  }}
                  title="Check out of this spot"
                >
                  {busyCheckout ? "Checking out…" : "Check out"}
                </button>
              ) : null}

              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  fetchCheckins();
                }}
                style={{
                  borderRadius: 999,
                  border: "1px solid #e5e7eb",
                  background: "#fff",
                  padding: "7px 10px",
                  fontSize: 12,
                  fontWeight: 900,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                ↻ Refresh
              </button>
            </div>
          </div>

          {/* Messages */}
          {(infoToast || err) && (
            <div style={{ padding: "10px 12px", boxSizing: "border-box" }}>
              {infoToast ? (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 14,
                    border: "1px solid #bbf7d0",
                    background: "#f0fdf4",
                    color: "#166534",
                    fontSize: 12,
                    fontWeight: 900,
                  }}
                >
                  {infoToast}
                </div>
              ) : null}

              {err ? (
                <div
                  style={{
                    marginTop: infoToast ? 8 : 0,
                    padding: "10px 12px",
                    borderRadius: 14,
                    border: "1px solid #fecaca",
                    background: "#fff1f2",
                    color: "#9f1239",
                    fontSize: 12,
                    fontWeight: 800,
                  }}
                >
                  {err}
                </div>
              ) : null}
            </div>
          )}

          {/* Body */}
          <div style={{ padding: "10px 12px", boxSizing: "border-box" }}>
            {loading ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <SkeletonRow />
                <SkeletonRow />
                <SkeletonRow />
              </div>
            ) : users.length === 0 ? (
              <div
                style={{
                  border: "1px dashed #e5e7eb",
                  background: "#fafafa",
                  borderRadius: 16,
                  padding: 14,
                  boxSizing: "border-box",
                }}
              >
                <div style={{ fontWeight: 900, fontSize: 13, marginBottom: 6 }}>
                  No one is checked in yet
                </div>
                <div style={{ fontSize: 12, opacity: 0.75, lineHeight: 1.35 }}>
                  Check-ins are optional and expire automatically. If you’re at this spot,
                  use the Check-in button from the spot popup on the map.
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {users.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => onOpenProfile?.(u.id)}
                    style={{
                      width: "100%",
                      border: "1px solid #eef2f7",
                      background: "#fff",
                      borderRadius: 16,
                      padding: "10px 10px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      textAlign: "left",
                      WebkitTapHighlightColor: "transparent",
                      boxShadow: "0 4px 12px rgba(0,0,0,.04)",
                      boxSizing: "border-box",
                    }}
                    title={String(u.username || "")}
                  >
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 999,
                        overflow: "hidden",
                        border: "2px solid #e5e7eb",
                        background: "#f3f4f6",
                        flex: "0 0 auto",
                      }}
                    >
                      {u.profile_pic ? (
                        <img
                          src={normalizeUrl(u.profile_pic)}
                          alt={String(u.username || "")}
                          style={{ width: "100%", height: "100%", objectFit: "cover" }}
                          loading="lazy"
                        />
                      ) : null}
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 900,
                          fontSize: 13,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {String(u.username || "")}
                      </div>
                      <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
                        {timeAgo(u.last_seen_at)}
                      </div>
                    </div>

                    <div style={{ flex: "0 0 auto", opacity: 0.55, fontSize: 18 }}>›</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
