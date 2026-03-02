// src/pages/LandingPage.jsx
import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";

// Brand assets
import surfLogo1x from "../assets/brand/surfsnap_logo.png";
// import surfLogo2x from "../assets/brand/surfsnap_logo@512.png";
// import surfLogo3x from "../assets/brand/surfsnap_logo@1024.png";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

// Brand tokens
const BRAND = {
  tealTop: "#2CB5BE",
  tealMid: "#0DA4C2",
  tealBot: "#1A637A",
  white: "#ffffff",
  ink: "#032B3A",
};

export default function LandingPage() {
  const nav = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPw, setShowPw] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [needsVerify, setNeedsVerify] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (token) nav("/surfmap");
  }, [nav]);

  useEffect(() => {
    const saved = localStorage.getItem("rememberEmail");
    if (saved) {
      setEmail(saved);
      setRememberMe(true);
    }
  }, []);

  async function handleSignIn(e) {
    e.preventDefault();
    setError(""); setInfo(""); setNeedsVerify(false); setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      const data = await safeJson(res);

      if (res.status === 403 && data?.code === "EMAIL_UNVERIFIED") {
        setNeedsVerify(true);
        setInfo("Please verify your email to continue. We can resend the verification email.");
        rememberEmail();
        return;
      }
      if (!res.ok || !data?.token) {
        setError(data?.message || "Login failed. Check your email and password.");
        return;
      }
      localStorage.setItem("token", data.token);
      rememberEmail();
      nav("/surfmap");
    } catch (err) {
      console.error(err);
      setError("Server error during login. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function rememberEmail() {
    if (rememberMe) localStorage.setItem("rememberEmail", email.trim().toLowerCase());
    else localStorage.removeItem("rememberEmail");
  }

  async function handleResend() {
    setError(""); setInfo(""); setLoading(true);
    try {
      await fetch(`${API_BASE}/api/auth/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setInfo("If an account exists, we sent another verification email.");
    } catch {
      setError("Could not resend verification right now.");
    } finally {
      setLoading(false);
    }
  }

  function handleCreateAccount() { nav("/signup"); }
  function handleLogout() { localStorage.removeItem("token"); window.location.reload(); }

  const isLoggedIn = !!localStorage.getItem("token");

  return (
    <div style={styles.container}>
      <div style={styles.bgLayer} aria-hidden />

      <div style={styles.logoContainer}>
        <img
          src={surfLogo1x}
          alt="SurfSnap logo"
          // srcSet={surfLogo2x ? `${surfLogo2x} 2x, ${surfLogo3x || surfLogo2x} 3x` : undefined}
          style={styles.logoImage}
        />
        <h1 style={styles.logoText}>SurfSnap</h1>
      </div>

      {!isLoggedIn ? (
        <form onSubmit={handleSignIn} style={styles.form} noValidate>
          {error && <div style={{ ...styles.banner, ...styles.errorBanner }}>{error}</div>}
          {info && <div style={{ ...styles.banner, ...styles.infoBanner }}>{info}</div>}

          <div style={styles.field}>
            <input
              type="email"
              placeholder="Email"
              value={email}
              autoComplete="email"
              onChange={(e) => setEmail(e.target.value)}
              style={styles.input}
              required
            />
          </div>

          <div style={{ ...styles.field, position: "relative" }}>
            <input
              type={showPw ? "text" : "password"}
              placeholder="Password"
              value={password}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              style={styles.input}
              required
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

          <div style={styles.rememberContainer}>
            <input
              id="rememberMe"
              type="checkbox"
              checked={rememberMe}
              onChange={() => setRememberMe((v) => !v)}
            />
            <label htmlFor="rememberMe"> Remember me</label>
          </div>

          <button type="submit" style={styles.primaryBtn} disabled={loading}>
            {loading ? "Signing in…" : "Sign In"}
          </button>

          {needsVerify && (
            <button type="button" onClick={handleResend} style={styles.resendButton} disabled={loading}>
              Resend verification email
            </button>
          )}

          <button type="button" onClick={handleCreateAccount} style={styles.ghostBtn} disabled={loading}>
            Create Account
          </button>

          <div style={styles.forgotPassword}>
            <a href="/forgot-password" style={styles.link}>Forgot Password?</a>
          </div>
        </form>
      ) : (
        <div style={styles.loggedInBox}>
          <p style={{ marginBottom: 10 }}>You are already logged in.</p>
          <button onClick={() => nav("/surfmap")} style={styles.primaryBtn}>Go to Surf Map</button>
          <button onClick={handleLogout} style={styles.logoutButton}>Log Out</button>
        </div>
      )}
    </div>
  );
}

async function safeJson(res) {
  try { return await res.json(); } catch { return null; }
}

const styles = {
  container: {
    position: "relative",
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    background: `linear-gradient(180deg, rgba(231,249,252,1) 0%, rgba(204,239,249,1) 100%)`,
    overflow: "hidden",
    padding: 24,
  },
  bgLayer: {
    position: "absolute",
    inset: -200,
    background:
      `radial-gradient(650px 650px at 50% -10%, rgba(44,181,190,0.20) 0%, rgba(44,181,190,0) 60%),
       radial-gradient(800px 600px at 110% 120%, rgba(26,99,122,0.20) 0%, rgba(26,99,122,0) 60%)`,
    pointerEvents: "none",
  },

  // Header
  logoContainer: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    marginBottom: 36,
    zIndex: 1,
  },
  // ⬆️ Bigger logo for better balance with the wordmark
  logoImage: {
    width: 156,
    height: 156,
    objectFit: "contain",
    marginBottom: 14,
    filter: "drop-shadow(0 10px 20px rgba(0,0,0,0.12))",
    borderRadius: 28,
  },
  // Slightly larger wordmark to pair with the bigger logo
  logoText: {
    margin: 0,
    fontSize: 48,
    fontWeight: 800,
    letterSpacing: 0.5,
    lineHeight: 1.05,
    backgroundImage: `linear-gradient(180deg, ${BRAND.tealTop}, ${BRAND.tealBot})`,
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
    textShadow: "0 1px 0 rgba(255,255,255,0.35)",
  },

  // Form
  form: {
    width: "100%",
    maxWidth: 480,            // ⬅️ a touch wider for nicer proportions
    background: BRAND.white,
    padding: 32,
    borderRadius: 18,
    boxShadow: "0 12px 28px rgba(3, 43, 58, 0.12)",
    display: "flex",
    flexDirection: "column",
    gap: 14,
    zIndex: 1,
  },

  banner: { padding: 10, borderRadius: 8, fontSize: 14 },
  errorBanner: { background: "#ffe5e6", color: "#8c1d1d", border: "1px solid #f4b2b7" },
  infoBanner: { background: "#e8f7ff", color: "#0b5f83", border: "1px solid #bfeaff" },

  // field wrapper to keep consistent full width
  field: { width: "100%" },

  // Inputs now match button height, have softer fill, and are clearly centered
  input: {
    width: "100%",
    height: 52,
    padding: "0 16px",
    boxSizing: "border-box",
    borderRadius: 12,
    border: `1.5px solid ${BRAND.tealMid}`,
    background: "#F6FBFE",
    fontSize: 16,
    outline: "none",
    transition: "box-shadow .2s, border-color .2s",
  },

  rememberContainer: { display: "flex", alignItems: "center", gap: 8, fontSize: 14 },

  // Buttons (52px tall to align with inputs)
  primaryBtn: {
    height: 52,
    padding: "0 16px",
    border: "none",
    borderRadius: 12,
    cursor: "pointer",
    color: "#fff",
    fontSize: 16,
    fontWeight: 700,
    background: `linear-gradient(180deg, ${BRAND.tealTop}, ${BRAND.tealMid})`,
    boxShadow: "0 6px 16px rgba(13,164,194,0.25)",
    transition: "transform .05s ease-in-out, box-shadow .2s",
  },

  ghostBtn: {
    height: 52,
    padding: "0 16px",
    background: "transparent",
    color: BRAND.tealBot,
    fontSize: 16,
    border: `2px solid ${BRAND.tealBot}`,
    borderRadius: 12,
    cursor: "pointer",
  },

  resendButton: {
    height: 48,
    padding: "0 14px",
    background: BRAND.white,
    color: BRAND.tealBot,
    border: `1px solid ${BRAND.tealBot}`,
    borderRadius: 12,
    cursor: "pointer",
  },

  forgotPassword: { marginTop: 6, textAlign: "center" },
  link: { color: BRAND.tealBot, textDecoration: "none", fontSize: 14 },

  logoutButton: {
    marginTop: 10,
    height: 52,
    padding: "0 16px",
    background: "#FF6B6B",
    color: "white",
    fontSize: 16,
    border: "none",
    borderRadius: 12,
    cursor: "pointer",
  },

  loggedInBox: {
    background: BRAND.white,
    padding: 28,
    borderRadius: 18,
    boxShadow: "0 12px 28px rgba(3, 43, 58, 0.12)",
    maxWidth: 480,
    width: "100%",
    textAlign: "center",
  },

  // Center the eye button vertically in the password field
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
};
