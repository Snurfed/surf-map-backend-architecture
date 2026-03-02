// src/components/BottomNav.jsx
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/* ---------- tiny hooks ---------- */
function useIsMobile(bp = 768) {
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.matchMedia(`(max-width:${bp}px)`).matches : false
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(`(max-width:${bp}px)`);
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [bp]);
  return isMobile;
}

function useViewportWidth() {
  const get = () =>
    (window.visualViewport && window.visualViewport.width) || window.innerWidth;
  const [w, setW] = useState(typeof window !== "undefined" ? get() : 390);
  useEffect(() => {
    const on = () => setW(get());
    window.addEventListener("resize", on);
    window.visualViewport?.addEventListener("resize", on);
    return () => {
      window.removeEventListener("resize", on);
      window.visualViewport?.removeEventListener("resize", on);
    };
  }, []);
  return w;
}

/* ---------- utils ---------- */
const getSafeAreaBottom = () => {
  try {
    const probe = document.createElement("div");
    probe.style.position = "fixed";
    probe.style.height = "env(safe-area-inset-bottom)";
    probe.style.bottom = "0";
    probe.style.left = "0";
    probe.style.right = "0";
    probe.style.opacity = "0";
    probe.style.pointerEvents = "none";
    document.body.appendChild(probe);
    const h = parseFloat(getComputedStyle(probe).height) || 0;
    probe.remove();
    return Math.max(0, Math.round(h));
  } catch {
    return 0;
  }
};

// Add any route prefixes here to hide the nav
const HIDE_PATTERNS = [
  /^\/(chat|messages)(\/|$)/i,
  /^\/market(\/|$)/i,
  /^\/shops?(\/|$)/i,      // /shop or /shops
  /^\/edit-media(\/|$)/i,  // hide nav on EditMediaScreen
  // optional: hide on upload-screen too, if you want:
  // /^\/upload-screen(\/|$)/i,
];

const shouldHideOnPath = (pathname) => HIDE_PATTERNS.some((rx) => rx.test(pathname));

/* ---------- component ---------- */
export default function BottomNav() {
  const navRef = useRef(null);

  const isMobile = useIsMobile(768);
  const vw = useViewportWidth();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;

  const token = typeof window !== "undefined" ? localStorage.getItem("token") : "";

  const go = (to) => () => navigate(to);

  // Detect “side” (Surf vs Ski)
  const onSnowSide =
    path.startsWith("/skimap") ||
    path.startsWith("/reels/snow") ||
    /[?&]sport=ski\b/i.test(location.search);

  const reelsTarget = onSnowSide ? "/reels/snow" : "/reels/surf";
  const reelsIcon = onSnowSide ? "🏔️" : "🌊";
  const allItems = useMemo(
    () => [
      {
        key: "stories",
        icon: "✨",
        onClick: go("/stories"),
        active: path.startsWith("/stories"),
      },
      {
        key: "discover",
        icon: "🧭",
        onClick: go("/discover"),
        active: path.startsWith("/discover"),
      },
      {
        key: "upload",
        icon: "📸",
        onClick: () =>
          navigate("/launch-upload", {
            state: {
              uiSport: onSnowSide ? "ski" : "surf",
              mapCtx: onSnowSide ? "snow" : "surf",
              type: onSnowSide ? "ski" : "surf",
            },
          }),
        // treat any step of the upload flow as "upload is active"
        active:
          path.startsWith("/launch-upload") ||
          path.startsWith("/edit-media") ||
          path.startsWith("/upload"),
      },
      {
        key: "reels",
        icon: reelsIcon,
        onClick: go(reelsTarget),
        active: path.startsWith("/reels"),
      },
      {
        key: "market",
        icon: "🛍️",
        onClick: go("/market"),
        active: path.startsWith("/market"),
      },
    ],
    [path, reelsTarget, reelsIcon, navigate, onSnowSide, go]
  );


  // Hide on selected routes
  const hideOnRoute = shouldHideOnPath(path);
  const isVisible = isMobile && !!token && !hideOnRoute;

  /* ---------- sizing (all buttons stay in one row) ---------- */
  const PAD_X = 12;
  const GAP = 8;
  const MAX_BTN = 54;
  const MIN_BTN = 36;

  const navItems = allItems; // always keep upload in the row
  const cols = navItems.length || 1;

  let btn = Math.floor((vw - PAD_X * 2 - GAP * (cols - 1)) / cols);
  btn = Math.max(MIN_BTN, Math.min(MAX_BTN, btn));
  const radius = Math.round(btn * 0.36);
  const emojiSize = Math.round(btn * 0.45);

  // Publish --app-bottom-nav (bar height minus safe-area) so pages can pad correctly.
  useLayoutEffect(() => {
    const setVar = (px) => {
      document.documentElement.style.setProperty(
        "--app-bottom-nav",
        `${Math.max(0, Math.round(px))}px`
      );
      if (typeof window !== "undefined") {
        window.APP_BOTTOM_NAV_H = Math.max(0, Math.round(px));
      }
      // optional event for listeners
      try {
        window.dispatchEvent(
          new CustomEvent("bottom-nav:height", { detail: Math.max(0, Math.round(px)) })
        );
      } catch {}
    };

    const measure = () => {
      const safe = getSafeAreaBottom();
      const el = navRef.current;
      if (!isVisible || !el) {
        setVar(0); // when hidden (market/shops/chat), publish 0 so modals/forms don't overpad
        return;
      }
      const h = Math.ceil(el.getBoundingClientRect().height);
      setVar(Math.max(0, h - safe));
    };

    measure();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    const t1 = setTimeout(measure, 60);
    const t2 = setTimeout(measure, 180);

    return () => {
      vv?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [isVisible, vw, path, btn, hideOnRoute]);

  if (!isVisible) return null;

  return (
    <nav
      ref={navRef}
      id="bottom-nav"
      data-bottom-nav
      role="navigation"
      aria-label="Bottom navigation"
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10000,
        background: "rgba(255,255,255,.97)",
        backdropFilter: "saturate(120%) blur(8px)",
        borderTop: "1px solid #e5e7eb",
        paddingTop: 6,
        paddingBottom: "calc(4px + env(safe-area-inset-bottom))",
        paddingLeft: "calc(12px + env(safe-area-inset-left))",
        paddingRight: "calc(12px + env(safe-area-inset-right))",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: GAP,
          width: "100%",
          margin: "0 auto",
          maxWidth: 520,
        }}
      >
        {navItems.map((it) => (
          <button
            key={it.key}
            onClick={it.onClick}
            aria-label={it.key}
            title={it.key}
            style={{
              width: btn,
              height: btn,
              borderRadius: radius,
              border: "1px solid #e5e7eb",
              background: "white",
              boxShadow: "0 6px 14px rgba(0,0,0,.08)",
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              overflow: "hidden",
              padding: 0,
              transform: it.active ? "translateY(-2px)" : "none",
              transition: "transform 120ms ease",
              touchAction: "manipulation",
              WebkitTapHighlightColor: "transparent",
            }}
          >
            <span
              aria-hidden
              style={{
                fontSize: emojiSize,
                opacity: it.active ? 1 : 0.78,
                lineHeight: 1,
              }}
            >
              {it.icon}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}
