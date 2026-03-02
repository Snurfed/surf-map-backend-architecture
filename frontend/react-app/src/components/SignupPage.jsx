// src/components/SignupPage.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

// Transparent logo mark (no text/background)
import SnurfedLogo from "../assets/brand/snurfed_logo_only.png";

// ✅ Use unified API_BASE that already handles Capacitor / LAN IP / prod
import { API_BASE } from "../utils/apiBase";

const TURNSTILE_SITE_KEY = process.env.REACT_APP_TURNSTILE_SITE_KEY || ""; // optional

// Brand tokens (match LandingPage)
const BRAND = {
  navy: "#0E4A63",
  aqua: "#20A6C7",
  canvas: "#FFFFFF",
};

/* ───────────────── minimal legal links (Apple review friendly) ───────────────── */

const WEBSITE_BASE_URL = (process.env.REACT_APP_WEBSITE_BASE_URL || "https://snurfed.com")
  .toString()
  .replace(/\/+$/, "");

const PRIVACY_POLICY_URL = (process.env.REACT_APP_PRIVACY_POLICY_URL || `${WEBSITE_BASE_URL}/privacy`)
  .toString()
  .trim();

const TERMS_URL = (process.env.REACT_APP_TERMS_URL || `${WEBSITE_BASE_URL}/terms`).toString().trim();

function normalizeExternalUrl(url) {
  if (!url) return "";
  const raw = String(url).trim();
  if (!raw) return "";

  // allow mailto / tel
  if (/^(mailto:|tel:)/i.test(raw)) return raw;

  // already absolute
  if (/^https?:\/\//i.test(raw)) return raw;

  // scheme-relative
  if (/^\/\//.test(raw)) return `https:${raw}`;

  // path-relative -> prefix website base
  if (raw.startsWith("/")) return `${WEBSITE_BASE_URL}${raw}`;

  // looks like a domain (e.g., snurfed.com/privacy)
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|\?|#|$)/i.test(raw)) return `https://${raw}`;

  // fallback: treat as path fragment
  return `${WEBSITE_BASE_URL}/${raw.replace(/^\/+/, "")}`;
}

async function openExternal(url) {
  const safeUrl = normalizeExternalUrl(url);
  if (!safeUrl) return;

  // mailto/tel should go to system handlers
  if (/^(mailto:|tel:)/i.test(safeUrl)) {
    try {
      window.location.href = safeUrl;
    } catch {}
    return;
  }

  // Prefer Capacitor Browser on native so it doesn't get routed back into the SPA
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor?.isNativePlatform?.()) {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url: safeUrl });
      return;
    }
  } catch {
    // fall through
  }

  try {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
  } catch {
    window.location.href = safeUrl;
  }
}

export default function SignupPage() {
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [agree, setAgree] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [stage, setStage] = useState("form"); // "form" | "checkEmail"
  const [msg, setMsg] = useState("");

  // OPTIONAL: Cloudflare Turnstile (same behavior as before)
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;

    const renderTurnstile = () => {
      window.turnstile?.render("#cf-turnstile", {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token) => setCaptchaToken(token),
      });
    };

    if (window.turnstile) {
      renderTurnstile();
      return;
    }

    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    s.onload = renderTurnstile;
    document.body.appendChild(s);

    return () => {
      setCaptchaToken("");
    };
  }, []);

  useEffect(() => {
    document.title = "Create Account — Snurfed";
  }, []);

  const pwScore = getPasswordScore(password);
  const pwOk = pwScore.ok;

  async function handleSignup(e) {
    e.preventDefault();
    if (password !== confirmPassword) return alert("Passwords do not match");
    if (!pwOk) return alert("Please choose a stronger password");
    if (!agree) return alert("Please agree to the Terms & Privacy");

    try {
      const url = `${API_BASE}/api/auth/signup`;

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          captchaToken,
        }),
      });

      let data = {};
      try {
        data = await res.json();
      } catch {}

      if (data.ok) {
        setStage("checkEmail");
        setMsg(data.message || "Check your inbox for the verification link.");
      } else {
        alert(data.message || "Sign up failed");
      }
    } catch (err) {
      console.error("[signup] error", err);
      alert("Sign up failed");
    }
  }

  async function handleResend() {
    try {
      const url = `${API_BASE}/api/auth/resend-verification`;

      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setMsg("If an account exists, we sent another verification email.");
    } catch (err) {
      console.error("[signup] resend error", err);
    }
  }

  /* ---------- Verify step ---------- */
  if (stage === "checkEmail") {
    return (
      <div style={styles.container}>
        <link
          href="https://fonts.googleapis.com/css2?family=Manrope:wght@800;900&display=swap"
          rel="stylesheet"
        />
        <div style={styles.bgLayer} aria-hidden />

        <div style={styles.brandBlock}>
          <img src={SnurfedLogo} alt="Snurfed" style={styles.logoOnly} />
          <h1 id="brandTitle" style={styles.title}>
            Verify Your Email
          </h1>
        </div>

        <div style={styles.form}>
          <p style={{ marginTop: 0 }}>{msg}</p>

          <button type="button" onClick={handleResend} style={styles.resendBtn}>
            Resend Email
          </button>

          <div style={styles.loginLink}>
            <button type="button" onClick={() => navigate("/")} style={styles.linkBtn}>
              Back to Log in
            </button>
          </div>
        </div>

        <style>{`
          @media (max-width: 480px){
            #brandTitle { font-size: clamp(28px, 7vw, 36px); }
            #brandTagline { font-size: 12px; letter-spacing: .16em; }
          }
        `}</style>
      </div>
    );
  }

  /* ---------- Main signup form ---------- */
  return (
    <div style={styles.container}>
      <link
        href="https://fonts.googleapis.com/css2?family=Manrope:wght@800;900&display=swap"
        rel="stylesheet"
      />
      <div style={styles.bgLayer} aria-hidden />

      <div style={styles.brandBlock}>
        <img src={SnurfedLogo} alt="Snurfed" style={styles.logoOnly} />
        <h1 id="brandTitle" style={styles.title}>
          Create Your Account
        </h1>
      </div>

      <form onSubmit={handleSignup} style={styles.form}>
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
            autoComplete="new-password"
            onChange={(e) => setPassword(e.target.value)}
            style={styles.input}
            required
            aria-describedby="pw-help"
          />
          <button
            type="button"
            onClick={() => setShowPw((s) => !s)}
            style={styles.eyeBtn}
            aria-label={showPw ? "Hide password" : "Show password"}
          >
            {showPw ? "🙈" : "👁️"}
          </button>
        </div>

        <PasswordMeter score={pwScore} />

        <div style={styles.field}>
          <input
            type={showPw ? "text" : "password"}
            placeholder="Confirm Password"
            value={confirmPassword}
            autoComplete="new-password"
            onChange={(e) => setConfirm(e.target.value)}
            style={styles.input}
            required
          />
        </div>

        {/* ✅ Terms & Privacy open externally like LoginPage */}
        <div style={styles.termsRow}>
          <input
            id="agree"
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
            style={styles.checkbox}
          />
          <label htmlFor="agree" style={styles.termsText}>
            I agree to the{" "}
            <button type="button" style={styles.legalLink} onClick={() => openExternal(TERMS_URL)}>
              Terms
            </button>{" "}
            &{" "}
            <button
              type="button"
              style={styles.legalLink}
              onClick={() => openExternal(PRIVACY_POLICY_URL)}
            >
              Privacy Policy
            </button>
            .
          </label>
        </div>

        {TURNSTILE_SITE_KEY && <div id="cf-turnstile" style={{ margin: "8px 0" }} />}

        <button type="submit" style={styles.primaryBtn} disabled={!pwOk || !agree}>
          Sign Up
        </button>

        <div style={styles.loginLink}>
          <button type="button" onClick={() => navigate("/")} style={styles.linkBtn}>
            Already have an account? Log in
          </button>
        </div>
      </form>

      <style>{`
        @media (max-width: 480px){
          #brandTitle { font-size: clamp(28px, 7vw, 36px); }
          #brandTagline { font-size: 12px; letter-spacing: .16em; }
        }
      `}</style>
    </div>
  );
}

/* ---------- helpers ---------- */
function getPasswordScore(pw) {
  const length = pw.length >= 8;
  const upper = /[A-Z]/.test(pw);
  const lower = /[a-z]/.test(pw);
  const digit = /\d/.test(pw);
  const symbol = /[^A-Za-z0-9]/.test(pw);
  const score = [length, upper, lower, digit, symbol].filter(Boolean).length;
  return { score, ok: length && (upper + lower + digit + symbol >= 3) };
}

function PasswordMeter({ score }) {
  const bars = [0, 1, 2, 3, 4].map((i) => (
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
    <div id="pw-help" style={{ marginTop: -6, marginBottom: 10 }}>
      <div style={{ display: "flex", gap: 6 }}>{bars}</div>
      <small style={{ color: "#6b7280" }}>{label} — 8+ chars, mix 3 types</small>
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
    background: BRAND.canvas,
    overflow: "hidden",
    padding: 24,
  },
  bgLayer: {
    position: "absolute",
    inset: -300,
    background: `radial-gradient(1200px 1000px at 50% -20%, rgba(32,166,199,0.04) 0%, transparent 60%),
       radial-gradient(1400px 1200px at 120% 120%, rgba(14,74,99,0.04) 0%, transparent 65%)`,
    pointerEvents: "none",
  },
  brandBlock: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    marginBottom: 24,
  },
  logoOnly: {
    width: 196,
    height: "auto",
    objectFit: "contain",
    marginBottom: 8,
    filter: "drop-shadow(0 8px 18px rgba(14,74,99,0.10))",
  },
  title: {
    margin: 0,
    fontSize: "clamp(32px, 5.2vw, 48px)",
    fontWeight: 900,
    letterSpacing: "-0.01em",
    lineHeight: 1.06,
    color: BRAND.navy,
    fontFamily:
      "'Manrope', system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial",
  },

  form: {
    width: "100%",
    maxWidth: 520,
    background: BRAND.canvas,
    padding: 28,
    borderRadius: 20,
    boxShadow: "0 16px 36px rgba(14,74,99,0.10)",
    display: "flex",
    flexDirection: "column",
    gap: 14,
    zIndex: 1,
  },

  field: { width: "100%" },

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
    WebkitTextSizeAdjust: "100%",
  },

  termsRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    fontSize: 14,
    lineHeight: 1.25,
  },
  checkbox: { width: 18, height: 18, margin: 0, flex: "0 0 auto" },
  termsText: { color: BRAND.navy },
  legalLink: {
    border: "none",
    background: "none",
    padding: 0,
    margin: 0,
    color: BRAND.navy,
    textDecoration: "underline",
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 700,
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

  resendBtn: {
    height: 48,
    padding: "0 14px",
    background: BRAND.canvas,
    color: BRAND.navy,
    border: `1px solid ${BRAND.navy}`,
    borderRadius: 12,
    cursor: "pointer",
  },

  loginLink: { marginTop: 8, textAlign: "center" },
  linkBtn: {
    border: "none",
    background: "none",
    padding: 0,
    color: BRAND.navy,
    textDecoration: "underline",
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 700,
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
};
