// src/components/common/BadgeIcon.jsx
import React, { useMemo } from "react";

/**
 * Usage:
 *  <BadgeIcon count={counts.messages}><InboxIcon /></BadgeIcon>
 *  <BadgeIcon dot show={hasNew}><ReelsIcon /></BadgeIcon>
 *
 * Props:
 *  - count:number       -> numeric badge (hidden if 0 or falsy)
 *  - max:number         -> cap like "99+"
 *  - dot:boolean        -> show a small dot instead of a number
 *  - show:boolean       -> controls dot visibility (ignored for numeric)
 *  - size:"sm"|"md"|"lg"-> badge size presets (default "md")
 *  - corner:"tr"|"tl"|"br"|"bl" -> which corner to pin to (default "tr")
 *  - offset:{top,right,bottom,left} -> fine-tune position (default {top:-6,right:-8})
 *  - color:string       -> badge color (default iOS red)
 *  - ring:string        -> outer ring color to keep badge readable (defaults to white)
 *  - style, badgeStyle  -> style overrides
 *  - className          -> wrapper className
 *  - ariaLabel          -> screen reader label (defaults to "notifications")
 *  - onClick            -> forwarded to wrapper
 *  - title              -> forwarded to wrapper
 */
export default function BadgeIcon({
  children,
  count = 0,
  max = 99,
  dot = false,
  show = true,
  size = "md",
  corner = "tr",
  offset,
  color = "#ff3b30",
  ring = "rgba(255,255,255,0.98)",
  style = {},
  badgeStyle = {},
  className = "",
  ariaLabel = "notifications",
  onClick,
  title,
}) {
  // Normalize count robustly (accept strings, nulls, etc.)
  const numeric = useMemo(() => {
    const n = Number(count);
    return Number.isFinite(n) ? n : 0;
  }, [count]);

  const hidden = dot ? !show : numeric <= 0;

  const display = useMemo(() => {
    const n = Math.max(0, Math.floor(numeric));
    return n > max ? `${max}+` : String(n);
  }, [numeric, max]);

  // Size presets (tweak once, use everywhere)
  const S =
    {
      sm: { h: 14, padX: 4, fs: 9, dot: 8, ring: 1.5 },
      md: { h: 18, padX: 5, fs: 11, dot: 8, ring: 2 },
      lg: { h: 20, padX: 6, fs: 12, dot: 10, ring: 2 },
    }[size] || { h: 18, padX: 5, fs: 11, dot: 8, ring: 2 };

  // Default offsets per corner; can be overridden via `offset`
  const baseOffset =
    {
      tr: { top: -6, right: -8 },
      tl: { top: -6, left: -8 },
      br: { bottom: -6, right: -8 },
      bl: { bottom: -6, left: -8 },
    }[corner] || { top: -6, right: -8 };

  const pin = { ...(baseOffset || {}), ...(offset || {}) };

  // Corner positioning styles
  const cornerStyle =
    corner === "tr"
      ? { top: pin.top, right: pin.right }
      : corner === "tl"
      ? { top: pin.top, left: pin.left }
      : corner === "br"
      ? { bottom: pin.bottom, right: pin.right }
      : { bottom: pin.bottom, left: pin.left };

  // Accessibility: don't announce constantly unless we actually show something.
  // Keep wrapper accessible (title/aria-label), and badge has role=status for SRs.
  const wrapperTitle =
    title || (!hidden ? (!dot ? `${display} unread` : "New activity") : undefined);

  const badgeAriaLabel = !hidden
    ? dot
      ? "New activity"
      : `${display} unread`
    : undefined;

  return (
    <span
      className={className}
      style={{ position: "relative", display: "inline-flex", ...style }}
      onClick={onClick}
      aria-label={ariaLabel}
      title={wrapperTitle}
    >
      {children}

      {!hidden && (
        <span
          role="status"
          aria-live="polite"
          aria-label={badgeAriaLabel}
          style={{
            position: "absolute",
            ...cornerStyle,
            minWidth: dot ? S.dot : S.h,
            height: dot ? S.dot : S.h,
            padding: dot ? 0 : `0 ${S.padX}px`,
            borderRadius: 999,
            background: color,
            color: "#fff",
            fontSize: dot ? 0 : S.fs,
            lineHeight: dot ? `${S.dot}px` : `${S.h}px`,
            textAlign: "center",
            fontWeight: 800,

            // white ring keeps the badge readable on any background
            boxShadow: `0 0 0 ${S.ring}px ${ring}, 0 1px 2px rgba(0,0,0,0.25)`,

            // Let clicks fall through to the icon/button underneath
            pointerEvents: "none",
            userSelect: "none",

            // Avoid blurry text on iOS while keeping GPU layer stable
            transform: "translateZ(0)",

            ...badgeStyle,
          }}
        >
          {dot ? "" : display}
        </span>
      )}
    </span>
  );
}
