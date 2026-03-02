// src/components/market/styles.js (or wherever this file lives)

const styles = {
  /* Page shell */
  page: {
    minHeight: "100dvh",                    // more reliable on mobile than 100vh
    background: "#f7f8fa",
    // Key fix: make the page itself clear the fixed bottom nav + iOS home bar
    paddingBottom: "calc(env(safe-area-inset-bottom) + var(--bottom-nav-h, 72px) + 20px)",
    // Helps when focusing inputs or using element.scrollIntoView
    scrollPaddingBottom: "calc(env(safe-area-inset-bottom) + var(--bottom-nav-h, 72px) + 20px)",
  },

  // Optional spacer you can add as the very last child in long forms
  bottomSpacer: {
    height: "calc(env(safe-area-inset-bottom) + var(--bottom-nav-h, 72px) + 16px)",
  },

  content: { padding: 12, maxWidth: 960, margin: "0 auto" },

  /* Header */
  header: {
    position: "sticky",
    top: 0,
    zIndex: 10,
    height: 56,
    background: "#ffffffcc",
    backdropFilter: "saturate(180%) blur(12px)",
    borderBottom: "1px solid #eee",
    display: "grid",
    gridTemplateColumns: "40px 1fr 40px",
    alignItems: "center",
    padding: "0 8px",
  },
  backBtn: {
    height: 36,
    width: 36,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  headerTitle: { textAlign: "center", fontWeight: 800, letterSpacing: 0.2 },

  /* Tabs row (+ Open Map button) */
  tabsWrap: { position: "sticky", top: 56, zIndex: 9, background: "#fff", borderBottom: "1px solid #eee" },
  tabsRow: {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    gap: 8,
    alignItems: "center",
    padding: 8,
    maxWidth: 960,
    margin: "0 auto",
  },
  tabs: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 },
  tabBtn: {
    border: "1px solid #e5e7eb",
    background: "#fafafa",
    padding: "10px 8px",
    borderRadius: 12,
    fontWeight: 700,
    cursor: "pointer",
  },
  tabBtnActive: { background: "#0ea5e9", color: "#fff", border: "1px solid #0ea5e9" },

  /* prettier Open Map */
  mapBtn: {
    border: "1px solid #0ea5e9",
    background: "#e0f2fe",
    color: "#065986",
    padding: "10px 12px",
    borderRadius: 999,
    fontWeight: 800,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },

  /* Nearby controls (unchanged) */
  controlsBar: {
    position: "sticky",
    top: 56 + 48 + 8,
    zIndex: 8,
    display: "grid",
    gridTemplateColumns: "auto auto 1fr",
    gap: 8,
    alignItems: "center",
    marginBottom: 12,
    background: "#f7f8fa",
    paddingBottom: 6,
  },
  ctrlBtn: {
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  ctrlSelect: { padding: "10px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff" },
  searchWrap: { position: "relative" },
  searchIcon: { position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 14, pointerEvents: "none" },
  ctrlInput: {
    padding: "10px 12px 10px 30px",
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    width: "100%",
    boxSizing: "border-box",
  },

  /* Common */
  info: { padding: 10, color: "#555", background: "#fff", borderRadius: 12 },
  error: { padding: 10, color: "#842029", background: "#f8d7da", border: "1px solid #f5c2c7", borderRadius: 12 },
  card: { background: "#fff", borderRadius: 16, border: "1px solid #eee", boxShadow: "0 6px 18px rgba(0,0,0,.04)", padding: 12 },

  linkBtn: {
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#f8fafc",
    textDecoration: "none",
    fontWeight: 700,
    cursor: "pointer",
  },
  ghostBtn: {
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    textDecoration: "none",
    cursor: "pointer",
  },
  dangerBtn: {
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid #fca5a5",
    background: "#fee2e2",
    color: "#991b1b",
    cursor: "pointer",
  },

  /* Market controls (unchanged) */
  marketTopBar: { position: "sticky", top: 56 + 48 + 1, zIndex: 8, display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "center", marginBottom: 12 },
  marketSearch: { padding: "10px 12px 10px 30px", borderRadius: 12, border: "1px solid #e5e7eb", background: "#fff", width: "100%", boxSizing: "border-box" },
  priceWrap: { display: "flex", gap: 6, alignItems: "center" },
  priceInput: { width: 90, padding: "10px 12px", borderRadius: 12, border: "1px solid #e5e7eb", background: "#fff", boxSizing: "border-box" },
  sortSelect: { padding: "10px 12px", borderRadius: 12, border: "1px solid #e5e7eb", background: "#fff" },

  /* Create listing (unchanged) */
  marketCard: { background: "#fff", border: "1px solid #eee", borderRadius: 16, overflow: "hidden", marginBottom: 12 },
  summary: { cursor: "pointer", padding: 12, fontWeight: 800, borderBottom: "1px solid #eee", outline: "none", listStyle: "none" },
  marketForm: { display: "grid", gap: 8, padding: 12 },

  // Use this on inputs/textarea if you run into iOS zoom-on-focus elsewhere
  inputBase: {
    fontSize: 16,
    WebkitTextSizeAdjust: "100%",
    WebkitAppearance: "none",
  },

  input: { width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", boxSizing: "border-box" },
  textarea: { width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid #e5e7eb", background: "#fff", resize: "vertical", boxSizing: "border-box" },
  file: { border: "1px dashed #cbd5e1", borderRadius: 12, padding: 10, background: "#fafafa" },

  /* Grid */
  marketGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 12 },
  tile: {
    background: "#fff",
    border: "1px solid #eee",
    borderRadius: 14,
    overflow: "hidden",
    paddingBottom: 6,
    boxShadow: "0 6px 18px rgba(0,0,0,.04)",
    cursor: "pointer",
    transition: "transform .08s ease, box-shadow .12s ease",
  },
  tileImageWrap: { position: "relative" },
  tileImg: { width: "100%", aspectRatio: "4 / 3", objectFit: "cover", display: "block", imageOrientation: "from-image", background: "#f5f6f7" },
  tileImgFallback: { width: "100%", aspectRatio: "4 / 3", display: "grid", placeItems: "center", color: "#64748b", background: "#f1f5f9" },
  priceBadge: { position: "absolute", left: 6, bottom: 6, padding: "4px 8px", borderRadius: 999, background: "rgba(17,24,39,.88)", color: "#fff", fontSize: 12, fontWeight: 800 },
  tileMeta: { padding: "6px 8px 0" },
  tileTitle: { fontWeight: 800, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  tileSub: { marginTop: 2, fontSize: 12, color: "#475569", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  tileFooter: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 8px 8px" },

  /* Modal + layout */
  lbBackdrop: { position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", display: "grid", placeItems: "center", zIndex: 2000, padding: 12 },
  lbContent: { position: "relative", width: "100%", maxWidth: 980, background: "#fff", borderRadius: 16, overflow: "hidden" },
  lbTopBar: { position: "sticky", top: 0, zIndex: 2, display: "grid", gridTemplateColumns: "1fr auto 36px", alignItems: "center", gap: 8, padding: "10px 12px", background: "#fff", borderBottom: "1px solid #e5e7eb" },
  lbClose: { width: 36, height: 36, borderRadius: 999, background: "#f1f5f9", color: "#0f172a", border: "1px solid #e2e8f0", cursor: "pointer", fontSize: 18, justifySelf: "end" },

  lbMain: { display: "grid", gap: 0, background: "#fff" },
  lbLeft: { background: "#000" },
  lbRight: { padding: 12, display: "grid", gap: 12, alignContent: "start" },

  lbControls: { position: "absolute", insetInline: 0, bottom: 6, display: "grid", gridTemplateColumns: "40px 1fr 40px", alignItems: "center", color: "#fff", paddingInline: 6 },
  lbBtn: { background: "rgba(0,0,0,.45)", border: "1px solid rgba(255,255,255,.2)", color: "#fff", borderRadius: 999, width: 40, height: 40, cursor: "pointer", fontSize: 22 },
  lbDots: { display: "flex", justifyContent: "center", gap: 6 },
  lbDot: { width: 8, height: 8, borderRadius: 8, background: "rgba(255,255,255,.35)" },
  lbDotActive: { background: "#fff" },

  carousel: { position: "relative", background: "#000" },
  carouselImg: { display: "block", width: "100%", height: "auto", objectFit: "contain" },
  carouselEmpty: { height: 280, display: "grid", placeItems: "center", color: "#94a3b8", background: "#0f172a" },

  /* Thumbnails */
  thumbStrip: { display: "flex", gap: 8, overflowX: "auto", padding: 8, borderTop: "1px solid #0b0b0b", background: "#0b0b0b" },
  thumbBtn: { border: "2px solid transparent", borderRadius: 10, padding: 0, background: "transparent", cursor: "pointer" },
  thumbBtnActive: { borderColor: "#fff" },
  thumbImg: { width: 72, height: 54, objectFit: "cover", display: "block", borderRadius: 8 },

  /* Detail panel bits */
  detailHead: { display: "grid", gap: 2 },
  detailPrice: { fontWeight: 900, fontSize: 22, color: "#0f5132" },
  detailSub: { fontSize: 13, color: "#475569" },
  detailDesc: { color: "#111827", whiteSpace: "pre-wrap" },
  quickRow: { display: "flex", flexWrap: "wrap", gap: 8 },

  /* Section cards */
  sectionCard: {
    background: "#f8fafc",
    border: "1px solid #e2e8f0",
    borderRadius: 12,
    padding: 10,
    display: "grid",
    gap: 6,
  },
  sectionTitle: { fontWeight: 800, color: "#0f172a" },
  sectionBody: { color: "#111827", whiteSpace: "pre-wrap" },

  /* Save button style */
  iconBtn: {
    padding: "8px 12px",
    borderRadius: 999,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
    fontWeight: 800,
  },
  iconBtnActive: { background: "#fee2e2", borderColor: "#fecaca", color: "#991b1b" },

  /* Rating block */
  rateBlock: {
    marginTop: 4,
    background: "#f8fafc",
    border: "1px solid #e2e8f0",
    borderRadius: 12,
    padding: 10,
    display: "grid",
    gap: 6,
  },

  primaryBtn: {
    background: "#06c167",
    color: "#fff",
    border: "none",
    borderRadius: 12,
    padding: "12px 16px",
    fontWeight: "bold",
    cursor: "pointer",
    justifySelf: "start",
  },

  removeBox: { display: "inline-flex", alignItems: "center", gap: 6, border: "1px solid #e5e7eb", borderRadius: 10, padding: 4 },

  skeleton: {
    height: 120,
    borderRadius: 16,
    border: "1px solid #eee",
    background: "linear-gradient(90deg, #f3f4f6 25%, #e5e7eb 37%, #f3f4f6 63%)",
    backgroundSize: "400% 100%",
    animation: "shimmer 1.4s ease infinite",
  },

  /* Mobile sticky CTA */
  stickyCta: {
    position: "sticky",
    // Lift the sticky bar ABOVE your fixed bottom nav
    bottom: "var(--bottom-nav-h, 72px)",
    zIndex: 1,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    padding: "10px",
    paddingBottom: "calc(10px + env(safe-area-inset-bottom))",
    background: "#ffffffee",
    border: "1px solid #e5e7eb",
    borderRadius: 12,
    backdropFilter: "saturate(180%) blur(8px)",
  },
};

export default styles;

/* globals */
if (typeof document !== "undefined") {
  if (!document.getElementById("shimmer-kf")) {
    const style = document.createElement("style");
    style.id = "shimmer-kf";
    style.innerHTML = `@keyframes shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }`;
    document.head.appendChild(style);
  }
  if (!document.getElementById("market-global")) {
    const style2 = document.createElement("style");
    style2.id = "market-global";
    style2.innerHTML = `
      :root { --bottom-nav-h: 72px; } /* fallback if not defined elsewhere */
      summary::marker { content: ""; }
      summary::-webkit-details-marker { display: none; }
      .market-tile:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(0,0,0,.08); }
    `;
    document.head.appendChild(style2);
  }
}
