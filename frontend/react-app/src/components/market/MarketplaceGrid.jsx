// src/components/market/MarketplaceGrid.jsx
import React from "react";
import styles from "./styles";
import { toAbsoluteUrl, displayPrice } from "./utils";

/* Small stars for cards */
function Stars({ value = 0, size = 12 }) {
  const full = Math.floor(value);
  const half = value - full >= 0.5;
  return (
    <span
      aria-label={`${value?.toFixed?.(1) || 0} stars`}
      style={{ display: "inline-flex", gap: 2, verticalAlign: "middle" }}
    >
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

const linkLike = {
  background: "transparent",
  border: "none",
  padding: 0,
  color: "#0ea5e9",
  textDecoration: "underline",
  cursor: "pointer",
  fontSize: 12,
};

function ownerIdOf(it) {
  return (
    it?.seller_user_id ??
    it?.owner_user_id ??
    it?.owner_id ??
    it?.user_id ??
    it?.userId ??
    it?.sellerId ??
    it?.created_by ??
    it?.createdBy ??
    it?.posted_by ??
    it?.postedBy ??
    it?.seller?.id ??
    it?.user?.id ??
    it?.owner?.id ??
    null
  );
}

export default function MarketplaceGrid({ items = [], onOpen, onEdit, meId }) {
  return (
    <div style={styles.marketGrid}>
      {items.map((it) => {
        const src =
          Array.isArray(it.images) && it.images.length
            ? toAbsoluteUrl(it.images[0])
            : null;
        const when = it.created_at || it.createdAt || "";
        const age = when
          ? Math.max(
              0,
              Math.floor((Date.now() - new Date(when).getTime()) / 86400000)
            )
          : null;
        const mine =
          meId != null &&
          Number(ownerIdOf(it)) != null &&
          Number(ownerIdOf(it)) === Number(meId);

        // Ratings summary (be tolerant of different API field names)
        const avg =
          Number.isFinite(Number(it?.avg_rating))
            ? Number(it.avg_rating)
            : Number.isFinite(Number(it?.rating_avg))
            ? Number(it.rating_avg)
            : Number.isFinite(Number(it?.average_rating))
            ? Number(it.average_rating)
            : 0;

        const count =
          it?.rating_count ??
          it?.reviews_count ??
          it?.num_ratings ??
          it?.num_reviews ??
          0;

        const openWithReviews = () => {
          try {
            sessionStorage.setItem("market:startReviewsForId", String(it.id));
          } catch {}
          onOpen?.(it);
        };

        return (
          <article
            key={it.id}
            className="market-tile"
            style={styles.tile}
            onClick={() => onOpen?.(it)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) =>
              (e.key === "Enter" || e.key === " ") && onOpen?.(it)
            }
          >
            <div style={{ ...styles.tileImageWrap, position: "relative" }}>
              {src ? (
                <img src={src} alt="" style={styles.tileImg} />
              ) : (
                <div style={styles.tileImgFallback}>No photo</div>
              )}
              {it.price ? (
                <div style={styles.priceBadge}>{displayPrice(it.price)}</div>
              ) : null}

              {/* ✎ Edit overlay for owner */}
              {mine && (
                <button
                  type="button"
                  title="Edit listing"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(it);
                  }}
                  style={{
                    position: "absolute",
                    top: 10,
                    right: 10,
                    width: 36,
                    height: 36,
                    borderRadius: 999,
                    background: "#fff",
                    border: "1px solid #e5e7eb",
                    boxShadow: "0 2px 10px rgba(0,0,0,.08)",
                    cursor: "pointer",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 16,
                  }}
                  aria-label="Edit listing"
                >
                  ✎
                </button>
              )}
            </div>

            <div style={styles.tileMeta}>
              <div style={styles.tileTitle}>{it.title || "Untitled"}</div>

              {/* Compact rating row */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 2,
                }}
              >
                <Stars value={avg || 0} />
                <span style={{ fontSize: 12, color: "#64748b" }}>
                  {(avg || 0).toFixed(1)}
                </span>
                <button
                  style={linkLike}
                  onClick={(e) => {
                    e.stopPropagation();
                    openWithReviews();
                  }}
                  aria-label="View listing reviews"
                >
                  • {count} review{count === 1 ? "" : "s"}
                </button>
              </div>

              <div style={styles.tileSub}>
                {(it.location || "").slice(0, 42)}
                {age != null ? ` • ${age || 0} d` : ""}
              </div>
            </div>

            <div style={styles.tileFooter} />
          </article>
        );
      })}
    </div>
  );
}
