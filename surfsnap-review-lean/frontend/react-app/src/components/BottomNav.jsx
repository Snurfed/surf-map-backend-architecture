import React from "react";
import { Link, useLocation } from "react-router-dom";

export default function BottomNav() {
  const location = useLocation();

  const isActive = (path) => location.pathname === path;

  return (
    <nav style={{
      position: "fixed",
      bottom: 0,
      left: 0,
      right: 0,
      height: "60px",
      background: "#007bff",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-around",
      zIndex: 10000,
      borderTop: "1px solid #ccc",
    }}>
      <Link to="/" style={{
        color: isActive("/") ? "yellow" : "white",
        textDecoration: "none",
        fontSize: "24px",
      }}>
        🗺️
      </Link>

      <Link to="/upload" style={{
        color: isActive("/upload") ? "yellow" : "white",
        textDecoration: "none",
        fontSize: "24px",
      }}>
        📤
      </Link>

      <Link to="/profile" style={{
        color: isActive("/profile") ? "yellow" : "white",
        textDecoration: "none",
        fontSize: "24px",
      }}>
        👤
      </Link>
    </nav>
  );
}
