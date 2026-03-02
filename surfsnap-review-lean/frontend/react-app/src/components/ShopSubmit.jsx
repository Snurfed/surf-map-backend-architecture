// src/components/ShopSubmit.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import spotsData from "../data/surfspots.json";

const API_BASE =
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:3001";

/* ───────────────────── Tabs header UI (matches NearbyShops) ───────────────────── */
const tabsUI = {
  wrap: { maxWidth: 1120, margin: "0 auto", padding: "12px 16px 0" },
  topbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  segs: {
    display: "inline-flex",
    gap: 8,
    background: "#fff",
    border: "1px solid #e5e7eb",
    borderRadius: 999,
    padding: 4,
    boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
  },
  seg: {
    border: 0,
    background: "transparent",
    padding: "8px 14px",
    borderRadius: 999,
    cursor: "pointer",
    fontWeight: 700,
    color: "#334155",
  },
  segActive: { background: "#0ea5e9", color: "#fff" },
  mapBtn: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 999,
    padding: "8px 12px",
    fontWeight: 700,
    cursor: "pointer",
  },
};

export default function ShopSubmit() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef(null);

  const [form, setForm] = useState({
    name: "",
    website_url: "",
    email: "",
    phone: "",
    address: "",
    nearest_spot: "",
    lat: "",
    lng: "",
    description: "",
    hours: "",
    categories: [],
    logo: null,
  });
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState("");

  // Surf spot dropdown (sorted)
  const spotOptions = useMemo(
    () =>
      (spotsData || [])
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({ label: s.name, value: s.name, lat: s.lat, lng: s.lng })),
    []
  );

  // Prefill coords from browser if available (non-blocking)
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setForm((f) => ({
          ...f,
          lat: f.lat || pos.coords.latitude.toFixed(6),
          lng: f.lng || pos.coords.longitude.toFixed(6),
        })),
      () => {}
    );
  }, []);

  useEffect(() => {
    document.title = "List your shop — SurfSnap";
  }, []);

  // Basic inputs
  const onChange = (e) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  };

  // Categories chips
  const onCategoryToggle = (value) => {
    setForm((f) => {
      const has = f.categories.includes(value);
      const next = has ? f.categories.filter((v) => v !== value) : [...f.categories, value];
      return { ...f, categories: next };
    });
  };

  // Logo file
  const onLogo = (e) => {
    const file = e.target.files?.[0] || null;
    setForm((f) => ({ ...f, logo: file }));
  };

  // Use device geo
  const useMyLocation = () => {
    if (!navigator.geolocation) return alert("Geolocation not supported in this browser.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          lat: pos.coords.latitude.toFixed(6),
          lng: pos.coords.longitude.toFixed(6),
        }));
      },
      (err) => alert(`Location failed: ${err.message}`),
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
    );
  };

  // If the user picks a known spot, prefill coords only if empty
  const onNearestSpotChange = (e) => {
    const v = e.target.value;
    const selected = spotOptions.find((s) => s.value === v);
    setForm((f) => ({
      ...f,
      nearest_spot: v,
      lat: f.lat || (selected ? String(selected.lat) : ""),
      lng: f.lng || (selected ? String(selected.lng) : ""),
    }));
  };

  // Normalize website to include scheme
  const normalizeWebsite = (u) => {
    if (!u) return "";
    const s = u.trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    return `https://${s}`;
  };

  // Submit handler
  const submit = async (e) => {
    e.preventDefault();
    setMsg("");

    const name = form.name.trim();
    if (!name) {
      setMsg("Please enter your shop name.");
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("name", name);

      const website = normalizeWebsite(form.website_url);
      if (website) fd.append("website_url", website);

      if (form.email) fd.append("email", form.email.trim());
      if (form.phone) fd.append("phone", form.phone.trim());
      if (form.address) fd.append("address", form.address.trim());
      if (form.nearest_spot) fd.append("nearest_spot", form.nearest_spot);

      if (String(form.lat).trim() !== "") fd.append("lat", String(form.lat));
      if (String(form.lng).trim() !== "") fd.append("lng", String(form.lng));

      if (form.description) fd.append("description", form.description);
      if (form.hours) fd.append("hours", form.hours);
      if (form.categories?.length) {
        fd.append("categories", JSON.stringify(form.categories));
      }
      if (form.logo) fd.append("logo", form.logo);

      const r = await fetch(`${API_BASE}/api/shops`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });

      const data = await r.json().catch(() => ({}));
      if (!r.ok || data?.ok === false) {
        throw new Error(data?.error || data?.message || `HTTP ${r.status}`);
      }

      setMsg("✅ Shop listed! It should appear in Nearby shortly.");
      setForm({
        name: "",
        website_url: "",
        email: "",
        phone: "",
        address: "",
        nearest_spot: "",
        lat: "",
        lng: "",
        description: "",
        hours: "",
        categories: [],
        logo: null,
      });
      if (fileRef.current) fileRef.current.value = "";
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setMsg(`❌ Failed to submit: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const presetCats = ["Rentals", "Lessons", "Repairs", "Retail", "Board Shaping", "Cafe"];

  return (
    <>
      {/* ───────── Marketplace tabs/header (same as NearbyShops) ───────── */}
      <div style={tabsUI.wrap}>
        <div style={tabsUI.topbar}>
          <div role="tablist" aria-label="Marketplace sections" style={tabsUI.segs}>
            <button
              role="tab"
              aria-selected="false"
              style={tabsUI.seg}
              onClick={() => navigate("/shops")}
            >
              Nearby Shops
            </button>
            <button
              role="tab"
              aria-selected="true"
              style={{ ...tabsUI.seg, ...tabsUI.segActive }}
              onClick={() => navigate("/shops/submit")}
            >
              List a Shop
            </button>
            <button
              role="tab"
              aria-selected="false"
              style={tabsUI.seg}
              onClick={() => navigate("/market")}
            >
              Marketplace
            </button>
          </div>
          <button style={tabsUI.mapBtn} onClick={() => navigate("/surfmap")}>
            🗺️ Open Map
          </button>
        </div>
      </div>

      {/* ───────── Form container (kept narrow for readability) ───────── */}
      <div style={{ maxWidth: 720, margin: "0 auto 40px", padding: "0 16px" }}>
        <h1 style={{ marginBottom: 10 }}>List your shop</h1>
        <p style={{ color: "#555", marginBottom: 20 }}>
          Add your surf shop to the map. Your listing goes live right away.
        </p>

        {msg && (
          <div
            style={{
              marginBottom: 12,
              padding: 10,
              borderRadius: 10,
              border: "1px solid",
              borderColor: msg.startsWith("✅") ? "#c3e6cb" : "#f5c2c7",
              background: msg.startsWith("✅") ? "#e6ffed" : "#fde2e2",
              color: msg.startsWith("✅") ? "#087f5b" : "#8a1c1c",
            }}
          >
            {msg}
          </div>
        )}

        <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
          <label>
            <div>Shop Name *</div>
            <input
              name="name"
              required
              value={form.name}
              onChange={onChange}
              placeholder="E.g., North Shore Surf Co."
              className="input"
            />
          </label>

          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "1fr 1fr" }}>
            <label>
              <div>Website</div>
              <input
                name="website_url"
                value={form.website_url}
                onChange={onChange}
                placeholder="https://example.com"
                className="input"
              />
            </label>
            <label>
              <div>Email</div>
              <input
                name="email"
                value={form.email}
                onChange={onChange}
                placeholder="hello@example.com"
                className="input"
                type="email"
              />
            </label>
            <label>
              <div>Phone</div>
              <input
                name="phone"
                value={form.phone}
                onChange={onChange}
                placeholder="+1 555-555-5555"
                className="input"
              />
            </label>
            <label>
              <div>Address</div>
              <input
                name="address"
                value={form.address}
                onChange={onChange}
                placeholder="123 Beach Rd, HI"
                className="input"
              />
            </label>
          </div>

          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "1fr 1fr" }}>
            <label>
              <div>Nearest Surf Spot</div>
              <select value={form.nearest_spot} onChange={onNearestSpotChange} className="input">
                <option value="">— Select a spot (optional) —</option>
                {spotOptions.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <div>Categories</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {presetCats.map((c) => (
                  <label key={c} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={form.categories.includes(c)}
                      onChange={() => onCategoryToggle(c)}
                    />
                    {c}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "1fr 1fr auto" }}>
            <label>
              <div>Latitude</div>
              <input
                name="lat"
                value={form.lat}
                onChange={onChange}
                placeholder="21.2833"
                className="input"
                inputMode="decimal"
              />
            </label>
            <label>
              <div>Longitude</div>
              <input
                name="lng"
                value={form.lng}
                onChange={onChange}
                placeholder="-157.8469"
                className="input"
                inputMode="decimal"
              />
            </label>
            <button
              type="button"
              onClick={useMyLocation}
              style={{
                alignSelf: "end",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #ddd",
                cursor: "pointer",
                background: "#fff",
              }}
            >
              Use my location
            </button>
          </div>

          <label>
            <div>Description</div>
            <textarea
              name="description"
              value={form.description}
              onChange={onChange}
              placeholder="Rentals, lessons, and custom boards."
              rows={4}
              className="input"
            />
          </label>

          <label>
            <div>Hours (optional)</div>
            <input
              name="hours"
              value={form.hours}
              onChange={onChange}
              placeholder="Mon–Fri 9–6, Sat 10–4, Sun closed"
              className="input"
            />
          </label>

          <label>
            <div>Logo (optional)</div>
            <input ref={fileRef} type="file" accept="image/*" onChange={onLogo} />
            {form.logo && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#555" }}>
                Selected: {form.logo.name}
              </div>
            )}
          </label>

          <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
            <button
              type="submit"
              disabled={submitting}
              style={{
                background: "#06c167",
                color: "#fff",
                border: "none",
                borderRadius: 12,
                padding: "12px 16px",
                fontWeight: "bold",
                cursor: "pointer",
                opacity: submitting ? 0.7 : 1,
              }}
            >
              {submitting ? "Submitting..." : "Submit"}
            </button>
            <button
              type="button"
              onClick={() => navigate(-1)}
              style={{
                background: "#e9ecef",
                color: "#222",
                border: "none",
                borderRadius: 12,
                padding: "12px 16px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
          </div>
        </form>

        <style>{`
          .input {
            width: 100%;
            padding: 10px 12px;
            border: 1px solid #ddd;
            border-radius: 10px;
            outline: none;
            background: #fff;
          }
          .input:focus {
            border-color: #0ea5e9;
            box-shadow: 0 0 0 3px rgba(14,165,233,.15);
          }
        `}</style>
      </div>
    </>
  );
}
