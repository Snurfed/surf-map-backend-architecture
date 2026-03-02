import React, { useState } from "react";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState({ type: "", text: "" });
  const [loading, setLoading] = useState(false);

  async function safeJson(res) {
    try { return await res.json(); } catch { return null; }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setStatus({ type: "", text: "" });

    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });

      const data = await safeJson(res);

      if (res.ok) {
        // Don’t leak whether email exists (most backends return 200 always)
        setStatus({ type: "ok", text: "If an account exists, we sent a reset link." });
      } else {
        // handle different backend shapes: {error}, {message}, etc.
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
      <div style={styles.bgLayer} aria-hidden />

      <div style={styles.card}>
        <h1 style={styles.title}>Reset your password</h1>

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
    </div>
  );
}

/* --- styles to match Landing/Signup --- */
const BRAND = {
  tealTop: "#2CB5BE",
  tealMid: "#0DA4C2",
  tealBot: "#1A637A",
  white:   "#ffffff",
};

const styles = {
  container: {
    position: "relative",
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "linear-gradient(180deg, rgba(231,249,252,1) 0%, rgba(204,239,249,1) 100%)",
    padding: 24,
    overflow: "hidden",
  },
  bgLayer: {
    position: "absolute",
    inset: -200,
    background:
      `radial-gradient(650px 650px at 50% -10%, rgba(44,181,190,0.20) 0%, rgba(44,181,190,0) 60%),
       radial-gradient(800px 600px at 110% 120%, rgba(26,99,122,0.20) 0%, rgba(26,99,122,0) 60%)`,
    pointerEvents: "none",
  },
  card: {
    width: "100%",
    maxWidth: 480,
    background: BRAND.white,
    padding: 32,
    borderRadius: 18,
    boxShadow: "0 12px 28px rgba(3,43,58,0.12)",
    zIndex: 1,
  },
  title: {
    margin: "0 0 12px",
    fontSize: 28,
    fontWeight: 800,
    backgroundImage: `linear-gradient(180deg, ${BRAND.tealTop}, ${BRAND.tealBot})`,
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
  },
  banner: { padding: 10, borderRadius: 8, fontSize: 14, marginBottom: 8 },
  errorBanner: { background: "#ffe5e6", color: "#8c1d1d", border: "1px solid #f4b2b7" },
  infoBanner:  { background: "#e8f7ff", color: "#0b5f83", border: "1px solid #bfeaff" },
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
  },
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
  },
  link: { marginTop: 8, textAlign: "center", display: "block", color: BRAND.tealBot, textDecoration: "none" },
};
