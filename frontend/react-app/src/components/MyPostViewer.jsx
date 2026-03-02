// src/components/MyPostViewer.jsx
import React, { useEffect, useMemo, useState } from "react";
import ReelViewer from "./ReelViewer";

/**
 * Owner-only full-screen viewer wrapper
 * - Opens from Profile grid for the logged-in user
 * - Uses ReelViewer for media & rails (which now handles bottom nav insets)
 * - Provides a tiny 3-dot popover with just Edit / Delete
 * - Tracks CURRENT slide via onIndexChange so actions target the visible item
 */

const wrap = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  background: "transparent",
};

const menuBtn = {
  position: "fixed",
  top: "max(12px, env(safe-area-inset-top))",
  // leave room for ReelViewer’s ✕ (which sits at right: env(safe-area-inset-right)+12)
  right: "max(60px, calc(env(safe-area-inset-right) + 60px))",
  width: 40,
  height: 40,
  borderRadius: 10,
  border: "1px solid rgba(255,255,255,.18)",
  background: "rgba(20,20,20,.8)",
  color: "#fff",
  cursor: "pointer",
  zIndex: 1001,
};

const pop = {
  position: "fixed",
  // sit just below the 3-dot button
  top: "calc(max(12px, env(safe-area-inset-top)) + 44px + 8px)",
  right: "max(60px, calc(env(safe-area-inset-right) + 60px))",
  background: "rgba(15,15,15,.95)",
  border: "1px solid rgba(255,255,255,.12)",
  borderRadius: 12,
  padding: 8,
  width: 180,
  display: "grid",
  gap: 6,
  zIndex: 1002,
  boxShadow: "0 12px 32px rgba(0,0,0,.5)",
  backdropFilter: "saturate(120%) blur(3px)",
};

const popBtn = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "10px 12px",
  borderRadius: 10,
  background: "rgba(255,255,255,.04)",
  border: "1px solid rgba(255,255,255,.08)",
  color: "#fff",
  cursor: "pointer",
  fontSize: 14,
};

function normalizeItemForEdit(it) {
  if (!it) return it;

  const video =
    it.video_url ||
    it.videoUrl ||
    it.hls_url ||
    it.hlsUrl ||
    it.url ||
    it.media_url ||
    it.mediaUrl ||
    "";

  const image =
    it.image_url ||
    it.imageUrl ||
    it.thumbnail_url ||
    it.thumbnailUrl ||
    it.poster_url ||
    it.posterUrl ||
    "";

  const mediaUri = video || image || "";

  const mediaType = it.video_url || it.videoUrl || it.hls_url || it.hlsUrl
    ? "video"
    : it.image_url || it.imageUrl || it.thumbnail_url || it.thumbnailUrl
    ? "image"
    : "";

  return {
    ...it,
    mediaUri,          // ✅ EditMediaScreen reads navState.mediaUri / uri
    mediaType,         // ✅ EditMediaScreen reads navState.mediaType / type
    // keep canonical fields populated too:
    video_url: it.video_url || it.videoUrl || it.hls_url || it.hlsUrl || "",
    image_url: it.image_url || it.imageUrl || it.thumbnail_url || it.thumbnailUrl || "",
  };
}


export default function MyPostViewer({
  items = [],
  startIndex = 0,
  onClose,
  onEdit,   // (item) => void
  onDelete, // (item) => Promise|void
}) {
  // Clamp helpers
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const initial = clamp(Number(startIndex) || 0, 0, Math.max(0, items.length - 1));

  // Track which slide is visible so actions apply to it
  const [currIndex, setCurrIndex] = useState(initial);

  // If the list changes while open, keep index in range
  useEffect(() => {
    setCurrIndex((i) => clamp(i, 0, Math.max(0, items.length - 1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  // Ensure the viewer re-mounts when items or starting index changes.
  // This guarantees ReelViewer consumes the *correct* initialIndex on open.
  const viewerKey = useMemo(() => {
    const ids = items.map((it) => it?.id ?? "").join(",");
    return `${ids}|len=${items.length}|start=${initial}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, initial]);

  const currItem = items[currIndex] || null;

  // 3-dot popover state
  const [open, setOpen] = useState(false);
  const closeMenu = () => setOpen(false);

  // Close the popover on outside click
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      const el = e.target;
      if (el.closest?.("[data-me-popover]") || el.closest?.("[data-me-btn]")) return;
      setOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  return (
    <div
      style={wrap}
      // Clicking the dark overlay (not the media) closes
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
    >
      {/* Reel (✕ close button is rendered inside ReelViewer) */}
      <ReelViewer
        key={viewerKey}
        items={items}
        startIndex={initial}
        onClose={onClose}
        extraBottom={0}
        snapAlign="center"          // matches the improved Reel alignment
        onIndexChange={setCurrIndex}
      />

      {/* 3-dot button */}
      <button
        type="button"
        data-me-btn
        style={menuBtn}
        aria-label="Options"
        title="Options"
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>

      {/* Tiny popover: Edit / Delete only */}
      {open && currItem && (
        <div data-me-popover style={pop} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            style={popBtn}
            onClick={() => {
              closeMenu();
              onEdit?.(normalizeItemForEdit(currItem));

            }}
          >
            <span>Edit</span>
            <span aria-hidden>✏️</span>
          </button>

          <button
            type="button"
            style={{
              ...popBtn,
              color: "#ef4444",
              borderColor: "rgba(239,68,68,.28)",
              background: "rgba(239,68,68,.08)",
            }}
            onClick={async () => {
              closeMenu();
              await onDelete?.(currItem);
            }}
          >
            <span>Delete</span>
            <span aria-hidden>🗑</span>
          </button>
        </div>
      )}
    </div>
  );
}
