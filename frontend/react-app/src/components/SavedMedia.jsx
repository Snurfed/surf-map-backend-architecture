// src/components/SavedMedia.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import ReelViewer from "./ReelViewer";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

function absUrl(path) {
  if (!path) return "";
  if (/^(blob:|data:|https?:)/i.test(path)) return path;
  return `${API_BASE}/${String(path).replace(/^\/+/, "")}`;
}

function pickVideoSrc(item) {
  const hls =
    item.hls_url ||
    item?.metadata?.hlsUrl ||
    item?.metadata?.hls ||
    item?.sources?.find?.((s) => /\.m3u8(\?|$)/i.test(s)) ||
    null;

  const file =
    item.video_url ||
    item?.metadata?.videoUrl ||
    item?.sources?.find?.((s) => /\.(mp4|mov|webm)(\?|$)/i.test(s)) ||
    null;

  return { hls: hls ? absUrl(hls) : null, file: file ? absUrl(file) : null };
}

function pickImageSrc(item) {
  const raw =
    item.poster_url ||
    item.thumbnail_url ||
    item?.metadata?.thumbnailUrl ||
    item.image_url ||
    "";
  return absUrl(raw);
}

function isProbablyVideo(item) {
  return Boolean(
    item.video_url ||
      item.hls_url ||
      item?.metadata?.hlsUrl ||
      item?.metadata?.videoUrl ||
      (item?.sources || []).some((s) => /\.(m3u8|mp4|mov|webm)(\?|$)/i.test(s))
  );
}

/* ─────────────── grid tiles ─────────────── */

function AutoPlayVideo({ item, onOpen, idx, onUnsave }) {
  const { hls, file } = useMemo(() => pickVideoSrc(item), [item]);
  const poster = useMemo(() => pickImageSrc(item), [item]);
  const bust = item.saved_at || item.upload_time || item.updated_at || item.created_at || "";
  const vref = useRef(null);
  const withBust = (u) => (!u ? "" : `${u}${u.includes("?") ? "&" : "?"}v=${encodeURIComponent(bust)}`);

  useEffect(() => {
    const el = vref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => (e.isIntersecting ? el.play?.().catch(() => {}) : el.pause?.()));
      },
      { rootMargin: "100px 0px 100px 0px", threshold: 0.2 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const canPlayHlsNatively =
    typeof document !== "undefined" &&
    document.createElement("video").canPlayType("application/vnd.apple.mpegurl");

  const src = canPlayHlsNatively && hls ? withBust(hls) : withBust(file || hls || "");

  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "1 / 1" }}>
      <button
        onClick={() => onOpen(idx)}
        title={item.caption || "Open"}
        style={{
          width: "100%",
          height: "100%",
          padding: 0,
          border: "none",
          borderRadius: 12,
          overflow: "hidden",
          background: "#0b1a24",
          cursor: "pointer",
        }}
      >
        {src ? (
          <video
            ref={vref}
            src={src}
            poster={poster || undefined}
            muted
            loop
            playsInline
            preload="metadata"
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            onLoadedMetadata={(e) => e.currentTarget.play?.().catch(() => {})}
            onError={(e) => {
              const el = e.currentTarget;
              el.outerHTML = `<img src="${poster}" alt="media" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
            }}
          />
        ) : (
          <img
            src={poster}
            alt={item.caption || "media"}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            loading="lazy"
            decoding="async"
          />
        )}
      </button>

      <UnsaveButton onClick={() => onUnsave(item)} />
    </div>
  );
}

function ImageTile({ item, onOpen, idx, onUnsave }) {
  const bust = item.saved_at || item.upload_time || item.updated_at || item.created_at || "";
  const base = useMemo(() => pickImageSrc(item), [item]);
  const src = useMemo(
    () => (base ? `${base}${base.includes("?") ? "&" : "?"}v=${encodeURIComponent(bust)}` : ""),
    [base, bust]
  );

  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "1 / 1" }}>
      <button
        onClick={() => onOpen(idx)}
        title={item.caption || "Open"}
        style={{
          width: "100%",
          height: "100%",
          padding: 0,
          border: "none",
          borderRadius: 12,
          overflow: "hidden",
          background: "#0b1a24",
          cursor: "pointer",
        }}
      >
        <img
          src={src}
          alt={item.caption || "saved"}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.src =
              "data:image/svg+xml;utf8," +
              encodeURIComponent(
                `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10' fill='#0b1a24'/><circle cx='5' cy='5' r='2.6' fill='#1e3a4a'/></svg>`
              );
          }}
        />
      </button>

      <UnsaveButton onClick={() => onUnsave(item)} />
    </div>
  );
}

function UnsaveButton({ onClick }) {
  return (
    <button
      title="Unsave"
      onClick={onClick}
      style={{
        position: "absolute",
        top: 6,
        right: 6,
        border: "none",
        borderRadius: 8,
        padding: "4px 6px",
        background: "rgba(0,0,0,0.55)",
        color: "#fff",
        cursor: "pointer",
        fontSize: 12,
      }}
    >
      ✕
    </button>
  );
}

/* ─────────────── main component ─────────────── */

export default function SavedMedia() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  // viewer overlay state
  const [viewerOpen, setViewerOpen] = useState(false);
  const [startIndex, setStartIndex] = useState(0);

  // hide header while viewer is open
  useEffect(() => {
    if (!viewerOpen) return;
    const root = document.documentElement;
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-hide-header-style", "1");
    styleEl.textContent = `
      [data-hide-header="1"] header,
      [data-hide-header="1"] .AppHeader,
      [data-hide-header="1"] .topbar,
      [data-hide-header="1"] .navbar { display: none !important; }
      [data-hide-header="1"] body { overflow: hidden !important; }
    `;
    document.head.appendChild(styleEl);
    root.setAttribute("data-hide-header", "1");
    return () => {
      root.removeAttribute("data-hide-header");
      styleEl.remove();
    };
  }, [viewerOpen]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const token = localStorage.getItem("token") || localStorage.getItem("authToken");
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const getJSON = async (url) => {
          const res = await fetch(url, { headers });
          if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
          return res.json();
        };

        let data = [];
        try {
          data = await getJSON(`${API_BASE}/api/saved-media`);
        } catch {
          try {
            data = await getJSON(`${API_BASE}/api/market/saved`);
          } catch {
            data = await getJSON(`${API_BASE}/api/user/saved-media`);
          }
        }
        if (!alive) return;

        const norm = (Array.isArray(data) ? data : data?.items || []).map((d) => ({
          ...d,
          id: d.id ?? d.media_id ?? d.post_id ?? d.item_id,
          video_url: d.video_url || d.videoUrl || d?.media_url || null,
          image_url: d.image_url || d.imageUrl || null,
          poster_url: d.poster_url || d.posterUrl || d?.metadata?.poster || d?.metadata?.posterUrl,
          thumbnail_url: d.thumbnail_url || d.thumbnailUrl || d?.metadata?.thumbnailUrl,
        }));

        norm.sort((a, b) => {
          const ta = new Date(a.saved_at || a.upload_time || a.created_at || 0).getTime();
          const tb = new Date(b.saved_at || b.upload_time || b.created_at || 0).getTime();
          return tb - ta;
        });

        setItems(norm);
      } catch (e) {
        console.error("[SavedMedia] fetch error", e);
        setItems([]);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const openViewerAt = (idx) => {
    setStartIndex(idx);
    setViewerOpen(true);
  };

  const closeViewer = () => {
    setViewerOpen(false);
  };

  const unsave = async (item) => {
    try {
      const token = localStorage.getItem("token") || localStorage.getItem("authToken");
      const headers = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      await fetch(`${API_BASE}/api/saved-media/${item.id}`, { method: "DELETE", headers });

      // Update items and safely adjust/close the viewer based on the new list.
      setItems((prev) => {
        const filtered = prev.filter((x) => x.id !== item.id);
        // Clamp currently selected index to new max; close if empty.
        if (filtered.length === 0) {
          setViewerOpen(false);
        } else {
          setStartIndex((i) => Math.min(i, filtered.length - 1));
        }
        return filtered;
      });
    } catch (e) {
      console.error("Unsave failed", e);
    }
  };

  const GridTile = ({ item, index }) =>
    isProbablyVideo(item) ? (
      <AutoPlayVideo item={item} onOpen={openViewerAt} idx={index} onUnsave={unsave} />
    ) : (
      <ImageTile item={item} onOpen={openViewerAt} idx={index} onUnsave={unsave} />
    );

  return (
    <div style={{ padding: "16px" }}>
      {loading && <div style={{ padding: 16 }}>Loading…</div>}
      {!loading && items.length === 0 && <div style={{ padding: 24, opacity: 0.7 }}>No saved media yet.</div>}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))",
          gap: 18,
        }}
      >
        {items.map((it, i) => (
          <GridTile key={it.id || `${it.video_url || it.image_url}-${i}`} item={it} index={i} />
        ))}
      </div>

      {/* Full-screen viewer overlay (no header) */}
      {viewerOpen && items.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            background: "#000",
          }}
        >
          <ReelViewer
            items={items}
            startIndex={Math.max(0, Math.min(startIndex, items.length - 1))}
            onClose={closeViewer}
            extraBottom={0}
            showClose
          />
        </div>
      )}
    </div>
  );
}
