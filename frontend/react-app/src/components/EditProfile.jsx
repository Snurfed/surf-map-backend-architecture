// src/components/EditProfile.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/* -------------------- debounce -------------------- */
function useDebounce(value, delay = 220) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

/* -------------------- token helper -------------------- */
function getToken() {
  try {
    return (
      (typeof localStorage !== "undefined" && localStorage.getItem("token")) ||
      (typeof sessionStorage !== "undefined" && sessionStorage.getItem("token")) ||
      (typeof document !== "undefined"
        ? document.cookie.match(/(?:^|; )token=([^;]+)/)?.[1] ?? null
        : null)
    );
  } catch {
    return null;
  }
}

/* -------------------- generic JSON loader -------------------- */
/**
 * Try a list of URLs until one returns valid JSON.
 * Mirrors the logic you use in SkiMap for ski_resorts.
 */
async function fetchCandidateJson(urls) {
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) continue;
      const json = await res.json();
      if (json) return json;
    } catch {
      // try next
    }
  }
  throw new Error("NO_JSON_SOURCE_FOUND");
}

const SURF_SPOT_URLS = [
  "/data/surfspots.json",
  `${API_BASE.replace(/\/+$/, "")}/data/surfspots.json`,
];

const SKI_SPOT_URLS = [
  "/data/ski_resorts.json",
  "/data/ski-resorts.json",
  `${API_BASE.replace(/\/+$/, "")}/data/ski_resorts.json`,
  `${API_BASE.replace(/\/+$/, "")}/data/ski-resorts.json`,
];

export default function EditProfile() {
  const navigate = useNavigate();
  const token = getToken();

  // UI
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Form
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");

  // Home SURF spot (name + optional key/id)
  const [homeSurfSpot, setHomeSurfSpot] = useState("");
  const [homeSurfSpotKey, setHomeSurfSpotKey] = useState(null);

  // Home SNOW spot (name + optional key/id)
  const [homeSnowSpot, setHomeSnowSpot] = useState("");
  const [homeSnowSpotKey, setHomeSnowSpotKey] = useState(null);

  // Surf-spot search UI (home spot)
  const [spotQuery, setSpotQuery] = useState("");
  const debouncedSpotQuery = useDebounce(spotQuery, 220);
  const [spotResults, setSpotResults] = useState([]);
  const [spotSearching, setSpotSearching] = useState(false);
  const [allSurfSpots, setAllSurfSpots] = useState(null);
  const [spotSearchError, setSpotSearchError] = useState("");
  // NEW: control whether dropdown is shown (so it doesn't auto-open on page load)
  const [showSurfSuggestions, setShowSurfSuggestions] = useState(false);

  // Snow-spot search UI (home spot)
  const [snowSpotQuery, setSnowSpotQuery] = useState("");
  const debouncedSnowSpotQuery = useDebounce(snowSpotQuery, 220);
  const [snowSpotResults, setSnowSpotResults] = useState([]);
  const [snowSpotSearching, setSnowSpotSearching] = useState(false);
  const [allSnowSpots, setAllSnowSpots] = useState(null);
  const [snowSearchError, setSnowSearchError] = useState("");
  // NEW: control dropdown for home snow
  const [showSnowSuggestions, setShowSnowSuggestions] = useState(false);

  // Favorite surf / snow spots
  const [surfFavorites, setSurfFavorites] = useState([]);
  const [snowFavorites, setSnowFavorites] = useState([]);

  // Favorite surf search
  const [favSurfQuery, setFavSurfQuery] = useState("");
  const debouncedFavSurfQuery = useDebounce(favSurfQuery, 220);
  const [favSurfResults, setFavSurfResults] = useState([]);
  const [favSurfSearching, setFavSurfSearching] = useState(false);
  const [favSurfError, setFavSurfError] = useState("");

  // Favorite snow search
  const [favSnowQuery, setFavSnowQuery] = useState("");
  const debouncedFavSnowQuery = useDebounce(favSnowQuery, 220);
  const [favSnowResults, setFavSnowResults] = useState([]);
  const [favSnowSearching, setFavSnowSearching] = useState(false);
  const [favSnowError, setFavSnowError] = useState("");

  /* ───────── iOS focus-zoom guard ───────── */
  useEffect(() => {
    const meta = document.querySelector('meta[name="viewport"]');
    const original = meta?.getAttribute("content") || "";
    const disableZoom = () => {
      if (!meta) return;
      const next = original
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .filter((s) => !/^maximum-scale=/.test(s) && !/^user-scalable=/.test(s))
        .concat(["maximum-scale=1", "user-scalable=no"])
        .join(", ");
      meta.setAttribute("content", next);
    };
    const enableZoom = () => meta && meta.setAttribute("content", original);
    const onFocusIn = () => disableZoom();
    const onFocusOut = () => setTimeout(enableZoom, 150);

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      enableZoom();
    };
  }, []);

  /* ───────── favorites helper ───────── */
  function normalizeFavoriteRow(x) {
    if (!x) return null;
    const name = x.spot_name || x.name || "";
    if (!name) return null;

    const latRaw = x.lat ?? x.latitude ?? null;
    const lngRaw = x.lng ?? x.longitude ?? null;
    const lat = latRaw !== null && latRaw !== undefined ? Number(latRaw) : null;
    const lng = lngRaw !== null && lngRaw !== undefined ? Number(lngRaw) : null;
    const region =
      x.region || x.island || x.city || x.state || x.country || "";

    const rawSport = (x.sport || x.map || x.type || "").toString().toLowerCase();
    const sport =
      rawSport === "ski" || rawSport === "snow" || rawSport === "snowboard"
        ? "ski"
        : "surf";

    const server_id = x.id ?? x.favorite_id ?? null;
    const spot_id = x.spot_id ?? x.spotId ?? null;
    const id =
      server_id ||
      spot_id ||
      `${name}-${lat ?? "x"}-${lng ?? "y"}-${sport}`;

    return { id, server_id, spot_id, name, lat, lng, region, sport };
  }

  async function refreshFavorites() {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/api/favorites`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const body = await res.json().catch(() => []);
      const arr = Array.isArray(body) ? body : body.favorites || [];
      const norm = arr.map(normalizeFavoriteRow).filter(Boolean);
      const surf = norm.filter((f) => f.sport === "surf");
      const snow = norm.filter((f) => f.sport === "ski");
      setSurfFavorites(surf);
      setSnowFavorites(snow);
    } catch (e) {
      console.warn("[EditProfile] favorites load error:", e);
    }
  }
  
  /* ───────── Load profile (from /api/users/me) ───────── */
  useEffect(() => {
    if (!token) {
      navigate("/");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setError("");

        const res = await fetch(`${API_BASE}/api/users/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (res.status === 401) {
          if (!cancelled) navigate("/");
          return;
        }

        const ct = (res.headers.get("content-type") || "").toLowerCase();
        const body = ct.includes("application/json")
          ? await res.json().catch(() => null)
          : await res.text().catch(() => "");

        if (cancelled) return;

        if (!res.ok || !body) {
          console.warn("[EditProfile] bad response", res.status, body);
          throw new Error("LOAD_FAILED");
        }

        // /api/users/me already returns the plain user object
        const user =
          (typeof body === "object" && body.user) ||
          (typeof body === "object" && body.id && body) ||
          null;

        if (!user) {
          console.warn("[EditProfile] unexpected payload from /api/users/me:", body);
          throw new Error("LOAD_FAILED");
        }

        setUsername(user.username || "");
        setBio(user.bio || "");

        // Legacy generic home_spot value
        const legacyHome =
          user.home_spot ||
          user.home_spot_name ||
          user.homeSpot ||
          user.homeSpotName ||
          "";

        // Explicit surf home
        const surfName =
          user.home_surf_spot ||
          user.homeSurfSpot ||
          user.home_surf_spot_name ||
          user.homeSurfSpotName ||
          legacyHome ||
          "";

        // Explicit snow home
        const snowName =
          user.home_snow_spot ||
          user.homeSnowSpot ||
          user.home_snow_spot_name ||
          user.homeSnowSpotName ||
          "";

        // Set the pill labels
        setHomeSurfSpot(surfName);
        setHomeSnowSpot(snowName);

        // IMPORTANT: do NOT prefill the search boxes,
        // so the dropdowns don't auto-open on page load.
        setSpotQuery("");
        setSnowSpotQuery("");

        const surfKey =
          user.home_surf_spot_key ||
          user.homeSurfSpotKey ||
          user.home_spot_key ||
          user.homeSpotKey ||
          null;

        const snowKey =
          user.home_snow_spot_key ||
          user.homeSnowSpotKey ||
          null;

        setHomeSurfSpotKey(surfKey ?? null);
        setHomeSnowSpotKey(snowKey ?? null);

        await refreshFavorites();
      } catch (e) {
        console.error("[EditProfile] load error:", e);
        if (!cancelled) setError("Failed to load profile.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, navigate]);


  /* ───────── Also refresh favorites if token changes ───────── */
  useEffect(() => {
    if (!token) return;
    refreshFavorites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /* ───────── Surf-spot search (home) ───────── */
  useEffect(() => {
    const qRaw = debouncedSpotQuery || "";
    const q = qRaw.trim().toLowerCase();

    if (!q) {
      setSpotResults([]);
      setSpotSearching(false);
      setSpotSearchError("");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setSpotSearching(true);
        setSpotSearchError("");

        let spots = allSurfSpots;

        if (!spots) {
          const body = await fetchCandidateJson(SURF_SPOT_URLS);
          spots = Array.isArray(body)
            ? body
            : Array.isArray(body.spots)
            ? body.spots
            : Array.isArray(body.results)
            ? body.results
            : [];
          setAllSurfSpots(spots);
        }

        if (cancelled) return;

        const filtered = spots
          .filter((spot) => {
            const name = (spot.name || spot.spot_name || "").toLowerCase();
            const region = (
              spot.region ||
              spot.island ||
              spot.city ||
              spot.state ||
              spot.country ||
              ""
            )
              .toString()
              .toLowerCase();

            const haystack = `${name} ${region}`.trim();
            return haystack.includes(q);
          })
          .slice(0, 20);

        setSpotResults(filtered);
      } catch (e) {
        console.warn("[EditProfile] surf spot search error:", e);
        if (!cancelled) {
          setSpotResults([]);
          setSpotSearchError("Couldn’t load surf spots.");
        }
      } finally {
        if (!cancelled) setSpotSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedSpotQuery, allSurfSpots]);

  /* ───────── Snow-spot search (home) ───────── */
  useEffect(() => {
    const qRaw = debouncedSnowSpotQuery || "";
    const q = qRaw.trim().toLowerCase();

    if (!q) {
      setSnowSpotResults([]);
      setSnowSpotSearching(false);
      setSnowSearchError("");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setSnowSpotSearching(true);
        setSnowSearchError("");

        let spots = allSnowSpots;

        if (!spots) {
          const body = await fetchCandidateJson(SKI_SPOT_URLS);
          spots = Array.isArray(body)
            ? body
            : Array.isArray(body.resorts)
            ? body.resorts
            : Array.isArray(body.results)
            ? body.results
            : [];
          setAllSnowSpots(spots);
        }

        if (cancelled) return;

        const filtered = spots
          .filter((spot) => {
            const name = (spot.name || "").toLowerCase();
            const region = (
              spot.region ||
              spot.city ||
              spot.state ||
              spot.country ||
              ""
            )
              .toString()
              .toLowerCase();

            const haystack = `${name} ${region}`.trim();
            return haystack.includes(q);
          })
          .slice(0, 20);

        setSnowSpotResults(filtered);
      } catch (e) {
        console.warn("[EditProfile] snow spot search error:", e);
        if (!cancelled) {
          setSnowSpotResults([]);
          setSnowSearchError("Couldn’t load snow spots.");
        }
      } finally {
        if (!cancelled) setSnowSpotSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedSnowSpotQuery, allSnowSpots]);

  /* ───────── Surf favorites search ───────── */
  useEffect(() => {
    const qRaw = debouncedFavSurfQuery || "";
    const q = qRaw.trim().toLowerCase();

    if (!q) {
      setFavSurfResults([]);
      setFavSurfSearching(false);
      setFavSurfError("");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setFavSurfSearching(true);
        setFavSurfError("");

        let spots = allSurfSpots;

        if (!spots) {
          const body = await fetchCandidateJson(SURF_SPOT_URLS);
          spots = Array.isArray(body)
            ? body
            : Array.isArray(body.spots)
            ? body.spots
            : Array.isArray(body.results)
            ? body.results
            : [];
          setAllSurfSpots(spots);
        }

        if (cancelled) return;

        const filtered = spots
          .filter((spot) => {
            const name = (spot.name || spot.spot_name || "").toLowerCase();
            const region = (
              spot.region ||
              spot.island ||
              spot.city ||
              spot.state ||
              spot.country ||
              ""
            )
              .toString()
              .toLowerCase();

            const haystack = `${name} ${region}`.trim();
            return haystack.includes(q);
          })
          .slice(0, 20);

        setFavSurfResults(filtered);
      } catch (e) {
        console.warn("[EditProfile] fav surf search error:", e);
        if (!cancelled) {
          setFavSurfResults([]);
          setFavSurfError("Couldn’t load surf spots.");
        }
      } finally {
        if (!cancelled) setFavSurfSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedFavSurfQuery, allSurfSpots]);

  /* ───────── Snow favorites search ───────── */
  useEffect(() => {
    const qRaw = debouncedFavSnowQuery || "";
    const q = qRaw.trim().toLowerCase();

    if (!q) {
      setFavSnowResults([]);
      setFavSnowSearching(false);
      setFavSnowError("");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        setFavSnowSearching(true);
        setFavSnowError("");

        let spots = allSnowSpots;

        if (!spots) {
          const body = await fetchCandidateJson(SKI_SPOT_URLS);
          spots = Array.isArray(body)
            ? body
            : Array.isArray(body.resorts)
            ? body.resorts
            : Array.isArray(body.results)
            ? body.results
            : [];
          setAllSnowSpots(spots);
        }

        if (cancelled) return;

        const filtered = spots
          .filter((spot) => {
            const name = (spot.name || "").toLowerCase();
            const region = (
              spot.region ||
              spot.city ||
              spot.state ||
              spot.country ||
              ""
            )
              .toString()
              .toLowerCase();

            const haystack = `${name} ${region}`.trim();
            return haystack.includes(q);
          })
          .slice(0, 20);

        setFavSnowResults(filtered);
      } catch (e) {
        console.warn("[EditProfile] fav snow search error:", e);
        if (!cancelled) {
          setFavSnowResults([]);
          setFavSnowError("Couldn’t load snow spots.");
        }
      } finally {
        if (!cancelled) setFavSnowSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedFavSnowQuery, allSnowSpots]);

  /* ───────── handlers ───────── */
  function handleSelectSurfSpot(spot) {
    if (!spot) return;
    const name = spot.name || spot.spot_name || "";
    setHomeSurfSpot(name);
    setSpotQuery(name);
    setHomeSurfSpotKey(
      spot.spot_id || spot.id || spot.key || spot.home_spot_key || null
    );
    setSpotResults([]);
    setShowSurfSuggestions(false); // close dropdown after selection
  }

  function handleSelectSnowSpot(spot) {
    if (!spot) return;
    const name = spot.name || "";
    setHomeSnowSpot(name);
    setSnowSpotQuery(name);
    setHomeSnowSpotKey(
      spot.spot_id || spot.id || spot.key || spot.home_spot_key || null
    );
    setSnowSpotResults([]);
    setShowSnowSuggestions(false); // close after selection
  }

  function handleClearHomeSurf() {
    setHomeSurfSpot("");
    setHomeSurfSpotKey(null);
    setSpotQuery("");
    setSpotResults([]);
    setShowSurfSuggestions(false);
  }

  function handleClearHomeSnow() {
    setHomeSnowSpot("");
    setHomeSnowSpotKey(null);
    setSnowSpotQuery("");
    setSnowSpotResults([]);
    setShowSnowSuggestions(false);
  }

  async function handleAddFavoriteFromSpot(spot, sport) {
    if (!spot || !token) return;

    const name = spot.name || spot.spot_name || "";
    if (!name) return;

    const lat = spot.lat ?? spot.latitude ?? null;
    const lng = spot.lng ?? spot.longitude ?? null;
    const region =
      spot.region ||
      spot.island ||
      spot.city ||
      spot.state ||
      spot.country ||
      "";

    const existingList =
      sport === "ski" ? snowFavorites : surfFavorites;
    if (
      existingList.some(
        (f) => f.name === name && f.sport === (sport === "ski" ? "ski" : "surf")
      )
    ) {
      // already in favorites, just clear suggestions
      if (sport === "ski") {
        setFavSnowQuery("");
        setFavSnowResults([]);
      } else {
        setFavSurfQuery("");
        setFavSurfResults([]);
      }
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/favorites`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spot_name: name,
          lat,
          lng,
          region,
          sport,
        }),
      });

      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        console.warn("Add favorite failed:", res.status, txt);
        alert("Couldn’t save favorite spot.");
        return;
      }

      await refreshFavorites();

      if (sport === "ski") {
        setFavSnowQuery("");
        setFavSnowResults([]);
      } else {
        setFavSurfQuery("");
        setFavSurfResults([]);
      }
    } catch (e) {
      console.warn("Add favorite error:", e);
      alert("Couldn’t save favorite spot.");
    }
  }

  async function handleRemoveFavorite(fav) {
    if (!fav || !token) return;

    // optimistic remove
    setSurfFavorites((list) => list.filter((f) => f.id !== fav.id));
    setSnowFavorites((list) => list.filter((f) => f.id !== fav.id));

    try {
      let res;
      if (fav.server_id) {
        res = await fetch(
          `${API_BASE}/api/favorites/${encodeURIComponent(fav.server_id)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          }
        );
      } else {
        res = await fetch(`${API_BASE}/api/favorites`, {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            spot_name: fav.name,
            lat: fav.lat ?? null,
            lng: fav.lng ?? null,
            sport: fav.sport || "surf",
          }),
        });
      }

      if (!res.ok) {
        console.warn("Remove favorite HTTP", res.status);
        await refreshFavorites();
        alert("Couldn’t remove favorite. Please try again.");
      }
    } catch (e) {
      console.warn("Remove favorite error:", e);
      await refreshFavorites();
      alert("Couldn’t remove favorite. Please try again.");
    }
  }

  /* ───────── Save profile ───────── */
   /* ───────── Save profile ───────── */
   async function handleSave(e) {
    e.preventDefault();
    if (saving) return;

    if (username && username.length > 32) {
      setError("Username is too long (max 32).");
      return;
    }
    if (bio && bio.length > 500) {
      setError("Bio is too long (max 500).");
      return;
    }

    setSaving(true);
    setError("");

    try {
      const payload = {
        username: username.trim() || null,
        bio: bio.trim() || null,

        // send both snake_case and camelCase so backend can accept either
        home_surf_spot: homeSurfSpot || null,
        homeSurfSpot: homeSurfSpot || null,

        home_snow_spot: homeSnowSpot || null,
        homeSnowSpot: homeSnowSpot || null,
      };

      if (homeSurfSpotKey) {
        payload.home_surf_spot_key = homeSurfSpotKey;
        payload.homeSurfSpotKey = homeSurfSpotKey;
      }
      if (homeSnowSpotKey) {
        payload.home_snow_spot_key = homeSnowSpotKey;
        payload.homeSnowSpotKey = homeSnowSpotKey;
      }

      const res = await fetch(`${API_BASE}/api/update-profile`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const ct = (res.headers.get("content-type") || "").toLowerCase();
      const data = ct.includes("application/json")
        ? await res.json().catch(() => ({}))
        : {};

      if (!res.ok || data?.ok === false) {
        const code = data?.error || "UNKNOWN";
        if (code === "USERNAME_TAKEN") {
          setError("That username is already taken.");
        } else if (code === "NO_FIELDS_TO_UPDATE") {
          setError("Nothing to update.");
        } else if (code === "USER_NOT_FOUND") {
          setError("User not found.");
        } else {
          setError("Failed to update profile.");
        }
        return;
      }

      if (document.activeElement && "blur" in document.activeElement) {
        document.activeElement.blur();
      }
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });

      navigate("/profile", { replace: true });
    } catch (e) {
      console.error("[EditProfile] save error:", e);
      setError("Failed to update profile.");
    } finally {
      setSaving(false);
    }
  }


  if (loading) return <div style={S.page}>Loading profile…</div>;

  const hasSurfQuery = (spotQuery || "").trim().length > 0;
  const hasSnowQuery = (snowSpotQuery || "").trim().length > 0;
  const hasFavSurfQuery = (favSurfQuery || "").trim().length > 0;
  const hasFavSnowQuery = (favSnowQuery || "").trim().length > 0;

  return (
    <div style={S.page}>
      <div style={S.card}>
        <h2 style={S.heading}>Edit Profile</h2>
        <p style={S.subheading}>Update how you appear across Snurfed.</p>

        {error ? (
          <div role="alert" style={S.error}>
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSave} noValidate>
          {/* PROFILE */}
          <div style={S.sectionLabel}>PROFILE</div>
          <label htmlFor="username" style={S.label}>
            Username <span style={S.helpMuted}>(max 32)</span>
          </label>
          <input
            id="username"
            inputMode="text"
            autoComplete="username"
            style={S.input}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <div style={S.helpRow}>
            <span style={S.helpMuted}>This is how people find you.</span>
            <span style={S.helpMuted}>{username.length}/32</span>
          </div>

          {/* ABOUT */}
          <div style={S.sectionLabel}>ABOUT</div>
          <label htmlFor="bio" style={S.label}>
            Bio
          </label>
          <textarea
            id="bio"
            inputMode="text"
            style={S.textarea}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={500}
          />
          <div style={S.helpRow}>
            <span style={S.helpMuted}>Share a short intro (optional).</span>
            <span style={S.helpMuted}>{bio.length}/500</span>
          </div>

          {/* SURF / SNOW SETTINGS */}
          <div style={S.sectionLabel}>SURF / SNOW SETTINGS</div>

          {/* Home Surf Block */}
          <div style={S.favoriteBlock}>
            <div style={S.favoriteHeaderRow}>
              <span style={S.favoriteTitle}>🏄 Home surf spot</span>
              {homeSurfSpot && (
                <span style={S.favoriteCount}>1 set</span>
              )}
            </div>

            {homeSurfSpot && (
              <div style={S.favoriteChipsRow}>
                <div style={S.favoriteChip}>
                  <span>{homeSurfSpot}</span>
                  <button
                    type="button"
                    style={S.favoriteRemoveBtn}
                    aria-label="Clear home surf spot"
                    onClick={handleClearHomeSurf}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            <div style={S.fieldWrapper}>
              <label htmlFor="homeSurfSpot" style={S.subLabel}>
                {homeSurfSpot ? "Change home surf spot" : "Set home surf spot"}
              </label>
              <input
                id="homeSurfSpot"
                inputMode="text"
                autoComplete="off"
                style={S.input}
                placeholder="Search surf spot to set as home"
                value={spotQuery}
                onFocus={() => {
                  // Only show dropdown once the user interacts
                  if ((spotQuery || "").trim()) {
                    setShowSurfSuggestions(true);
                  }
                }}
                onChange={(e) => {
                  const value = e.target.value;
                  setSpotQuery(value);
                  setHomeSurfSpot(value);
                  setHomeSurfSpotKey(null);
                  setShowSurfSuggestions(true);
                }}
              />

              {showSurfSuggestions && hasSurfQuery && (
                <div style={S.suggestionsBox}>
                  {spotSearching && (
                    <div style={S.suggestionRowMuted}>Searching spots…</div>
                  )}

                  {!spotSearching && spotSearchError && (
                    <div style={S.suggestionRowMuted}>{spotSearchError}</div>
                  )}

                  {!spotSearching &&
                    !spotSearchError &&
                    spotResults.length > 0 &&
                    spotResults.map((spot, idx) => {
                      const name =
                        spot.name || spot.spot_name || "Unnamed spot";
                      const subtitle =
                        spot.region ||
                        spot.island ||
                        spot.city ||
                        spot.state ||
                        spot.country ||
                        "";
                      const key =
                        spot.spot_id ||
                        spot.id ||
                        `${name}-${spot.lat}-${spot.lng}-${idx}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          style={S.suggestionRow}
                          onClick={() => handleSelectSurfSpot(spot)}
                        >
                          <div style={{ fontWeight: 600, fontSize: 15 }}>
                            {name}
                          </div>
                          {subtitle && (
                            <div
                              style={{
                                fontSize: 12,
                                color: "#6b7280",
                              }}
                            >
                              {subtitle}
                            </div>
                          )}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          {/* Home Snow Block */}
          <div style={S.favoriteBlock}>
            <div style={S.favoriteHeaderRow}>
              <span style={S.favoriteTitle}>🏔️ Home snow spot</span>
              {homeSnowSpot && (
                <span style={S.favoriteCount}>1 set</span>
              )}
            </div>

            {homeSnowSpot && (
              <div style={S.favoriteChipsRow}>
                <div style={S.favoriteChip}>
                  <span>{homeSnowSpot}</span>
                  <button
                    type="button"
                    style={S.favoriteRemoveBtn}
                    aria-label="Clear home snow spot"
                    onClick={handleClearHomeSnow}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            <div style={S.fieldWrapper}>
              <label htmlFor="homeSnowSpot" style={S.subLabel}>
                {homeSnowSpot ? "Change home snow spot" : "Set home snow spot"}
              </label>
              <input
                id="homeSnowSpot"
                inputMode="text"
                autoComplete="off"
                style={S.input}
                placeholder="Search mountain or resort to set as home"
                value={snowSpotQuery}
                onFocus={() => {
                  if ((snowSpotQuery || "").trim()) {
                    setShowSnowSuggestions(true);
                  }
                }}
                onChange={(e) => {
                  const value = e.target.value;
                  setSnowSpotQuery(value);
                  setHomeSnowSpot(value);
                  setHomeSnowSpotKey(null);
                  setShowSnowSuggestions(true);
                }}
              />

              {showSnowSuggestions && hasSnowQuery && (
                <div style={S.suggestionsBox}>
                  {snowSpotSearching && (
                    <div style={S.suggestionRowMuted}>Searching spots…</div>
                  )}

                  {!snowSpotSearching && snowSearchError && (
                    <div style={S.suggestionRowMuted}>{snowSearchError}</div>
                  )}

                  {!snowSpotSearching &&
                    !snowSearchError &&
                    snowSpotResults.length > 0 &&
                    snowSpotResults.map((spot, idx) => {
                      const name = spot.name || "Unnamed resort";
                      const subtitle =
                        spot.region ||
                        spot.city ||
                        spot.state ||
                        spot.country ||
                        "";
                      const key =
                        spot.spot_id ||
                        spot.id ||
                        `${name}-${spot.lat}-${spot.lng}-${idx}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          style={S.suggestionRow}
                          onClick={() => handleSelectSnowSpot(spot)}
                        >
                          <div style={{ fontWeight: 600, fontSize: 15 }}>
                            {name}
                          </div>
                          {subtitle && (
                            <div
                              style={{
                                fontSize: 12,
                                color: "#6b7280",
                              }}
                            >
                              {subtitle}
                            </div>
                          )}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          {/* FAVORITE SPOTS */}
          <div style={S.sectionLabel}>FAVORITE SPOTS</div>
          <div style={S.sectionHint}>
            Star the surf and snow spots you ride the most. These show on your
            profile and tap through to the map.
          </div>

          {/* Favorite Surf */}
          <div style={S.favoriteBlock}>
            <div style={S.favoriteHeaderRow}>
              <span style={S.favoriteTitle}>🏄 Surf favorites</span>
              {surfFavorites.length > 0 && (
                <span style={S.favoriteCount}>
                  {surfFavorites.length} saved
                </span>
              )}
            </div>

            {surfFavorites.length > 0 && (
              <div style={S.favoriteChipsRow}>
                {surfFavorites.map((fav) => (
                  <div key={fav.id} style={S.favoriteChip}>
                    <span>{fav.name}</span>
                    {fav.region && (
                      <span style={S.favoriteChipRegion}> • {fav.region}</span>
                    )}
                    <button
                      type="button"
                      style={S.favoriteRemoveBtn}
                      aria-label={`Remove ${fav.name} from favorites`}
                      onClick={() => handleRemoveFavorite(fav)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div style={S.fieldWrapper}>
              <label htmlFor="favSurfSpot" style={S.subLabel}>
                Add surf spot
              </label>
              <input
                id="favSurfSpot"
                inputMode="text"
                autoComplete="off"
                style={S.input}
                placeholder="Search surf spot to add"
                value={favSurfQuery}
                onChange={(e) => setFavSurfQuery(e.target.value)}
              />

              {hasFavSurfQuery && (
                <div style={S.suggestionsBox}>
                  {favSurfSearching && (
                    <div style={S.suggestionRowMuted}>Searching spots…</div>
                  )}
                  {!favSurfSearching && favSurfError && (
                    <div style={S.suggestionRowMuted}>{favSurfError}</div>
                  )}
                  {!favSurfSearching &&
                    !favSurfError &&
                    favSurfResults.length > 0 &&
                    favSurfResults.map((spot, idx) => {
                      const name =
                        spot.name || spot.spot_name || "Unnamed spot";
                      const subtitle =
                        spot.region ||
                        spot.island ||
                        spot.city ||
                        spot.state ||
                        spot.country ||
                        "";
                      const key =
                        spot.spot_id ||
                        spot.id ||
                        `${name}-${spot.lat}-${spot.lng}-${idx}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          style={S.suggestionRow}
                          onClick={() =>
                            handleAddFavoriteFromSpot(spot, "surf")
                          }
                        >
                          <div style={{ fontWeight: 600, fontSize: 15 }}>
                            {name}
                          </div>
                          {subtitle && (
                            <div
                              style={{
                                fontSize: 12,
                                color: "#6b7280",
                              }}
                            >
                              {subtitle}
                            </div>
                          )}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          {/* Favorite Snow */}
          <div style={S.favoriteBlock}>
            <div style={S.favoriteHeaderRow}>
              <span style={S.favoriteTitle}>🏔️ Snow favorites</span>
              {snowFavorites.length > 0 && (
                <span style={S.favoriteCount}>
                  {snowFavorites.length} saved
                </span>
              )}
            </div>

            {snowFavorites.length > 0 && (
              <div style={S.favoriteChipsRow}>
                {snowFavorites.map((fav) => (
                  <div key={fav.id} style={S.favoriteChip}>
                    <span>{fav.name}</span>
                    {fav.region && (
                      <span style={S.favoriteChipRegion}> • {fav.region}</span>
                    )}
                    <button
                      type="button"
                      style={S.favoriteRemoveBtn}
                      aria-label={`Remove ${fav.name} from favorites`}
                      onClick={() => handleRemoveFavorite(fav)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div style={S.fieldWrapper}>
              <label htmlFor="favSnowSpot" style={S.subLabel}>
                Add snow spot
              </label>
              <input
                id="favSnowSpot"
                inputMode="text"
                autoComplete="off"
                style={S.input}
                placeholder="Search mountain or resort to add"
                value={favSnowQuery}
                onChange={(e) => setFavSnowQuery(e.target.value)}
              />

              {hasFavSnowQuery && (
                <div style={S.suggestionsBox}>
                  {favSnowSearching && (
                    <div style={S.suggestionRowMuted}>Searching spots…</div>
                  )}
                  {!favSnowSearching && favSnowError && (
                    <div style={S.suggestionRowMuted}>{favSnowError}</div>
                  )}
                  {!favSnowSearching &&
                    !favSnowError &&
                    favSnowResults.length > 0 &&
                    favSnowResults.map((spot, idx) => {
                      const name = spot.name || "Unnamed resort";
                      const subtitle =
                        spot.region ||
                        spot.city ||
                        spot.state ||
                        spot.country ||
                        "";
                      const key =
                        spot.spot_id ||
                        spot.id ||
                        `${name}-${spot.lat}-${spot.lng}-${idx}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          style={S.suggestionRow}
                          onClick={() =>
                            handleAddFavoriteFromSpot(spot, "ski")
                          }
                        >
                          <div style={{ fontWeight: 600, fontSize: 15 }}>
                            {name}
                          </div>
                          {subtitle && (
                            <div
                              style={{
                                fontSize: 12,
                                color: "#6b7280",
                              }}
                            >
                              {subtitle}
                            </div>
                          )}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          <div style={S.row}>
            <button
              type="button"
              style={S.cancel}
              onClick={() => navigate("/profile")}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" style={S.save} disabled={saving}>
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const S = {
  page: {
    minHeight: "100dvh",
    background: "#f9f9f9",
    display: "flex",
    justifyContent: "center",
    alignItems: "flex-start",
    padding: "24px 16px",
    // extra bottom padding so content can scroll above the bottom nav
    paddingBottom:
      "calc(24px + var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom))",
    WebkitTextSizeAdjust: "100%",
  },

  card: {
    background: "#fff",
    padding: 20,
    borderRadius: 14,
    boxShadow: "0 8px 30px rgba(0,0,0,0.06)",
    width: "100%",
    maxWidth: 480,
    marginTop: 8,
    // big enough so Cancel / Save sit clearly above the bottom nav
    paddingBottom:
      "calc(32px + var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom))",
  },

  heading: {
    margin: "4px 0 4px",
    textAlign: "center",
    fontSize: 22,
    lineHeight: 1.25,
    fontWeight: 700,
  },
  subheading: {
    margin: "0 0 18px",
    textAlign: "center",
    fontSize: 14,
    color: "#6b7280",
  },
  sectionLabel: {
    marginTop: 16,
    marginBottom: 6,
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: 0.7,
    textTransform: "uppercase",
    color: "#9ca3af",
  },
  sectionHint: {
    fontSize: 12,
    color: "#9ca3af",
    marginBottom: 8,
  },
  error: {
    marginBottom: 12,
    padding: 12,
    borderRadius: 8,
    background: "#ffe8e8",
    fontSize: 16,
  },
  label: {
    display: "block",
    margin: "6px 0 6px",
    fontWeight: 600,
    fontSize: 15,
    lineHeight: 1.2,
  },
  subLabel: {
    display: "block",
    margin: "4px 0 4px",
    fontWeight: 500,
    fontSize: 13,
    color: "#6b7280",
  },
  fieldWrapper: {
    position: "relative",
    marginBottom: 16,
  },
  input: {
    width: "100%",
    padding: "12px 12px",
    marginBottom: 4,
    borderRadius: 10,
    border: "1px solid #d1d5db",
    fontSize: 17,
    lineHeight: 1.3,
    WebkitAppearance: "none",
    outline: "none",
    backgroundColor: "#ffffff",
  },
  textarea: {
    width: "100%",
    minHeight: 96,
    padding: 12,
    marginBottom: 4,
    borderRadius: 10,
    border: "1px solid #d1d5db",
    fontSize: 17,
    lineHeight: 1.35,
    resize: "vertical",
    WebkitAppearance: "none",
    outline: "none",
    backgroundColor: "#ffffff",
  },
  helpRow: {
    display: "flex",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  helpMuted: {
    fontSize: 11,
    color: "#9ca3af",
  },
  suggestionsBox: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    marginTop: 4,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#ffffff",
    maxHeight: 260,
    overflowY: "auto",
    boxShadow: "0 12px 28px rgba(0,0,0,0.12)",
    zIndex: 20,
  },
  suggestionRow: {
    width: "100%",
    textAlign: "left",
    padding: "8px 10px",
    border: "none",
    background: "transparent",
    cursor: "pointer",
    display: "block",
  },
  suggestionRowMuted: {
    padding: "8px 10px",
    fontSize: 13,
    color: "#6b7280",
  },
  row: {
    display: "flex",
    gap: 12,
    justifyContent: "space-between",
    marginTop: 20,
  },
  cancel: {
    flex: 1,
    background: "#e5e7eb",
    color: "#111827",
    padding: 12,
    border: "none",
    borderRadius: 12,
    cursor: "pointer",
    fontSize: 17,
    lineHeight: 1.2,
    touchAction: "manipulation",
  },
  save: {
    flex: 1,
    background: "#1d4ed8",
    color: "#fff",
    padding: 12,
    border: "none",
    borderRadius: 12,
    cursor: "pointer",
    fontSize: 17,
    lineHeight: 1.2,
    touchAction: "manipulation",
  },

  // Favorites / home spots UI
  favoriteBlock: {
    marginTop: 10,
    marginBottom: 10,
    padding: 10,
    borderRadius: 10,
    background: "#f9fafb",
    border: "1px solid #e5e7eb",
  },
  favoriteHeaderRow: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  favoriteTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: "#111827",
  },
  favoriteCount: {
    fontSize: 11,
    color: "#9ca3af",
  },
  favoriteChipsRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 8,
    marginTop: 4,
  },
  favoriteChip: {
    display: "inline-flex",
    alignItems: "center",
    padding: "4px 8px",
    borderRadius: 999,
    background: "#ecfeff",
    border: "1px solid #bae6fd",
    fontSize: 12,
    color: "#0f172a",
  },
  favoriteChipRegion: {
    marginLeft: 4,
    fontSize: 11,
    color: "#6b7280",
  },
  favoriteRemoveBtn: {
    marginLeft: 6,
    border: "none",
    background: "transparent",
    cursor: "pointer",
    fontSize: 14,
    lineHeight: 1,
    padding: 0,
  },
};
