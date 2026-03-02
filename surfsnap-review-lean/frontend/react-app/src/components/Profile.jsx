// src/components/Profile.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import ReelViewer from "./ReelViewer";
import defaultProfilePic from "../assets/default-profile.png";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/* ------------------------ helpers ------------------------ */
const getProfilePicUrl = (path) => {
  if (!path) return defaultProfilePic;
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}/${String(path).replace(/^\/+/, "")}`;
};

const getMediaUrl = (path) => {
  if (!path) return "";
  if (/^(blob:|data:|https?:)/i.test(path)) return path;
  const clean = String(path).replace(/^\/+/, "");
  return `${API_BASE}/${clean}`;
};

const extOf = (u) =>
  (String(u).split("?")[0].split("#")[0].split(".").pop() || "")
    .trim()
    .toLowerCase();

const VIDEO_EXTS = ["mp4", "mov", "webm", "m4v", "m3u8"];
const WEB_IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
const NON_WEB_IMAGE_EXTS = ["heic", "heif"];

const isVideoExt = (e) => VIDEO_EXTS.includes(e);
const isWebImageExt = (e) => WEB_IMAGE_EXTS.includes(e);
const isNonWebImageExt = (e) => NON_WEB_IMAGE_EXTS.includes(e);

const guessMediaType = (url) => {
  const e = extOf(url);
  if (isVideoExt(e)) return "video/*";
  if (isWebImageExt(e) || isNonWebImageExt(e)) return "image/*";
  return "";
};

function buildThumbCandidates(url) {
  const e = extOf(url);
  const noQuery = String(url).split("#")[0];
  const base = noQuery.replace(/\.[^./?#]+$/, "");
  const list = [];
  if (isVideoExt(e)) {
    ["jpg", "jpeg", "png", "webp"].forEach((x) => list.push(`${base}.${x}`));
    ["-thumb", "_thumb", ".thumb"].forEach((s) =>
      ["jpg", "jpeg", "png", "webp"].forEach((x) => list.push(`${base}${s}.${x}`))
    );
  } else if (isWebImageExt(e)) {
    list.push(url);
  }
  return Array.from(new Set(list));
}

/* ---------- spot identity + display helpers (for favorites) ---------- */
const slug = (s = "") =>
  String(s)
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ensureSpotId = (s = {}) =>
  s.spot_id ||
  s.id ||
  (s.name && Number.isFinite(+s.lat) && Number.isFinite(+s.lng)
    ? `${slug(s.name)}_${Number(s.lat).toFixed(4)}_${Number(s.lng).toFixed(4)}`
    : slug(s.name || ""));

const formatLatLng = (s = {}) =>
  [s.lat, s.lng].every((v) => v !== undefined && v !== null)
    ? `${Number(s.lat).toFixed(4)}, ${Number(s.lng).toFixed(4)}`
    : "";

const spotSubtitle = (s = {}) =>
  s.region || s.island || s.city || s.state || s.country || formatLatLng(s);

/* ------------------------ follower/following normalization ------------------------ */
function normalizePerson(x) {
  if (x == null) return null;
  if (typeof x === "string") return { id: null, username: x, profile_pic: "" };

  const id =
    x.id ??
    x.user_id ??
    x.follower_id ??
    x.followed_id ??
    x.owner_id ??
    null;

  const username = x.username ?? x.handle ?? x.name ?? "User";
  const profile_pic =
    x.profile_pic ?? x.avatar_url ?? x.avatar ?? x.photo ?? "";

  return { id, username, profile_pic };
}

function normalizePeople(arr) {
  const list = Array.isArray(arr) ? arr.map(normalizePerson).filter(Boolean) : [];
  const seen = new Set();
  const out = [];
  for (const p of list) {
    const key = p.id ? `id:${p.id}` : `name:${p.username}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/* ------------------------ thumbnail tile ------------------------ */
function ProfileThumb({ post, index, onOpen, isOwn, onEdit, onDelete }) {
  const containerRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [hoverPreview, setHoverPreview] = useState(false);

  const rawUrl = getMediaUrl(post.video_url || post.image_url || "");
  const bust = post.updated_at || post.upload_time || post.created_at || "";

  const ext = useMemo(() => extOf(rawUrl), [rawUrl]);

  const fileCandidates = useMemo(() => {
    const list = [];
    if (post.thumbnail_url) list.push(getMediaUrl(post.thumbnail_url));
    buildThumbCandidates(rawUrl).forEach((u) => list.push(getMediaUrl(u)));
    return list.map((u) =>
      bust ? `${u}${u.includes("?") ? "&" : "?"}v=${encodeURIComponent(bust)}` : u
    );
  }, [rawUrl, bust, post.thumbnail_url]);

  const [idx, setIdx] = useState(0);
  const [serverThumbUrl, setServerThumbUrl] = useState(null);
  const [triedServer, setTriedServer] = useState(false);

  useEffect(() => {
    setIdx(0);
    setServerThumbUrl(null);
    setTriedServer(false);
  }, [rawUrl]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "250px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || triedServer) return;
    const needServer =
      (isVideoExt(ext) && idx >= fileCandidates.length) || isNonWebImageExt(ext);
    if (!needServer) return;

    const path = (() => {
      try {
        const abs = new URL(rawUrl);
        const base = new URL(API_BASE);
        return abs.origin === base.origin ? abs.pathname : rawUrl;
      } catch {
        return rawUrl;
      }
    })();

    const url = `${API_BASE}/api/thumb?src=${encodeURIComponent(path)}`;
    setServerThumbUrl(url);
    setTriedServer(true);
  }, [visible, triedServer, ext, idx, fileCandidates.length, rawUrl]);

  const imgSrc = idx < fileCandidates.length ? fileCandidates[idx] : serverThumbUrl;
  const canInlinePreview = ["mp4", "webm", "m4v", "mov"].includes(ext);

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => onOpen(index)}
        onMouseEnter={() => setHoverPreview(true)}
        onMouseLeave={() => setHoverPreview(false)}
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "1/1",
          borderRadius: 8,
          overflow: "hidden",
          border: "none",
          padding: 0,
          cursor: "pointer",
          background: "#0b1a24",
        }}
        aria-label="Open media"
      >
        {visible && imgSrc ? (
          <>
            <img
              src={imgSrc}
              alt="post"
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
              onError={() => {
                if (idx < fileCandidates.length) setIdx((i) => i + 1);
                else setServerThumbUrl(null);
              }}
              loading="lazy"
              decoding="async"
            />
            {canInlinePreview && hoverPreview && (
              <video
                src={rawUrl}
                playsInline
                muted
                loop
                autoPlay
                preload="metadata"
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
              />
            )}
          </>
        ) : (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background:
                "linear-gradient(135deg, rgba(0,180,216,0.22), rgba(0,180,216,0.08))",
              color: "#fff",
              fontSize: 26,
            }}
          >
            <span role="img" aria-label="video">🎬</span>
          </div>
        )}
      </button>

      {isOwn && (
        <div style={styles.itemToolbar}>
          <button
            title="Edit"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(post);
            }}
            style={styles.toolbarBtn}
          >
            ✏️
          </button>
          <button
            title="Delete"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(post);
            }}
            style={styles.toolbarBtn}
          >
            🗑
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------ page ------------------------ */
function Profile() {
  const navigate = useNavigate();
  const location = useLocation();
  const { userId: paramUserId, username: handleParam } = useParams();
  const q = new URLSearchParams(location.search);
  const legacyQueryId = q.get("id"); // back-compat support

  const fileInputRef = useRef(null);

  const [user, setUser] = useState(null);
  const [loggedInUserId, setLoggedInUserId] = useState(null);
  const [targetUserId, setTargetUserId] = useState(null);
  const [isOwnProfile, setIsOwnProfile] = useState(false);

  const [posts, setPosts] = useState([]);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followers, setFollowers] = useState([]);
  const [following, setFollowing] = useState([]);

  // ⭐ favorites are objects: { id(UI), server_id, spot_id?, name, lat, lng, region }
  const [favorites, setFavorites] = useState([]);

  // inline viewer
  const [showViewer, setShowViewer] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);

  // followers/following modals
  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [showFollowingModal, setShowFollowingModal] = useState(false);

  const token = localStorage.getItem("token") || null;

  /* -------- Resolve which user to show (self, :userId, or @handle) -------- */
  useEffect(() => {
    let cancelled = false;

    const resolve = async () => {
      // If you rely on PrivateRoute, you don't need to force-navigate on missing token.
      if (!token) {
        // show nothing; PrivateRoute should prevent unauth access
        return;
      }

      try {
        // who am I?
        const meRes = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!meRes.ok) return;
        const me = await meRes.json();
        if (cancelled) return;
        setLoggedInUserId(me.id ?? null);

        // 1) /@:username
        if (handleParam) {
          const uRes = await fetch(
            `${API_BASE}/api/users/lookup?username=${encodeURIComponent(handleParam)}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (uRes.ok) {
            const u = await uRes.json();
            if (!cancelled) {
              const tid = Number(u.id) || null;
              setTargetUserId(tid);
              setIsOwnProfile(tid != null && String(tid) === String(me.id));
            }
            return;
          }
        }

        // 2) /profile/:userId
        const numericParamId = Number(paramUserId);
        if (Number.isFinite(numericParamId) && numericParamId > 0) {
          if (!cancelled) {
            setTargetUserId(numericParamId);
            setIsOwnProfile(String(numericParamId) === String(me.id));
          }
          return;
        }

        // 3) ?id= (legacy)
        const legacyIdNum = Number(legacyQueryId);
        if (Number.isFinite(legacyIdNum) && legacyIdNum > 0) {
          if (!cancelled) {
            setTargetUserId(legacyIdNum);
            setIsOwnProfile(String(legacyIdNum) === String(me.id));
          }
          return;
        }

        // 4) /profile (self)
        if (!cancelled) {
          setTargetUserId(Number(me.id) || null);
          setIsOwnProfile(true);
        }
      } catch {
        // leave as null; render a soft error below
      }
    };

    resolve();
    return () => {
      cancelled = true;
    };
  }, [token, handleParam, paramUserId, legacyQueryId]);

  /* -------- Fetch profile data (user, media, favorites, follow state) -------- */
  useEffect(() => {
    let cancelled = false;
    if (!token || !targetUserId) return;

    (async () => {
      try {
        // profile
        const profileRes = await fetch(`${API_BASE}/api/user/${targetUserId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!profileRes.ok) return;
        const profile = await profileRes.json();
        if (cancelled) return;
        setUser(profile);

        // media
        const mediaUrl =
          isOwnProfile
            ? `${API_BASE}/api/user-videos`
            : `${API_BASE}/api/user-videos/${targetUserId}`;

        const mediaRes = await fetch(mediaUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const raw = mediaRes.ok ? await mediaRes.json() : [];
        const list = Array.isArray(raw) ? raw : [];
        list.sort(
          (a, b) =>
            new Date(b.upload_time || b.created_at || 0) -
            new Date(a.upload_time || a.created_at || 0)
        );
        if (!cancelled) setPosts(list);

        // follow state (only when not own)
        if (!isOwnProfile) {
          const fRes = await fetch(`${API_BASE}/api/is-following/${targetUserId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (fRes.ok && !cancelled) {
            const d = await fRes.json();
            setIsFollowing(!!d.isFollowing);
          }
        }

        // ⭐ favorites
        const favUrl = isOwnProfile
          ? `${API_BASE}/api/favorites`
          : `${API_BASE}/api/favorites/${targetUserId}`;
        const favRes = await fetch(favUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (favRes.ok && !cancelled) {
          const d = await favRes.json();
          const arr = Array.isArray(d) ? d : d.favorites || [];

          const norm = arr
            .map((x) => {
              if (typeof x === "string") {
                return {
                  server_id: null,
                  spot_id: null,
                  name: x,
                  lat: null,
                  lng: null,
                  region: null,
                };
              }

              const name = x.spot_name ?? x.name ?? "";
              const latRaw = x.lat ?? x.latitude ?? null;
              const lngRaw = x.lng ?? x.longitude ?? null;
              const lat = latRaw !== null && +latRaw !== 0 ? +latRaw : null;
              const lng = lngRaw !== null && +lngRaw !== 0 ? +lngRaw : null;
              const region =
                x.region ?? x.island ?? x.city ?? x.state ?? x.country ?? null;

              const server_id = x.id ?? null;
              const spot_id = x.spot_id ?? null;
              const id = ensureSpotId({ id: server_id, spot_id, name, lat, lng });

              return { id, server_id, spot_id, name, lat, lng, region };
            })
            .filter((s) => s.name);

          const seen = new Set();
          const out = [];
          for (const f of norm) {
            if (!seen.has(f.id)) {
              seen.add(f.id);
              out.push(f);
            }
          }
          setFavorites(out);
        } else if (!cancelled) {
          setFavorites([]);
        }
      } catch (e) {
        console.error("Profile load error:", e);
        if (!cancelled) {
          setUser(null);
          setPosts([]);
          setFavorites([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, targetUserId, isOwnProfile]);

  // Followers/following lists
  useEffect(() => {
    if (!token || !user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const [a, b] = await Promise.all([
          fetch(`${API_BASE}/api/user/${user.id}/followers`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(`${API_BASE}/api/user/${user.id}/following`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        if (a.ok && !cancelled) setFollowers(normalizePeople(await a.json()));
        if (b.ok && !cancelled) setFollowing(normalizePeople(await b.json()));
      } catch (e) {
        console.error("Follower list fetch failed:", e);
        if (!cancelled) {
          setFollowers([]);
          setFollowing([]);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [token, user?.id]);

  const handleProfilePicClick = () => {
    if (isOwnProfile && fileInputRef.current) fileInputRef.current.click();
  };

  const handleProfilePicUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!token) return;
    const fd = new FormData();
    fd.append("profilePic", file);
    try {
      const res = await fetch(`${API_BASE}/api/upload-profile-pic`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json();
      if (res.ok && data.profilePicUrl) {
        setUser((prev) => ({ ...prev, profile_pic: data.profilePicUrl }));
      } else {
        alert("Failed to upload profile picture");
      }
    } catch {
      alert("Error uploading profile picture");
    }
  };

  // follow/unfollow (toggle)
  const handleFollow = async () => {
    if (!token || !user?.id) return;

    const method = isFollowing ? "DELETE" : "POST";
    const res = await fetch(`${API_BASE}/api/users/${user.id}/follow`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.ok) {
      setIsFollowing(!isFollowing);
      // refresh followers list
      const a = await fetch(`${API_BASE}/api/user/${user.id}/followers`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (a.ok) setFollowers(normalizePeople(await a.json()));
    }
  };

  const openViewer = (i) => {
    setCurrentIndex(i);
    setShowViewer(true);
  };
  const closeViewer = () => setShowViewer(false);

  /* ---------- FAVORITES ---------- */
  const MAP_ROUTE = "/";
  const goToSpotOnMap = (fav) => {
    if (!fav) return;
    const spotId =
      fav.spot_id ||
      (fav.name && Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)
        ? `${slug(fav.name)}_${Number(fav.lat).toFixed(4)}_${Number(fav.lng).toFixed(4)}`
        : "");

    try {
      if (spotId) localStorage.setItem("mapFocusSpotId", spotId);
      if (fav.name) localStorage.setItem("mapFocusSpot", fav.name);
      if (Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)) {
        localStorage.setItem("mapFocusLat", String(+fav.lat));
        localStorage.setItem("mapFocusLng", String(+fav.lng));
      }
      if (fav.region) localStorage.setItem("mapFocusRegion", fav.region);
    } catch {}

    const qs = new URLSearchParams();
    if (spotId) qs.set("spotId", spotId);
    if (fav.name) qs.set("spotName", fav.name);
    if (Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)) {
      qs.set("lat", String(+fav.lat));
      qs.set("lng", String(+fav.lng));
    }
    if (fav.region) qs.set("region", fav.region);

    navigate(`${MAP_ROUTE}${qs.toString() ? `?${qs.toString()}` : ""}`);
  };

  const removeFavorite = async (fav) => {
    if (!fav) return;
    const prev = favorites;
    setFavorites((f) => f.filter((x) => x.id !== fav.id)); // optimistic

    if (!token) return;

    try {
      let res;
      if (fav.server_id) {
        res = await fetch(
          `${API_BASE}/api/favorites/${encodeURIComponent(fav.server_id)}`,
          { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }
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
          }),
        });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.warn("Remove favorite failed:", e);
      setFavorites(prev); // rollback
      alert("Couldn’t remove from favorites. Please try again.");
    }
  };

  // owner only: delete media
  const handleDelete = async (item) => {
    if (!window.confirm("Delete this media? This cannot be undone.")) return;
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/api/media/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const t = await res.text();
        return alert(`Could not delete.\n${t}`);
      }
      setPosts((prev) => prev.filter((p) => p.id !== item.id));
    } catch (e) {
      console.error(e);
      alert("Network error deleting media.");
    }
  };

  // owner only: EDIT
  const handleEdit = (item) => {
    const mediaUri = getMediaUrl(item.video_url || item.image_url || "");
    const mediaType = guessMediaType(mediaUri);

    try {
      localStorage.setItem(
        "editDraft",
        JSON.stringify({
          id: item.id,
          item,
          mediaUri,
          mediaType,
          ts: Date.now(),
        })
      );
    } catch {}

    const targetPath = "/upload";
    const search = `?edit=1&id=${encodeURIComponent(item.id)}`;
    navigate(`${targetPath}${search}`, {
      state: {
        mode: "edit",
        edit: true,
        editMode: true,
        existingId: item.id,
        item,
        mediaUri,
        mediaType,
        spotName: item.spot_name || "",
        caption: item.caption || "",
        from: "profile",
      },
    });
  };

  // open another user's profile (or own) — use /profile/:id (no more ?id=)
  const openUserProfile = (person) => {
    if (!person) return;
    const id = person.id;
    if (!id) return;
    if (String(id) === String(loggedInUserId)) navigate("/profile");
    else navigate(`/profile/${id}`);
    setShowFollowersModal(false);
    setShowFollowingModal(false);
  };

  if (!targetUserId) {
    return (
      <div style={{ padding: 16 }}>
        {token ? "Loading profile…" : "Please sign in to view profiles."}
      </div>
    );
  }

  if (!user) return <div>Loading profile...</div>;

  return (
    <div style={styles.pageWrapper}>
      <div style={styles.scrollContainer}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={handleProfilePicUpload}
        />

        {/* Header */}
        <div style={styles.headerCard}>

          {isOwnProfile && (
            <button
              onClick={() => navigate("/settings")}
              title="Settings"
              aria-label="Settings"
              style={styles.settingsIconBtn}
            >
              ⚙️
            </button>
          )}

          <div style={styles.headerTop}>
            <img
              src={getProfilePicUrl(user.profile_pic)}
              alt="Profile"
              style={styles.profileImage}
              onClick={handleProfilePicClick}
              onError={(e) => {
                e.currentTarget.src = defaultProfilePic;
              }}
            />
            <div style={styles.userInfo}>
              <h2 style={styles.username}>{user.username || "Unnamed Surfer"}</h2>
              <p style={styles.bio}>{user.bio || "🌊 Surfer / Creator"}</p>
              {user.home_spot && <p style={styles.homeSpot}>🏝️ {user.home_spot}</p>}

              {isOwnProfile ? (
                <div style={{ marginTop: 8 }}>
                  <button
                    style={styles.inboxButton}
                    onClick={() => navigate("/chat/inbox")}
                    title="Open your inbox"
                  >
                    📬 Inbox
                  </button>
                </div>
              ) : (
                <div style={styles.followRow}>
                  <button
                    style={styles.followButton}
                    onClick={handleFollow}
                    disabled={isFollowing}
                  >
                    {isFollowing ? "Following" : "Follow"}
                  </button>
                  <button
                    style={styles.messageButton}
                    onClick={() => navigate(`/chat/user/${user.id}`)}
                    title="Message user"
                  >
                    Message
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Followers / Following */}
          <div style={styles.followStats}>
            <button
              onClick={() => setShowFollowersModal(true)}
              style={styles.statButton}
            >
              <strong>{followers.length}</strong>
              <br />
              <span>Followers</span>
            </button>
            <button
              onClick={() => setShowFollowingModal(true)}
              style={styles.statButton}
            >
              <strong>{following.length}</strong>
              <br />
              <span>Following</span>
            </button>
          </div>
        </div>

        {/* ⭐ Favorite Spots */}
        <div style={styles.favoritesCard}>
          <div
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
          >
            <h3 style={{ margin: 0, fontSize: 16 }}>⭐ Favorite Spots</h3>
            {!isOwnProfile && (
              <span style={{ fontSize: 12, color: "#888" }}>
                Viewing {user.username}'s favorites
              </span>
            )}
          </div>

          <div style={styles.favoriteChipsWrap}>
            {favorites.length === 0 ? (
              <p style={{ color: "#777", margin: "8px 0 0" }}>No favorites yet.</p>
            ) : (
              favorites.map((fav) => {
                const subtitle = spotSubtitle(fav);
                return (
                  <div
                    key={fav.id}
                    onClick={() => goToSpotOnMap(fav)}
                    style={styles.favoriteChip}
                    title={`Show ${fav.name} on map${subtitle ? " • " + subtitle : ""}`}
                  >
                    <span>⭐ {fav.name}</span>
                    {subtitle && (
                      <span style={{ marginLeft: 8, fontSize: 11, color: "#4b5563" }}>
                        • {subtitle}
                      </span>
                    )}

                    {isOwnProfile && (
                      <button
                        type="button"
                        aria-label={`Remove ${fav.name} from favorites`}
                        title="Remove from favorites"
                        style={styles.favoriteRemoveBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFavorite(fav);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Media Grid */}
        <div style={styles.grid}>
          {posts.length === 0 && (
            <p
              style={{
                textAlign: "center",
                width: "100%",
                marginTop: 20,
                color: "#777",
              }}
            >
              No media yet.
            </p>
          )}
          {posts.map((post, i) => (
            <div
              key={post.id ?? `${i}-${post.video_url || post.image_url}`}
              style={styles.gridItem}
            >
              <ProfileThumb
                post={post}
                index={i}
                onOpen={openViewer}
                isOwn={isOwnProfile}
                onEdit={handleEdit}
                onDelete={handleDelete}
              />
            </div>
          ))}
        </div>
      </div>

      {isOwnProfile && (
        <button
          style={styles.uploadFloatingButton}
          onClick={() => navigate("/upload-screen", { state: { autoOpen: true } })}
          title="Upload"
        >
          ➕
        </button>
      )}

      <div style={styles.bottomNav}>
        <button onClick={() => navigate("/")}>🏄 Map</button>
        <button onClick={() => navigate("/discover")}>🔍 Discover</button>
        {isOwnProfile && <button onClick={() => navigate("/chat/inbox")}>📬 Inbox</button>}
        {isOwnProfile && <button onClick={() => navigate("/edit-profile")}>✏️ Edit</button>}
        {isOwnProfile && <button onClick={() => navigate("/settings")}>⚙️ Settings</button>}

        {isOwnProfile && (
          <button
            onClick={() => {
              localStorage.removeItem("token");
              navigate("/");
            }}
          >
            🚪 Logout
          </button>
        )}
      </div>

      {/* Overlay viewer */}
      {showViewer && posts[currentIndex] && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,.95)",
            zIndex: 1000,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeViewer();
          }}
        >
          <div
            style={{ position: "absolute", inset: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            <ReelViewer item={posts[currentIndex]} onClose={closeViewer} />
          </div>
        </div>
      )}

      {/* Followers / Following modals */}
      {showFollowersModal && (
        <div style={styles.lightModalBackdrop} onClick={() => setShowFollowersModal(false)}>
          <div style={styles.lightModal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Followers</h3>
            <div style={styles.peopleList}>
              {followers.length === 0 ? (
                <p style={{ color: "#666" }}>No followers yet.</p>
              ) : (
                followers.map((p, idx) => (
                  <button
                    key={(p.id ?? p.username ?? "u") + "-" + idx}
                    style={styles.personRow}
                    onClick={() => openUserProfile(p)}
                    disabled={!p.id}
                    title={p.id ? `Open @${p.username}` : ""}
                  >
                    <img
                      src={getProfilePicUrl(p.profile_pic)}
                      alt={`${p.username}'s avatar`}
                      onError={(e) => {
                        e.currentTarget.src = defaultProfilePic;
                      }}
                      style={styles.personAvatar}
                    />
                    <div style={{ display: "flex", flexDirection: "column" }}>
                      <span style={styles.personName}>@{p.username || "User"}</span>
                    </div>
                    {p.id && <span aria-hidden style={styles.personChevron}>›</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showFollowingModal && (
        <div style={styles.lightModalBackdrop} onClick={() => setShowFollowingModal(false)}>
          <div style={styles.lightModal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Following</h3>
            <div style={styles.peopleList}>
              {following.length === 0 ? (
                <p style={{ color: "#666" }}>Not following anyone yet.</p>
              ) : (
                following.map((p, idx) => (
                  <button
                    key={(p.id ?? p.username ?? "u") + "-" + idx}
                    style={styles.personRow}
                    onClick={() => openUserProfile(p)}
                    disabled={!p.id}
                    title={p.id ? `Open @${p.username}` : ""}
                  >
                    <img
                      src={getProfilePicUrl(p.profile_pic)}
                      alt={`${p.username}'s avatar`}
                      onError={(e) => {
                        e.currentTarget.src = defaultProfilePic;
                      }}
                      style={styles.personAvatar}
                    />
                    <div style={{ display: "flex", flexDirection: "column" }}>
                      <span style={styles.personName}>@{p.username || "User"}</span>
                    </div>
                    {p.id && <span aria-hidden style={styles.personChevron}>›</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------ styles ------------------------ */
const ACCENT = "#00B4D8";

const styles = {
  pageWrapper: {
    height: "100vh",
    display: "flex",
    flexDirection: "column",
    background: "#f9f9f9",
  },
  scrollContainer: { flex: 1, overflowY: "auto", paddingBottom: 120 },
  headerCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 20,
    margin: 15,
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
    position: "relative",
  },
  settingsIconBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 36,
    height: 36,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },

  headerTop: { display: "flex", gap: 15, alignItems: "center" },
  profileImage: {
    width: 90,
    height: 90,
    objectFit: "cover",
    borderRadius: "50%",
    border: `3px solid ${ACCENT}`,
    cursor: "pointer",
  },
  userInfo: { flex: 1 },
  username: { fontSize: 20, fontWeight: "bold", margin: "0 0 5px 0" },
  bio: { fontSize: 14, color: "#555", marginBottom: 4 },
  homeSpot: { fontSize: 13, color: "#777", marginBottom: 6 },

  followRow: { display: "flex", gap: 8 },

  followButton: {
    padding: "6px 12px",
    background: ACCENT,
    color: "#fff",
    border: "none",
    borderRadius: 20,
    fontSize: 13,
    cursor: "pointer",
  },
  messageButton: {
    padding: "6px 12px",
    background: "transparent",
    color: ACCENT,
    border: `1.5px solid ${ACCENT}`,
    borderRadius: 20,
    fontSize: 13,
    cursor: "pointer",
  },

  followStats: {
    display: "flex",
    justifyContent: "space-evenly",
    paddingTop: 10,
    borderTop: "1px solid #eee",

  },
  statButton: {
    background: "transparent",
    border: "none",
    cursor: "pointer",
    textAlign: "center",
    color: "#333",
    fontSize: 14,
    lineHeight: 1.4,
  },

  /* ⭐ favorites */
  favoritesCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    margin: "0 15px 10px 15px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },
  favoriteChipsWrap: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  favoriteChip: {
    position: "relative",
    padding: "6px 28px 6px 10px",
    background: "#E6F8FD",
    color: "#0B6B88",
    borderRadius: 18,
    fontSize: 13,
    cursor: "pointer",
    border: "1px solid #BDEAF7",
    userSelect: "none",
  },
  favoriteRemoveBtn: {
    position: "absolute",
    top: -8,
    right: -8,
    width: 22,
    height: 22,
    borderRadius: "50%",
    border: "1px solid #d1d5db",
    background: "#fff",
    color: "#111",
    fontWeight: 700,
    lineHeight: "18px",
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    boxShadow: "0 1px 3px rgba(0,0,0,0.12)",
  },

  /* grid */
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))",
    gap: 4,
    padding: 10,
  },
  gridItem: {
    position: "relative",
    width: "100%",
    aspectRatio: "1/1",
    borderRadius: 8,
    overflow: "hidden",
  },

  /* owner edit/delete toolbar */
  itemToolbar: {
    position: "absolute",
    top: 6,
    right: 6,
    display: "flex",
    gap: 4,
    zIndex: 5,
  },
  toolbarBtn: {
    border: "none",
    borderRadius: 8,
    padding: "4px 6px",
    background: "rgba(0,0,0,0.5)",
    color: "#fff",
    cursor: "pointer",
    fontSize: 12,
  },

  uploadFloatingButton: {
    position: "fixed",
    bottom: 80,
    right: 20,
    background: "#00B4D8",
    color: "white",
    fontSize: 28,
    borderRadius: "50%",
    border: "none",
    width: 55,
    height: 55,
    cursor: "pointer",
    boxShadow: "0px 4px 10px rgba(0,0,0,0.2)",
    zIndex: 10,
  },
  bottomNav: {
    position: "fixed",
    bottom: 0,
    left: 0,
    width: "100%",
    background: "#fff",
    borderTop: "1px solid #eee",
    display: "flex",
    justifyContent: "space-around",
    padding: "10px 0",
    boxShadow: "0 -2px 5px rgba(0,0,0,0.05)",
    zIndex: 10,
  },

  /* lightweight modal + people list */
  lightModalBackdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.4)",
    zIndex: 1200,
    display: "grid",
    placeItems: "center",
  },
  lightModal: {
    width: "90vw",
    maxWidth: 420,
    maxHeight: "75vh",
    overflowY: "auto",
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
  },
  peopleList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    marginTop: 8,
  },
  personRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    width: "100%",
    padding: "8px 10px",
    background: "#f7f7f9",
    border: "1px solid #eee",
    borderRadius: 10,
    cursor: "pointer",
    textAlign: "left",
  },
  personAvatar: {
    width: 38,
    height: 38,
    borderRadius: "50%",
    objectFit: "cover",
    flex: "0 0 auto",
  },
  personName: {
    fontSize: 14,
    color: "#0f172a",
    fontWeight: 600,
  },
  personChevron: {
    marginLeft: "auto",
    opacity: 0.45,
    fontSize: 20,
    lineHeight: 1,
  },
};

export default Profile;
