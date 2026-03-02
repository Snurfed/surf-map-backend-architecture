// src/components/SearchBar.jsx
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* -------------------- debounce -------------------- */
function useDebounce(value, delay = 220) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

/* -------------------- small utils -------------------- */
const slug = (s = "") =>
  String(s).toLowerCase().trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ensureSpotId = (s) =>
  s.id || `${slug(s.name)}_${Number(s.lat).toFixed(4)}_${Number(s.lng).toFixed(4)}`;

const formatLatLng = (s) => `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}`;
const subtitleFor = (s) => s.country || formatLatLng(s);

/**
 * Token-based scorer (lower is better)
 * - Matches are based on ALL query tokens being present in the searchable text.
 * - Search text = name + country (so "niseko japan", "whistler canada", "austria" work)
 * - Ignores apostrophes and diacritics (so "Canoe's" ≈ "canoes")
 * - 999: no match
 */
const _norm = (v = "") =>
  String(v)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip diacritics
    .replace(/['’]/g, "")           // ignore apostrophes
    .trim();

const _tokens = (q = "") =>
  _norm(q)
    .split(/[^a-z0-9]+/g)
    .filter(Boolean);

    function scoreStr(name, query, country = "", aliasesText = "") {
      const qToks = _tokens(query);
      if (!qToks.length) return 0;
    
      // ✅ include aliases in search haystack
      const hay = _norm(`${name || ""} ${country || ""} ${aliasesText || ""}`);
      if (!hay) return 999;
    
      // every token must exist somewhere in haystack
      for (const t of qToks) {
        if (!hay.includes(t)) return 999;
      }
    
      // score: sum of token positions (prefer earlier matches)
      let score = 0;
      for (const t of qToks) {
        const idx = hay.indexOf(t);
        score += idx === 0 ? 0 : idx;
      }
      return score;
    }
    
// Returns the alias that matched the current query (token-based), or null.
function matchedAlias(spot, query) {
  const qToks = _tokens(query);
  if (!qToks.length) return null;

  const aliases = Array.isArray(spot?.aliases) ? spot.aliases : [];
  for (const a of aliases) {
    const hay = _norm(a);
    if (!hay) continue;
    // require all query tokens be present in the alias itself
    if (qToks.every((t) => hay.includes(t))) return a;
  }
  return null;
}



const highlight = (text, q) => {
  const str = String(text ?? "");
  const toks = _tokens(q);
  if (!toks.length) return str;

  // Highlight each token (case-insensitive) in the displayed string
  let parts = [str];
  for (const t of toks) {
    const next = [];
    for (const p of parts) {
      if (typeof p !== "string") {
        next.push(p);
        continue;
      }
      const re = new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
      const split = p.split(re);
      for (let i = 0; i < split.length; i++) {
        const chunk = split[i];
        if (!chunk) continue;
        if (i % 2 === 1) {
          next.push(
            <mark key={`${t}-${i}-${chunk}`} style={{ background: "transparent", fontWeight: 700 }}>
              {chunk}
            </mark>
          );
        } else {
          next.push(chunk);
        }
      }
    }
    parts = next;
  }
  return <>{parts}</>;
};

/* -------------------- distance helpers -------------------- */
const R_KM = 6371; // earth radius
function haversineKm(a, b) {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h || 0));
}
const kmToMiles = (km) => km * 0.621371;

/* -------------------- visual viewport -------------------- */
function useVisualVH() {
  const getVH = () =>
    (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  const [vh, setVH] = useState(getVH());
  useEffect(() => {
    const on = () => setVH(getVH());
    window.addEventListener("resize", on);
    window.visualViewport?.addEventListener("resize", on);
    return () => {
      window.removeEventListener("resize", on);
      window.visualViewport?.removeEventListener("resize", on);
    };
  }, []);
  return vh;
}

/* -------------------- geocoder (Nominatim) -------------------- */
/**
 * Geocodes freeform text into a single place {display, lat, lng} or null.
 * - Triggers for ANY query length >= 2 (so "Honolulu" works).
 * - Debounced + abortable + cached to reduce API hits.
 *
 * For heavier traffic, proxy via your backend (e.g. /api/geocode?q=...).
 */
function useGeocodePlace(text, enable = true) {
  const q = useDebounce(text, 320);
  const [place, setPlace] = useState(null);
  const [loading, setLoading] = useState(false);
  const cacheRef = useRef(new Map()); // simple session cache

  useEffect(() => {
    let alive = true;
    const query = (q || "").trim();
    if (!enable || query.length < 2) {
      setPlace(null);
      return;
    }

    const key = query.toLowerCase();
    if (cacheRef.current.has(key)) {
      setPlace(cacheRef.current.get(key));
      return;
    }

    const controller = new AbortController();

    // NOTE: Swap this to your backend if desired:
    // const url = `/api/geocode?q=${encodeURIComponent(query)}`;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(
      query
    )}`;

    (async () => {
      try {
        setLoading(true);
        const res = await fetch(url, {
          signal: controller.signal,
          headers: { "Accept-Language": "en" }, // be polite
        });
        if (!res.ok) throw new Error(`Geocode HTTP ${res.status}`);
        const arr = await res.json();
        if (!alive) return;

        if (Array.isArray(arr) && arr.length) {
          const p = arr[0];
          const out = {
            display: p.display_name || query,
            lat: Number(p.lat),
            lng: Number(p.lon),
          };
          cacheRef.current.set(key, out);
          setPlace(out);
        } else {
          cacheRef.current.set(key, null);
          setPlace(null);
        }
      } catch (_e) {
        if (!alive) return;
        cacheRef.current.set(key, null);
        setPlace(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [q, enable]);

  return { place, loading };
}

/* -------------------- component -------------------- */
/**
 * Props:
 * - spots, onSelect, placeholder, dropdownDirection, variant, zIndexBase,
 *   showIcon, compact, maxResults, onOpenChange, containerStyle, inputStyle
 * - enablePlaceSearch (default: true)
 */
export default function SearchBar({
  spots = [],
  onSelect,
  placeholder = "Search resorts or places…",
  dropdownDirection = "auto",
  variant = "dock",
  zIndexBase = 4500,
  showIcon = true,
  compact = true,
  maxResults = 50,
  onOpenChange,
  containerStyle,
  inputStyle,
  enablePlaceSearch = true,
}) {
  const [text, setText] = useState("");
  const debounced = useDebounce(text, 180);

  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [menuUp, setMenuUp] = useState(false);
  const [menuMaxH, setMenuMaxH] = useState(320);

  const innerRef = useRef(null);
  const inputRef = useRef(null);

  const visualVH = useVisualVH();

  // Optional: hide iOS "Done" accessory if Capacitor Keyboard is present.
  useEffect(() => {
    const cap = window.Capacitor;
    const kb = cap?.Plugins?.Keyboard || cap?.Keyboard;
    if (kb?.setAccessoryBarVisible) {
      try {
        kb.setAccessoryBarVisible({ isVisible: false });
      } catch {}
    }
  }, []);

  const normalizedSpots = useMemo(
    () =>
      (spots || []).map((s) => ({
        ...s,
        id: ensureSpotId(s),
        aliases: Array.isArray(s.aliases)
          ? s.aliases
          : s.aliases
          ? [String(s.aliases)]
          : [],
      })),
    [spots]
  );
  

  /* ---------- name-based search ---------- */
  const nameMatches = useMemo(() => {
    if (!debounced) return [];
    const scored = normalizedSpots
    .map((s) => ({
      s,
      sc: scoreStr(
        s.name || "",
        debounced,
        s.country || "",
        Array.isArray(s.aliases) ? s.aliases.join(" ") : ""
      ),
    }))
    
      .filter((x) => x.sc !== 999)
      .sort((a, b) => a.sc - b.sc || (a.s.name || "").localeCompare(b.s.name || ""));
    const seen = new Set();
    const out = [];
    for (const { s } of scored) {
      if (!seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
      if (out.length >= maxResults) break;
    }
    return out;
  }, [debounced, normalizedSpots, maxResults]);

  
  /* ---------- place-based search trigger ---------- */
  const shouldGeocode =
    enablePlaceSearch &&
    debounced.trim().length >= 2 &&
    nameMatches.length === 0; // only geocode when we have NO named-spot matches

  const { place } = useGeocodePlace(shouldGeocode ? debounced : "", shouldGeocode);

  /* ---------- place-based results: nearest resorts to geocoded place ---------- */
  const nearMatches = useMemo(() => {
    if (!place) return [];
    const origin = { lat: place.lat, lng: place.lng };
    const withDist = normalizedSpots.map((s) => ({
      s,
      km: haversineKm(origin, { lat: Number(s.lat), lng: Number(s.lng) }),
    }));
    withDist.sort((a, b) => a.km - b.km);
    const out = [];
    const SEEN_LIMIT = new Set();
    for (const item of withDist) {
      const id = item.s.id;
      if (SEEN_LIMIT.has(id)) continue;
      SEEN_LIMIT.add(id);
      out.push({ ...item, miles: kmToMiles(item.km) });
      if (out.length >= Math.min(10, maxResults)) break;
    }
    return out;
  }, [place, normalizedSpots, maxResults]);

  /* ---------- combine results: Near {place} section + name matches ---------- */
  const combined = useMemo(() => {
    const out = [];
    const seen = new Set();
  
    // ✅ If the query exactly matches a shared alias on multiple results,
    // show a "System:" header so it feels like the thing the user typed exists.
    const qNorm = _norm(debounced);
    if (qNorm && nameMatches.length >= 2) {
      const hits = nameMatches.filter(
        (s) => Array.isArray(s.aliases) && s.aliases.some((a) => _norm(a) === qNorm)
      );
      if (hits.length >= 2) {
        out.push({ type: "header", key: "system", label: `System: ${debounced.trim()}` });
      }
    }
  
    if (place && nearMatches.length) {
      out.push({ type: "header", key: "near", label: `Near ${place.display}` });
      for (const n of nearMatches) {
        if (!seen.has(n.s.id)) {
          out.push({ type: "spot", s: n.s, distMiles: n.miles });
          seen.add(n.s.id);
        }
      }
    }
  
    for (const s of nameMatches) {
      if (!seen.has(s.id)) {
        out.push({ type: "spot", s });
        seen.add(s.id);
      }
      if (out.length >= maxResults + 2 /* header slots */) break;
    }
  
    return out;
  }, [place, nearMatches, nameMatches, maxResults, debounced]);
  

  /* ---------- positioning ---------- */
  const recalcMenu = () => {
    const el = innerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vh = visualVH;
    const spaceBelow = Math.max(0, vh - rect.bottom - 10);
    const spaceAbove = Math.max(0, rect.top - 10);

    const up =
      dropdownDirection === "auto"
        ? spaceBelow < 220 && spaceAbove > spaceBelow
        : dropdownDirection === "up";

    setMenuUp(up);
    setMenuMaxH(Math.min(380, Math.max(160, up ? spaceAbove : spaceBelow)));
  };

  useLayoutEffect(() => {
    if (open) recalcMenu();
  }, [open, dropdownDirection, visualVH]);

  useEffect(() => {
    const onResize = () => open && recalcMenu();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [open]);

  // click-away to close
  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (innerRef.current && !innerRef.current.contains(e.target)) {
        if (open) {
          setOpen(false);
          onOpenChange?.(false);
        }
        setHighlighted(-1);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open, onOpenChange]);

  const choose = (spot) => {
    if (!spot) return;
    onSelect?.(spot);
    setText("");
    setOpen(false);
    onOpenChange?.(false);
    setHighlighted(-1);
    inputRef.current?.blur();
  };

  const onKeyDown = (e) => {
    if (!open) return;
    // Only count "spot" rows for keyboard nav (skip headers)
    const onlySpots = combined.filter((x) => x.type === "spot");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((i) => Math.min(i + 1, onlySpots.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (highlighted >= 0 && onlySpots[highlighted]) choose(onlySpots[highlighted].s);
      else if (onlySpots.length === 1) choose(onlySpots[0].s);
      return;
    }
    if (e.key === "Escape") {
      setOpen(false);
      onOpenChange?.(false);
      setHighlighted(-1);
    }
  };

  /* ---------- sizes ---------- */
  const isDock = variant === "dock";
  const HEIGHT = 36;
  const FONT_SIZE = 16;
  const PAD_X = 12;
  const PAD_RIGHT = showIcon ? 38 : 12;

  const inputRadius =
    open || text ? (menuUp ? "0 0 14px 14px" : "14px 14px 0 0") : "16px";

  return (
    <div
      style={{
        width: "100%",
        display: "grid",
        placeItems: "center",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        zIndex: zIndexBase,
        boxSizing: "border-box",
        ...containerStyle,
      }}
    >
      <div
        ref={innerRef}
        style={{
          position: "relative",
          width: "clamp(220px, 62vw, 280px)",
          maxWidth: isDock ? "280px" : "320px",
        }}
      >
        {showIcon && (
          <span
            aria-hidden
            style={{
              position: "absolute",
              left: 10,
              top: "50%",
              transform: "translateY(-50%)",
              fontSize: 16,
              opacity: 0.6,
              pointerEvents: "none",
            }}
          >
            🔍
          </span>
        )}

        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!open) {
              setOpen(true);
              onOpenChange?.(true);
            }
            recalcMenu();
          }}
          onFocus={() => {
            setOpen(true);
            onOpenChange?.(true);
            recalcMenu();
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="spot-search-list"
          inputMode="search"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          style={{
            width: "100%",
            height: HEIGHT,
            padding: `0 ${PAD_RIGHT}px 0 ${showIcon ? PAD_X + 18 : PAD_X}px`,
            borderRadius: inputRadius,
            border: "1px solid rgba(0,0,0,.14)",
            fontSize: FONT_SIZE,
            lineHeight: 1.2,
            outline: "none",
            background: "#fff",
            boxShadow: "0 6px 14px rgba(0,0,0,.08)",
            WebkitTextSizeAdjust: "100%",
            WebkitTapHighlightColor: "transparent",
            boxSizing: "border-box",
            ...inputStyle,
          }}
        />
        {/* dropdown */}
        {open && (combined.length > 0 || text) && (
          <div
            style={{
              position: "absolute",
              ...(menuUp
                ? { bottom: "calc(100% - 1px)", borderRadius: "12px 12px 0 0" }
                : { top: "calc(100% - 1px)", borderRadius: "0 0 12px 12px" }),
              left: 0,
              right: 0,
              background: "#fff",
              boxShadow: "0 16px 30px rgba(0,0,0,.12)",
              maxHeight: menuMaxH,
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              margin: 0,
              padding: 0,
              listStyle: "none",
              zIndex: zIndexBase + 1,
            }}
          >
            {combined.length === 0 && text ? (
              <div style={{ padding: "12px 14px", color: "#6b7280" }}>
                No matches
              </div>
            ) : (
              <ul
                id="spot-search-list"
                role="listbox"
                style={{ margin: 0, padding: 0 }}
              >
                {(() => {
                  // Precompute spot-only list once (avoids O(n^2) filter/indexOf in render)
                  const spotRows = combined.filter((x) => x.type === "spot");
                  const spotIndexById = new Map(
                    spotRows.map((x, i) => [x.s.id, i])
                  );

                  return combined.map((item, idx) => {
                    if (item.type === "header") {
                      return (
                        <li
                          key={`hdr-${idx}-${item.key}`}
                          aria-hidden
                          style={{
                            padding: "8px 12px",
                            fontSize: 11,
                            letterSpacing: 0.2,
                            textTransform: "uppercase",
                            color: "#6b7280",
                            background: "#f8fafc",
                            borderBottom: "1px solid #f1f5f9",
                            position: "sticky",
                            top: 0,
                            zIndex: 1,
                          }}
                        >
                          {item.label}
                        </li>
                      );
                    }

                    const s = item.s;
                    const spotIndex = spotIndexById.get(s.id) ?? -1;
                    const active = spotIndex === highlighted;

                    // Show which alias matched the query (so “Dolomiti Superski” appears)
                    const aka = matchedAlias(s, debounced);

                    return (
                      <li
                        key={s.id}
                        role="option"
                        aria-selected={active}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(s)}
                        style={{
                          padding: "10px 14px",
                          cursor: "pointer",
                          background: active ? "#f3f4f6" : "#fff",
                          borderBottom: "1px solid #f1f5f9",
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                        }}
                      >
                        <div style={{ fontSize: 15, color: "#0f172a" }}>
                          {highlight(s.name || "", debounced)}
                        </div>

                        {aka && (
                          <div style={{ fontSize: 12, color: "#6b7280" }}>
                            aka {highlight(aka, debounced)}
                          </div>
                        )}

                        <div style={{ fontSize: 12, color: "#6b7280" }}>
                          {subtitleFor(s)} • {formatLatLng(s)}
                          {typeof item.distMiles === "number" && (
                            <span style={{ marginLeft: 8, opacity: 0.75 }}>
                              • {item.distMiles.toFixed(1)} mi
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  });
                })()}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>

  );
}
