// src/components/layout/AppLayout.jsx
import React, { useEffect, useRef } from "react";
import { Outlet } from "react-router-dom";
import AppHeader from "./AppHeader";
import BottomNav from "../BottomNav";

/**
 * Single source of truth:
 * - <AppHeader/> is fixed and publishes --header-offset (exact pixels)
 * - The spacer below creates real flow space equal to --header-offset
 * - Pages scroll inside <main class="page"> (no extra top padding)
 * - BottomNav is measured so content gets safe bottom space
 */
export default function AppLayout({ withBottomNav = true }) {
  const bottomRef = useRef(null);

  // Measure BottomNav height -> --bottom-nav-offset
  useEffect(() => {
    const setVar = (v) =>
      document.documentElement.style.setProperty("--bottom-nav-offset", v);

    if (!withBottomNav) {
      setVar("0px");
      return;
    }
    const el = bottomRef.current;
    if (!el) { setVar("0px"); return; }

    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height || 0);
      setVar(`${h}px`);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);

    const vv = window.visualViewport;
    vv?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);

    return () => {
      try { ro.disconnect(); } catch {}
      vv?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [withBottomNav]);

  return (
    <>
      {/* Fixed header (publishes --header-offset) */}
      <AppHeader />

      {/* Spacer equals header height (incl. notch). Prevents overlap everywhere. */}
      <div
        className="header-spacer"
        aria-hidden="true"
        style={{
          height:
            "var(--header-offset, calc(env(safe-area-inset-top, 0px) + var(--header-h, 56px)))",
          flex: "0 0 auto",
        }}
      />

      {/* Pages scroll here */}
      <main
        className="page"
        role="main"
        style={{
          flex: 1, display: "flex", flexDirection: "column",
          minHeight: 0,
          paddingTop: 0, // spacer already handles top
          paddingBottom:
            "calc(env(safe-area-inset-bottom, 0px) + var(--bottom-nav-offset, 0px))",
        }}
      >
        <Outlet />
      </main>

      {withBottomNav && (
        <div ref={bottomRef}>
          <BottomNav />
        </div>
      )}

      {/* Guards to avoid double top spacing or phantom gaps */}
      <style>{`
        body { padding-top: 0 !important; }
        .appHeader + .header-spacer { margin-top: 0 !important; }
        .header-spacer + .page { margin-top: 0 !important; }
        .page > :first-child { margin-top: 0 !important; }
      `}</style>
    </>
  );
}
