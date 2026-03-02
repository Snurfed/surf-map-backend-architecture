// src/components/Profile.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import ReelViewer from "./ReelViewer";
import MyPostViewer from "./MyPostViewer";
import { useSettings } from "./settings/SettingsProvider";
import ShareProfileQrModal from "./ShareProfileQrModal";
import ReportSheet from "./ReportSheet";


// Inline default avatar (SVG data URL) so we never crash if an asset is missing.
const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#d9d9d9"/>
          <stop offset="1" stop-color="#bdbdbd"/>
        </linearGradient>
      </defs>
      <rect width="160" height="160" rx="16" fill="url(#g)"/>
      <circle cx="80" cy="60" r="28" fill="#ffffff"/>
      <path d="M25 140c10-26 35-40 55-40s45 14 55 40" fill="#ffffff"/>
    </svg>`
  );

  function normalizeProfile(p) {
    if (!p) return null;
  
    const legacyHome =
      p.home_spot || p.home_spot_name || p.homeSpot || p.homeSpotName || null;
  
    const homeSurfSpot =
      p.home_surf_spot ||
      p.homeSurfSpot ||
      p.home_surf_spot_name ||
      p.homeSurfSpotName ||
      null;
  
    const homeSnowSpot =
      p.home_snow_spot ||
      p.homeSnowSpot ||
      p.home_snow_spot_name ||
      p.homeSnowSpotName ||
      null;
  
    const homeSurfKey =
      p.home_surf_spot_key ||
      p.homeSurfSpotKey ||
      null; // <= no longer pulling from home_spot_key
  
    const homeSnowKey = p.home_snow_spot_key || p.homeSnowSpotKey || null;
  
    const homeSpotKey =
      p.home_spot_key || p.homeSpotKey || null; // <= mirrors generic field
  
    return {
      id: p.id,
      username: p.username,
      bio: p.bio || "",
  
      home_spot: legacyHome,
      home_surf_spot: homeSurfSpot,
      home_snow_spot: homeSnowSpot,
  
      home_surf_spot_key: homeSurfKey,
      home_snow_spot_key: homeSnowKey,
      home_spot_key: homeSpotKey,
  
      current_spot_key: p.current_spot_key || p.currentSpotKey || null,
      profile_pic: p.profile_pic || p.avatar_url || null,
  
      is_private:
        p.is_private ?? p.private_account ?? p.isPrivate ?? p.privateAccount,
    };
  }
  

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

const ENABLE_ALERTS =
  String(process.env.REACT_APP_ENABLE_ALERTS || "0") === "1";

/* ------------------------ helpers ------------------------ */
function getToken() {
  try {
    return (
      (typeof localStorage !== "undefined" && localStorage.getItem("token")) ||
      (typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem("token")) ||
      (typeof document !== "undefined"
        ? document.cookie.match(/(?:^|; )token=([^;]+)/)?.[1] ?? null
        : null)
    );
  } catch {
    return null;
  }
}

const getProfilePicUrl = (path) => {
  if (!path) return DEFAULT_AVATAR;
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
const WEB_IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "avif"];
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
      ["jpg", "jpeg", "png", "webp"].forEach((x) =>
        list.push(`${base}${s}.${x}`)
      )
    );
  } else if (isWebImageExt(e)) list.push(url);
  return Array.from(new Set(list));
}

/* ---------- spot identity helpers ---------- */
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

const formatLatLngPrecise = (s = {}) =>
  [s.lat, s.lng].every((v) => v !== undefined && v !== null)
    ? `${Number(s.lat).toFixed(6)}, ${Number(s.lng).toFixed(6)}`
    : "";

const spotSubtitle = (s = {}) =>
  s.region || s.island || s.city || s.state || s.country || "";

function mapRouteForFav(fav) {
  const s = String(fav?.sport || fav?.map || fav?.type || "").toLowerCase();
  if (s === "ski" || s === "snow" || s === "snowboard") return "/skimap";
  return "/surfmap";
}

/* Helper to guess if a name looks like a ski resort */
const looksLikeSkiSpot = (name = "", region = "") => {
  const hay = `${name} ${region}`.toLowerCase();
  return /\b(ski|resort|mountain|alpine|snow|blackcomb|whistler|mammoth|vail|breck|park\s*city|tahoe|aspen)\b/.test(
    hay
  );
};

/* ---------- follower/following normalization ---------- */
function normalizePerson(x) {
  if (x == null) return null;
  if (typeof x === "string")
    return { id: null, username: x, profile_pic: "" };
  const id =
    x.id ?? x.user_id ?? x.follower_id ?? x.followed_id ?? x.owner_id ?? null;
  const username = (x.username ?? x.handle ?? x.name ?? "User") || "User";
  const profile_pic = x.profile_pic ?? x.avatar_url ?? x.avatar ?? x.photo ?? "";
  return { id, username, profile_pic };
}
function normalizePeople(arr) {
  const list = Array.isArray(arr)
    ? arr.map(normalizePerson).filter(Boolean)
    : [];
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

/* ---------- privacy helpers ---------- */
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
  allowMessageRequests:
    p.allowMessageRequests ?? p.messageRequests ?? "everyone",
});

const useTargetPrivacy = (user, isOwnProfile, viewerSettings) => {
  return useMemo(() => {
    const fromSettings = user?.settings?.privacy || {};
    const topLevel = {
      isPrivate:
        user?.private_account ??
        user?.is_private ??
        user?.privateAccount ??
        user?.isPrivate ??
        undefined,
    };
    const fromViewer = isOwnProfile ? viewerSettings?.privacy : null;

    return readPrivacy({
      ...(fromViewer || {}),
      ...fromSettings,
      ...topLevel,
    });
  }, [
    user?.settings,
    user?.private_account,
    user?.is_private,
    user?.privateAccount,
    user?.isPrivate,
    isOwnProfile,
    viewerSettings,
  ]);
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

/* ---------- small UI atoms ---------- */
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

function BottomSheet({ open, onClose, children, ariaLabel = "Menu" }) {
  if (!open) return null;
  return (
    <div
      style={styles.sheetBackdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()}>
        <div style={styles.sheetGrip} aria-hidden />
        {children}
      </div>
    </div>
  );
}

function SheetItem({ icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ ...styles.sheetItem, ...(danger ? { color: "#b91c1c" } : {}) }}
    >
      <span style={{ fontSize: 18, width: 22, textAlign: "center" }}>{icon}</span>
      <span style={{ fontSize: 15, fontWeight: 600 }}>{label}</span>
    </button>
  );
}


function ProfileThumb({ post, index, onOpen }) {
  const containerRef = useRef(null);
  const [visible, setVisible] = useState(false);

  // ---- robust media selection (fix AVIF-in-video_url) ----
  const videoPath = post.hls_master_url || post.video_url || "";
  const imagePath = post.image_url || "";

  const videoExt = extOf(videoPath);
  const isVideo = Boolean(post.hls_master_url) || isVideoExt(videoExt);

  // rawUrl is ONLY used to derive thumbnail candidates (and for non-video images)
  const rawUrl = getMediaUrl(
    isVideo ? videoPath : imagePath || videoPath || ""
  );

  const bust = post.updated_at || post.upload_time || post.created_at || "";
  const ext = useMemo(() => extOf(rawUrl), [rawUrl]);

  const posterBase = getMediaUrl(post.poster_url || post.thumbnail_url || "");

  const fileCandidates = useMemo(() => {
    const list = [];

    // Prefer explicit poster/thumbnail first
    if (posterBase) list.push(posterBase);
    if (post.thumbnail_url) list.push(getMediaUrl(post.thumbnail_url));

    // Derive thumb candidates from media URL
    buildThumbCandidates(rawUrl).forEach((u) => list.push(getMediaUrl(u)));

    // If it's a normal web image, allow rawUrl itself
    if (!isVideo && rawUrl) list.push(rawUrl);

    const uniq = Array.from(new Set(list.filter(Boolean)));

    // cache-bust all candidates consistently
    return uniq.map((u) =>
      bust ? `${u}${u.includes("?") ? "&" : "?"}v=${encodeURIComponent(bust)}` : u
    );
  }, [posterBase, post.thumbnail_url, rawUrl, bust, isVideo]);

  const [idx, setIdx] = useState(0);
  const [serverThumbUrl, setServerThumbUrl] = useState(null);
  const [triedServer, setTriedServer] = useState(false);

  useEffect(() => {
    setIdx(0);
    setServerThumbUrl(null);
    setTriedServer(false);
  }, [rawUrl]);

  // lazy load tiles when near viewport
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

  // If we can’t find a usable thumb (HLS, HEIC, etc.), ask server for one
  useEffect(() => {
    if (!visible || triedServer) return;

    const needServer =
      (isVideoExt(ext) && idx >= fileCandidates.length) ||
      isNonWebImageExt(ext) ||
      (ext === "avif" && idx >= fileCandidates.length);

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
        {visible && imgSrc ? (
          <img
            src={imgSrc}
            alt="post"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: "block",
            }}
            loading="lazy"
            decoding="async"
            onError={() => {
              if (idx < fileCandidates.length) setIdx((i) => i + 1);
              else setServerThumbUrl(null);
            }}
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
            <span role="img" aria-label="media">
              🎬
            </span>
          </div>
        )}

        {/* ReelGrid-style play badge for videos */}
        {isVideo && <div style={styles.playBadge} aria-hidden>▶</div>}
      </button>
    </div>
  );
}




function normalizePostForEdit(post) {
  if (!post) return post;

  const video =
    post.hls_master_url ||
    post.hls_url ||
    post.video_url ||
    post.videoUrl ||
    post.url ||
    post.media_url ||
    post.mediaUrl ||
    "";

  const image =
    post.image_url ||
    post.imageUrl ||
    post.thumbnail_url ||
    post.thumbnailUrl ||
    post.poster_url ||
    post.posterUrl ||
    "";

  const mediaUri = getMediaUrl(video || image || "");

  const mediaType = video
    ? "video/*"
    : image
    ? "image/*"
    : guessMediaType(mediaUri);

  return {
    ...post,
    mediaUri,
    mediaType,
    // keep your canonical keys populated so downstream code is consistent:
    video_url: post.video_url || post.videoUrl || post.hls_master_url || post.hls_url || "",
    image_url: post.image_url || post.imageUrl || post.thumbnail_url || "",
  };
}

/* ------------------------ page ------------------------ */
function Profile() {
  const navigate = useNavigate();
  const safeNav = (e, to) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    requestAnimationFrame(() => navigate(to));
  };

  const location = useLocation();
  const { userId: paramUserId, username: handleParam } = useParams();
  const q = new URLSearchParams(location.search);
  const legacyQueryId = q.get("id");
  const fromQr = q.get("from") === "qr";
  const inLoginRoute = location.pathname.startsWith("/login");

  const fileInputRef = useRef(null);

  const [user, setUser] = useState(null);
  const [loggedInUserId, setLoggedInUserId] = useState(null);
  const [targetUserId, setTargetUserId] = useState(null);
  const [isOwnProfile, setIsOwnProfile] = useState(false);

  const [posts, setPosts] = useState([]);
  const [followStatus, setFollowStatus] = useState("none");
  const [followers, setFollowers] = useState([]);
  const [following, setFollowing] = useState([]);

  const [reloadKey, setReloadKey] = useState(0);

  const [favorites, setFavorites] = useState([]);
  const [editFavs, setEditFavs] = useState(false);

  const [showViewer, setShowViewer] = useState(false);
  const [showMyViewer, setShowMyViewer] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);

  const [unreadAlerts, setUnreadAlerts] = useState(0);

  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [showFollowingModal, setShowFollowingModal] = useState(false);

  const [showMore, setShowMore] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);

  // UGC compliance: report user profile
  const [reportOpen, setReportOpen] = useState(false);


  const token = getToken();

  // Settings context: includes blocked & helpers
  const { blocked = [], unblock: unblockUser, refreshBlocked } =
    useSettings() || {};
  const isBlocked = useMemo(
    () => blocked.some((u) => String(u.id) === String(targetUserId)),
    [blocked, targetUserId]
  );

  const settingsCtx = useSettings();
  const viewerSettings = (settingsCtx && settingsCtx.settings) || {};

  // Group favorites by sport for nicer UI
  const surfFavorites = useMemo(
    () =>
      favorites.filter(
        (f) => String(f.sport || "surf").toLowerCase() !== "ski"
      ),
    [favorites]
  );
  const skiFavorites = useMemo(
    () =>
      favorites.filter(
        (f) => String(f.sport || "").toLowerCase() === "ski"
      ),
    [favorites]
  );

  async function fetchUnreadAlerts() {
    if (!token) return;
    try {
      const r = await fetch(`${API_BASE}/api/alerts/unread-count`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (r.ok) {
        const d = await r.json();
        setUnreadAlerts(Number(d.total || d.count || 0));
      }
    } catch {}
  }

  /* -------- Resolve which user to show -------- */
  useEffect(() => {
    let cancelled = false;

    const resolve = async () => {
      if (!token) {
        if (!inLoginRoute) setTimeout(() => navigate("/login"), 0);
        return;
      }

      try {
        const meRes = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!meRes.ok) {
          if (!inLoginRoute) setTimeout(() => navigate("/login"), 0);
          return;
        }
        const me = await meRes.json();
        if (cancelled) return;
        setLoggedInUserId(me.id ?? null);

        if (handleParam) {
          const uRes = await fetch(
            `${API_BASE}/api/user/lookup?username=${encodeURIComponent(
              handleParam
            )}`,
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

        const numericParamId = Number(paramUserId);
        if (Number.isFinite(numericParamId) && numericParamId > 0) {
          if (!cancelled) {
            setTargetUserId(numericParamId);
            setIsOwnProfile(String(numericParamId) === String(me.id));
          }
          return;
        }

        const legacyIdNum = Number(legacyQueryId);
        if (Number.isFinite(legacyIdNum) && legacyIdNum > 0) {
          if (!cancelled) {
            setTargetUserId(legacyIdNum);
            setIsOwnProfile(String(legacyIdNum) === String(me.id));
          }
          return;
        }

        if (!cancelled) {
          setTargetUserId(Number(me.id) || null);
          setIsOwnProfile(true);
        }
      } catch {
        if (!inLoginRoute) setTimeout(() => navigate("/login"), 0);
      }
    };

    resolve();
    return () => {
      cancelled = true;
    };
  }, [token, handleParam, paramUserId, legacyQueryId, inLoginRoute, navigate]);

  /* -------- Fetch profile + follow status (no media/favs here) -------- */
  useEffect(() => {
    let cancelled = false;
    if (!token || !targetUserId) return;

    (async () => {
      try {
        const headers = { Authorization: `Bearer ${token}` };

        // --- Profile (new canonical first, with auth), then legacy fallback ---
        let profileRes = await fetch(
          `${API_BASE}/api/users/${targetUserId}`,
          { headers }
        );

        // If the server says "blocked", bounce out immediately.
        if (profileRes.status === 403) {
          if (!cancelled && !isOwnProfile) {
            try {
              alert("You can’t view this profile.");
            } catch {}
            navigate("/surfmap", { replace: true });
          }
          return;
        }

        if (!profileRes.ok) {
          // legacy alias
          profileRes = await fetch(
            `${API_BASE}/api/user/${targetUserId}`,
            { headers }
          );
          if (profileRes.status === 403) {
            if (!cancelled && !isOwnProfile) {
              try {
                alert("You can’t view this profile.");
              } catch {}
              navigate("/surfmap", { replace: true });
            }
            return;
          }
          if (!profileRes.ok) return; // 404 or other error → keep quiet
        }

        const profileRaw = await profileRes.json();
        if (cancelled) return;
        setUser(normalizeProfile(profileRaw));

        // --- Follow status (if viewing someone else) ---
        if (!isOwnProfile) {
          const fRes = await fetch(
            `${API_BASE}/api/is-following/${targetUserId}`,
            { headers }
          );
          if (fRes.ok && !cancelled) {
            const d = await fRes.json();
            const status = d?.status ?? (d?.isFollowing ? "accepted" : "none");
            setFollowStatus(status);
          } else if (!cancelled) {
            setFollowStatus("none");
          }
        } else if (!cancelled) {
          setFollowStatus("accepted");
        }
      } catch (e) {
        console.error("Profile load error:", e);
        if (!cancelled) {
          setUser(null);
          setFollowStatus("none");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, targetUserId, isOwnProfile, reloadKey, navigate]);

  /* -------- Derived privacy/visibility state -------- */
  const targetPrivacy = useTargetPrivacy(user, isOwnProfile, viewerSettings);
  const viewerFollowsAccepted = isOwnProfile
    ? true
    : followStatus === "accepted";
  const canViewPrivate =
    !isBlocked &&
    (isOwnProfile || !targetPrivacy.isPrivate || viewerFollowsAccepted);

  const canMessage =
    !isOwnProfile &&
    !isBlocked &&
    canStartMessage(
      targetPrivacy.allowMessageRequests,
      viewerFollowsAccepted
    );

  const showActivityUI =
    !isBlocked && canViewPrivate && (isOwnProfile || !!targetPrivacy.showActivity);

  const lastSeenIso =
    user?.last_seen_at ||
    user?.lastSeenAt ||
    user?.last_active ||
    user?.lastActiveAt ||
    null;
  const isOnline = !!user?.is_online || !!user?.isOnline;
  const lastSeenStr =
    showActivityUI && (isOnline || lastSeenIso)
      ? isOnline
        ? "Online"
        : formatLastSeen(lastSeenIso)
      : null;

      const homeSurfLabel = user?.home_surf_spot || null;
      const homeSnowLabel = user?.home_snow_spot || null;

      // genericHomeLabel is ALWAYS the legacy "most recent home" field.
      // Backend should keep `home_spot` in sync with whichever home (surf/snow)
      // was set most recently.
      const genericHomeLabel = user?.home_spot || null;

    
      // Decide on a single "primary" home spot so UI only shows one pill.
      // Priority:
      //  1) If only surf OR only snow is set → use that.
      //  2) If both are set → prefer the one that matches genericHomeLabel, else surf.
      //  3) If only generic is set → guess surf vs snow from name.
      const primaryHome = React.useMemo(() => {
        if (!user) {
          return { kind: null, label: null, spotKey: null };
        }
    
        // Only surf
        if (homeSurfLabel && !homeSnowLabel) {
          return {
            kind: "surf",
            label: homeSurfLabel,
            spotKey: user.home_surf_spot_key || user.home_spot_key || null,
          };
        }
    
        // Only snow
        if (homeSnowLabel && !homeSurfLabel) {
          return {
            kind: "snow",
            label: homeSnowLabel,
            spotKey: user.home_snow_spot_key || user.home_spot_key || null,
          };
        }
    
        // Both surf + snow exist
        if (homeSurfLabel && homeSnowLabel) {
          // If generic home matches one of them, use that as the canonical one.
          if (genericHomeLabel && genericHomeLabel === homeSnowLabel) {
            return {
              kind: "snow",
              label: homeSnowLabel,
              spotKey: user.home_snow_spot_key || user.home_spot_key || null,
            };
          }
    
          // Default: surf "wins" if no clear generic match
          return {
            kind: "surf",
            label: homeSurfLabel,
            spotKey: user.home_surf_spot_key || user.home_spot_key || null,
          };
        }
    
        // No explicit surf/snow, but we have a generic home spot
        if (genericHomeLabel) {
          const isSki = looksLikeSkiSpot(genericHomeLabel, "");
          return {
            kind: isSki ? "snow" : "surf",
            label: genericHomeLabel,
            spotKey: user.home_spot_key || null,
          };
        }
    
        return { kind: null, label: null, spotKey: null };
      }, [user, homeSurfLabel, homeSnowLabel, genericHomeLabel]);
    
      const primaryHomeLabel = primaryHome.label;
      const primaryHomeKind = primaryHome.kind; // "surf" | "snow" | null
    

  // Make home spots behave like favorites and jump to the map
  function navigateToHomeSpot(kind) {
    if (!user) return;

    let label = "";
    let sport = "surf";
    let spotKey = null;

    if (kind === "surf") {
      label = homeSurfLabel || genericHomeLabel || "";
      sport = "surf";
      spotKey =
        user.home_surf_spot_key ||
        user.home_spot_key ||
        user.current_spot_key ||
        null;
    } else if (kind === "snow") {
      label = homeSnowLabel || genericHomeLabel || "";
      sport = "ski";
      spotKey = user.home_snow_spot_key || null;
    } else {
      // generic fallback – guess based on name
      label = genericHomeLabel || homeSurfLabel || homeSnowLabel || "";
      sport = looksLikeSkiSpot(label || "", "") ? "ski" : "surf";
      spotKey =
        user.home_spot_key ||
        user.home_surf_spot_key ||
        user.home_snow_spot_key ||
        null;
    }

    if (!label && !spotKey) return;

    const route = sport === "ski" ? "/skimap" : "/surfmap";

    try {
      if (label) localStorage.setItem("mapFocusSpot", label);
      if (spotKey) localStorage.setItem("mapFocusSpotKey", spotKey);
      localStorage.setItem("mapFocusSport", sport);
    } catch {}

    const qs = new URLSearchParams();
    if (label) {
      qs.set("spotName", label);
      if (sport === "ski") qs.set("name", label);
    }
    if (spotKey) qs.set("spotKey", spotKey);
    qs.set("map", sport);

    navigate(`${route}?${qs.toString()}`);
  }

  const profileUrl = (() => {
    // Always share a URL that uniquely identifies THIS profile,
    // regardless of who is viewing it.
    const idForUrl = user?.id ?? targetUserId;

    try {
      const base = window.location.origin || "";
      return idForUrl ? `${base}/profile/${idForUrl}` : `${base}/profile`;
    } catch {
      return idForUrl ? `/profile/${idForUrl}` : `/profile`;
    }
  })();

  const qrUrl = (() => {
    // QR should use a "smart" route that we can deep-link in the app.
    const idForUrl = user?.id ?? targetUserId;

    try {
      const base = window.location.origin || "";
      return idForUrl ? `${base}/qr/profile/${idForUrl}` : `${base}/qr/profile`;
    } catch {
      return idForUrl ? `/qr/profile/${idForUrl}` : `/qr/profile`;
    }
  })();


  /* -------- Fetch media + favorites ONLY when allowed -------- */
  useEffect(() => {
    let cancelled = false;
    if (!token || !targetUserId) return;

    (async () => {
      if (!canViewPrivate) {
        // hard clear for locked views or when blocked
        if (!cancelled) {
          setPosts([]);
          setFavorites([]);
        }
        return;
      }

      try {
        // --- Media (videos/images) ---
        const mediaUrl = isOwnProfile
          ? `${API_BASE}/api/user-videos`
          : `${API_BASE}/api/videos/user/${targetUserId}`;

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
       
        const normalizedList = list.map((p) => normalizePostForEdit(p));
if (!cancelled) setPosts(normalizedList);

      

        // --- Favorites (with sport) ---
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
                  sport: "surf",
                };
              }

              const name = x.spot_name ?? x.name ?? "";
              const latRaw = x.lat ?? x.latitude ?? null;
              const lngRaw = x.lng ?? x.longitude ?? null;
              const lat = latRaw !== null && +latRaw !== 0 ? +latRaw : null;
              const lng = lngRaw !== null && +lngRaw !== 0 ? +lngRaw : null;
              const region =
                x.region ?? x.island ?? x.city ?? x.state ?? x.country ?? null;

              const sportNorm =
                String(
                  x.sport ||
                    x.map ||
                    x.type ||
                    (String(region).toLowerCase() === "ski" ? "ski" : "surf")
                ).toLowerCase() === "ski"
                  ? "ski"
                  : "surf";

              const server_id = x.id ?? null;
              const spot_id = x.spot_id ?? null;

              const id = ensureSpotId({
                id: server_id,
                spot_id,
                name,
                lat,
                lng,
                sport: sportNorm,
              });

              return {
                id,
                server_id,
                spot_id,
                name,
                lat,
                lng,
                region,
                sport: sportNorm,
              };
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
        console.error("Profile media/favorites load error:", e);
        if (!cancelled) {
          setPosts([]);
          setFavorites([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, targetUserId, isOwnProfile, canViewPrivate, isBlocked, reloadKey]);

  // Followers/following lists (ONLY when allowed and not blocked)
  useEffect(() => {
    if (!token || !user?.id) return;
    if (!canViewPrivate || isBlocked) {
      setFollowers([]);
      setFollowing([]);
      return;
    }
    let cancelled = false;

    const headers = { Authorization: `Bearer ${token}` };

    (async () => {
      try {
        // Prefer new endpoints; fallback to legacy if needed
        const fetchList = async (paths) => {
          for (const p of paths) {
            try {
              const r = await fetch(p, { headers });
              if (r.ok) return r.json();
            } catch {}
          }
          return [];
        };

        const [followersRaw, followingRaw] = await Promise.all([
          fetchList([
            `${API_BASE}/api/users/${user.id}/followers`,
            `${API_BASE}/api/user/${user.id}/followers`,
          ]),
          fetchList([
            `${API_BASE}/api/users/${user.id}/following`,
            `${API_BASE}/api/user/${user.id}/following`,
          ]),
        ]);

        if (!cancelled) {
          setFollowers(normalizePeople(followersRaw));
          setFollowing(normalizePeople(followingRaw));
        }
      } catch (e) {
        console.error("Follower list fetch failed:", e);
        if (!cancelled) {
          setFollowers([]);
          setFollowing([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, user?.id, canViewPrivate, isBlocked]);

  // Alerts (for bell badge elsewhere)
  useEffect(() => {
    if (ENABLE_ALERTS && token) fetchUnreadAlerts();
  }, [token]);
  useEffect(() => {
    if (!ENABLE_ALERTS) return;
    const onVis = () => {
      if (document.visibilityState === "visible") fetchUnreadAlerts();
    };
    const onFocus = () => fetchUnreadAlerts();
    window.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
    };
  }, [token]);

  // sockets: alerts + follow acceptance
  useEffect(() => {
    if (!ENABLE_ALERTS || !token) return;
    const sock = window.socket;
    if (!sock) return;
    if (loggedInUserId) {
      try {
        sock.emit("join", loggedInUserId);
      } catch {}
    }
    const onCounts = (counts) => setUnreadAlerts(Number(counts?.total || 0));
    const onNew = () => setUnreadAlerts((n) => n + 1);
    const onFollowAcceptNotif = (n = {}) => {
      const t = String(n.type || "").toLowerCase();
      if (t !== "follow_accept" && t !== "follow_approved") return;
      const data = n.data || {};
      const actorId =
        n.actor_user_id ||
        n.actor?.id ||
        data.sender_id ||
        data.from_user_id ||
        data.user_id ||
        null;
      if (actorId && String(actorId) === String(targetUserId)) {
        setFollowStatus("accepted");
        setReloadKey((k) => k + 1);
      }
    };
    const onFollowAcceptedEvent = (payload = {}) => {
      const byUserId = payload.byUserId ?? payload.actorId ?? null;
      if (byUserId && String(byUserId) === String(targetUserId)) {
        setFollowStatus("accepted");
        setReloadKey((k) => k + 1);
      }
    };
    sock.on("alerts:counts", onCounts);
    sock.on("alert:new", onNew);
    sock.on("alerts:new", onNew);
    sock.on("notification:new", onFollowAcceptNotif);
    sock.on("alert:new", onFollowAcceptNotif);
    sock.on("follow:accepted", onFollowAcceptedEvent);
    return () => {
      sock.off("alerts:counts", onCounts);
      sock.off("alert:new", onNew);
      sock.off("alerts:new", onNew);
      sock.off("notification:new", onFollowAcceptNotif);
      sock.off("alert:new", onFollowAcceptNotif);
      sock.off("follow:accepted", onFollowAcceptedEvent);
    };
  }, [token, loggedInUserId, targetUserId]);

  const handleProfilePicClick = () => {
    if (isOwnProfile && fileInputRef.current) fileInputRef.current.click();
  };

  const handleProfilePicUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;

    const fd = new FormData();
    fd.append("profilePic", file);

    try {
      const res = await fetch(`${API_BASE}/api/upload-profile-pic`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.url) {
        console.error("Profile upload failed:", res.status, data);
        alert("Error uploading profile picture");
        return;
      }

      setUser((prev) => ({ ...prev, profile_pic: data.url }));
    } catch (err) {
      console.error("Profile upload error:", err);
      alert("Error uploading profile picture");
    } finally {
      try {
        e.target.value = "";
      } catch {}
    }
  };

  /* follow actions */
  const handleFollowRequest = async () => {
    if (!token || !user?.id || isBlocked) return;
    try {
      const res = await fetch(`${API_BASE}/api/users/${user.id}/follow`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        const status = d?.status ?? (d?.isFollowing ? "accepted" : "pending");
        setFollowStatus(status);
        if (status === "accepted") setReloadKey((k) => k + 1);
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
    try {
      const a = await fetch(`${API_BASE}/api/user/${user.id}/followers`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (a.ok) setFollowers(normalizePeople(await a.json()));
    } catch {}
  };

  // block / unblock
  async function doBlock() {
    if (!token || !user?.id) return;
    try {
      const res = await fetch(`${API_BASE}/api/users/${user.id}/block`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        await refreshBlocked?.();
        alert("User blocked.");
      } else {
        const txt = await res.text().catch(() => "");
        alert(`Couldn’t block user. ${txt || ""}`);
      }
    } catch {
      alert("Couldn’t block user right now.");
    }
  }
  async function doUnblock() {
    if (!user?.id) return;
    try {
      await unblockUser?.(user.id);
    } catch {}
  }

  const openViewer = (i) => {
    setCurrentIndex(i);
    if (isOwnProfile) setShowMyViewer(true);
    else setShowViewer(true);
  };
  const closeViewer = () => setShowViewer(false);
  const closeMyViewer = () => setShowMyViewer(false);

 
  const goToEdit = (item) => {
    const norm = normalizePostForEdit(item);
  
    if (!norm?.id) {
      alert("Can’t edit: missing media id.");
      return;
    }
    if (!norm.mediaUri) {
      alert("Can’t edit: missing media URL.");
      return;
    }
  
    try {
      localStorage.setItem(
        "editDraft",
        JSON.stringify({
          id: norm.id,
          item: norm,
          mediaUri: norm.mediaUri,
          mediaType: norm.mediaType,
          ts: Date.now(),
        })
      );
    } catch {}
  
    navigate(`/edit-media?edit=1&id=${encodeURIComponent(norm.id)}`, {
      state: {
        mode: "edit",
        edit: true,
        editMode: true,
        existingId: norm.id,
        item: norm,
        mediaUri: norm.mediaUri,
        mediaType: norm.mediaType,
        spotName: norm.spot_name || norm.spotName || "",
        caption: norm.caption || "",
        from: "profile",
      },
    });
  };
  

  function openUserProfile(person) {
    if (!person?.id) return;
    if (String(person.id) === String(loggedInUserId)) navigate("/profile");
    else navigate(`/profile/${person.id}`);
    setShowFollowersModal(false);
    setShowFollowingModal(false);
  }

  function goToSpotOnMap(fav) {
    if (!fav) return;

    const rawSport = (fav.sport || fav.map || fav.type || "")
      .toString()
      .toLowerCase();
    const sport =
      rawSport === "ski"
        ? "ski"
        : rawSport === "surf"
        ? "surf"
        : looksLikeSkiSpot(fav.name, fav.region)
        ? "ski"
        : "surf";

    const spotId =
      fav.spot_id ||
      (fav.name && Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)
        ? `${slug(fav.name)}_${Number(fav.lat).toFixed(4)}_${Number(
            fav.lng
          ).toFixed(4)}`
        : "");

    try {
      if (spotId) localStorage.setItem("mapFocusSpotId", spotId);
      if (fav.name) localStorage.setItem("mapFocusSpot", fav.name);
      if (Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)) {
        localStorage.setItem("mapFocusLat", String(+fav.lat));
        localStorage.setItem("mapFocusLng", String(+fav.lng));
      }
      if (fav.region) localStorage.setItem("mapFocusRegion", fav.region);
      localStorage.setItem("mapFocusSport", sport);
    } catch {}

    const qs = new URLSearchParams();
    if (spotId) qs.set("spotId", spotId);
    if (fav.name) {
      qs.set("spotName", fav.name);
      if (sport === "ski") qs.set("name", fav.name);
    }
    if (Number.isFinite(+fav.lat) && Number.isFinite(+fav.lng)) {
      qs.set("lat", String(+fav.lat));
      qs.set("lng", String(+fav.lng));
    }
    if (fav.region) qs.set("region", fav.region);
    qs.set("map", sport);

    const route = sport === "ski" ? "/skimap" : "/surfmap";
    navigate(`${route}${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  async function removeFavorite(fav) {
    if (!fav) return;
    const prev = favorites;
    setFavorites((f) => f.filter((x) => x.id !== fav.id));
    if (!token) return;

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
            sport: (fav.sport || "surf").toLowerCase(),
          }),
        });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.warn("Remove favorite failed:", e);
      setFavorites(prev);
      alert("Couldn’t remove from favorites. Please try again.");
    }
  }
  
  function renderFavoriteChip(fav) {
    if (!fav) return null;
  
    return (
      <div
        key={fav.id}
        onClick={() => goToSpotOnMap(fav)}
        style={styles.favoriteChip}
        title={`Show ${fav.name} on map`}
        data-lat={fav.lat}
        data-lng={fav.lng}
        data-name={fav.name}
      >
        <span style={styles.favoriteName}>{fav.name}</span>
  
        {isOwnProfile && editFavs && (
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
  }
  
  
  

  async function deleteItem(item) {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/api/media/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const t = await res.text();
        alert(`Could not delete.\n${t}`);
        return;
      }
      setPosts((prev) => prev.filter((p) => p.id !== item.id));
    } catch (e) {
      console.error(e);
      alert("Network error deleting media.");
    }
  }
  function handleShareClick() {
    // Always open the in-app QR/share modal so behavior is consistent
    setShowQrModal(true);
  }
  

  async function shareProfile() {
    try {
      if (navigator.share) {
        await navigator.share({
          title: user?.username
            ? `@${user.username} on SurfSnap`
            : "SurfSnap Profile",
          url: profileUrl,
        });
      } else {
        await navigator.clipboard.writeText(profileUrl);
        alert("Link copied!");
      }
    } catch {
      try {
        await navigator.clipboard.writeText(profileUrl);
        alert("Link copied!");
      } catch {
        alert(profileUrl);
      }
    }
  }

  /* ------------------------ RENDER ------------------------ */
  if (!token) {
    return (
      <div style={{ padding: 16 }}>
        <h3 style={{ marginTop: 8, marginBottom: 8 }}>
          You’re signed out on this device
        </h3>
        <p style={{ color: "#6b7280", marginTop: 0 }}>
          Log in to view your profile and posts.
        </p>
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

  if (!targetUserId)
    return <div style={{ padding: 16 }}>Loading profile…</div>;
  if (!user) return <div style={{ padding: 16 }}>Loading profile...</div>;

  const displayName = user?.username || "Profile";
  const avatarUrl = getProfilePicUrl(user?.profile_pic);
  const bio = user?.bio || "";

  const handleAvatarClick = () => {
    if (isOwnProfile) {
      handleProfilePicClick();
    }
  };

  return (
    <div style={styles.pageWrapper}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleProfilePicUpload}
      />

      {/* Profile header card */}
      <div style={styles.headerCard}>
      {fromQr && (
          <button
            type="button"
            onClick={() => {
              try {
                // If we have history, go back. If not, go to a safe screen.
                if (window.history && window.history.length > 1) navigate(-1);
                else navigate("/surfmap");
              } catch {
                navigate("/surfmap");
              }
            }}
            style={styles.qrExitBtn}
            aria-label="Back"
            title="Back"
          >
            ←
          </button>
        )}

        {/* top-right controls: Share • Edit (own) • More */}
        <button
          type="button"
          style={styles.shareBtn}
          onClick={handleShareClick}
          aria-label="Share profile"
          title="Share profile"
        >
          🔗
        </button>

        {isOwnProfile && (
          <button
            type="button"
            style={styles.editProfileFloatingBtn}
            onClick={() => navigate("/edit-profile")}
            aria-label="Edit profile"
            title="Edit profile"
          >
            ✏️
          </button>
        )}

        <button
          type="button"
          aria-label="More"
          onClick={() => setShowMore(true)}
          style={styles.dotsBtn}
          title="More"
        >
          ⋯
        </button>

      

        <div style={styles.headerTop}>
          <button
            type="button"
            style={{
              border: "none",
              background: "transparent",
              padding: 0,
              cursor: isOwnProfile ? "pointer" : "default",
            }}
            onClick={handleAvatarClick}
          >
            <img
              src={avatarUrl || DEFAULT_AVATAR}
              alt={displayName}
              style={styles.profileImage}
            />
          </button>

          <div style={styles.userInfo}>
            <div style={styles.usernameRow}>
              <h2 style={styles.username}>{displayName}</h2>
            </div>

            {/* If viewer cannot see private details or is blocked, hide bio/home spot/activity */}
            {!isBlocked && canViewPrivate ? (
              <>
                <p style={styles.bio}>{bio || "🌊 Surfer / Creator"}</p>

                {primaryHomeLabel && (
                  <div style={styles.homeSpotsRow}>
                    <button
                      type="button"
                      style={{
                        ...styles.homePill,
                        ...styles.homePillButton,
                      }}
                      onClick={() =>
                        navigateToHomeSpot(
                          primaryHomeKind === "snow" ? "snow" : "surf"
                        )
                      }
                      title={`Show ${primaryHomeLabel} on map`}
                    >
                      {primaryHomeKind === "snow" ? "🏔️" : "🏄"}{" "}
                      <span style={styles.homePillLabel}>
                        {primaryHomeKind === "snow"
                          ? "Home Snow:"
                          : "Home Surf:"}
                      </span>{" "}
                      <span style={styles.homePillName}>
                        {primaryHomeLabel}
                      </span>
                    </button>
                  </div>
                )}


                {showActivityUI && (isOnline || lastSeenStr) && (
                  <div style={styles.activityRow}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: isOnline ? "#10b981" : "#9ca3af",
                        display: "inline-block",
                      }}
                      aria-hidden
                    />
                    <span>
                      {isOnline ? "Online" : `Last active ${lastSeenStr}`}
                    </span>
                  </div>
                )}
              </>
            ) : (
              !isOwnProfile &&
              !isBlocked && (
                <div style={{ color: "#6b7280", fontSize: 13 }}>
                  This account is private. Follow to see profile details.
                </div>
              )
            )}
          </div>
        </div>

        {/* Actions row (others only) */}
        {!isOwnProfile && (
          <div style={styles.actionsWrap} aria-label="Profile actions">
            <ActionChip
              icon={canMessage ? "💬" : isBlocked ? "🚫" : "🔒"}
              label={isBlocked ? "Blocked" : "Message"}
              onClick={(e) => {
                if (canMessage) safeNav(e, `/chat/user/${targetUserId}`);
              }}
              disabled={!canMessage}
            />
            <ActionChip
              icon={
                isBlocked
                  ? "🚫"
                  : followStatus === "accepted"
                  ? "✅"
                  : followStatus === "pending"
                  ? "⏳"
                  : "➕"
              }
              label={
                isBlocked
                  ? "Blocked"
                  : followStatus === "accepted"
                  ? "Following"
                  : followStatus === "pending"
                  ? "Requested"
                  : "Follow"
              }
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isBlocked) return;
                if (followStatus === "accepted") return handleUnfollow();
                if (followStatus === "pending") return cancelFollowRequest();
                return handleFollowRequest();
              }}
              disabled={isBlocked}
            />
          </div>
        )}
{/* Stats row: Posts / Followers / Following */}
{!isBlocked && canViewPrivate && (
  <div style={styles.followStats}>
    <button
      type="button"
      style={styles.statButton}
      onClick={() => {
        // optional: scroll to media grid
        const el = document.querySelector("[data-profile-media-grid]");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
    >
      <span style={styles.statNumber}>{posts.length}</span>
      <span style={styles.statLabel}>Posts</span>
    </button>

    <button
      type="button"
      onClick={() => setShowFollowersModal(true)}
      style={styles.statButton}
    >
      <span style={styles.statNumber}>{followers.length}</span>
      <span style={styles.statLabel}>Followers</span>
    </button>

    <button
      type="button"
      onClick={() => setShowFollowingModal(true)}
      style={styles.statButton}
    >
      <span style={styles.statNumber}>{following.length}</span>
      <span style={styles.statLabel}>Following</span>
    </button>
  </div>
)}


      </div>

      {/* If you blocked this user, show a banner & stop here */}
      {!isOwnProfile && isBlocked && (
        <div
          style={{
            ...styles.lockCard,
            margin: "0 15px 10px 15px",
            border: "1px solid #fee2e2",
          }}
        >
          <div style={{ fontSize: 16, marginBottom: 6 }}>
            🚫 You have blocked this user
          </div>
          <div
            style={{ color: "#6b7280", fontSize: 14, marginBottom: 8 }}
          >
            You won’t see their profile content or receive messages.
          </div>
          <button
            onClick={() => doUnblock()}
            style={{ ...styles.btn, ...styles.btnAccent }}
          >
            Unblock
          </button>
        </div>
      )}

      {/* Private lock card (only when NOT blocked) */}
      {!isOwnProfile &&
        !isBlocked &&
        targetPrivacy.isPrivate &&
        followStatus !== "accepted" && (
          <div
            style={{ ...styles.lockCard, margin: "0 15px 10px 15px" }}
          >
            <div style={{ fontSize: 22, marginBottom: 6 }}>
              🔒 This account is private
            </div>
            <div style={{ color: "#6b7280", fontSize: 14 }}>
              Follow to see{" "}
              {user.username ? `@${user.username}` : "this user"}’s posts
              and favorites.
            </div>
            <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (followStatus === "none") handleFollowRequest();
                }}
                disabled={followStatus !== "none"}
                style={{
                  ...styles.btn,
                  ...(followStatus === "none"
                    ? styles.btnFollow
                    : followStatus === "pending"
                    ? styles.btnNeutral
                    : styles.btnNeutral),
                }}
              >
                {followStatus === "none"
                  ? "Follow"
                  : followStatus === "pending"
                  ? "Requested"
                  : "Following"}
              </button>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (canMessage) navigate(`/chat/user/${targetUserId}`);
                }}
                disabled={!canMessage}
                style={{
                  ...styles.btn,
                  ...(canMessage
                    ? styles.btnAccent
                    : styles.btnDisabled),
                }}
              >
                {canMessage ? "Message" : "Message 🔒"}
              </button>
            </div>
          </div>
        )}

      {/* ⭐ Favorite Spots (only when allowed) */}
      {!isBlocked && canViewPrivate && (
        <section style={styles.favoritesCard}>
          <div style={styles.favoritesHeader}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16 }}>⭐ Favorite Spots</h3>
              {!isOwnProfile && (
                <span style={{ fontSize: 12, color: "#888" }}>
                  Viewing{" "}
                  {user?.username ? `@${user.username}` : "this user"}
                  ’s favorites
                </span>
              )}
            </div>
          </div>

          <div style={styles.favoriteGroupsWrap}>
            {favorites.length === 0 ? (
              <p
                style={{
                  color: "#777",
                  margin: "8px 0 0",
                  fontSize: 13,
                }}
              >
                {isOwnProfile
                  ? "No favorites yet — add some from the Edit Profile page."
                  : "No favorites yet."}
              </p>
            ) : (
              <>
                {surfFavorites.length > 0 && (
                  <div style={styles.favoriteGroup}>
                    <div style={styles.favoriteGroupTitle}>🏄 Surf</div>
                    <div style={styles.favoriteChipsWrap}>
                      {surfFavorites.map((fav) => renderFavoriteChip(fav))}
                    </div>
                  </div>
                )}
                {skiFavorites.length > 0 && (
                  <div style={styles.favoriteGroup}>
                    <div style={styles.favoriteGroupTitle}>🏔️ Snow</div>
                    <div style={styles.favoriteChipsWrap}>
                      {skiFavorites.map((fav) => renderFavoriteChip(fav))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* Media Grid (only when allowed) */}
{!isBlocked && canViewPrivate && (
  <div style={styles.grid} data-profile-media-grid>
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
        <ProfileThumb post={post} index={i} onOpen={openViewer} />
      </div>
    ))}
  </div>
)}


      <div style={styles.bottomSpacer} />

      {/* Viewers */}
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

      {showMyViewer && posts[currentIndex] && (
        <MyPostViewer
          items={posts}
          startIndex={currentIndex}
          onClose={closeMyViewer}
          onEdit={(item) => goToEdit(item)}
          onDelete={async (item) => {
            await deleteItem(item);
            setTimeout(() => {
              setPosts((prev) => {
                const next = prev;
                if (next.length === 0) closeMyViewer();
                else if (currentIndex >= next.length)
                  setCurrentIndex(next.length - 1);
                return next;
              });
            }, 0);
          }}
          onUpdated={(id, patch) => {
            setPosts((prev) =>
              prev.map((p) =>
                String(p.id) === String(id) ? { ...p, ...patch } : p
              )
            );
          }}
        />
      )}

      {/* Followers / Following Modals */}
      {!isBlocked &&
        canViewPrivate &&
        showFollowersModal && (
          <div
            style={styles.lightModalBackdrop}
            onClick={() => setShowFollowersModal(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Followers"
          >
            <div
              style={styles.lightModal}
              onClick={(e) => e.stopPropagation()}
            >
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
                          e.currentTarget.src = DEFAULT_AVATAR;
                        }}
                        style={styles.personAvatar}
                      />
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                        }}
                      >
                        <span style={styles.personName}>
                          @{p.username || "User"}
                        </span>
                      </div>
                      {p.id && (
                        <span aria-hidden style={styles.personChevron}>
                          ›
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

      {!isBlocked &&
        canViewPrivate &&
        showFollowingModal && (
          <div
            style={styles.lightModalBackdrop}
            onClick={() => setShowFollowingModal(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Following"
          >
            <div
              style={styles.lightModal}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ marginTop: 0 }}>Following</h3>
              <div style={styles.peopleList}>
                {following.length === 0 ? (
                  <p style={{ color: "#666" }}>
                    Not following anyone yet.
                  </p>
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
                          e.currentTarget.src = DEFAULT_AVATAR;
                        }}
                        style={styles.personAvatar}
                      />
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                        }}
                      >
                        <span style={styles.personName}>
                          @{p.username || "User"}
                        </span>
                      </div>
                      {p.id && (
                        <span aria-hidden style={styles.personChevron}>
                          ›
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

      {/* Share Profile QR Modal */}
      <ShareProfileQrModal
        open={showQrModal}
        onClose={() => setShowQrModal(false)}
        profileUrl={profileUrl}  // copy button uses this
        qrUrl={qrUrl}            // QR code uses this
        displayName={displayName}
      />


      {/* ⋯ MORE SHEET */}
      <BottomSheet
        open={showMore}
        onClose={() => setShowMore(false)}
        ariaLabel="More actions"
      >
               {isOwnProfile ? (
          <>
            <SheetItem
              icon="📤"
              label="Upload"
              onClick={() => {
                setShowMore(false);
                // Use the same launch → picker → edit flow as the bottom nav
                const sport =
                  primaryHomeKind === "snow" ? "ski" : "surf";

                navigate("/launch-upload", {
                  state: {
                    uiSport: sport,
                    mapCtx: sport === "ski" ? "snow" : "surf",
                    type: sport,
                    mode: "create",
                    from: "profile-menu",
                  },
                });
              }}
            />

            
            <SheetItem
              icon="⚙️"
              label="Settings"
              onClick={() => {
                setShowMore(false);
                navigate("/settings");
              }}
            />
            <SheetItem
              icon="📬"
              label="Inbox"
              onClick={() => {
                setShowMore(false);
                navigate("/chat/inbox");
              }}
            />
            <SheetItem
              icon="📨"
              label="Follow Requests"
              onClick={() => {
                setShowMore(false);
                navigate("/requests");
              }}
            />
            <SheetItem
              icon="🔖"
              label="Saved"
              onClick={() => {
                setShowMore(false);
                navigate("/saved");
              }}
            />
            
          </>
        ) : (
          <>
      
            {!isBlocked ? (
              <SheetItem
                icon="🚫"
                label="Block"
                onClick={() => {
                  setShowMore(false);
                  doBlock();
                }}
                danger
              />
            ) : (
              <SheetItem
                icon="✅"
                label="Unblock"
                onClick={() => {
                  setShowMore(false);
                  doUnblock();
                }}
              />
            )}

            <SheetItem
              icon="🚩"
              label="Report"
              onClick={() => {
                setShowMore(false);
                setReportOpen(true);
              }}
              danger
            />
          </>
        )}
      </BottomSheet>

      <ReportSheet
  open={reportOpen}
  onClose={() => setReportOpen(false)}
  targetType="user"
  targetId={Number.isFinite(Number(targetUserId)) ? Number(targetUserId) : null}
  targetLabel={
    user?.username ? `@${user.username}` : (user?.name || "this user")
  }
  bottomOffset={96}
/>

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

  dotsBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    border: "1px solid #e5e7eb",
    background: "#fff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    fontSize: 20,
    lineHeight: 1,
  },
  shareBtn: {
    position: "absolute",
    top: 10,
    right: 52, // now in the middle
    width: 36,
    height: 36,
    borderRadius: 18,
    border: "1px solid #e5e7eb",
    background: "#ffffff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
    display: "grid",
    placeItems: "center",
    fontSize: 18,
    cursor: "pointer",
    padding: 0,
  },
  qrExitBtn: {
    position: "absolute",
    top: 10,
    left: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    border: "1px solid #e5e7eb",
    background: "#ffffff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
    display: "grid",
    placeItems: "center",
    fontSize: 18,
    cursor: "pointer",
    padding: 0,
    lineHeight: 1,
  },


  // pencil now left-most of the three icons
  editProfileFloatingBtn: {
    position: "absolute",
    top: 10,
    right: 94, // left-most now
    width: 36,
    height: 36,
    borderRadius: 18,
    border: "1px solid #e5e7eb",
    background: "#ffffff",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
    display: "grid",
    placeItems: "center",
    fontSize: 18,
    cursor: "pointer",
    padding: 0,
  },

playBadge: {
  position: "absolute",
  top: 8,
  right: 8,
  width: 28,
  height: 28,
  borderRadius: 14,
  background: "rgba(0,0,0,0.55)",
  display: "grid",
  placeItems: "center",
  color: "#fff",
  fontSize: 14,
  lineHeight: 1,
  pointerEvents: "none",
},


  headerTop: {
    display: "flex",
    gap: 12,
    alignItems: "center",
  },
  userInfo: { flex: 1, minWidth: 0 },
  profileImage: {
    width: 86,
    height: 86,
    objectFit: "cover",
    borderRadius: "50%",
    border: `3px solid ${ACCENT}`,
  },
  usernameRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    justifyContent: "space-between",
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

  bio: { fontSize: 14, color: "#555", marginBottom: 4, marginTop: 4 },

  homeSpotsRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 6,
    marginTop: 2,
  },

  // match Favorite Spots chip styling
  homePill: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "6px 12px",
    borderRadius: 18,
    background: "#E6F8FD",
    border: "1px solid #BDEAF7",
    fontSize: 12,
    color: "#0B6B88",
  },
  homePillButton: {
    cursor: "pointer",
  },
  homePillLabel: {
    fontWeight: 600,
    opacity: 0.9,
  },
  homePillName: {
    fontWeight: 600,
  },
  activityRow: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: "#6b7280",
    marginTop: 2,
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

  followStats: {
    display: "flex",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTop: "1px solid #eee",
  },

  statButton: {
    flex: 1,
    background: "#f3f4f6",
    borderRadius: 999,
    border: "1px solid #e5e7eb",
    padding: "6px 8px",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    minHeight: 40,
  },

  statNumber: {
    fontSize: 16,
    fontWeight: 800,
    color: "#111827",
    lineHeight: 1.1,
  },

  statLabel: {
    fontSize: 11,
    color: "#6b7280",
    marginTop: 1,
  },


  lockCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },
  btn: {
    borderRadius: 12,
    padding: "8px 12px",
    fontWeight: 700,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  btnAccent: { borderColor: "#00B4D8", color: "#0b6b88" },
  btnFollow: { borderColor: "#10b981", color: "#065f46" },
  btnNeutral: {
    borderColor: "#9ca3af",
    color: "#374151",
    background: "#f3f4f6",
  },
  btnDisabled: {
    borderColor: "#e5e7eb",
    color: "#9ca3af",
    background: "#fafafa",
    cursor: "not-allowed",
  },

  favoritesCard: {
    background: "#fff",
    borderRadius: 12,
    padding: 16,
    margin: "0 15px 10px 15px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  },
  favoritesHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  editFavBtn: {
    fontSize: 12,
    borderRadius: 12,
    padding: "4px 10px",
    border: `1px solid ${ACCENT}`,
    color: ACCENT,
    background: "#fff",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  favoriteGroupsWrap: {
    marginTop: 10,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  favoriteGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  favoriteGroupTitle: {
    fontSize: 13,
    fontWeight: 700,
    color: "#0f172a",
  },
  favoriteChipsWrap: {
    display: "flex",
    flexWrap: "nowrap",
    gap: 8,
    overflowX: "auto",
    paddingBottom: 4,
  },
  favoriteChip: {
    position: "relative",
    padding: "6px 26px 6px 12px", // was 10px, small tweak only if you want
    background: "#E6F8FD",
    color: "#0B6B88",
    borderRadius: 18,
    fontSize: 13,
    cursor: "pointer",
    border: "1px solid #BDEAF7",
    userSelect: "none",
    display: "inline-flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    whiteSpace: "nowrap",
  },


  favoriteName: {
    fontSize: 13,
    fontWeight: 600,
    color: "#0B6B88",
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

  /* bottom sheet */
  sheetBackdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.35)",
    zIndex: 4000,
    display: "grid",
    alignItems: "end",
  },
  sheet: {
    background: "#fff",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: "10px 12px 14px",
    paddingBottom:
      "calc(18px + var(--bottom-nav-offset, 96px) + env(safe-area-inset-bottom, 0px))",
    boxShadow: "0 -8px 24px rgba(0,0,0,0.2)",
    maxHeight: "min(86vh, calc(100vh - 72px))",
    overflowY: "auto",
    WebkitOverflowScrolling: "touch",
    overscrollBehavior: "contain",
  },
  sheetGrip: {
    width: 40,
    height: 4,
    background: "rgba(0,0,0,.15)",
    borderRadius: 2,
    margin: "6px auto 10px",
  },
  sheetItem: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "12px 10px",
    background: "#fff",
    border: "1px solid #eee",
    borderRadius: 12,
    marginBottom: 8,
    textAlign: "left",
    cursor: "pointer",
  },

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
  },
  personName: { fontSize: 14, color: "#0f172a", fontWeight: 600 },
  personChevron: { marginLeft: "auto", opacity: 0.45, fontSize: 20, lineHeight: 1 },
};

export default Profile;
