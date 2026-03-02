// src/components/market/TopTabs.jsx
import React from "react";
import { useLocation, useNavigate } from "react-router-dom";

export default function TopTabs({ className, style }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const isShops =
    pathname.startsWith("/shops") &&
    !pathname.startsWith("/shops/submit") &&
    !pathname.startsWith("/shops/new");

  const isList = pathname.startsWith("/shops/submit") || pathname.startsWith("/shops/new");
  const isMarket = pathname.startsWith("/market");

  const go = (to) => () => navigate(to);

  const ui = {
    wrap: {
      maxWidth: 1120,
      margin: "0 auto",
      padding: "8px 16px 0",         // ← spacing now matches Nearby Shops
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
      ...(style || {}),
    },
    segs: {
      display: "inline-flex",
      gap: 8,
      background: "#fff",
      border: "1px solid #e5e7eb",
      borderRadius: 999,
      padding: 4,                     // ← same pill-group padding
      boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
    },
    seg: {
      border: "none",
      background: "transparent",
      padding: "8px 14px",           // ← same button padding as Nearby Shops
      borderRadius: 999,
      cursor: "pointer",
      fontWeight: 800,
      color: "#334155",
    },
    segActive: {
      background: "#0ea5e9",
      color: "#fff",
    },
    mapBtn: {
      border: "1px solid #e5e7eb",
      background: "#fff",
      borderRadius: 999,
      padding: "8px 12px",           // ← same “Open Map” sizing
      fontWeight: 700,
      cursor: "pointer",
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

      <button style={ui.mapBtn} onClick={go("/surfmap")}>
        🗺️ Open Map
      </button>
    </div>
  );
}
