// src/components/ResetPassword.jsx
import React, { useState, useEffect } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
// Transparent Snurfed mark (no text/background)
import SnurfedLogo from "../assets/brand/snurfed_logo_only.png";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

const BRAND = {
  navy:   "#0E4A63",
  aqua:   "#20A6C7",
  canvas: "#FFFFFF",
};

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token");

  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState({ type: "", text: "" });

  const navigate = useNavigate();
  useEffect(() => { document.title = "Reset Password — Snurfed"; }, []);

  const score = getPasswordScore(pw);
  const canSubmit = !!token && pw.length >= 8 && score.ok && pw === pw2 && !loading;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canSubmit) return;

    setLoading(true);
    setStatus({ type: "", text: "" });
    try {
      const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: pw }),
      });
      const data = await safeJson(res);

      if (res.ok) {
        setStatus({ type: "ok", text: "Password reset successful! Redirecting to sign in…" });
        setTimeout(() => navigate("/"), 1500);
      } else {
        setStatus({ type: "err", text: data?.message || "Something went wrong." });
      }
    } catch {
      setStatus({ type: "err", text: "Network error. Please try again." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={styles.container}>
      {/* Wordmark font to match Landing/Signup */}
      <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@800;900&display=swap" rel="stylesheet" />
      <div style={styles.bgLayer} aria-hidden />

      {/* Brand header (consistent across auth pages) */}
      <div style={styles.brandBlock}>
        <img src={SnurfedLogo} alt="Snurfed" style={styles.logoOnly} />
        <h1 id="brandTitle" style={styles.title}>Reset your password</h1>
      </div>

      <div style={styles.card}>
        {!token && (
          <div style={{ ...styles.banner, ...styles.errorBanner }}>
            Invalid or missing reset token. Please use the link from your email.
          </div>
        )}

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
          <div style={{ position: "relative" }}>
            <input
              type={showPw ? "text" : "password"}
              placeholder="Enter new password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              style={styles.input}
              autoFocus
              required
              aria-describedby="pw-meter"
            />
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              aria-label={showPw ? "Hide password" : "Show password"}
              style={styles.eyeBtn}
            >
              {showPw ? "🙈" : "👁️"}
            </button>
          </div>

          <PasswordMeter id="pw-meter" score={score} />

          <input
            type={showPw ? "text" : "password"}
            placeholder="Confirm new password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            style={styles.input}
            required
          />

          <button type="submit" style={styles.primaryBtn} disabled={!canSubmit}>
            {loading ? "Resetting…" : "Reset Password"}
          </button>

          <a href="/" style={styles.link}>Back to sign in</a>
        </form>
      </div>

      {/* Responsive tweaks (align with other auth pages) */}
      <style>{`
        @media (max-width: 480px){
          #brandTitle { font-size: clamp(28px, 7vw, 36px); }
          #brandTagline { font-size: 12px; letter-spacing: .16em; }
        }
      `}</style>
    </div>
  );
}

/* -------- Helpers -------- */
async function safeJson(res) { try { return await res.json(); } catch { return null; } }

function getPasswordScore(pw) {
  const length = pw.length >= 8;
  const upper  = /[A-Z]/.test(pw);
  const lower  = /[a-z]/.test(pw);
  const digit  = /\d/.test(pw);
  const symbol = /[^A-Za-z0-9]/.test(pw);
  const score  = [length, upper, lower, digit, symbol].filter(Boolean).length;
  return { score, ok: length && (upper + lower + digit + symbol >= 3) };
}

function PasswordMeter({ score, id }) {
  const bars = [0,1,2,3,4].map(i => (
    <div
      key={i}
      style={{
        flex: 1,
        height: 6,
        borderRadius: 4,
        marginRight: i < 4 ? 6 : 0,
        background: i < score.score ? BRAND.aqua : "#e6f5fa",
      }}
    />
  ));
  const label = score.ok ? "Good" : "Too weak";
  return (
    <div id={id} style={{ marginTop: -6, marginBottom: 6 }}>
      <div style={{ display: "flex", gap: 6 }}>{bars}</div>
      <small style={{ color: "#6b7280" }}>{label} — 8+ chars, mix 3 types</small>
    </div>
  );
}

/* -------- Styles (match Landing/Signup/Forgot) -------- */
const styles = {
  container: {
    position: "relative",
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    background: BRAND.canvas,
    overflow: "hidden",
    padding: 24,
  },
  bgLayer: {
    position: "absolute",
    inset: -300,
    background:
      `radial-gradient(1200px 1000px at 50% -20%, rgba(32,166,199,0.04) 0%, transparent 60%),
       radial-gradient(1400px 1200px at 120% 120%, rgba(14,74,99,0.04) 0%, transparent 65%)`,
    pointerEvents: "none",
  },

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
    marginBottom: 8,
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
  eyeBtn: {
    position: "absolute",
    right: 12,
    top: "50%",
    transform: "translateY(-50%)",
    border: "none",
    background: "transparent",
    fontSize: 18,
    cursor: "pointer",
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

  link: { marginTop: 8, textAlign: "center", display: "block", color: BRAND.navy, textDecoration: "none" },
};
