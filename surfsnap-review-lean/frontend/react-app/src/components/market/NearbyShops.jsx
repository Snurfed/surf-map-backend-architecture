// src/components/market/NearbyShops.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import TopTabs from "./TopTabs";
import { API_BASE, toAbsoluteUrl, phoneLink, websiteHost } from "./utils";
import ShopDetailsModal from "./ShopDetailsModal";

/* ───────────────────── Small helpers ───────────────────── */
const kmDistance = (a, b) => {
  if (!a || !b) return null;
  const [lat1, lon1] = a, [lat2, lon2] = b;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2) ** 2;
  const s2 =
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(s1 + s2), Math.sqrt(1 - (s1 + s2)));
  return R * c;
};

const boundsFromCenter = ([lat, lng], radiusKm) => {
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  return {
    n: (lat + dLat).toFixed(6),
    s: (lat - dLat).toFixed(6),
    e: (lng + dLng).toFixed(6),
    w: (lng - dLng).toFixed(6),
  };
};

function Stars({ value = 0, size = 14 }) {
  const full = Math.floor(value), half = value - full >= 0.5;
  return (
    <span aria-label={`${value?.toFixed?.(1) || 0} stars`} style={{ display: "inline-flex", gap: 2 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < full, showHalf = !filled && i === full && half;
        return (
          <span
            key={i}
            style={{
              fontSize: size,
              lineHeight: 1,
              color: filled || showHalf ? "#f59e0b" : "#d1d5db",
              userSelect: "none",
            }}
          >
            {showHalf ? "⯪" : "★"}
          </span>
        );
      })}
    </span>
  );
}

/* Normalize a raw shop: coerce coords to numbers, compute distance, fix categories, abs logo */
function normalizeShop(raw, center) {
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  return {
    ...raw,
    lat: hasCoords ? lat : undefined,
    lng: hasCoords ? lng : undefined,
    logo_url: toAbsoluteUrl(raw.logo_url),
    _dist: hasCoords ? kmDistance(center, [lat, lng]) : null,
    categories: Array.isArray(raw.categories)
      ? raw.categories
      : (raw.categories || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
  };
}

/* Build deep-link target to SurfMap (street-level zoom) and include state fallback */
function buildMapTarget(s) {
  const lat = Number(s?.lat);
  const lng = Number(s?.lng);
  const p = new URLSearchParams();
  p.set("t", "shop");
  if (s?.id != null) p.set("id", String(s.id));
  if (s?.name) p.set("name", s.name);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    p.set("lat", String(lat));
    p.set("lng", String(lng));
  }
  p.set("zoom", "18");

  return {
    pathname: "/surfmap",
    search: `?${p.toString()}`,
    state: Number.isFinite(lat) && Number.isFinite(lng)
      ? { focus: { lat, lng, name: s?.name || "Shop", zoom: 18 } }
      : undefined,
  };
}

/* ───────────────────── Local styles (scoped) ───────────────────── */
const ui = {
  page: { maxWidth: 1120, width: "100%", margin: "0 auto", padding: "0 16px 40px" },

  toolbarWrap: { position: "sticky", top: 8, zIndex: 10, padding: "8px 0" },
  toolbar: {
    display: "grid", gridTemplateColumns: "max-content max-content 1fr",
    gap: 8, alignItems: "center",
    background: "#fff", border: "1px solid #e5e7eb", borderRadius: 14,
    padding: 8, boxShadow: "0 4px 14px rgba(0,0,0,0.06)",
  },
  btn: { border: "1px solid #e5e7eb", background: "#fff", borderRadius: 12, padding: "10px 14px", fontWeight: 600, cursor: "pointer" },
  select: { border: "1px solid #e5e7eb", background: "#fff", borderRadius: 12, padding: "10px 12px", appearance: "none" },
  searchBox: { position: "relative", width: "100%" },
  searchInput: { width: "100%", padding: "10px 14px 10px 34px", border: "1px solid #e5e7eb", borderRadius: 12 },
  searchIcon: { position: "absolute", left: 10, top: 9, pointerEvents: "none", opacity: 0.55 },

  info: { marginTop: 6, color: "#64748b", fontSize: 14 },
  error: { marginTop: 14, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fee2e2", borderRadius: 12, padding: 12 },
  toast: { position: "fixed", bottom: 18, left: "50%", transform: "translateX(-50%)", background: "#0ea5e9", color: "#fff", padding: "10px 14px", borderRadius: 12, boxShadow: "0 8px 22px rgba(0,0,0,0.15)", zIndex: 50 },

  grid: { marginTop: 16, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14 },
  card: { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 18, padding: 14, boxShadow: "0 6px 18px rgba(0,0,0,0.05)" },
  row: { display: "grid", gridTemplateColumns: "72px 1fr", gap: 12, alignItems: "center" },
  logo: { width: 72, height: 72, objectFit: "cover", borderRadius: 14, border: "1px solid #eee", imageOrientation: "from-image" },

  nameRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  name: { fontWeight: 800, fontSize: 16, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  pill: { padding: "4px 8px", fontSize: 12, borderRadius: 999, border: "1px solid #e5e7eb", background: "#fafafa", color: "#334155" },
  featured: { background: "#ecfeff", borderColor: "#a5f3fc", color: "#0369a1" },
  dist: { background: "#f1f5f9", borderColor: "#e2e8f0", color: "#475569" },

  sub: { color: "#475569", fontSize: 13, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },

  chips: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 },
  chip: { padding: "4px 8px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 999, fontSize: 12, color: "#334155" },

  actions: { display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 },
  linkBtn: { border: "1px solid #e5e7eb", background: "#fff", borderRadius: 12, padding: "8px 12px", fontWeight: 600, textDecoration: "none", display: "inline-block" },
  linkLike: { background: "transparent", border: "none", padding: 0, color: "#0ea5e9", textDecoration: "underline", cursor: "pointer", fontSize: 12 },

  // modal
  modalBack: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.38)", zIndex: 60, display: "grid", placeItems: "center", padding: 14 },
  modal: { width: "100%", maxWidth: 720, background: "#fff", borderRadius: 18, border: "1px solid #e5e7eb", boxShadow: "0 24px 64px rgba(0,0,0,0.25)", overflow: "hidden" },
  modalHead: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid #e5e7eb", background: "#f8fafc" },
  modalBody: { padding: 16, maxHeight: "70vh", overflow: "auto" },
  field: { display: "grid", gridTemplateColumns: "140px 1fr", gap: 10, alignItems: "center", marginBottom: 12 },
  input: { border: "1px solid #e5e7eb", borderRadius: 10, padding: "10px 12px", width: "100%" },
  textarea: { border: "1px solid #e5e7eb", borderRadius: 10, padding: "10px 12px", width: "100%", minHeight: 90, resize: "vertical" },
  modalActions: { display: "flex", gap: 8, justifyContent: "flex-end", padding: 14, borderTop: "1px solid #e5e7eb", background: "#fbfbfb" },
  danger: { background: "#fee2e2", border: "1px solid #fecaca", color: "#991b1b", borderRadius: 10, padding: "8px 12px", fontWeight: 700 },

  // skeleton placeholder
  skel: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
    background: "linear-gradient(90deg, #f4f4f5 25%, #e5e7eb 37%, #f4f4f5 63%)",
    backgroundSize: "400% 100%",
    animation: "pulse 1.2s ease-in-out infinite",
  },
};

/* keyframes for skeleton (inline) */
const styleEl = typeof document !== "undefined" ? document.createElement("style") : null;
if (styleEl && !styleEl.dataset.nearbyShopsPulse) {
  styleEl.dataset.nearbyShopsPulse = "1";
  styleEl.textContent = `@keyframes pulse{0%{background-position:100% 50%}100%{background-position:0 50%}}`;
  document.head.appendChild(styleEl);
}

/* ───────────────────── Edit Modal ───────────────────── */
function EditShopModal({ shop, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    name: shop.name || "",
    address: shop.address || "",
    nearest_spot: shop.nearest_spot || "",
    phone: shop.phone || "",
    website_url: shop.website_url || "",
    categories: Array.isArray(shop.categories) ? shop.categories.join(", ") : (shop.categories || ""),
    description: shop.description || "",
  }));
  const [logoFile, setLogoFile] = useState(null);
  const [preview, setPreview] = useState(shop.logo_url || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!logoFile) return;
    const url = URL.createObjectURL(logoFile);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  const onChange = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Try to claim the shop (no-op if already owned by someone else)
  const claimIfNeeded = async (token) => {
    if (shop.owner_user_id) return;
    try {
      await fetch(`${API_BASE}/api/shops/${shop.id}/claim`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* ignore */ }
  };

  const saveEdit = async () => {
    setSaving(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      if (!token) throw new Error("Please log in to edit your shop.");

      // If unowned, claim it first so PATCH won't 403
      await claimIfNeeded(token);

      const fd = new FormData();
      for (const [k, v] of Object.entries(form)) fd.append(k, v);
      if (logoFile) fd.append("logo", logoFile); // backend expects field name "logo"

      let resp = await fetch(`${API_BASE}/api/shops/${shop.id}`, {
        method: "PATCH", // server supports PATCH for edits
        headers: { Authorization: `Bearer ${token}` }, // don't set Content-Type with FormData
        body: fd,
      });

      // If still forbidden, try a last-ditch claim+retry (race condition protection)
      if (resp.status === 403 && !shop.owner_user_id) {
        await claimIfNeeded(token);
        resp = await fetch(`${API_BASE}/api/shops/${shop.id}`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
      }

      if (!resp.ok) {
        const msg = await resp.text().catch(() => "");
        throw new Error(msg || `Failed to update (HTTP ${resp.status}).`);
      }

      const payload = await resp.json().catch(() => ({}));
      const updated = payload.shop || payload; // server responds { ok, shop } for this route
      // normalize for UI
      updated.logo_url = toAbsoluteUrl(updated.logo_url || preview || shop.logo_url);
      updated.categories = Array.isArray(updated.categories)
        ? updated.categories
        : String(updated.categories || form.categories || "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);

      onSaved(updated);
      onClose();
    } catch (e) {
      setError(e.message || "Update failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={ui.modalBack} onClick={onClose} role="dialog" aria-modal="true">
      <div style={ui.modal} onClick={(e) => e.stopPropagation()}>
        <div style={ui.modalHead}>
          <strong>Edit shop</strong>
          <button onClick={onClose} style={{ ...ui.btn, padding: "6px 10px" }}>✕</button>
        </div>
        <div style={ui.modalBody}>
          <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 14, alignItems: "start", marginBottom: 14 }}>
            <img src={preview || "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"} alt="Logo preview" style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 12, border: "1px solid #e5e7eb" }} />
            <div>
              <input type="file" accept="image/*" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 6 }}>Square works best (e.g., 512×512).</div>
            </div>
          </div>

          <label style={ui.field}><span>Name</span><input style={ui.input} value={form.name} onChange={onChange("name")} /></label>
          <label style={ui.field}><span>Address</span><input style={ui.input} value={form.address} onChange={onChange("address")} placeholder="1234 Ala Moana Blvd, Honolulu, HI" /></label>
          <label style={ui.field}><span>Nearest spot</span><input style={ui.input} value={form.nearest_spot} onChange={onChange("nearest_spot")} placeholder="Ala Moana Bowls" /></label>
          <label style={ui.field}><span>Website</span><input style={ui.input} value={form.website_url} onChange={onChange("website_url")} placeholder="https://example.com" /></label>
          <label style={ui.field}><span>Phone</span><input style={ui.input} value={form.phone} onChange={onChange("phone")} placeholder="(808) 555-1234" /></label>
          <label style={ui.field}><span>Categories</span><input style={ui.input} value={form.categories} onChange={onChange("categories")} placeholder="Lessons, Rentals, Repairs" /></label>
          <label style={{ ...ui.field, alignItems: "start" }}><span>Description</span><textarea style={ui.textarea} value={form.description} onChange={onChange("description")} /></label>

          {error && <div style={{ marginTop: 8, color: "#991b1b", background: "#fee2e2", border: "1px solid #fecaca", borderRadius: 12, padding: 10 }}>❌ {error}</div>}
        </div>
        <div style={ui.modalActions}>
          <button onClick={onClose} style={ui.btn} disabled={saving}>Cancel</button>
          <button onClick={saveEdit} style={{ ...ui.btn, background: "#0ea5e9", color: "#fff", borderColor: "#0ea5e9" }} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────── Component ───────────────────── */
export default function NearbyShops() {
  const navigate = useNavigate();

  const [center, setCenter] = useState(null);
  const [radius, setRadius] = useState(10);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [shops, setShops] = useState([]);
  const [error, setError] = useState("");
  const [detailsShop, setDetailsShop] = useState(null);
  const [detailsStartReviews, setDetailsStartReviews] = useState(false);

  // NEW: auth & edit modal state
  const [currentUser, setCurrentUser] = useState(null);
  const [editShop, setEditShop] = useState(null);
  const [toast, setToast] = useState("");

  // get current user (if logged in)
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (r.ok) {
          const u = await r.json();
          setCurrentUser(u);
        }
      } catch {}
    })();
  }, []);

  // get browser location on mount
  useEffect(() => {
    let cancelled = false;
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return;
        const c = [pos.coords.latitude, pos.coords.longitude];
        setCenter(c);
        window.currentUserLocation = { lat: c[0], lng: c[1] };
      },
      () => {},
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
    );
    return () => { cancelled = true; };
  }, []);

  // load shops when center/radius/search changes
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!center) return;
      setLoading(true);
      setError("");
      try {
        const { n, s, e, w } = boundsFromCenter(center, radius);
        const r = await fetch(`${API_BASE}/api/shops?n=${n}&s=${s}&e=${e}&w=${w}`);
        const data = (await r.json().catch(() => [])) || [];

        const withDist = data.map((raw) => normalizeShop(raw, center));

        const q = search.trim().toLowerCase();
        const filtered = q
          ? withDist.filter((s) => {
              const hay = [s.name, s.nearest_spot, s.address, s.hours, s.description, ...(s.categories || [])]
                .join(" ")
                .toLowerCase();
              return hay.includes(q);
            })
          : withDist;

        filtered.sort((a, b) => {
          if (a.is_featured && !b.is_featured) return -1;
          if (!a.is_featured && b.is_featured) return 1;
          if (a._dist == null && b._dist == null) return 0;
          if (a._dist == null) return 1;
          if (b._dist == null) return -1;
          return a._dist - b._dist;
        });

        if (!cancelled) setShops(filtered);
      } catch (e) {
        if (!cancelled) setError(e.message || "Failed to load shops.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => { cancelled = true; };
  }, [center, radius, search]);

  const resultText = useMemo(
    () => `${shops.length} shop${shops.length === 1 ? "" : "s"}${center ? "" : " (set a location)"}`,
    [shops.length, center]
  );

  const rememberFocus = (s) => {
    const lat = Number(s?.lat);
    const lng = Number(s?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    try {
      sessionStorage.setItem(
        "map:shopFocus",
        JSON.stringify({ lat, lng, name: s?.name || "Shop", zoom: 18, ts: Date.now() })
      );
    } catch {}
  };

  const goMessage = (s) => {
    const token = localStorage.getItem("token");
    if (!token) {
      navigate("/login", { state: { from: `/chat/shop/${s.id}` } });
      return;
    }
    if (s.owner_user_id) {
      const prefill = `Hi ${s.name}, I found you on SurfSnap.`;
      navigate(`/chat/shop/${s.id}`, {
        state: { toUserId: s.owner_user_id, shopName: s.name, prefill },
      });
    } else if (s.phone) {
      window.location.href = phoneLink(s.phone);
    }
  };

  const applyLocalUpdate = (updated) => {
    setShops((curr) =>
      curr.map((x) => (x.id === updated.id ? normalizeShop({ ...x, ...updated }, center) : x))
    );
    setToast("Shop updated ✅");
    setTimeout(() => setToast(""), 2200);
  };

  return (
    <>
      <TopTabs />

      <div style={ui.page}>
        {/* Sticky filter bar */}
        <div style={ui.toolbarWrap}>
          <div style={ui.toolbar} aria-label="Shop filters">
            <button
              onClick={() => {
                if (!navigator.geolocation) return alert("Geolocation not supported.");
                navigator.geolocation.getCurrentPosition(
                  (pos) => setCenter([pos.coords.latitude, pos.coords.longitude]),
                  (err) => alert(`Location failed: ${err.message}`),
                  { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
                );
              }}
              style={ui.btn}
              title="Use my current location"
            >
              📍 Use my location
            </button>

            <select
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              style={ui.select}
              aria-label="Search radius"
            >
              {[5, 10, 25, 50, 100].map((km) => (
                <option key={km} value={km}>{km} km</option>
              ))}
            </select>

            <div style={ui.searchBox}>
              <span style={ui.searchIcon}>🔎</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, spot, category…"
                style={ui.searchInput}
                aria-label="Search shops"
              />
            </div>
          </div>
        </div>

        {/* Status line */}
        <div style={ui.info}>{resultText}</div>
        {error && <div style={ui.error}>❌ {error}</div>}

        {/* Grid */}
        <div style={ui.grid}>
          {loading
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} style={{ ...ui.card, height: 140 }}>
                  <div style={ui.skel} />
                </div>
              ))
            : shops.length === 0
            ? (
              <div style={{ ...ui.card, gridColumn: "1 / -1" }}>
                No shops found for this area. Try a wider radius or search another term.
              </div>
            )
            : shops.map((s) => {
                const target = buildMapTarget(s);
                const canEdit = !!currentUser && (!s.owner_user_id || Number(s.owner_user_id) === Number(currentUser.id));
                const needsClaim = !!currentUser && !s.owner_user_id;

                return (
                  <article key={s.id} style={{ ...ui.card, borderColor: s.is_featured ? "#a5f3fc" : "#e5e7eb" }}>
                    <div style={ui.row}>
                      <img
                        src={s.logo_url || "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"}
                        alt={`${s.name} logo`}
                        width={72}
                        height={72}
                        loading="lazy"
                        style={ui.logo}
                      />
                      <header style={{ minWidth: 0 }}>
                        <div style={ui.nameRow}>
                          <div style={ui.name} title={s.name}>{s.name}</div>

                          {typeof s.avg_rating === "number" && (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <Stars value={s.avg_rating} />
                              <span style={{ fontSize: 12, color: "#64748b" }}>
                                {s.avg_rating.toFixed(1)}
                              </span>
                              <button
                                style={ui.linkLike}
                                onClick={() => { setDetailsStartReviews(true); setDetailsShop(s); }}
                                aria-label="View reviews"
                              >
                                • {s.rating_count || 0} review{(s.rating_count || 0) === 1 ? "" : "s"}
                              </button>
                            </span>
                          )}

                          {s.is_featured && <span style={{ ...ui.pill, ...ui.featured }}>Featured</span>}
                          {typeof s._dist === "number" && <span style={{ ...ui.pill, ...ui.dist }}>{s._dist.toFixed(1)} km</span>}
                        </div>

                        <div style={ui.sub}>{s.nearest_spot || s.address || "Surf shop"}</div>

                        {s.address && (
                          <div style={{ ...ui.sub, color: "#334155" }}>
                            <Link
                              to={target}
                              onClick={(e) => {
                                e.stopPropagation();
                                rememberFocus(s);
                              }}
                              style={{ textDecoration: "underline" }}
                            >
                              {s.address}
                            </Link>
                          </div>
                        )}
                      </header>
                    </div>

                    {s.categories?.length > 0 && (
                      <div style={ui.chips}>
                        {s.categories.map((c) => <span key={c} style={ui.chip}>{c}</span>)}
                      </div>
                    )}

                    <div style={ui.actions} onClick={(e) => e.stopPropagation()}>
                      {s.website_url && (
                        <a
                          href={s.website_url}
                          target="_blank"
                          rel="sponsored noopener nofollow"
                          style={ui.linkBtn}
                          title={s.website_url}
                        >
                          Visit {websiteHost(s.website_url)} ↗
                        </a>
                      )}
                      {s.phone && <a href={phoneLink(s.phone)} style={ui.linkBtn}>Call</a>}

                      <button style={ui.linkBtn} onClick={() => { setDetailsStartReviews(false); setDetailsShop(s); }}>
                        View details
                      </button>
                      <button style={ui.linkBtn} onClick={() => goMessage(s)}>Message shop</button>

                      {canEdit && (
                        <button
                          style={{ ...ui.linkBtn, borderColor: "#c7d2fe", background: "#eef2ff" }}
                          onClick={() => setEditShop(s)}
                          title={needsClaim ? "Claim and edit this shop" : "Edit this shop"}
                        >
                          ✏️ {needsClaim ? "Claim & Edit" : "Edit"}
                        </button>
                      )}

                     
                    </div>
                  </article>
                );
              })}
        </div>

        {detailsShop && (
          <ShopDetailsModal
            shop={detailsShop}
            initialShowReviews={detailsStartReviews}
            onClose={() => { setDetailsShop(null); setDetailsStartReviews(false); }}
            onMessage={() => goMessage(detailsShop)}
          />
        )}

        {editShop && (
          <EditShopModal
            shop={editShop}
            onClose={() => setEditShop(null)}
            onSaved={(u) => applyLocalUpdate(u)}
          />
        )}

        {toast && <div style={ui.toast}>{toast}</div>}
      </div>
    </>
  );
}
