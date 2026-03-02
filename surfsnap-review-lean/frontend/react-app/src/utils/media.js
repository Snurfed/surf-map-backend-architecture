// src/utils/media.js
const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

export const absUrl = (u) => {
  if (!u) return null;
  const s = String(u);
  if (s.startsWith("http://") || s.startsWith("https://")) return s;
  return `${API_BASE}/${s.replace(/^\/+/, "")}`;
};

/**
 * Decide what to show:
 * - prefer video_url for src when present
 * - else image_url
 * - else metadata.thumbnailUrl as a last resort
 * Poster for video prefers thumbnail > image
 */
export function pickMediaSources(item = {}) {
  const m = item.metadata || {};
  const video = absUrl(item.video_url);
  const image = absUrl(item.image_url);
  const thumb = absUrl(m.thumbnailUrl);

  const kind =
    video ? "video" :
    image ? "image" :
    (m.mediaType === "video" ? "video" : (m.mediaType === "image" ? "image" : ""));

  const src = video || image || thumb || null;
  const poster = kind === "video" ? (thumb || image || null) : null;

  return { kind, src, poster, thumb };
}
