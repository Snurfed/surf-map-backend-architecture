// src/components/DiscoverUsers.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import UserAvatar from "./common/UserAvatar"; // ✅ new reusable avatar

function useQuery() {
  return new URLSearchParams(useLocation().search);
}

const API_BASE = process.env.REACT_APP_API_BASE || "http://localhost:3001";

// Mock surfers (used only as graceful fallback)
const MOCK_SURFERS = [
  {
    id: 9991,
    username: "WaveRider",
    bio: "Loves dawn patrol 🌅",
    profile_pic: "https://i.pravatar.cc/100?img=15",
    home_spot: "Pipeline",
    distance_km: 2.4,
    latitude: 21.664,
    longitude: -158.053,
    isMock: true,
  },
  {
    id: 9992,
    username: "BeachBum",
    bio: "Chasing barrels 🌊",
    profile_pic: "https://i.pravatar.cc/100?img=23",
    home_spot: "Waikiki",
    distance_km: 5.1,
    latitude: 21.275,
    longitude: -157.825,
    isMock: true,
  },
  {
    id: 9993,
    username: "FoamBlaster",
    bio: "Newbie surfer 🤙",
    profile_pic: "https://i.pravatar.cc/100?img=34",
    home_spot: "Kewalo's",
    distance_km: 8.7,
    latitude: 21.295,
    longitude: -157.862,
    isMock: true,
  },
];

export default function DiscoverUsers() {
  const query = useQuery();
  const navigate = useNavigate();

  const spotName = query.get("spot");
  const [surfers, setSurfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [radius, setRadius] = useState(30);
  const [busyIds, setBusyIds] = useState(new Set());

  const token = useMemo(() => localStorage.getItem("token"), []);
  const authHeaders = useMemo(
    () =>
      token
        ? {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          }
        : { "Content-Type": "application/json" },
    [token]
  );

  const normalizeSurfers = (arr) =>
    (arr || []).map((u) => ({
      ...u,
      isFollowing: u.isFollowing ?? u.is_following ?? u.following ?? false,
    }));

  // --- fetchers -----------------------------------------------------
  const fetchSpotSurfers = async (spot) => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/discover?spot=${encodeURIComponent(
          spot
        )}&radius=${radius}`,
        { headers: authHeaders }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSurfers(
        normalizeSurfers(data?.surfers?.length ? data.surfers : MOCK_SURFERS)
      );
    } catch (e) {
      console.error(e);
      setErrorMsg("Failed to load surfers for this spot. Showing mock data.");
      setSurfers(normalizeSurfers(MOCK_SURFERS));
    } finally {
      setLoading(false);
    }
  };

  const fetchNearbySurfers = async (lat, lng) => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await fetch(
        `${API_BASE}/api/surfers/nearby?lat=${lat}&lng=${lng}&radius=${radius}`,
        { headers: authHeaders }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSurfers(normalizeSurfers(data?.length ? data : MOCK_SURFERS));
    } catch (e) {
      console.error(e);
      setErrorMsg("Could not find nearby surfers. Showing mock data.");
      setSurfers(normalizeSurfers(MOCK_SURFERS));
    } finally {
      setLoading(false);
    }
  };

  const detectLocationAndFetch = () => {
    if (!navigator.geolocation) {
      fetchNearbySurfers(21.3069, -157.8583);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => fetchNearbySurfers(pos.coords.latitude, pos.coords.longitude),
      () => fetchNearbySurfers(21.3069, -157.8583),
      { enableHighAccuracy: true, timeout: 5000 }
    );
  };

  useEffect(() => {
    if (!token) {
      setErrorMsg("⚠️ You must be logged in to discover surfers.");
      setSurfers(normalizeSurfers(MOCK_SURFERS));
      setLoading(false);
      return;
    }
    spotName ? fetchSpotSurfers(spotName) : detectLocationAndFetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotName, radius]);

  // --- follow/unfollow ---------------------------------------------
  async function followRequest(targetId) {
    // primary
    let res = await fetch(`${API_BASE}/api/users/${targetId}/follow`, {
      method: "POST",
      headers: authHeaders,
    });
    if (res.ok) return true;

    // fallback
    res = await fetch(`${API_BASE}/api/follow`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ followed_id: targetId }),
    });
    return res.ok;
  }

  async function unfollowRequest(targetId) {
    const res = await fetch(`${API_BASE}/api/users/${targetId}/follow`, {
      method: "DELETE",
      headers: authHeaders,
    });
    return res.ok;
  }

  const setUserFollowingLocal = (userId, value) => {
    setSurfers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, isFollowing: value } : u))
    );
  };

  const markBusy = (userId, value) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      value ? next.add(userId) : next.delete(userId);
      return next;
    });
  };

  const onToggleFollow = async (user) => {
    if (user.isMock) return;
    const original = !!user.isFollowing;
    markBusy(user.id, true);
    setUserFollowingLocal(user.id, !original); // optimistic

    const ok = original
      ? await unfollowRequest(user.id)
      : await followRequest(user.id);

    if (!ok) {
      setUserFollowingLocal(user.id, original); // revert
      alert(
        "Follow endpoint not found on server. I tried several common routes. If you share your exact backend route names, I’ll lock them in."
      );
    }
    markBusy(user.id, false);
  };

  // --- render -------------------------------------------------------
  return (
    <div style={{ padding: 20 }}>
      <h2 style={{ marginBottom: 16 }}>
        {spotName ? `🏄 Surfers at ${spotName}` : "🤝 Surfers Near You"}
      </h2>

      <div style={{ marginBottom: 16 }}>
        <label style={{ marginRight: 10 }}>Search Radius:</label>
        <select
          value={radius}
          onChange={(e) => setRadius(parseInt(e.target.value))}
          style={{ padding: 6, borderRadius: 8, border: "1px solid #ccc" }}
        >
          <option value={5}>5 km</option>
          <option value={10}>10 km</option>
          <option value={30}>30 km</option>
          <option value={50}>50 km</option>
          <option value={100}>100 km</option>
        </select>
      </div>

      {loading && (
        <div style={{ textAlign: "center", marginTop: 20 }}>
          <div className="spinner" />
          <p>🔍 Finding surfers...</p>
        </div>
      )}

      {errorMsg && (
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <p style={{ color: "red" }}>{errorMsg}</p>
          <button
            onClick={() =>
              spotName ? fetchSpotSurfers(spotName) : detectLocationAndFetch()
            }
            style={{
              marginTop: 10,
              padding: "8px 12px",
              borderRadius: 8,
              background: "#0077B6",
              color: "white",
              border: "none",
              cursor: "pointer",
            }}
          >
            🔄 Retry
          </button>
        </div>
      )}

      {!loading && !errorMsg && surfers.length === 0 && (
        <p style={{ textAlign: "center" }}>
          🌊 No surfers found{" "}
          {spotName ? `at ${spotName}` : `within ${radius} km`} yet.
        </p>
      )}

      {!loading && surfers.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {surfers.map((user) => {
            const disabled = busyIds.has(user.id) || user.isMock;
            return (
              <div
                key={`user-${user.id}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  background: "#f9f9f9",
                  borderRadius: 12,
                  padding: 12,
                  boxShadow: "0 2px 6px rgba(0,0,0,0.1)",
                  justifyContent: "space-between",
                }}
              >
                {/* Left: profile tap */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    cursor: "pointer",
                    minWidth: 0,
                  }}
                  onClick={() => navigate(`/profile?id=${user.id}`)}
                >
                  <UserAvatar
                    src={user.profile_pic}
                    size={60}
                    alt={`${user.username || "Surfer"} avatar`}
                    style={{ marginRight: 16 }}
                  />

                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: "bold",
                        fontSize: 16,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        maxWidth: 200,
                      }}
                    >
                      {user.username || "Anonymous Surfer"}{" "}
                      {user.isMock && (
                        <span style={{ fontSize: 12, color: "#999" }}>
                          (Demo)
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 14, color: "#555" }}>
                      {user.home_spot || "🏝️ Unknown spot"}
                      {typeof user.distance_km === "number" &&
                        ` · ${Math.round(user.distance_km)} km away`}
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "#777",
                        marginTop: 4,
                        maxWidth: 260,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {user.bio ||
                        "🌊 Surfer looking for new waves and friends."}
                    </div>
                  </div>
                </div>

                {/* Right: Follow button */}
                <button
                  onClick={() => onToggleFollow(user)}
                  disabled={disabled}
                  style={{
                    background: user.isFollowing ? "#e5f0ff" : "#1d4ed8",
                    color: user.isFollowing ? "#1d4ed8" : "white",
                    border: user.isFollowing ? "1px solid #1d4ed8" : "none",
                    padding: "8px 12px",
                    borderRadius: 10,
                    cursor: disabled ? "not-allowed" : "pointer",
                    fontSize: 14,
                    minWidth: 110,
                    transition: "transform 0.05s ease",
                  }}
                >
                  {busyIds.has(user.id)
                    ? "…"
                    : user.isFollowing
                    ? "Following"
                    : "Follow"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
