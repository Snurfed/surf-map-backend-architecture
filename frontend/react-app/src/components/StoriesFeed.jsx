// src/components/StoriesFeed.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { get } from "../lib/http";

/**
 * StoriesFeed (Stories-only)
 *
 * - Global stories list with sport filter chips
 * - No check-in UI here anymore (Check-ins moved to /checkins)
 */

const MOCK_STORIES = [
  {
    id: "canoes",
    spotKey: "canoes_21.2763_-157.8292",
    spotName: "Canoes",
    region: "Waikiki, Oʻahu",
    sport: "surf",
    count: 5,
    freshness: "Just now",
  },
  {
    id: "queens",
    spotKey: "queens_21.2765_-157.8295",
    spotName: "Queens",
    region: "Waikiki, Oʻahu",
    sport: "surf",
    count: 3,
    freshness: "5 min ago",
  },
  {
    id: "rocky_point",
    spotKey: "rocky-point_21.6750_-158.04",
    spotName: "Rocky Point",
    region: "North Shore, Oʻahu",
    sport: "surf",
    count: 2,
    freshness: "20 min ago",
  },
  {
    id: "park_city",
    spotKey: "park-city_40.6514_-111.509",
    spotName: "Park City",
    region: "Utah",
    sport: "snow",
    count: 4,
    freshness: "10 min ago",
  },
  {
    id: "mammoth",
    spotKey: "mammoth_37.6308_-119.0323",
    spotName: "Mammoth Mountain",
    region: "California",
    sport: "snow",
    count: 1,
    freshness: "30 min ago",
  },
];

const FILTERS = [
  { key: "all", label: "All", emoji: "✨" },
  { key: "surf", label: "Surf", emoji: "🌊" },
  { key: "snow", label: "Snow", emoji: "⛷️" },
];

function timeAgo(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMs = Date.now() - ts;
  const s = Math.floor(diffMs / 1000);
  if (s < 45) return "Just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

function normalizeSportKey(raw) {
  const s = String(raw || "").toLowerCase();
  if (s === "surf") return "surf";
  if (["ski", "snow", "snowboard"].includes(s)) return "snow";
  return "all";
}

let __snurfedToastTimer = null;

export default function StoriesFeed() {
  const location = useLocation();
  const navigate = useNavigate();
  const { ctx } = useParams();

  const [activeFilter, setActiveFilter] = useState("all");
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [toast, setToast] = useState("");

  /* ---------- read URL (sport only) ---------- */
  useEffect(() => {
    const qs = new URLSearchParams(location.search);

    const urlSport = qs.get("sport") || qs.get("type") || ctx || "";
    const nextFilter = normalizeSportKey(urlSport);
    setActiveFilter(nextFilter);

    // Optional: keep this toast support if something links back with checkedIn=1
    const checkedIn = qs.get("checkedIn") || qs.get("checked_in");
    if (checkedIn === "1" || checkedIn === "true") {
      setToast("✅ Checked in");

      qs.delete("checkedIn");
      qs.delete("checked_in");

      const newSearch = qs.toString();
      const path =
        nextFilter === "all"
          ? "/stories"
          : `/stories/${nextFilter === "snow" ? "snow" : "surf"}`;

      navigate(
        { pathname: path, search: newSearch ? `?${newSearch}` : "" },
        { replace: true }
      );

      if (__snurfedToastTimer) clearTimeout(__snurfedToastTimer);
      __snurfedToastTimer = setTimeout(() => setToast(""), 2200);
    }
  }, [location.search, ctx, navigate]);

  /* ---------- fetch stories when filter changes ---------- */
  useEffect(() => {
    let cancelled = false;

    async function run() {
      setLoading(true);
      setError("");

      try {
        const params = new URLSearchParams();

        if (activeFilter === "surf") params.set("sport", "surf");
        if (activeFilter === "snow") params.set("sport", "ski");

        const qs = params.toString();
        const path = qs ? `/api/stories/feed?${qs}` : "/api/stories/feed";

        const data = await get(path);
        if (cancelled) return;

        const rawList = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data)
          ? data
          : [];

        const mapped = rawList.map((row, idx) => {
          const sportRaw = String(row.sport || row.type || "").toLowerCase();
          const sport =
            sportRaw === "surf"
              ? "surf"
              : ["ski", "snow", "snowboard"].includes(sportRaw)
              ? "snow"
              : "surf";

          const spotKey = row.spot_key || row.spotKey || row.key || row.id || String(idx);

          const spotName = row.spot_name || row.spotName || row.name || spotKey || "Unknown";

          const region =
            row.region ||
            row.region_label ||
            row.city_region ||
            row.city ||
            row.state ||
            row.country ||
            "";

          const count = row.story_count || row.active_count || row.count || row.total || 0;

          const freshness =
            row.freshness ||
            timeAgo(
              row.last_story_at ||
                row.lastStoryAt ||
                row.latest_created_at ||
                row.most_recent_at
            ) ||
            "Recently";

          return {
            id: spotKey,
            spotKey,
            spotName,
            region,
            sport,
            count,
            freshness,
            lat: row.lat,
            lng: row.lng,
          };
        });

        setStories(mapped);
      } catch (err) {
        if (cancelled) return;
        console.warn("[StoriesFeed] failed to load stories feed", err);
        setError("Failed to load stories. Showing a sample preview instead.");
        setStories(MOCK_STORIES);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    run();
    return () => {
      cancelled = true;
    };
  }, [activeFilter]);

  /* ---------- derived list ---------- */
  const filteredStories = useMemo(() => {
    if (activeFilter === "all") return stories;
    return stories.filter((s) => s.sport === activeFilter);
  }, [stories, activeFilter]);

  /* ---------- handlers ---------- */
  const handleFilterClick = (key) => {
    if (key === activeFilter) return;

    setActiveFilter(key);

    const qs = new URLSearchParams(location.search);

    if (key === "all") {
      qs.delete("sport");
      qs.delete("type");
    } else {
      const apiSport = key === "surf" ? "surf" : "ski";
      qs.set("sport", apiSport);
      qs.delete("type");
    }

    const search = qs.toString();
    const path =
      key === "all" ? "/stories" : `/stories/${key === "snow" ? "snow" : "surf"}`;

    navigate({ pathname: path, search: search ? `?${search}` : "" }, { replace: true });
  };

  const handleOpenSpot = (spot) => {
    if (!spot) return;

    const sportKey = spot.sport === "snow" ? "snow" : "surf";
    const pathSegment = sportKey === "snow" ? "snow" : "surf";

    const storyKey = spot.spotKey || spot.spot_key || "";
    const label =
      spot.spotName || (storyKey ? String(storyKey).split("_")[0] : "") || "";

    const qs = new URLSearchParams({
      mode: "stories",
      source: "stories",
      sport: sportKey === "surf" ? "surf" : "ski",
      spotKey: storyKey,
      spotName: label,
      viewer: "1",
      start: "0",
    });

    if (spot.lat != null) qs.set("lat", String(spot.lat));
    if (spot.lng != null) qs.set("lng", String(spot.lng));

    navigate(`/reels/${pathSegment}?${qs.toString()}`);
  };

  return (
    <div
      className="storiesPage"
      style={{
        height: "100%",
        maxHeight: "100dvh",
        overflowY: "auto",
        overflowX: "hidden",
        WebkitOverflowScrolling: "touch",
        overscrollBehaviorY: "contain",
        padding: "12px 16px",
        paddingBottom:
          "calc(16px + var(--app-bottom-nav, 0px) + env(safe-area-inset-bottom, 0px))",
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "min(800px, 100%)",
          margin: "0 auto",
          boxSizing: "border-box",
        }}
      >
        {/* Header */}
        <header
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            marginBottom: 10,
            gap: 12,
            minWidth: 0,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: "1.4rem", margin: 0, fontWeight: 700 }}>Stories</h1>
            <p style={{ margin: "4px 0 0", fontSize: 13, opacity: 0.7 }}>
              Spot-based stories from the last 24 hours — surf & snow.
            </p>
          </div>
        </header>

        {/* Toast */}
        {toast && (
          <div
            style={{
              margin: "8px 0 12px",
              padding: "10px 12px",
              borderRadius: 14,
              border: "1px solid #bbf7d0",
              background: "#f0fdf4",
              color: "#166534",
              fontSize: 13,
              fontWeight: 700,
              boxShadow: "0 6px 16px rgba(0,0,0,.04)",
              maxWidth: "100%",
              boxSizing: "border-box",
            }}
          >
            {toast}
          </div>
        )}

        {/* Sport filter chips */}
        <div
          style={{
            display: "flex",
            gap: 8,
            marginBottom: 12,
            overflowX: "auto",
            overflowY: "hidden",
            WebkitOverflowScrolling: "touch",
            paddingBottom: 4,
            touchAction: "pan-x",
            maxWidth: "100%",
          }}
        >
          {FILTERS.map((f) => {
            const active = f.key === activeFilter;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => handleFilterClick(f.key)}
                style={{
                  flexShrink: 0,
                  borderRadius: 999,
                  border: active ? "1px solid #0f766e" : "1px solid #e5e7eb",
                  background: active ? "#0f766e" : "#ffffff",
                  color: active ? "#ffffff" : "#111827",
                  padding: "6px 12px",
                  fontSize: 13,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  cursor: "pointer",
                  boxShadow: active ? "0 4px 10px rgba(15,118,110,.25)" : "none",
                  WebkitTapHighlightColor: "transparent",
                  boxSizing: "border-box",
                  touchAction: "manipulation",
                }}
              >
                <span aria-hidden>{f.emoji}</span>
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div style={{ marginBottom: 10, fontSize: 12, color: "#b91c1c" }}>
            {error}
          </div>
        )}

        {/* Stories list */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {filteredStories.map((spot) => (
            <button
              key={spot.id}
              type="button"
              onClick={() => handleOpenSpot(spot)}
              className="storiesRow"
              style={{
                width: "100%",
                border: "1px solid #e5e7eb",
                borderRadius: 14,
                background: "#ffffff",
                padding: "10px 12px",
                display: "flex",
                alignItems: "center",
                gap: 10,
                cursor: "pointer",
                textAlign: "left",
                boxShadow: "0 6px 16px rgba(0,0,0,.06)",
                WebkitTapHighlightColor: "transparent",
                boxSizing: "border-box",
                overflow: "hidden",
              }}
            >
              <div
                aria-hidden
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: "999px",
                  border: spot.sport === "surf" ? "2px solid #0ea5e9" : "2px solid #7c3aed",
                  display: "grid",
                  placeItems: "center",
                  background:
                    spot.sport === "surf"
                      ? "radial-gradient(circle at 30% 30%, #e0f2fe, #0ea5e9)"
                      : "radial-gradient(circle at 30% 30%, #ede9fe, #7c3aed)",
                  flex: "0 0 auto",
                }}
              >
                <span style={{ fontSize: 22, lineHeight: 1 }}>
                  {spot.sport === "surf" ? "🌊" : "🎿"}
                </span>
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 2,
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      fontWeight: 700,
                      fontSize: 15,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      flex: "1 1 auto",
                    }}
                    title={spot.spotName}
                  >
                    {spot.spotName}
                  </span>

                  {spot.region && (
                    <span
                      style={{
                        fontSize: 11,
                        opacity: 0.75,
                        padding: "2px 6px",
                        borderRadius: 999,
                        background: "#f3f4f6",
                        flex: "0 1 auto",
                        maxWidth: "45%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={spot.region}
                    >
                      {spot.region}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontSize: 12,
                    opacity: 0.76,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    {spot.count} active stor{spot.count === 1 ? "y" : "ies"}
                  </span>
                  <span aria-hidden>•</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                    {spot.freshness}
                  </span>
                </div>
              </div>

              <div aria-hidden style={{ flex: "0 0 auto" }}>
                <span style={{ fontSize: 18, opacity: 0.6 }}>›</span>
              </div>
            </button>
          ))}

          {!loading && filteredStories.length === 0 && (
            <p style={{ fontSize: 13, opacity: 0.6, textAlign: "center", marginTop: 24 }}>
              No stories yet for this filter.
            </p>
          )}
        </div>

        <style>{`
          .storiesPage, .storiesPage * { box-sizing: border-box; }
          .storiesPage { max-width: 100%; }
          .storiesRow { max-width: 100%; }
        `}</style>
      </div>
    </div>
  );
}
