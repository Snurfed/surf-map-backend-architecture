// src/components/LandingPage.jsx
import React from "react";
import { useNavigate } from "react-router-dom";
import snurfedLogo from "../assets/brand/snurfed_logo_only.png";

/**
 * Store links pulled from your download/check-in page:
 * iOS: https://apps.apple.com/us/app/snurfed/id6755694111
 * Android: https://play.google.com/store/apps/details?id=com.snurfed.app
 * :contentReference[oaicite:0]{index=0}
 */
const IOS_STORE_URL = "https://apps.apple.com/us/app/snurfed/id6755694111";
const ANDROID_STORE_URL = "https://play.google.com/store/apps/details?id=com.snurfed.app";

const BRAND = {
  navy: "#0E4A63",
  aqua: "#20A6C7",
  deep: "#07131A",
  white: "#FFFFFF",
};

export default function LandingPage() {
  const nav = useNavigate();
  const year = new Date().getFullYear();

  const openStore = (url) => {
    // Keep it simple: normal navigation works best across mobile/desktop
    window.location.href = url;
  };

  return (
    <div style={styles.page}>
      <link
        href="https://fonts.googleapis.com/css2?family=Manrope:wght@600;700;800;900&display=swap"
        rel="stylesheet"
      />
      <div style={styles.bgLayer} aria-hidden />

      <div style={styles.wrap}>
        {/* Header */}
        <header style={styles.header}>
          <div style={styles.brandRow}>
            <img src={snurfedLogo} alt="Snurfed" style={styles.logo} />
            <div style={styles.brandText}>
              <div style={styles.brandName}>SNURFED</div>
              <div style={styles.brandTag}>SURF + SNOW</div>
            </div>
          </div>

          <div style={styles.headerButtons}>
            <button type="button" onClick={() => nav("/login")} style={styles.ghostBtn}>
              Log in
            </button>
            <button type="button" onClick={() => nav("/signup")} style={styles.headerPrimary}>
              Get started
            </button>
          </div>
        </header>

        {/* Main */}
        <main style={styles.main}>
          <section style={styles.hero}>
            <h1 style={styles.h1}>Everything Surf &amp; Snow on a Map</h1>

            <p style={styles.sub}>
              Explore surf and snow maps, find locals, and discover upcoming events.
            </p>

            <div style={styles.ctaStack}>
              <button type="button" onClick={() => nav("/signup")} style={styles.primaryBtn}>
                Create free account
              </button>

              <button type="button" onClick={() => nav("/login")} style={styles.linkBtn}>
                Already on Snurfed? Log in
              </button>
            </div>

            {/* Light “not bare” addition: store buttons */}
            <div style={styles.storeBlock} aria-label="Download the app">
              <div style={styles.storeLabel}>Download the app</div>

              <div style={styles.storeRow}>
                <button
                  type="button"
                  onClick={() => openStore(IOS_STORE_URL)}
                  style={styles.storeBtnPrimary}
                  aria-label="Download on the App Store"
                >
                  <span style={styles.storeIcon}></span>
                  <span style={styles.storeText}>App Store</span>
                </button>

                <button
                  type="button"
                  onClick={() => openStore(ANDROID_STORE_URL)}
                  style={styles.storeBtn}
                  aria-label="Get it on Google Play"
                >
                  <span style={styles.storeIcon}>▶</span>
                  <span style={styles.storeText}>Google Play</span>
                </button>
              </div>
            </div>
          </section>
        </main>

        {/* Footer */}
        <footer style={styles.footer}>
          <div style={styles.footerRow}>
            <div style={styles.footerLeft}>© {year} Snurfed LLC</div>

            <nav style={styles.footerLinks} aria-label="Legal and support links">
              <a href="/support.html" style={styles.footerLink}>
                Support
              </a>
              <a href="mailto:jason@snurfed.com" style={styles.footerLink}>
                Contact
              </a>
              <a href="/privacy" style={styles.footerLink}>
                Privacy
              </a>
              <a href="/child-safety" style={styles.footerLink}>
                Child Safety
              </a>
              <a href="/terms" style={styles.footerLink}>
                Terms
              </a>
            </nav>
          </div>
        </footer>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    boxSizing: "border-box",
    paddingTop: "calc(14px + env(safe-area-inset-top))",
    paddingBottom: "calc(18px + env(safe-area-inset-bottom))",
    paddingLeft: 16,
    paddingRight: 16,
    color: BRAND.white,
    fontFamily:
      '"Manrope", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
    background: `radial-gradient(1100px 700px at 15% 10%, rgba(32,166,199,0.22), transparent 55%),
                 radial-gradient(900px 600px at 85% 80%, rgba(255,255,255,0.10), transparent 55%),
                 linear-gradient(180deg, ${BRAND.navy}, ${BRAND.deep} 72%, #04090d 100%)`,
  },

  bgLayer: {
    position: "fixed",
    inset: 0,
    opacity: 0.12,
    background:
      "radial-gradient(circle at 12% 20%, #ffffff44 0, transparent 38%), radial-gradient(circle at 78% 82%, #ffffff22 0, transparent 45%)",
    pointerEvents: "none",
    zIndex: 0,
  },

  wrap: {
    position: "relative",
    zIndex: 1,
    maxWidth: 980,
    margin: "0 auto",
    width: "100%",
  },

  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 4,
    marginBottom: 18,
  },

  brandRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },

  logo: {
    width: 42,
    height: 42,
    objectFit: "contain",
    flex: "0 0 auto",
  },

  brandText: { minWidth: 0 },

  brandName: {
    fontWeight: 900,
    letterSpacing: "0.14em",
    textTransform: "uppercase",
    fontSize: 16,
    lineHeight: 1.05,
    whiteSpace: "nowrap",
  },

  brandTag: {
    marginTop: 2,
    fontSize: 10,
    letterSpacing: "0.24em",
    textTransform: "uppercase",
    opacity: 0.8,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    maxWidth: 220,
  },

  headerButtons: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flex: "0 0 auto",
  },

  ghostBtn: {
    padding: "9px 14px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.25)",
    background: "rgba(0,0,0,0.16)",
    color: BRAND.white,
    fontSize: 13,
    fontWeight: 800,
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    minWidth: 78,
  },

  headerPrimary: {
    padding: "9px 14px",
    borderRadius: 999,
    border: "none",
    background: "linear-gradient(135deg, #20A6C7 0%, #37D9FF 55%, #B4F4FF 100%)",
    color: "#003144",
    fontWeight: 900,
    fontSize: 13,
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    minWidth: 104,
  },

  main: {
    display: "grid",
    gridTemplateColumns: "1fr",
    gap: 14,
    paddingBottom: 10,
  },

  hero: {
    maxWidth: 760,
  },

  h1: {
    margin: "0 0 12px",
    fontSize: "clamp(2.05rem, 7.8vw, 3.25rem)",
    lineHeight: 1.05,
    fontWeight: 900,
    letterSpacing: "-0.02em",
    maxWidth: 760,
  },

  sub: {
    margin: "0 0 18px",
    fontSize: 15,
    lineHeight: 1.55,
    opacity: 0.92,
    maxWidth: 720,
  },

  ctaStack: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    maxWidth: 680,
  },

  primaryBtn: {
    width: "100%",
    padding: "16px 18px",
    borderRadius: 18,
    border: "none",
    background: "linear-gradient(135deg, #20A6C7 0%, #37D9FF 55%, #B4F4FF 100%)",
    color: "#003144",
    fontWeight: 900,
    fontSize: 16,
    cursor: "pointer",
    boxShadow: "0 16px 40px rgba(0,0,0,0.35)",
    WebkitTapHighlightColor: "transparent",
  },

  linkBtn: {
    background: "transparent",
    border: "none",
    padding: 0,
    color: "rgba(255,255,255,0.92)",
    textDecoration: "underline",
    fontSize: 14,
    cursor: "pointer",
    textAlign: "left",
    WebkitTapHighlightColor: "transparent",
  },

  // Store block (adds visual weight without adding text)
  storeBlock: {
    marginTop: 16,
    maxWidth: 680,
  },

  storeLabel: {
    fontSize: 12,
    fontWeight: 900,
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    opacity: 0.75,
    marginBottom: 10,
  },

  storeRow: {
    display: "flex",
    gap: 10,
    flexWrap: "wrap",
    justifyContent: "flex-start",
  },

  storeBtnPrimary: {
    flex: "1 1 220px",
    height: 52,
    borderRadius: 16,
    border: "none",
    background: "linear-gradient(135deg, rgba(32,166,199,0.95), rgba(55,217,255,0.85), rgba(180,244,255,0.95))",
    color: "#003144",
    fontWeight: 900,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    boxShadow: "0 12px 30px rgba(0,0,0,0.28)",
    WebkitTapHighlightColor: "transparent",
  },

  storeBtn: {
    flex: "1 1 220px",
    height: 52,
    borderRadius: 16,
    border: "1px solid rgba(255,255,255,0.18)",
    background: "rgba(0,0,0,0.14)",
    color: "rgba(255,255,255,0.94)",
    fontWeight: 900,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    WebkitTapHighlightColor: "transparent",
  },

  storeIcon: {
    fontSize: 18,
    lineHeight: 1,
    opacity: 0.95,
  },

  storeText: {
    fontSize: 14,
    letterSpacing: "-0.01em",
  },

  footer: {
    marginTop: 18,
    paddingTop: 14,
    borderTop: "1px solid rgba(255,255,255,0.14)",
  },

  footerRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap",
  },

  footerLeft: {
    fontSize: 12,
    opacity: 0.8,
  },

  footerLinks: {
    display: "flex",
    flexWrap: "wrap",
    gap: 12,
    justifyContent: "center",
    width: "100%",
    maxWidth: 740,
    margin: "0 auto",
  },

  footerLink: {
    color: "rgba(255,255,255,0.92)",
    textDecoration: "none",
    fontSize: 13,
    fontWeight: 800,
    padding: "9px 12px",
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.16)",
    background: "rgba(0,0,0,0.10)",
    WebkitTapHighlightColor: "transparent",
  },
};
