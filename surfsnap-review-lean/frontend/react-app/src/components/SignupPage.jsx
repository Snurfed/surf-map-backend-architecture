// src/components/SignupPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

// Brand assets (same file you used on LandingPage)
// NOTE: this path is correct because SignupPage.jsx is in src/components/
import SurfSnapLogo from "../assets/brand/surfsnap_logo.png";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";
const TURNSTILE_SITE_KEY = process.env.REACT_APP_TURNSTILE_SITE_KEY; // optional

// Brand tokens (kept in-file so this component is copy/paste friendly)
const BRAND = {
  tealTop: "#2CB5BE",
  tealMid: "#0DA4C2",
  tealBot: "#1A637A",
  white:   "#ffffff",
  ink:     "#032B3A",
};

export default function SignupPage() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [agree, setAgree] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [stage, setStage] = useState("form"); // "form" | "checkEmail"
  const [msg, setMsg] = useState("");

  // OPTIONAL: load Cloudflare Turnstile widget if site key provided
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    if (window.turnstile) {
      window.turnstile.render("#cf-turnstile", {
        sitekey: TURNSTILE_SITE_KEY,
        callback: token => setCaptchaToken(token),
      });
      return;
    }
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    s.onload = () => {
      window.turnstile?.render("#cf-turnstile", {
        sitekey: TURNSTILE_SITE_KEY,
        callback: token => setCaptchaToken(token),
      });
    };
    document.body.appendChild(s);
  }, []);

  const pwScore = getPasswordScore(password);
  const pwOk = pwScore.ok;

  async function handleSignup(e) {
    e.preventDefault();
    if (password !== confirmPassword) return alert("Passwords do not match");
    if (!pwOk) return alert("Please choose a stronger password");
    if (!agree) return alert("Please agree to the Terms & Privacy");

    try {
      const res = await fetch(`${API_BASE}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          captchaToken,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setStage("checkEmail");
        setMsg(data.message || "Check your inbox for the verification link.");
      } else {
        alert(data.message || "Sign up failed");
      }
    } catch (err) {
      console.error(err);
      alert("Sign up failed");
    }
  }

  async function handleResend() {
    try {
      await fetch(`${API_BASE}/api/auth/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setMsg("If an account exists, we sent another verification email.");
    } catch {}
  }

  if (stage === "checkEmail") {
    return (
      <div style={styles.container}>
        <div style={styles.bgLayer} aria-hidden />
        <div style={styles.logoContainer}>
          <img src={SurfSnapLogo} alt="SurfSnap logo" style={styles.logoImage} />
          <h1 style={styles.title}>Verify Your Email</h1>
        </div>

        <div style={styles.form}>
          <p style={{ marginTop: 0 }}>{msg}</p>
          <button onClick={handleResend} style={styles.resendButton}>Resend Email</button>
          <div style={styles.loginLink}>
            <a href="/" style={styles.link}>Back to Log in</a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div style={styles.bgLayer} aria-hidden />

      {/* Header — same look/spacing as LandingPage */}
      <div style={styles.logoContainer}>
        <img src={SurfSnapLogo} alt="SurfSnap logo" style={styles.logoImage} />
        <h1 style={styles.title}>Create Your Account</h1>
      </div>

      <form onSubmit={handleSignup} style={styles.form}>
        <div style={styles.field}>
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            style={styles.input}
            required
          />
        </div>

        <div style={{ ...styles.field, position: "relative" }}>
          <input
            type={showPw ? "text" : "password"}
            placeholder="Password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            style={styles.input}
            required
            aria-describedby="pw-help"
          />
          <button type="button" onClick={() => setShowPw(s => !s)} style={styles.eyeBtn}>
            {showPw ? "🙈" : "👁️"}
          </button>
        </div>

        <PasswordMeter score={pwScore} />

        <div style={styles.field}>
          <input
            type={showPw ? "text" : "password"}
            placeholder="Confirm Password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            style={styles.input}
            required
          />
        </div>

        {/* Terms & Privacy */}
        <label style={styles.termsRow}>
          <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
          <span>I agree to the <a href="/terms" style={styles.link}>Terms</a> & <a href="/privacy" style={styles.link}>Privacy</a>.</span>
        </label>

        {/* OPTIONAL CAPTCHA */}
        {TURNSTILE_SITE_KEY && <div id="cf-turnstile" style={{ margin: "8px 0" }} />}

        <button type="submit" style={styles.primaryBtn} disabled={!pwOk || !agree}>
          Sign Up
        </button>

        <div style={styles.loginLink}>
          <a href="/" style={styles.link}>Already have an account? Log in</a>
        </div>
      </form>
    </div>
  );
}

/* ---------- helpers ---------- */
function getPasswordScore(pw) {
  const length = pw.length >= 8;
  const upper  = /[A-Z]/.test(pw);
  const lower  = /[a-z]/.test(pw);
  const digit  = /\d/.test(pw);
  const symbol = /[^A-Za-z0-9]/.test(pw);
  const score  = [length, upper, lower, digit, symbol].filter(Boolean).length;
  return { score, ok: length && (upper + lower + digit + symbol >= 3) };
}

function PasswordMeter({ score }) {
  const bars = [0,1,2,3,4].map(i => (
    <div key={i} style={{
      flex: 1, height: 6, borderRadius: 4, marginRight: i<4?6:0,
      background: i < score.score ? "#0DA4C2" : "#e6f5fa"
    }}/>
  ));
  const label = score.ok ? "Good" : "Too weak";
  return (
    <div id="pw-help" style={{ marginTop: -6, marginBottom: 10 }}>
      <div style={{ display:"flex", gap:6 }}>{bars}</div>
      <small style={{ color:"#6b7280" }}>{label} — 8+ chars, mix 3 types</small>
    </div>
  );
}

/* ---------- styles (mirrors LandingPage) ---------- */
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

  // Header (same sizing as LandingPage)
  logoContainer: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    marginBottom: 36,
    zIndex: 1,
  },
  logoImage: {
    width: 156,
    height: 156,
    objectFit: "contain",
    marginBottom: 14,
    filter: "drop-shadow(0 10px 20px rgba(0,0,0,0.12))",
    borderRadius: 28,
  },
  title: {
    margin: 0,
    fontSize: 40,                // slightly smaller than SurfSnap wordmark
    fontWeight: 800,
    letterSpacing: 0.5,
    lineHeight: 1.06,
    backgroundImage: `linear-gradient(180deg, ${BRAND.tealTop}, ${BRAND.tealBot})`,
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
    textShadow: "0 1px 0 rgba(255,255,255,0.35)",
  },

  // Card
  form: {
    width: "100%",
    maxWidth: 480,               // match LandingPage width
    background: BRAND.white,
    padding: 32,
    borderRadius: 18,
    boxShadow: "0 12px 28px rgba(3, 43, 58, 0.12)",
    display: "flex",
    flexDirection: "column",
    gap: 14,
    zIndex: 1,
  },

  field: { width: "100%" },

  input: {
    width: "100%",
    height: 52,                  // match button height
    padding: "0 16px",
    boxSizing: "border-box",
    borderRadius: 12,
    border: `1.5px solid ${BRAND.tealMid}`,
    background: "#F6FBFE",
    fontSize: 16,
    outline: "none",
    transition: "box-shadow .2s, border-color .2s",
  },

  termsRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 14 },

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

  resendButton: {
    height: 48,
    padding: "0 14px",
    background: BRAND.white,
    color: BRAND.tealBot,
    border: `1px solid ${BRAND.tealBot}`,
    borderRadius: 12,
    cursor: "pointer",
  },

  loginLink: { marginTop: 8, textAlign: "center" },
  link: { color: BRAND.tealBot, textDecoration: "none" },

  // center the eye icon vertically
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
