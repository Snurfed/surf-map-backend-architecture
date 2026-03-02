import React from "react";
import { getMediaUrl } from "../../utils/apiBase"; // builds absolute URLs from API base

// Clean, inline silhouette (works even if server asset is missing)
export const DEFAULT_AVATAR_SVG =
  `data:image/svg+xml;utf8,${
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
         <circle cx="32" cy="32" r="32" fill="#e5e7eb"/>
         <circle cx="32" cy="26" r="12" fill="#9ca3af"/>
         <path d="M8 56a24 24 0 0 1 48 0" fill="#9ca3af"/>
       </svg>`
    )
  }`;

/** Resolve a caller-provided src to an absolute URL:
 *  - absolute (http/https/data/blob) → use as-is
 *  - relative like "/uploads/xyz.png" → getMediaUrl(...)
 *  - empty → return fallback (silhouette)
 */
function resolveSrc(src, fallback) {
  if (!src) return fallback;
  if (/^(data:|blob:|https?:)/i.test(src)) return src;
  return getMediaUrl(String(src).replace(/^\/+/, "")); // strip leading slash
}

/** UserAvatar
 * - Uses data-URL silhouette by default (no server dependency)
 * - One-shot onError fallback to the provided fallbackSrc
 */
export default function UserAvatar({
  src,
  size = 60,
  alt = "User avatar",
  className = "",
  style,
  rounded = true,
  fallbackSrc = DEFAULT_AVATAR_SVG,   // ← key change
  ...rest
}) {
  const erroredRef = React.useRef(false);
  const [imgSrc, setImgSrc] = React.useState(() => resolveSrc(src, fallbackSrc));

  // Allow prop changes (e.g., user uploads a new photo)
  React.useEffect(() => {
    erroredRef.current = false;
    setImgSrc(resolveSrc(src, fallbackSrc));
  }, [src, fallbackSrc]);

  const baseStyle = {
    width: size,
    height: size,
    borderRadius: rounded ? "50%" : 8,
    objectFit: "cover",
    background: "#e2e8f0",
    display: "inline-block",
    ...style,
  };

  return (
    <img
      src={imgSrc}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (erroredRef.current) return;     // prevent loops
        erroredRef.current = true;
        setImgSrc(fallbackSrc);             // ← always show silhouette
      }}
      style={baseStyle}
      className={className}
      {...rest}
    />
  );
}
