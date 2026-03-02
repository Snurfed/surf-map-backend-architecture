// src/components/market/ShopDetailsModal.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import styles from "./styles";
import {
  API_BASE,
  clamp,
  mapsLink,
  phoneLink,
  postRating,
  toAbsoluteUrl,
  websiteHost,
} from "./utils";

/* ---------- stars ---------- */
function Stars({ value = 0, size = 14 }) {
  const full = Math.floor(value);
  const half = value - full >= 0.5;
  return (
    <span aria-label={`${value?.toFixed?.(1) || 0} stars`} style={{ display: "inline-flex", gap: 2 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < full;
        const showHalf = !filled && i === full && half;
        return (
          <span
            key={i}
            style={{
              fontSize: size,
              lineHeight: 1,
              color: filled || showHalf ? "#f59e0b" : "#d1d5db",
              userSelect: "none",
            }}
          >
            {showHalf ? "⯪" : "★"}
          </span>
        );
      })}
    </span>
  );
}

function StarInput({ value, onChange, size = 20 }) {
  return (
    <div style={{ display: "inline-flex", gap: 4 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < value;
        return (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i + 1)}
            aria-label={`Rate ${i + 1}`}
            style={{ border: "none", background: "transparent", cursor: "pointer", padding: 2, lineHeight: 1 }}
          >
            <span style={{ fontSize: size, color: filled ? "#f59e0b" : "#d1d5db" }}>★</span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- utils ---------- */
const timeAgo = (iso) => {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo}mo`;
  const y = Math.floor(mo / 12);
  return `${y}y`;
};

const buildMapTarget = (s) => {
  const lat = Number(s?.lat);
  const lng = Number(s?.lng);
  const p = new URLSearchParams();
  p.set("t", "shop");
  if (s?.id != null) p.set("id", String(s.id));
  if (s?.name) p.set("name", s.name);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    p.set("lat", String(lat));
    p.set("lng", String(lng));
  }
  p.set("zoom", "18");
  return {
    pathname: "/surfmap",
    search: `?${p.toString()}`,
    state: Number.isFinite(lat) && Number.isFinite(lng)
      ? { focus: { lat, lng, name: s?.name || "Shop", zoom: 18 } }
      : undefined,
  };
};

// Read reviews from backend (prefers /shops/:id/reviews, falls back to /ratings?target=shop)
async function fetchShopReviews(shopId, limit = 50) {
  const base = API_BASE || "";
  const tries = [
    `${base}/api/shops/${encodeURIComponent(shopId)}/reviews?limit=${limit}`,
    `${base}/api/ratings?target=shop&id=${encodeURIComponent(shopId)}&limit=${limit}`,
  ];
  for (const url of tries) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const data = await r.json();
      const arr = Array.isArray(data?.reviews) ? data.reviews : Array.isArray(data) ? data : [];
      return arr.map((x, i) => ({
        id: x.id ?? `${i}`,
        rating: Number(x.rating ?? x.stars ?? 0),
        comment: x.comment ?? x.text ?? "",
        user: x.user || { id: x.user_id, username: x.username, profile_pic: toAbsoluteUrl(x.profile_pic) },
        created_at: x.created_at || x.ts || x.date,
      }));
    } catch {/* try next */}
  }
  return [];
}

function ReviewItem({ r }) {
  const uname = (r?.user?.username?.trim?.() || r?.user?.name?.trim?.() || "Anonymous");
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "36px 1fr",
        gap: 10,
        padding: "10px 0",
        borderBottom: "1px solid #f1f5f9",
      }}
    >
      <div
        aria-hidden
        style={{
          width: 36,
          height: 36,
          borderRadius: "50%",
          background: "#e2e8f0",
          color: "#334155",
          display: "grid",
          placeItems: "center",
          fontWeight: 800,
        }}
      >
        {uname.slice(0, 1).toUpperCase()}
      </div>
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontSize: 13 }}>{uname}</b>
          <Stars value={r.rating || 0} size={12} />
          <span style={{ color: "#64748b", fontSize: 12 }}>{timeAgo(r.created_at)}</span>
        </div>
        {r.comment && <div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{r.comment}</div>}
      </div>
    </div>
  );
}

/* ---------- component ---------- */
export default function ShopDetailsModal({ shop, onClose, onMessage, initialShowReviews = true }) {
  const [avg, setAvg] = useState(typeof shop.avg_rating === "number" ? shop.avg_rating : null);
  const [count, setCount] = useState(shop.rating_count || 0);

  // Write-a-review (collapsed by default)
  const [writeOpen, setWriteOpen] = useState(false);
  const [myRating, setMyRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  // Reviews
  const [reviews, setReviews] = useState([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [showAllReviews, setShowAllReviews] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(initialShowReviews); // ← NEW: open/close panel

  const reviewsTopRef = useRef(null);

  const lat = Number(shop?.lat);
  const lng = Number(shop?.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  const rememberFocus = () => {
    if (!hasCoords) return;
    try {
      sessionStorage.setItem(
        "map:shopFocus",
        JSON.stringify({ lat, lng, name: shop?.name || "Shop", zoom: 18, ts: Date.now() })
      );
    } catch {}
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingReviews(true);
      const data = await fetchShopReviews(shop.id, 100);
      if (!cancelled) {
        setReviews(data);
        setLoadingReviews(false);
        if (initialShowReviews) {
          setTimeout(() => reviewsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [shop?.id, initialShowReviews]);

  const toggleReviews = () => {
    setReviewsOpen((open) => {
      const next = !open;
      if (next) {
        // opening: ensure it's visible and scrolled into view
        setTimeout(() => reviewsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      }
      return next;
    });
  };

  const startWrite = () => {
    setWriteOpen(true);
    setTimeout(() => reviewsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  };

  const submit = async () => {
    if (!myRating) return alert("Tap stars to rate 1–5.");
    const token = localStorage.getItem("token");
    if (!token) return alert("Please log in to rate.");
    try {
      setBusy(true);
      const res = await postRating({
        target: "shop",
        id: shop.id,
        rating: clamp(myRating, 1, 5),
        comment: comment?.trim() || undefined,
        token,
      });

      if (typeof res.avg === "number" && typeof res.count === "number") {
        setAvg(res.avg);
        setCount(res.count);
      } else {
        const nextCount = (count || 0) + 1;
        const nextAvg = (Number(avg || 0) * (count || 0) + myRating) / nextCount;
        setAvg(nextAvg);
        setCount(nextCount);
      }

      if (comment?.trim()) {
        setReviews((cur) => [
          {
            id: `local-${Date.now()}`,
            rating: myRating,
            comment: comment.trim(),
            user: { username: "You" },
            created_at: new Date().toISOString(),
          },
          ...cur,
        ]);
        setShowAllReviews(true);
        setReviewsOpen(true);
      }

      setMyRating(0);
      setComment("");
      setWriteOpen(false);
      alert("Thanks for rating!");
      setTimeout(() => reviewsTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) {
      alert(e.message || "Rating failed");
    } finally {
      setBusy(false);
    }
  };

  const CLOSE_W = 44;
  const reviewsToShow = useMemo(
    () => (showAllReviews ? reviews : reviews.slice(0, 5)),
    [showAllReviews, reviews]
  );

  return (
    <div style={styles.lbBackdrop} onClick={onClose}>
      <div
        style={{ ...styles.lbContent, maxWidth: 560 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            ...styles.listingHeader,
            position: "relative",
            alignItems: "flex-start",
            gap: 8,
            padding: "12px 12px 0 16px",
            paddingRight: CLOSE_W + 12,
          }}
        >
          <div
            style={{
              ...styles.listingTitle,
              marginRight: 0,
              lineHeight: 1.2,
              whiteSpace: "normal",
              overflowWrap: "anywhere",
            }}
          >
            {shop.name}
          </div>
          <button
            aria-label="Close"
            style={{ ...styles.lbClose, position: "absolute", right: 8, top: 8 }}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div style={{ padding: 12 }}>
          {/* Top block */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "72px 1fr",
              gap: 12,
              alignItems: "center",
            }}
          >
            <img
              src={
                toAbsoluteUrl(shop.logo_url) ||
                "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"
              }
              alt={`${shop?.name || "Shop"} logo`}
              width={72}
              height={72}
              style={{
                objectFit: "cover",
                borderRadius: 14,
                border: "1px solid #eee",
                imageOrientation: "from-image",
              }}
            />
            <div>
              {/* rating summary */}
              <div
                style={{
                  marginTop: 6,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <Stars value={avg || 0} />
                <span style={{ color: "#64748b", fontSize: 12 }}>
                  {avg ? `${avg.toFixed(1)} • ` : ""}
                  {count || 0} rating{(count || 0) === 1 ? "" : "s"}
                </span>

                {/* CLICKABLE: toggles open/close of written reviews */}
                <button
                  type="button"
                  onClick={toggleReviews}
                  style={{
                    position: "relative",
                    zIndex: 2,
                    padding: 0,
                    border: "none",
                    background: "transparent",
                    color: "#0ea5e9",
                    textDecoration: "underline",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  {reviewsOpen ? "Hide reviews" : "View reviews"}
                </button>
              </div>

              {/* Address line: app map + tiny external maps arrow */}
              {shop.address && (
                <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {hasCoords ? (
                    <Link
                      to={buildMapTarget(shop)}
                      onClick={rememberFocus}
                      style={{ textDecoration: "underline", color: "#0f172a" }}
                    >
                      {shop.address}
                    </Link>
                  ) : (
                    <span style={{ overflowWrap: "anywhere" }}>{shop.address}</span>
                  )}
                  {hasCoords && (
                    <a
                      href={mapsLink(lat, lng)}
                      target="_blank"
                      rel="noopener"
                      title="Open in Google Maps"
                      style={{ fontSize: 12, color: "#0ea5e9" }}
                    >
                      ↗
                    </a>
                  )}
                </div>
              )}

              {shop.hours && (
                <div style={{ color: "#0b6b4d", fontSize: 12, marginTop: 4 }}>
                  Hours: {shop.hours}
                </div>
              )}
            </div>
          </div>

          {/* Actions — minimal */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            {shop.website_url && (
              <a
                href={shop.website_url}
                target="_blank"
                rel="sponsored noopener nofollow"
                style={styles.linkBtn}
              >
                Visit {websiteHost(shop.website_url)} ↗
              </a>
            )}
            {shop.phone && (
              <a href={phoneLink(shop.phone)} style={styles.ghostBtn} aria-label="Call shop">
                Call
              </a>
            )}
            <button style={styles.ghostBtn} onClick={onMessage}>
              Message
            </button>
          </div>

          {/* Write a review (collapsed by default) */}
          <div style={{ marginTop: 14 }}>
            {!writeOpen ? (
              <button
                type="button"
                onClick={startWrite}
                style={{ ...styles.ghostBtn, fontWeight: 700 }}
              >
                Write a review
              </button>
            ) : (
              <div style={{ ...styles.rateBlock, marginTop: 0 }}>
                <b>Write a review</b>
                <div style={{ marginTop: 6 }}>
                  <StarInput value={myRating} onChange={setMyRating} />
                </div>
                <textarea
                  rows={2}
                  placeholder="Optional comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  style={{ ...styles.textarea, marginTop: 6 }}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button disabled={busy} onClick={submit} style={styles.primaryBtn}>
                    {busy ? "Submitting…" : "Post review"}
                  </button>
                  <button type="button" onClick={() => setWriteOpen(false)} style={styles.ghostBtn}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Reviews (collapsible) */}
          {reviewsOpen && (
            <div
              ref={reviewsTopRef}
              style={{ marginTop: 16, scrollMarginTop: 12 }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <b>Recent reviews</b>
                {reviews.length > 5 && (
                  <button
                    onClick={() => setShowAllReviews((v) => !v)}
                    style={{ border: "none", background: "transparent", color: "#0ea5e9", textDecoration: "underline", cursor: "pointer" }}
                  >
                    {showAllReviews ? "Show less" : `Show all (${reviews.length})`}
                  </button>
                )}
              </div>

              {loadingReviews ? (
                <div style={{ marginTop: 8, color: "#64748b" }}>Loading reviews…</div>
              ) : reviews.length === 0 ? (
                <div style={{ marginTop: 8, color: "#64748b" }}>No reviews yet — be the first!</div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  {reviewsToShow.map((r) => <ReviewItem key={r.id} r={r} />)}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
