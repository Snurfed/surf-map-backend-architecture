// src/components/market/ShopMarketPage.jsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../../hooks/useAuth";

import ListingModal from "./ListingModal";
import { API_BASE, toAbsoluteUrl, displayPrice } from "./utils";
import TopTabs from "./TopTabs";

/* ─────────────────────────────────────────────
   Helpers
───────────────────────────────────────────── */
const LS_LISTINGS = "market_cache_listings_v1";
const LS_SAVED = "market_cache_saved_v1";

const fmtDateAgo = (d) => {
  if (!d) return "";
  const ms = Date.now() - new Date(d).getTime();
  const days = Math.max(0, Math.floor(ms / 86400000));
  if (days === 0) return "today";
  if (days === 1) return "1 d";
  if (days < 7) return `${days} d`;
  const w = Math.floor(days / 7);
  return w === 1 ? "1 wk" : `${w} wks`;
};

function ownerIdOf(it) {
  return (
    it?.seller_user_id ??
    it?.owner_user_id ??
    it?.owner_id ??
    it?.user_id ??
    it?.userId ??
    it?.sellerId ??
    it?.created_by ??
    it?.createdBy ??
    it?.posted_by ??
    it?.postedBy ??
    it?.seller?.id ??
    it?.user?.id ??
    it?.owner?.id ??
    null
  );
}

/* ─────────────────────────────────────────────
   Card
───────────────────────────────────────────── */
function Card({ item, saved, onToggleSave, onOpen, onEdit, myId }) {
  const src =
    Array.isArray(item.images) && item.images.length
      ? toAbsoluteUrl(item.images[0])
      : null;

  const owner = Number(ownerIdOf(item));
  const mine =
    Number.isFinite(owner) &&
    Number.isFinite(Number(myId)) &&
    owner === Number(myId);

  return (
    <article className="mk-card">
      <div className="mk-card-media" onClick={() => onOpen(item)}>
        {src ? (
          <img src={src} alt={item.title || ""} loading="lazy" />
        ) : (
          <div className="mk-card-empty">No photo</div>
        )}
        {item.price ? (
          <div className="mk-price-badge">{displayPrice(item.price)}</div>
        ) : null}

        <button
          className={`mk-heart ${saved ? "saved" : ""}`}
          aria-pressed={saved}
          title={saved ? "Unsave" : "Save"}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave(item.id);
          }}
        >
          {saved ? "♥" : "♡"}
        </button>

        {/* ✎ Edit overlay — only on your own listings */}
        {mine && (
          <button
            type="button"
            className="mk-pencil"
            title="Edit listing"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(item);
            }}
            aria-label="Edit listing"
          >
            ✎
          </button>
        )}
      </div>

      <div className="mk-card-info" onClick={() => onOpen(item)}>
        <div className="mk-card-title">{item.title || "Untitled"}</div>
        <div className="mk-card-sub">
          {item.location || item.city || "—"} •{" "}
          {fmtDateAgo(item.created_at || item.createdAt)}
        </div>
      </div>
    </article>
  );
}

/* ─────────────────────────────────────────────
   Page
───────────────────────────────────────────── */
export default function ShopMarketPage() {
  const navigate = useNavigate();
  const { token, user } = useAuth();

  // Resolve myId robustly (user.id → localStorage → optional profile fetch)
  const [meId, setMeId] = useState(() => {
    const fromUser = Number(user?.id);
    if (Number.isFinite(fromUser) && fromUser > 0) return fromUser;
    const fromLS = Number(localStorage.getItem("userId"));
    if (Number.isFinite(fromLS) && fromLS > 0) return fromLS;
    return null;
  });

  useEffect(() => {
    const n = Number(user?.id);
    if (Number.isFinite(n) && n > 0) setMeId(n);
  }, [user?.id]);

  useEffect(() => {
    if (meId || !token) return;
    (async () => {
      const candidates = ["/api/user-profile", "/api/me", "/api/auth/me"];
      for (const ep of candidates) {
        try {
          const r = await fetch(`${API_BASE}${ep}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!r.ok) continue;
          const u = await r.json();
          const n = Number(u?.id ?? u?.user?.id ?? u?.userId);
          if (Number.isFinite(n) && n > 0) {
            setMeId(n);
            break;
          }
        } catch {
          /* ignore and try next */
        }
      }
    })();
  }, [meId, token]);

  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);

  // top-level tab
  const [tab, setTab] = useState(
    () => localStorage.getItem("market_active_tab") || "market"
  );

  // filters
  const [query, setQuery] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sort, setSort] = useState("newest");

  const [listings, setListings] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [selected, setSelected] = useState(null);
  const [startEdit, setStartEdit] = useState(false); // opens modal in edit

  // fetch listings
  const fetchListings = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/api/market/listings`);
      if (!r.ok) throw new Error(await r.text());
      const data = await r.json();
      setListings(Array.isArray(data) ? data : []);
      localStorage.setItem(LS_LISTINGS, JSON.stringify(data));
      setOffline(false);
    } catch (e) {
      console.warn("Listings fetch failed:", e?.message || e);
      setOffline(true);
      try {
        const cached = JSON.parse(localStorage.getItem(LS_LISTINGS) || "[]");
        setListings(Array.isArray(cached) ? cached : []);
      } catch {
        setListings([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // fetch saved
  const fetchSaved = useCallback(async () => {
    if (!token) {
      try {
        const cached = JSON.parse(localStorage.getItem(LS_SAVED) || "[]");
        setSavedIds(new Set(cached.map(String)));
      } catch {
        setSavedIds(new Set());
      }
      return;
    }
    try {
      const r = await fetch(`${API_BASE}/api/market/saved`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) throw new Error(await r.text());
      const data = await r.json();
      const ids = (Array.isArray(data) ? data : []).map((x) =>
        String(x.id || x.listing_id)
      );
      setSavedIds(new Set(ids));
      localStorage.setItem(LS_SAVED, JSON.stringify(ids));
    } catch (e) {
      console.warn("Saved fetch failed; using local cache.", e?.message || e);
      try {
        const cached = JSON.parse(localStorage.getItem(LS_SAVED) || "[]");
        setSavedIds(new Set(cached.map(String)));
      } catch {
        setSavedIds(new Set());
      }
    }
  }, [token]);

  useEffect(() => {
    fetchListings();
  }, [fetchListings]);
  useEffect(() => {
    fetchSaved();
  }, [fetchSaved]);

  // listen for saves from the modal
  useEffect(() => {
    const onSaved = (e) => {
      const id = String(e.detail?.id);
      const saved = !!e.detail?.saved;
      setSavedIds((prev) => {
        const next = new Set(prev);
        if (saved) next.add(id);
        else next.delete(id);
        localStorage.setItem(LS_SAVED, JSON.stringify(Array.from(next)));
        return next;
      });
      if (saved) {
        setTab("saved");
        localStorage.setItem("market_active_tab", "saved");
      }
    };
    window.addEventListener("market:saved-changed", onSaved);
    return () => window.removeEventListener("market:saved-changed", onSaved);
  }, []);

  // Save/Unsave from grid
  const toggleSave = async (id) => {
    const key = String(id);
    setSavedIds((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      localStorage.setItem(LS_SAVED, JSON.stringify(Array.from(next)));
      return next;
    });

    if (!token) return;
    try {
      const nowSaved = !savedIds.has(key);
      const method = nowSaved ? "POST" : "DELETE";
      await fetch(`${API_BASE}/api/market/listings/${id}/save`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // revert on failure
      setSavedIds((prev) => {
        const next = new Set(prev);
        next.has(key) ? next.delete(key) : next.add(key);
        localStorage.setItem(LS_SAVED, JSON.stringify(Array.from(next)));
        return next;
      });
    }
  };

  // derived rows with filters
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const min = Number(minPrice) || 0;
    const max = Number(maxPrice) || Infinity;

    let list = listings.filter((l) => {
      const hay = [l.title, l.description, l.location, l.city, l.contact]
        .join(" ")
        .toLowerCase();
      const p = Number(l.price) || 0;
      const inText = !q || hay.includes(q);
      const inRange = p >= min && p <= max;
      return inText && inRange;
    });

    if (sort === "lowest")
      list.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    else if (sort === "highest")
      list.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    else
      list.sort(
        (a, b) =>
          new Date(b.created_at || b.createdAt) -
          new Date(a.created_at || a.createdAt)
      );

    const withSaved = list.map((l) => ({ ...l, _saved: savedIds.has(String(l.id)) }));
    return tab === "saved" ? withSaved.filter((l) => l._saved) : withSaved;
  }, [listings, savedIds, tab, query, minPrice, maxPrice, sort]);

  return (
    <>
      {/* Centered, safe-area-aware top tabs */}
      <TopTabs />

      <div className="mk-wrap">
        {/* Filters */}
        <div className="mk-filters" role="search" aria-label="Marketplace filters">
          <input
            className="mk-input mk-search"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoCorrect="off"
            autoCapitalize="none"
            placeholder="🔎 What do you want to buy?"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search listings"
          />

          <input
            className="mk-input"
            inputMode="decimal"
            pattern="[0-9]*"
            placeholder="Min $"
            value={minPrice}
            onChange={(e) =>
              setMinPrice(e.target.value.replace(/[^\d.]/g, ""))
            }
            aria-label="Minimum price"
          />

          <input
            className="mk-input"
            inputMode="decimal"
            pattern="[0-9]*"
            placeholder="Max $"
            value={maxPrice}
            onChange={(e) =>
              setMaxPrice(e.target.value.replace(/[^\d.]/g, ""))
            }
            aria-label="Maximum price"
          />

          <select
            className="mk-select"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort order"
          >
            <option value="newest">Newest</option>
            <option value="lowest">Lowest price</option>
            <option value="highest">Highest price</option>
          </select>
        </div>

        {/* Subtabs + Post CTA */}
        <div className="mk-subbar">
          <div className="mk-subtabs">
            <button
              className={`mk-sub ${tab === "market" ? "active" : ""}`}
              onClick={() => {
                setTab("market");
                localStorage.setItem("market_active_tab", "market");
              }}
            >
              Marketplace
            </button>
            <button
              className={`mk-sub ${tab === "saved" ? "active" : ""}`}
              onClick={() => {
                setTab("saved");
                localStorage.setItem("market_active_tab", "saved");
              }}
            >
              Saved
            </button>
          </div>

          <button
            className="mk-post"
            onClick={() => {
              if (!token)
                return navigate("/login", { state: { from: "/market/new" } });
              navigate("/market/new");
            }}
          >
            + Post a listing
          </button>
        </div>

        {offline && (
          <div className="mk-banner">
            Can’t reach the server — showing cached results. (Images & “Saved”
            sync may be limited.)
          </div>
        )}

        {/* Grid */}
        {loading ? (
          <div className="mk-empty">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="mk-empty">No listings match your filters.</div>
        ) : (
          <div className="mk-grid">
            {rows.map((item) => (
              <Card
                key={item.id}
                item={item}
                saved={savedIds.has(String(item.id))}
                onToggleSave={toggleSave}
                onOpen={(it) => {
                  setSelected(it);
                  setStartEdit(false);
                }}
                onEdit={(it) => {
                  setSelected(it);
                  setStartEdit(true);
                }}
                myId={meId}
              />
            ))}
          </div>
        )}

        {/* Details modal */}
        {selected && (
          <ListingModal
            item={selected}
            meId={meId}
            startInEdit={startEdit}
            onClose={() => {
              setSelected(null);
              setStartEdit(false);
            }}
            onEdited={(u) => {
              if (!u) return;
              setListings((prev) =>
                prev.map((x) => (x.id === u.id ? { ...x, ...u } : x))
              );
            }}
            onDeleted={(deletedId) => {
              setListings((prev) => prev.filter((x) => x.id !== deletedId));
              setSelected(null);
              setStartEdit(false);
            }}
          />
        )}
      </div>

      <style>{`
        .mk-wrap {
          padding: calc(12px + env(safe-area-inset-top, 0)) 16px
                   calc(84px + env(safe-area-inset-bottom, 0)) 16px;
          max-width: 1200px;
          margin: 0 auto;
          box-sizing: border-box;
        }

        /* ── Filters ───────────────────────────────────────── */
        .mk-filters {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
          align-items: center;
          margin-bottom: 10px;
        }
        /* Search spans full width on mobile */
        .mk-search {
          grid-column: 1 / -1;
        }

        .mk-input,
        .mk-select {
          height: 40px;
          border: 1px solid #e5e7eb;
          border-radius: 12px;
          padding: 0 12px;
          background: #fff;
          font-size: 16px;             /* prevent iOS zoom */
          line-height: 1.2;
          width: 100%;
          box-sizing: border-box;
        }
        .mk-input::placeholder { color: #9aa3b2; }
        .mk-input:focus,
        .mk-select:focus {
          outline: 2px solid #bae6fd;
          outline-offset: 1px;
          border-color: #7dd3fc;
        }

        /* Tablet / desktop: place all four controls on one row neatly */
        @media (min-width: 700px) {
          .mk-filters {
            grid-template-columns: 1.5fr 0.75fr 0.75fr 0.9fr;
            gap: 12px;
          }
          .mk-search { grid-column: auto; }
        }

        /* ── Subtabs & CTA ─────────────────────────────────── */
        .mk-subbar {
          display: flex; align-items: center; justify-content: space-between;
          gap: 10px; flex-wrap: wrap; margin: 8px 0 12px;
        }
        .mk-subtabs { display: flex; gap: 8px; }
        .mk-sub {
          padding: 8px 12px; border-radius: 999px; border: 1px solid #e5e7eb;
          background: #fff; cursor: pointer;
        }
        .mk-sub.active { background: #0ea5e9; color: #fff; border-color: #0ea5e9; }

        .mk-post {
          background: #0ea5e9; color: #fff; border: 1px solid #0ea5e9;
          border-radius: 999px; padding: 8px 14px; font-weight: 700; cursor: pointer;
          white-space: nowrap;
        }
        .mk-post:disabled { opacity: .6; cursor: default; }

        /* ── Notices ───────────────────────────────────────── */
        .mk-banner {
          margin: 0 0 12px; padding: 10px 12px; border-radius: 10px;
          background: #fff7ed; color: #9a3412; border: 1px solid #fed7aa;
        }
        .mk-empty { padding: 40px; text-align: center; color: #8a94a6; }

        /* ── Grid & Cards ──────────────────────────────────── */
        .mk-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
        .mk-card { background:#fff; border-radius:16px; overflow:hidden; box-shadow: 0 2px 12px rgba(0,0,0,.06); }
        .mk-card-media { position:relative; aspect-ratio: 4 / 3; background:#f4f6f8; cursor:pointer; }
        .mk-card-media img { width:100%; height:100%; object-fit:cover; display:block; }
        .mk-card-empty { width:100%; height:100%; display:grid; place-items:center; color:#98a2b3; }
        .mk-price-badge {
          position:absolute; left:10px; top:10px; font-weight:800; font-size:12px;
          padding:6px 10px; border-radius:999px; background:#0f172a; color:#fff;
        }
        .mk-heart {
          position:absolute; right:10px; top:10px; width:36px; height:36px;
          background:#fff; border:1px solid #e2e8f0; border-radius:999px;
          display:grid; place-items:center; cursor:pointer; z-index:2;
        }
        .mk-heart.saved { color:#e11d48; border-color:#fecdd3; background:#fff5f7; }
        .mk-pencil {
          position:absolute; right:56px; top:10px; width:36px; height:36px;
          background:#fff; border:1px solid #e2e8f0; border-radius:999px;
          display:grid; place-items:center; cursor:pointer; box-shadow:0 2px 10px rgba(0,0,0,.08); z-index:3;
        }

        .mk-card-info { padding:12px; cursor:pointer; }
        .mk-card-title { font-weight:800; }
        .mk-card-sub { color:#6b7280; font-size:12px; margin-top:4px; }
      `}</style>
    </>
  );
}
