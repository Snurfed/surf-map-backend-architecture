// src/components/LoginPage.jsx
import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
// transparent PNG (no text/background)
import snurfedLogo from "../assets/brand/snurfed_logo_only.png";
import { API_BASE } from "../utils/apiBase"; // ← use unified API_BASE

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

export default function LoginPage() {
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
    document.title = "Snurfed – Log in";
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

  function settleViewportForWKWebView() {
    // 1) iOS zoom can “stick” after focusing small (<16px) inputs.
    //    Blurring before navigation helps reset the scale.
    try {
      if (document?.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    } catch {}

    // 2) Ensure we’re at the top (sometimes the webview keeps a scroll offset)
    try {
      window.scrollTo(0, 0);
    } catch {}

    // 3) If your CSS references --vvh, set it from visualViewport for iOS stability
    try {
      const h = window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty("--vvh", `${h}px`);
    } catch {}

    // 4) Nudge layout/Leaflet measurements
    try {
      window.dispatchEvent(new Event("resize"));
    } catch {}
    requestAnimationFrame(() => {
      try {
        window.dispatchEvent(new Event("resize"));
      } catch {}
    });
    setTimeout(() => {
      try {
        window.dispatchEvent(new Event("resize"));
      } catch {}
    }, 150);
  }

  async function handleSignIn(e) {
    e.preventDefault();
    setError("");
    setInfo("");
    setNeedsVerify(false);
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
        }),
        credentials: "include",
      });

      const data = await safeJson(res);

      if (res.status === 403 && data?.code === "EMAIL_UNVERIFIED") {
        setNeedsVerify(true);
        setInfo("Please verify your email to continue.");
        if (rememberMe) {
          localStorage.setItem("rememberEmail", email.trim().toLowerCase());
        }
        return;
      }

      if (!res.ok || !data?.token) {
        setError(data?.message || "Login failed. Check your email and password.");
        return;
      }

      localStorage.setItem("token", data.token);

      if (rememberMe) {
        localStorage.setItem("rememberEmail", email.trim().toLowerCase());
      } else {
        localStorage.removeItem("rememberEmail");
      }

      // ✅ Do this BEFORE navigating so the next route mounts at the correct zoom/viewport.
      settleViewportForWKWebView();

      nav("/surfmap");
    } catch {
      setError("Server error during login. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend(emailAddr) {
    try {
      await fetch(`${API_BASE}/api/auth/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailAddr.trim().toLowerCase(),
        }),
        credentials: "include",
      });
      setInfo("If an account exists, we sent another verification email.");
    } catch {
      setInfo("");
      setError("Could not resend verification right now.");
    }
  }

  const isLoggedIn = !!localStorage.getItem("token");

  const LegalFooter = () => (
    <div style={styles.legalWrap} aria-label="Legal links">
      <div style={styles.legalText}>
        By continuing, you agree to our{" "}
        <button type="button" style={styles.legalLink} onClick={() => openExternal(TERMS_URL)}>
          Terms
        </button>{" "}
        and acknowledge our{" "}
        <button
          type="button"
          style={styles.legalLink}
          onClick={() => openExternal(PRIVACY_POLICY_URL)}
        >
          Privacy Policy
        </button>
        .
      </div>
    </div>
  );

  return (
    <div style={styles.container}>
      <link
        href="https://fonts.googleapis.com/css2?family=Manrope:wght@800;900&display=swap"
        rel="stylesheet"
      />
      <div style={styles.bgLayer} aria-hidden />

      <div style={styles.brandBlock}>
        <img src={snurfedLogo} alt="Snurfed" style={styles.logoOnly} />
        <h1 id="brandTitle" style={styles.title}>
          Snurfed
        </h1>
        <p id="brandTagline" style={styles.tagline}>
          SHARE THE SWELL &amp; THE SNOW
        </p>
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

          <div style={styles.rememberRow}>
            <input
              id="rememberMe"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              style={styles.checkbox}
            />
            <label htmlFor="rememberMe" style={styles.rememberLabel}>
              Remember email
            </label>

            <button type="button" onClick={() => nav("/forgot-password")} style={styles.linkBtn}>
              Forgot password?
            </button>
          </div>

          {needsVerify && (
            <button type="button" onClick={() => handleResend(email)} style={styles.resendBtn}>
              Resend verification email
            </button>
          )}

          <button type="submit" style={styles.primaryBtn} disabled={loading}>
            {loading ? "Signing in..." : "Sign In"}
          </button>

          <button type="button" onClick={() => nav("/signup")} style={styles.secondaryBtn}>
            Create new account
          </button>

          {/* ✅ Minimal legal footer */}
          <LegalFooter />
        </form>
      ) : (
        <div style={styles.loggedInBlock}>
          <p style={styles.loggedInText}>You&apos;re already signed in.</p>
          <button type="button" onClick={() => nav("/surfmap")} style={styles.primaryBtn}>
            Go to SurfMap
          </button>

          <LegalFooter />
        </div>
      )}
    </div>
  );
}

/* ───────────────── helpers ───────────────── */
async function safeJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/* ───────────────── inline styles ───────────────── */
const styles = {
  container: {
    // Use the same variable your global CSS already references when present
    minHeight: "var(--vvh, 100vh)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    background: `radial-gradient(circle at top, ${BRAND.aqua} 0, ${BRAND.navy} 45%, #000 100%)`,
    color: BRAND.canvas,
    padding: "24px 16px",
    boxSizing: "border-box",
  },
  bgLayer: {
    position: "fixed",
    inset: 0,
    opacity: 0.15,
    background:
      "radial-gradient(circle at 10% 20%, #ffffff55 0, transparent 40%), radial-gradient(circle at 80% 80%, #ffffff33 0, transparent 45%)",
    pointerEvents: "none",
    zIndex: 0,
  },
  brandBlock: {
    position: "relative",
    zIndex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
    marginBottom: 24,
  },
  logoOnly: {
    width: 120,
    height: 120,
    objectFit: "contain",
    marginBottom: 8,
  },
  title: {
    fontFamily: '"Manrope", system-ui, -apple-system, BlinkMacSystemFont',
    fontWeight: 900,
    fontSize: 32,
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    margin: 0,
  },
  tagline: {
    marginTop: 6,
    fontSize: 12,
    letterSpacing: "0.3em",
    textTransform: "uppercase",
    opacity: 0.8,
  },
  form: {
    position: "relative",
    zIndex: 1,
    width: "100%",
    maxWidth: 360,
    padding: 20,
    borderRadius: 16,
    background: "linear-gradient(145deg, rgba(14,74,99,0.95), rgba(4,26,39,0.98))",
    boxShadow: "0 18px 40px rgba(0,0,0,0.5)",
    boxSizing: "border-box",
  },
  field: {
    marginBottom: 14,
  },
  input: {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.25)",
    backgroundColor: "rgba(0,0,0,0.35)",
    color: BRAND.canvas,
    outline: "none",

    // ✅ CRITICAL: prevent iOS auto-zoom on focus (must be >= 16px)
    fontSize: 16,
    WebkitTextSizeAdjust: "100%",
  },
  eyeBtn: {
    position: "absolute",
    right: 12,
    top: "50%",
    transform: "translateY(-50%)",
    border: "none",
    background: "none",
    cursor: "pointer",
    fontSize: 18,
  },
  rememberRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 14,
  },
  checkbox: {
    width: 18,
    height: 18,
    marginRight: 6,
  },
  rememberLabel: {
    fontSize: 12,
    flex: 1,
  },
  linkBtn: {
    border: "none",
    background: "none",
    color: BRAND.aqua,
    fontSize: 12,
    textDecoration: "underline",
    cursor: "pointer",
  },
  resendBtn: {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 999,
    border: "1px dashed rgba(255,255,255,0.4)",
    background: "transparent",
    color: BRAND.canvas,
    fontSize: 13,
    marginBottom: 10,
    cursor: "pointer",
  },
  primaryBtn: {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 999,
    border: "none",
    background: "linear-gradient(135deg, #20A6C7 0%, #37D9FF 40%, #B4F4FF 100%)",
    color: "#003144",
    fontWeight: 700,
    fontSize: 16,
    cursor: "pointer",
    marginBottom: 10,
  },
  secondaryBtn: {
    width: "100%",
    padding: "9px 12px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.4)",
    background: "rgba(0,0,0,0.2)",
    color: BRAND.canvas,
    fontSize: 14,
    cursor: "pointer",
  },
  banner: {
    padding: "8px 10px",
    borderRadius: 10,
    fontSize: 12,
    marginBottom: 10,
  },
  errorBanner: {
    background: "rgba(255, 60, 90, 0.15)",
    border: "1px solid rgba(255, 60, 90, 0.7)",
  },
  infoBanner: {
    background: "rgba(32, 166, 199, 0.15)",
    border: "1px solid rgba(32, 166, 199, 0.7)",
  },
  loggedInBlock: {
    position: "relative",
    zIndex: 1,
    width: "100%",
    maxWidth: 360,
    padding: 20,
    borderRadius: 16,
    background: "linear-gradient(145deg, rgba(14,74,99,0.95), rgba(4,26,39,0.98))",
    boxShadow: "0 18px 40px rgba(0,0,0,0.5)",
    textAlign: "center",
    boxSizing: "border-box",
  },
  loggedInText: {
    marginBottom: 12,
    fontSize: 14,
  },

  /* ───────── minimal legal footer styles ───────── */
  legalWrap: {
    marginTop: 14,
    paddingTop: 12,
    borderTop: "1px solid rgba(255,255,255,0.12)",
  },
  legalText: {
    fontSize: 12,
    lineHeight: 1.35,
    color: "rgba(255,255,255,0.85)",
    textAlign: "center",
  },
  legalLink: {
    border: "none",
    background: "none",
    padding: 0,
    margin: 0,
    color: "#B4F4FF",
    textDecoration: "underline",
    cursor: "pointer",
    fontSize: 12,
    fontWeight: 700,
  },
};
