// src/components/ForgotPassword.jsx
import React, { useState, useEffect } from "react";
// Transparent Snurfed mark (no text/background)
import SnurfedLogo from "../assets/brand/snurfed_logo_only.png";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

/* Brand tokens (match Landing/Signup) */
const BRAND = {
  navy:   "#0E4A63",
  aqua:   "#20A6C7",
  canvas: "#FFFFFF",
};

export default function ForgotPassword() {
  const [email, setEmail]   = useState("");
  const [status, setStatus] = useState({ type: "", text: "" });
  const [loading, setLoading] = useState(false);

  useEffect(() => { document.title = "Reset Password — Snurfed"; }, []);

  async function safeJson(res) { try { return await res.json(); } catch { return null; } }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setStatus({ type: "", text: "" });

    try {
      const res  = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const data = await safeJson(res);

      if (res.ok) {
        // Don’t leak whether email exists
        setStatus({ type: "ok", text: "If an account exists, we sent a reset link." });
      } else {
        const msg = data?.error || data?.message || "Failed to send reset email.";
        setStatus({ type: "err", text: msg });
      }
    } catch {
      setStatus({ type: "err", text: "Network error. Please try again." });
    } finally {
      setLoading(false);
    }
  }

  const disabled = loading || !/^\S+@\S+\.\S+$/.test(email);

  return (
    <div style={styles.container}>
      {/* Wordmark font to match Landing/Signup */}
      <link
        href="https://fonts.googleapis.com/css2?family=Manrope:wght@800;900&display=swap"
        rel="stylesheet"
      />
      <div style={styles.bgLayer} aria-hidden />

      {/* Brand header */}
      <div style={styles.brandBlock}>
        <img src={SnurfedLogo} alt="Snurfed" style={styles.logoOnly} />
        <h1 id="brandTitle" style={styles.title}>Reset your password</h1>
      </div>

      <div style={styles.card}>
        {status.text && (
          <div
            style={{
              ...styles.banner,
              ...(status.type === "ok" ? styles.infoBanner : styles.errorBanner),
            }}
          >
            {status.text}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
            style={styles.input}
          />

          <button type="submit" style={styles.primaryBtn} disabled={disabled}>
            {loading ? "Sending…" : "Send Reset Link"}
          </button>

          <a href="/" style={styles.link}>Back to sign in</a>
        </form>
      </div>

      {/* Responsive type tweaks (consistent with Landing/Signup) */}
      <style>{`
        @media (max-width: 480px){
          #brandTitle { font-size: clamp(28px, 7vw, 36px); }
          #brandTagline { font-size: 12px; letter-spacing: .16em; }
        }
      `}</style>
    </div>
  );
}

/* --- Styles mirrored from Landing/Signup --- */
const styles = {
  container: {
    position: "relative",
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    background: BRAND.canvas,
    padding: 24,
    overflow: "hidden",
  },
  // ultra-soft ambient wash
  bgLayer: {
    position: "absolute",
    inset: -300,
    background:
      `radial-gradient(1200px 1000px at 50% -20%, rgba(32,166,199,0.04) 0%, transparent 60%),
       radial-gradient(1400px 1200px at 120% 120%, rgba(14,74,99,0.04) 0%, transparent 65%)`,
    pointerEvents: "none",
  },

  /* Brand visuals */
  brandBlock: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    marginBottom: 22,
  },
  logoOnly: {
    width: 164,
    height: "auto",
    objectFit: "contain",
    marginBottom: 8, // tight coupling to title
    filter: "drop-shadow(0 8px 18px rgba(14,74,99,0.10))",
  },
  title: {
    margin: 0,
    fontSize: "clamp(28px, 4.6vw, 40px)",
    fontWeight: 900,
    letterSpacing: "-0.01em",
    lineHeight: 1.06,
    color: BRAND.navy,
    fontFamily: `'Manrope', system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial`,
  },
  tagline: {
    marginTop: 8,
    marginBottom: 18,
    fontSize: 13,
    letterSpacing: ".18em",
    color: "#5A8DA5",
    textTransform: "uppercase",
    fontFamily: `'Manrope', system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial`,
  },

  /* Card */
  card: {
    width: "100%",
    maxWidth: 520,
    background: BRAND.canvas,
    padding: 28,
    borderRadius: 20,
    boxShadow: "0 16px 36px rgba(14,74,99,0.10)",
    zIndex: 1,
  },

  banner: { padding: 10, borderRadius: 10, fontSize: 14, marginBottom: 8 },
  errorBanner: { background: "#ffe5e6", color: "#8c1d1d", border: "1px solid #f4b2b7" },
  infoBanner:  { background: "#eef9ff", color: BRAND.navy, border: `1px solid #cfefff` },

  input: {
    width: "100%",
    height: 54,
    padding: "0 16px",
    boxSizing: "border-box",
    borderRadius: 14,
    border: `1.5px solid ${BRAND.aqua}`,
    background: "#F7FCFF",
    fontSize: 16,
    outline: "none",
    transition: "box-shadow .2s, border-color .2s",
  },

  primaryBtn: {
    height: 54,
    padding: "0 16px",
    border: "none",
    borderRadius: 14,
    cursor: "pointer",
    color: "#fff",
    fontSize: 16,
    fontWeight: 800,
    background: `linear-gradient(180deg, ${BRAND.aqua}, ${BRAND.navy})`,
    boxShadow: "0 8px 20px rgba(14,74,99,0.20)",
    transition: "transform .05s ease-in-out, box-shadow .2s",
  },

  link: {
    marginTop: 8,
    textAlign: "center",
    display: "block",
    color: BRAND.navy,
    textDecoration: "none",
  },
};
