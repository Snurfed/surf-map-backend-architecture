// src/components/PublicProfile.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import ReelViewer from "./ReelViewer";
import defaultProfilePic from "../assets/default-profile.png";
import { useSettings } from "./settings/SettingsProvider";

/* ------------------------ env ------------------------ */
const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/* ------------------------ helpers ------------------------ */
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
  } else if (isWebImageExt(e)) list.push(url);
  return Array.from(new Set(list));
}

/* ------------------------ profile normalization ------------------------ */
function normalizeProfile(p) {
  if (!p) return null;
  return {
    id: p.id,
    username: p.username,
    bio: p.bio || "",
    home_spot: p.home_spot || null,
    profile_pic: p.profile_pic || p.avatar_url || null,
    is_private: p.is_private ?? p.private_account ?? p.isPrivate ?? p.privateAccount,
    last_seen_at: p.last_seen_at ?? p.lastSeenAt ?? p.last_active ?? p.lastActiveAt ?? null,
    is_online: p.is_online ?? p.isOnline ?? false,
    settings: p.settings ?? null,
  };
}

/* ------------------------ privacy helpers ------------------------ */
const coerceBool = (v, def = false) => {
  if (v === undefined || v === null) return def;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "1", "yes", "y"].includes(s)) return true;
    if (["false", "0", "no", "n"].includes(s)) return false;
  }
  return !!v;
};

const readPrivacy = (p = {}) => ({
  isPrivate: coerceBool(
    p.isPrivate ?? p.privateAccount ?? p.private_account ?? p.is_private,
    false
  ),
  showActivity: coerceBool(p.showActivity ?? p.showActivityStatus, true),
  allowMessageRequests: p.allowMessageRequests ?? p.messageRequests ?? "everyone",
});

const useTargetPrivacy = (user, viewerSettings) => {
  return useMemo(() => {
    const fromSettings = user?.settings?.privacy || {};
    const topLevel = {
      isPrivate:
        user?.private_account ??
        user?.is_private ??
        user?.privateAccount ??
        user?.isPrivate ??
        user?.is_private,
    };
    return readPrivacy({ ...fromSettings, ...topLevel, ...(viewerSettings?.privacy || {}) });
  }, [user?.settings, user?.is_private, user?.private_account, viewerSettings]);
};

const canStartMessage = (rule, viewerFollowsAccepted) => {
  const r = rule || "everyone";
  if (r === "everyone") return true;
  if (r === "followers") return !!viewerFollowsAccepted;
  return false;
};

const formatLastSeen = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString();
};

/* ------------------------ small UI bits ------------------------ */
const ACCENT = "#00B4D8";

function ActionChip({ icon, label, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ ...styles.chip, ...(disabled ? styles.chipDisabled : {}) }}
      aria-label={label}
    >
      <span style={{ fontSize: 16, lineHeight: 1 }}>{icon}</span>
      <span style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>
    </button>
  );
}

const pickVideoSrc = (post) => getMediaUrl(post.hls_master_url || post.video_url || "");

function MediaThumb({ post, index, onOpen }) {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const [visible, setVisible] = useState(false);

  const rawUrl = getMediaUrl(post.video_url || post.image_url || "");
  const videoSrc = pickVideoSrc(post);
  const posterSrc = getMediaUrl(post.poster_url || post.thumbnail_url || "");
  const bust = post.updated_at || post.upload_time || post.created_at || "";
  const ext = useMemo(() => extOf(rawUrl), [rawUrl]);
  const isHls = useMemo(() => /\.m3u8(\?|#|$)/i.test(videoSrc || ""), [videoSrc]);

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
  const isVideo = Boolean(post.hls_master_url || post.video_url || isVideoExt(ext));

  useEffect(() => {
    if (!visible || !isVideo || !isHls) return;
    const el = videoRef.current;
    if (!el) return;

    if (el.canPlayType("application/vnd.apple.mpegURL")) {
      try {
        el.src = videoSrc;
        const p = el.play();
        if (p?.catch) p.catch(() => {});
      } catch {}
      return;
    }

    let hls;
    let cancelled = false;
    (async () => {
      try {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;
        if (Hls.isSupported()) {
          hls = new Hls({ enableWorker: true, lowLatencyMode: true });
          hls.loadSource(videoSrc);
          hls.attachMedia(el);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            const p = el.play();
            if (p?.catch) p.catch(() => {});
          });
        }
      } catch {}
    })();

    return () => {
      cancelled = true;
      try {
        if (hls) hls.destroy();
      } catch {}
    };
  }, [visible, isVideo, isHls, videoSrc]);

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => onOpen(index)}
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
        {visible ? (
          isVideo ? (
            <video
              ref={videoRef}
              src={/\.m3u8/i.test(videoSrc) ? undefined : videoSrc}
              poster={posterSrc || imgSrc || undefined}
              playsInline
              muted
              loop
              autoPlay
              preload="metadata"
              disablePictureInPicture
              controls={false}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
              onError={() => {
                if (idx < fileCandidates.length) setIdx((i) => i + 1);
              }}
            />
          ) : imgSrc ? (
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
              <span role="img" aria-label="video">
                🎬
              </span>
            </div>
          )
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
            <span role="img" aria-label="video">
              🎬
            </span>
          </div>
        )}
      </button>
    </div>
  );
}

/* ------------------------ page ------------------------ */
export default function PublicProfile() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const token = getToken();

  const settingsCtx = useSettings();
  const viewerSettings = (settingsCtx && settingsCtx.settings) || {};

  const [user, setUser] = useState(null);
  const [followStatus, setFollowStatus] = useState("none");
  const [posts, setPosts] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [followers, setFollowers] = useState([]);
  const [following, setFollowing] = useState([]);
  const [showViewer, setShowViewer] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Load profile + follow status
  useEffect(() => {
    let cancelled = false;
    if (!token || !userId) return;

    (async () => {
      try {
        // Public canonical
        let profileRes = await fetch(`${API_BASE}/api/users/${userId}`);
        if (!profileRes.ok) {
          // Legacy auth fallback
          profileRes = await fetch(`${API_BASE}/api/user/${userId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
        }
        if (!profileRes.ok) return;
        const profileRaw = await profileRes.json();
        if (cancelled) return;
        setUser(normalizeProfile(profileRaw));

        // Follow status
        const fRes = await fetch(`${API_BASE}/api/is-following/${userId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (fRes.ok && !cancelled) {
          const d = await fRes.json();
          const status = d?.status ?? (d?.isFollowing ? "accepted" : "none");
          setFollowStatus(status);
        } else if (!cancelled) {
          setFollowStatus("none");
        }
      } catch (e) {
        console.error("Public profile load error:", e);
        if (!cancelled) {
          setUser(null);
          setFollowStatus("none");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, userId]);

  const targetPrivacy = useTargetPrivacy(user, viewerSettings);
  const viewerFollowsAccepted = followStatus === "accepted";
  const canViewPrivate = !targetPrivacy.isPrivate || viewerFollowsAccepted;

  const canMessage = canStartMessage(
    targetPrivacy.allowMessageRequests,
    viewerFollowsAccepted
  );

  const lastSeenStr =
    canViewPrivate && targetPrivacy.showActivity
      ? user?.is_online
        ? "Online"
        : formatLastSeen(user?.last_seen_at)
      : null;

  // Load media/favorites/followers/following ONLY if allowed
  useEffect(() => {
    let cancelled = false;
    if (!token || !userId) return;

    (async () => {
      if (!canViewPrivate) {
        if (!cancelled) {
          setPosts([]);
          setFavorites([]);
          setFollowers([]);
          setFollowing([]);
        }
        return;
      }

      try {
        // Media
        const mediaRes = await fetch(`${API_BASE}/api/videos/user/${userId}`, {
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

        // Favorites
        const favRes = await fetch(`${API_BASE}/api/favorites/${userId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (favRes.ok && !cancelled) {
          const d = await favRes.json();
          const arr = Array.isArray(d) ? d : d.favorites || [];
          const out = (arr || [])
            .map((x, i) => ({
              id: x.id ?? `fav-${i}-${x.spot_id ?? ""}-${x.name ?? ""}`,
              name: x.spot_name ?? x.name ?? "",
              region: x.region ?? x.island ?? x.city ?? x.state ?? x.country ?? null,
            }))
            .filter((f) => f.name);
          setFavorites(out);
        } else if (!cancelled) {
          setFavorites([]);
        }

        // Followers/following
        const [a, b] = await Promise.all([
          fetch(`${API_BASE}/api/user/${userId}/followers`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          fetch(`${API_BASE}/api/user/${userId}/following`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        if (a.ok && !cancelled) setFollowers(await a.json());
        if (b.ok && !cancelled) setFollowing(await b.json());
      } catch (e) {
        console.error("Public profile related data error:", e);
        if (!cancelled) {
          setPosts([]);
          setFavorites([]);
          setFollowers([]);
          setFollowing([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, userId, canViewPrivate]);

  /* follow actions */
  const handleFollowRequest = async () => {
    if (!token || !user?.id) return;
    try {
      const res = await fetch(`${API_BASE}/api/users/${user.id}/follow`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        const status = d?.status ?? (d?.isFollowing ? "accepted" : "pending");
        setFollowStatus(status);
        return;
      }
      if (res.status === 409) {
        const rj = await res.json().catch(() => ({}));
        const err = String(rj?.error || "");
        if (err === "USE_FOLLOW_REQUEST_FLOW") {
          const r2 = await fetch(`${API_BASE}/api/follow/request`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ targetUserId: user.id }),
          });
          if (r2.ok) {
            setFollowStatus("pending");
            return;
          }
        }
      }
      alert("Couldn’t send follow request.");
    } catch {
      alert("Couldn’t send follow request.");
    }
  };

  const cancelFollowRequest = async () => {
    if (!token || !user?.id) return;
    try {
      const res = await fetch(`${API_BASE}/api/users/${user.id}/follow`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setFollowStatus("none");
    } catch (e) {
      console.warn("Cancel/unfollow failed:", e);
    }
  };

  const handleUnfollow = async () => {
    await cancelFollowRequest();
  };

  /* UI helpers */
  const openViewer = (i) => {
    setCurrentIndex(i);
    setShowViewer(true);
  };
  const closeViewer = () => setShowViewer(false);

  if (!token) {
    return (
      <div style={{ padding: 16 }}>
        <h3 style={{ marginTop: 8, marginBottom: 8 }}>Sign in to view profiles</h3>
        <button
          onClick={() => navigate("/login")}
          style={{
            padding: "10px 14px",
            borderRadius: 10,
            border: "1px solid #d1d5db",
            background: "#fff",
            cursor: "pointer",
            fontWeight: 700,
          }}
        >
          Log in
        </button>
      </div>
    );
  }

  if (!userId) return <div style={{ padding: 16 }}>Loading…</div>;
  if (!user) return <div style={{ padding: 16 }}>Loading profile…</div>;

  return (
    <div style={styles.pageWrapper}>
      {/* Header */}
      <div style={styles.headerCard}>
        <div style={styles.headerTop}>
          <img
            src={getProfilePicUrl(user.profile_pic)}
            alt="Profile"
            style={{
              ...styles.profileImage,
              filter: !canViewPrivate ? "blur(4px) grayscale(40%)" : "none",
            }}
            onError={(e) => {
              e.currentTarget.src = defaultProfilePic;
            }}
          />
          <div style={styles.userInfo}>
            <h2 style={styles.username}>
              {user.username || "Unnamed Surfer"} {!canViewPrivate && <span aria-hidden>🔒</span>}
            </h2>

            {canViewPrivate ? (
              <>
                <p style={styles.bio}>{user.bio || "🌊 Surfer / Creator"}</p>
                {user.home_spot && <p style={styles.homeSpot}>🏝️ {user.home_spot}</p>}
                {targetPrivacy.showActivity && (user.is_online || lastSeenStr) && (
                  <div style={styles.activityRow}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: user.is_online ? "#10b981" : "#9ca3af",
                        display: "inline-block",
                      }}
                      aria-hidden
                    />
                    <span>{user.is_online ? "Online" : `Last active ${lastSeenStr}`}</span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ color: "#6b7280", fontSize: 13 }}>
                This account is private. Follow to see profile details.
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div style={styles.actionsWrap}>
          <ActionChip
            icon={canMessage ? "💬" : "🔒"}
            label="Message"
            onClick={() => canMessage && navigate(`/chat/user/${userId}`)}
            disabled={!canMessage}
          />
          <ActionChip
            icon={
              followStatus === "accepted"
                ? "✅"
                : followStatus === "pending"
                ? "⏳"
                : "➕"
            }
            label={
              followStatus === "accepted"
                ? "Following"
                : followStatus === "pending"
                ? "Requested"
                : "Follow"
            }
            onClick={() => {
              if (followStatus === "accepted") return handleUnfollow();
              if (followStatus === "pending") return cancelFollowRequest();
              return handleFollowRequest();
            }}
          />
        </div>
      </div>

      {/* Private lock notice */}
      {targetPrivacy.isPrivate && !canViewPrivate && (
        <div style={{ ...styles.lockCard, margin: "0 15px 10px 15px" }}>
          <div style={{ fontSize: 22, marginBottom: 6 }}>🔒 This account is private</div>
          <div style={{ color: "#6b7280", fontSize: 14 }}>
            Follow to see {user.username ? `@${user.username}` : "this user"}’s posts and
            favorites.
          </div>
        </div>
      )}

      {/* Favorites */}
      {canViewPrivate && (
        <div style={styles.favoritesCard}>
          <h3 style={{ margin: 0, fontSize: 16 }}>⭐ Favorite Spots</h3>
          <div style={styles.favoriteChipsWrap}>
            {favorites.length === 0 ? (
              <p style={{ color: "#777", margin: "8px 0 0" }}>No favorites yet.</p>
            ) : (
              favorites.map((f) => (
                <div key={f.id} style={styles.favoriteChip} title={f.name}>
                  ⭐ {f.name}
                  {f.region && (
                    <span style={{ marginLeft: 8, fontSize: 11, color: "#728097" }}>
                      • {f.region}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Media grid */}
      {canViewPrivate && (
        <div style={styles.grid}>
          {posts.length === 0 && (
            <p style={{ textAlign: "center", width: "100%", marginTop: 20, color: "#777" }}>
              No media yet.
            </p>
          )}
          {posts.map((post, i) => (
            <div key={post.id ?? `${i}-${post.video_url || post.image_url}`} style={styles.gridItem}>
              <MediaThumb post={post} index={i} onOpen={openViewer} />
            </div>
          ))}
        </div>
      )}

      {/* Viewer */}
      {showViewer && posts[currentIndex] && (
        <div
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.95)", zIndex: 1000 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeViewer();
          }}
        >
          <div style={{ position: "absolute", inset: 0 }} onClick={(e) => e.stopPropagation()}>
            <ReelViewer item={posts[currentIndex]} onClose={closeViewer} />
          </div>
        </div>
      )}

      <div style={styles.bottomSpacer} />
    </div>
  );
}

/* ------------------------ styles ------------------------ */
const styles = {
  pageWrapper: {
    background: "#f9f9f9",
    paddingBottom:
      "calc(var(--bottom-nav-offset, 96px) + env(safe-area-inset-bottom, 0px) + 16px)",
  },

  headerCard: {
    position: "relative",
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    margin: "15px",
    marginTop: "12px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },

  headerTop: { display: "flex", gap: 12, alignItems: "center" },
  userInfo: { flex: 1, minWidth: 0 },

  profileImage: {
    width: 90,
    height: 90,
    objectFit: "cover",
    borderRadius: "50%",
    border: `3px solid ${ACCENT}`,
  },
  username: {
    fontSize: 20,
    fontWeight: 800,
    margin: "0 0 2px 0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  },
  bio: { fontSize: 14, color: "#555", marginBottom: 2 },
  homeSpot: { fontSize: 13, color: "#777", marginBottom: 6 },
  activityRow: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: "#6b7280",
  },

  actionsWrap: {
    marginTop: 10,
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
  },
  chip: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    height: 36,
    padding: "0 12px",
    borderRadius: 18,
    border: "1px solid rgba(0,0,0,.06)",
    background: "#fff",
    cursor: "pointer",
  },
  chipDisabled: {
    opacity: 0.5,
    cursor: "not-allowed",
  },

  lockCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },

  favoritesCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    margin: "0 15px 10px 15px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },
  favoriteChipsWrap: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 },
  favoriteChip: {
    position: "relative",
    padding: "6px 10px",
    background: "#E6F8FD",
    color: "#0B6B88",
    borderRadius: 18,
    fontSize: 13,
    border: "1px solid #BDEAF7",
    userSelect: "none",
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
  },

  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))",
    gap: 8,
    padding: "10px 10px 0 10px",
  },
  gridItem: {
    position: "relative",
    width: "100%",
    aspectRatio: 1,
    borderRadius: 8,
    overflow: "hidden",
  },

  bottomSpacer: {
    height:
      "calc(var(--bottom-nav-offset, 96px) + env(safe-area-inset-bottom, 0px) + 16px)",
  },
};
