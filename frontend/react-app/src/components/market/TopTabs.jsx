import React from "react";
import { useLocation, useNavigate } from "react-router-dom";

export default function TopTabs({ className, style }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const isShops =
    pathname.startsWith("/shops") &&
    !pathname.startsWith("/shops/submit") &&
    !pathname.startsWith("/shops/new");

  const isList =
    pathname.startsWith("/shops/submit") || pathname.startsWith("/shops/new");

  const isMarket = pathname.startsWith("/market");

  const go = (to) => () => navigate(to);

  // Layout styles — safe-area aware & sticky
  const ui = {
    wrap: {
      position: "sticky",
      top: 0,
      zIndex: 50,
      background: "#f8fafc", // light header feel
      backdropFilter: "saturate(180%) blur(6px)",
      WebkitBackdropFilter: "saturate(180%) blur(6px)",

      maxWidth: 1120,
      margin: "0 auto",
      padding: "8px 16px 8px",
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      gap: 8,

      // Allow parent to pass extra styles, but always enforce safe top padding.
      ...(style || {}),
      paddingTop: "calc(env(safe-area-inset-top, 0px) + 8px)",
    },
    segs: {
      display: "inline-flex",
      gap: 8,
      background: "#fff",
      border: "1px solid #e5e7eb",
      borderRadius: 999,
      padding: 4,
      boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
    },
    seg: {
      border: "none",
      background: "transparent",
      padding: "8px 14px",
      borderRadius: 999,
      cursor: "pointer",
      fontWeight: 800,
      color: "#334155",
    },
    segActive: {
      background: "#0ea5e9",
      color: "#fff",
    },
  };

  return (
    <div style={ui.wrap} className={className}>
      <div role="tablist" aria-label="Marketplace sections" style={ui.segs}>
        <button
          role="tab"
          aria-selected={isShops}
          style={{ ...ui.seg, ...(isShops ? ui.segActive : null) }}
          onClick={go("/shops")}
        >
          Nearby Shops
        </button>
        <button
          role="tab"
          aria-selected={isList}
          style={{ ...ui.seg, ...(isList ? ui.segActive : null) }}
          onClick={go("/shops/submit")}
        >
          List a Shop
        </button>
        <button
          role="tab"
          aria-selected={isMarket}
          style={{ ...ui.seg, ...(isMarket ? ui.segActive : null) }}
          onClick={go("/market")}
        >
          Marketplace
        </button>
      </div>
    </div>
  );
}
