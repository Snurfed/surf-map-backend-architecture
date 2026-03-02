// src/components/common/UserAvatar.jsx
import React, { useMemo } from "react";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/** Pre-encoded SVG data URL of a person silhouette */
const SILHOUETTE_DATA_URL =
  "data:image/svg+xml;utf8," +
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' aria-hidden='true'>" +
  "<circle cx='64' cy='44' r='28' fill='%2394a3b8'/>" +
  "<path d='M16 116c8-26 40-34 48-34s40 8 48 34' fill='%2394a3b8'/>" +
  "</svg>";

function toAbsoluteUrl(u) {
  if (!u) return "";
  if (/^(data:|blob:|https?:)/i.test(u)) return u;
  return `${API_BASE}/${String(u).replace(/^\/+/, "")}`;
}

/**
 * UserAvatar
 * - Tries the provided src (absolute or relative to API_BASE)
 * - On error or empty, shows a neutral silhouette
 */
export default function UserAvatar({
  src,
  size = 60,
  alt = "User avatar",
  className,
  style,
  rounded = true,
}) {
  const resolved = useMemo(() => toAbsoluteUrl(src), [src]);

  const baseStyle = {
    width: size,
    height: size,
    borderRadius: rounded ? "50%" : 8,
    objectFit: "cover",
    background: "#e2e8f0", // soft gray behind the silhouette
    display: "inline-block",
    ...style,
  };

  return (
    <img
      src={resolved || SILHOUETTE_DATA_URL}
      alt={alt}
      loading="lazy"
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      onError={(e) => {
        // Prevent loops, then swap to silhouette
        e.currentTarget.onerror = null;
        e.currentTarget.src = SILHOUETTE_DATA_URL;
      }}
      style={baseStyle}
      className={className}
    />
  );
}
