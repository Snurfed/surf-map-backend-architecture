// src/components/ShopSubmit.jsx
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  lazy,
} from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import surfSpots from "../data/surfspots.json";
import styles from "./market/styles";

const TopTabs = lazy(() => import("./market/TopTabs"));

const API_BASE =
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:3001";
const RAW = (API_BASE || "").replace(/\/+$/, "");
const API_ROOT = /\/api$/i.test(RAW) ? RAW : `${RAW}/api`;
const API_ORIGIN = RAW.replace(/\/api$/i, "");

const IOS_INPUT_FONT = 16;

/** Simple viewport helper so layout can change on small screens */
function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth < breakpoint : true
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    function onResize() {
      setIsMobile(window.innerWidth < breakpoint);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpoint]);

  return isMobile;
}

const SURF_CATS = [
  "Rentals",
  "Lessons",
  "Repairs",
  "Retail",
  "Board Shaping",
  "Cafe",
];

const SNOW_CATS = [
  "Rentals",
  "Lessons",
  "Tuning/Wax",
  "Boot Fitting",
  "Retail",
  "Backcountry/Guides",
  "Avalanche Gear",
];

export default function ShopSubmit() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const isMobile = useIsMobile(640); // ~iPhone width breakpoint

  const [form, setForm] = useState({
    sport: "surf",
    name: "",
    website_url: "",
    email: "",
    phone: "",
    address: "",
    nearest_spot: "",
    description: "",
    hours: "",
    categories: [],
    logo: null,
    meta: {
      resortAffiliation: "",
      rentalDelivery: false,
      shuttleService: false,
      tuneTurnaround: "",
      seasonDates: "",
    },
  });
  const isSnow = form.sport === "ski";

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState("");

  // Load ski resorts (served statically by backend)
  const [skiResorts, setSkiResorts] = useState([]);
  useEffect(() => {
    let alive = true;
    fetch(`${API_ORIGIN}/data/ski_resorts.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((json) => {
        if (alive) setSkiResorts(Array.isArray(json) ? json : []);
      })
      .catch(() => alive && setSkiResorts([]));
    return () => {
      alive = false;
    };
  }, []);

  const placeOptions = useMemo(() => {
    const list = isSnow ? skiResorts : surfSpots || [];
    const seen = new Set();
    const out = [];

    (list || []).forEach((p, idx) => {
      const name = String(p.name || p.spot_name || "").trim();
      if (!name) return;
      const region = (p.region || p.state || "").trim();
      const country = (p.country || "").trim();
      const lat = p.lat ?? p.latitude ?? null;
      const lng = p.lng ?? p.longitude ?? null;

      const deKey = `${name}|${region}|${country}`;
      if (seen.has(deKey)) return;
      seen.add(deKey);

      out.push({
        key: `${deKey}|${lat ?? "?"},${lng ?? "?"}|${idx}`,
        value: name,
        label: [name, region, country].filter(Boolean).join(" — "),
      });
    });

    return out;
  }, [isSnow, skiResorts]);

  useEffect(() => {
    document.title = "List your shop — SurfSnap";
  }, []);

  const onChange = useCallback((e) => {
    const { name, value, type, checked } = e.target;
    setForm((f) => ({ ...f, [name]: type === "checkbox" ? checked : value }));
  }, []);

  const onSportChange = useCallback((e) => {
    const sport = e.target.value;
    setForm((f) => ({
      ...f,
      sport,
      categories:
        sport === "ski"
          ? f.categories.filter((c) => SNOW_CATS.includes(c))
          : f.categories.filter((c) => SURF_CATS.includes(c)),
    }));
  }, []);

  const onCategoryToggle = useCallback((value) => {
    setForm((f) => {
      const has = f.categories.includes(value);
      const next = has
        ? f.categories.filter((v) => v !== value)
        : [...f.categories, value];
      return { ...f, categories: next };
    });
  }, []);

  const onLogo = useCallback((e) => {
    const file = e.target.files?.[0] || null;
    setForm((f) => ({ ...f, logo: file }));
  }, []);

  const onNearestInput = useCallback((e) => {
    const v = e.target.value;
    setForm((f) => ({ ...f, nearest_spot: v }));
  }, []);

  const normalizeWebsite = (u) => {
    if (!u) return "";
    const s = u.trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    return `https://${s}`;
  };

  const submit = useCallback(
    async (e) => {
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
        fd.append("sport", form.sport);
        fd.append("name", name);

        const website = normalizeWebsite(form.website_url);
        if (website) fd.append("website_url", website);

        if (form.email) fd.append("email", form.email.trim());
        if (form.phone) fd.append("phone", form.phone.trim());
        if (form.address) fd.append("address", form.address.trim());
        if (form.nearest_spot) fd.append("nearest_spot", form.nearest_spot);

        if (form.description) fd.append("description", form.description);
        if (form.hours) fd.append("hours", form.hours);

        if (form.categories?.length) {
          fd.append("categories", JSON.stringify(form.categories));
        }

        if (form.sport === "ski") {
          fd.append("meta", JSON.stringify(form.meta || {}));
        }

        if (form.logo) fd.append("logo", form.logo);

        const r = await fetch(`${API_ROOT}/shops`, {
          method: "POST",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: fd,
        });

        const data = await r.json().catch(() => ({}));
        if (!r.ok || data?.ok === false) {
          throw new Error(data?.error || data?.message || `HTTP ${r.status}`);
        }

        setMsg("✅ Shop listed! Redirecting to Nearby…");

        const q = encodeURIComponent(data?.name || name);
        window.location.assign(`/nearby-shops?search=${q}&r=100`);
      } catch (err) {
        setMsg(`❌ Failed to submit: ${err.message}`);
      } finally {
        setSubmitting(false);
      }
    },
    [form, token]
  );

  const placeLabel = isSnow ? "Nearest Ski Resort" : "Nearest Surf Spot";
  const blurb = isSnow
    ? "Add your ski/snow shop to the map. Your listing goes live right away."
    : "Add your surf shop to the map. Your listing goes live right away.";

  return (
    <div style={{ background: "#f8fafc", minHeight: "100dvh" }}>
      {/* Sticky top tabs with safe-area padding */}
      <TopTabs />

      <div
        style={{
          maxWidth: 1120,
          margin: "0 auto",
          padding: "12px 12px",
          paddingTop: "calc(env(safe-area-inset-top) + 12px)",
        }}
      >
        <section
          style={{
            ...styles.marketCard,
            maxWidth: 720,
            margin: "0 auto",
          }}
        >
          <header style={{ padding: "14px 14px 0" }}>
            <h1
              style={{
                margin: "0 0 6px",
                fontSize: 24,
                fontWeight: 800,
              }}
            >
              List your shop
            </h1>
            <p
              style={{
                color: "#555",
                margin: 0,
                marginBottom: 12,
                fontSize: 14,
                lineHeight: 1.4,
              }}
            >
              {blurb}
            </p>
          </header>

          {/* Form body */}
          <form onSubmit={submit} style={{ ...styles.marketForm, paddingBottom: 16 }}>
            {msg && <div style={styles.error}>{msg}</div>}

            {/* Sport */}
            <label>
              <div>Sport</div>
              <select
                name="sport"
                value={form.sport}
                onChange={onSportChange}
                style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
              >
                <option value="surf">Surf</option>
                <option value="ski">Ski & Snow</option>
              </select>
            </label>

            {/* Name */}
            <label>
              <div>Shop Name *</div>
              <input
                name="name"
                required
                value={form.name}
                onChange={onChange}
                placeholder={
                  isSnow
                    ? "E.g., Alpine Base Workshop"
                    : "E.g., North Shore Surf Co."
                }
                style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
              />
            </label>

            {/* Contact + Address */}
            <div
              style={{
                display: "grid",
                gap: 8,
                gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
              }}
            >
              <label>
                <div>Website</div>
                <input
                  name="website_url"
                  value={form.website_url}
                  onChange={onChange}
                  placeholder="https://example.com"
                  style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </label>

              <label>
                <div>Email</div>
                <input
                  name="email"
                  value={form.email}
                  onChange={onChange}
                  placeholder="hello@example.com"
                  style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </label>

              <label>
                <div>Phone</div>
                <input
                  name="phone"
                  value={form.phone}
                  onChange={onChange}
                  placeholder="+1 555-555-5555"
                  style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                  inputMode="tel"
                />
              </label>

              <label>
                <div>Address</div>
                <input
                  name="address"
                  value={form.address}
                  onChange={onChange}
                  placeholder={isSnow ? "123 Mountain Rd, CO" : "123 Beach Rd, HI"}
                  style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                />
              </label>
            </div>

            {/* Nearest spot + categories */}
            <div style={{ display: "grid", gap: 8 }}>
              <label>
                <div>{placeLabel}</div>
                <input
                  list="place-suggestions"
                  value={form.nearest_spot}
                  onChange={onNearestInput}
                  placeholder={`— Select a ${isSnow ? "resort" : "spot"} (optional) —`}
                  style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                />
                <datalist id="place-suggestions">
                  {placeOptions.map((p) => (
                    <option key={p.key} value={p.value} label={p.label} />
                  ))}
                </datalist>
              </label>

              <div>
                <div>Categories ({isSnow ? "Ski & Snow" : "Surf"})</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  {(isSnow ? SNOW_CATS : SURF_CATS).map((c) => (
                    <label
                      key={c}
                      style={{
                        display: "inline-flex",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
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

            {/* Snow-only meta */}
            {isSnow && (
              <div
                style={{
                  display: "grid",
                  gap: 8,
                  gridTemplateColumns: "1fr 1fr",
                  border: "1px dashed #e2e8f0",
                  borderRadius: 12,
                  padding: 10,
                  background: "#fafbff",
                }}
              >
                <label>
                  <div>Resort Affiliation</div>
                  <input
                    value={form.meta.resortAffiliation}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        meta: {
                          ...f.meta,
                          resortAffiliation: e.target.value,
                        },
                      }))
                    }
                    placeholder="Ikon, Epic, Local, …"
                    style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                  />
                </label>

                <label>
                  <div>Tune Turnaround (hours)</div>
                  <input
                    value={form.meta.tuneTurnaround}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        meta: {
                          ...f.meta,
                          tuneTurnaround: e.target.value,
                        },
                      }))
                    }
                    placeholder="e.g., 24"
                    style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                    inputMode="numeric"
                  />
                </label>

                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={!!form.meta.rentalDelivery}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        meta: {
                          ...f.meta,
                          rentalDelivery: e.target.checked,
                        },
                      }))
                    }
                  />
                  Rental Delivery
                </label>

                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={!!form.meta.shuttleService}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        meta: {
                          ...f.meta,
                          shuttleService: e.target.checked,
                        },
                      }))
                    }
                  />
                  Shuttle Service
                </label>

                <label style={{ gridColumn: "1 / -1" }}>
                  <div>Season Dates</div>
                  <input
                    value={form.meta.seasonDates}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        meta: {
                          ...f.meta,
                          seasonDates: e.target.value,
                        },
                      }))
                    }
                    placeholder="e.g., Nov–Apr"
                    style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
                  />
                </label>
              </div>
            )}

            {/* Description */}
            <label>
              <div>Description</div>
              <textarea
                name="description"
                value={form.description}
                onChange={onChange}
                placeholder={
                  isSnow
                    ? "Rentals, lessons, tuning, and backcountry gear."
                    : "Rentals, lessons, and custom boards."
                }
                rows={4}
                style={{ ...styles.textarea, fontSize: IOS_INPUT_FONT }}
              />
            </label>

            {/* Hours */}
            <label>
              <div>Hours (optional)</div>
              <input
                name="hours"
                value={form.hours}
                onChange={onChange}
                placeholder="Mon–Fri 9–6, Sat 10–4, Sun closed"
                style={{ ...styles.input, fontSize: IOS_INPUT_FONT }}
              />
            </label>

            {/* Logo */}
            <label>
              <div>Logo (optional)</div>
              <div style={styles.file}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  onChange={onLogo}
                  style={{ width: "100%" }}
                />
                {form.logo && (
                  <div style={{ marginTop: 6, fontSize: 12, color: "#555" }}>
                    Selected: {form.logo.name}
                  </div>
                )}
              </div>
            </label>

            {/* Buttons */}
            <div
              style={{
                display: "flex",
                gap: 10,
                marginTop: 8,
                alignItems: "center",
              }}
            >
              <button
                type="submit"
                disabled={submitting}
                style={styles.primaryBtn}
              >
                {submitting ? "Submitting..." : "Submit"}
              </button>
              <button
                type="button"
                onClick={() => navigate(-1)}
                style={styles.ghostBtn}
              >
                Cancel
              </button>
            </div>

            {/* Spacer so last fields + buttons clear bottom nav / home bar */}
            <div aria-hidden="true" style={styles.bottomSpacer} />
          </form>
        </section>
      </div>
    </div>
  );
}
