import React, {
    useEffect,
    useMemo,
    useRef,
    useState,
    useLayoutEffect,
  } from "react";
  import api from "../api/axios";
  import { pickMediaSources } from "../utils/media";
  
  /**
   * Full-screen vertical reel viewer (mobile-first)
   * - Images: object-fit contain (no crop)
   * - Videos: object-fit cover (immersive) — flip VIDEO_FIT to "contain" if desired
   * - Safe-area aware paddings, larger touch targets, accessible labels
   */
  
  const VIDEO_FIT = "cover";
  
  export default function ReelViewer({ items, item, startIndex = 0, onClose }) {
    const [slides, setSlides] = useState(() =>
      Array.isArray(items) && items.length ? items : item ? [item] : []
    );
    const [initialIndex, setInitialIndex] = useState(startIndex);
    const [snapReady, setSnapReady] = useState(false);
    const feedRef = useRef(null);
  
    // tiny toast
    const [toast, setToast] = useState("");
    const showToast = (msg) => {
      setToast(msg);
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => setToast(""), 1400);
    };
  
    // fetch feed if only a single item provided
    useEffect(() => {
      if (Array.isArray(items) && items.length) return;
      let cancelled = false;
      (async () => {
        try {
          const token = localStorage.getItem("token");
          const auth = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
          const { data } = await api.get("/api/all-media", auth);
          if (cancelled || !Array.isArray(data) || data.length === 0) return;
          let idx = 0;
          if (item) {
            const found = data.findIndex(
              (d) =>
                (d.id != null && item.id != null && String(d.id) === String(item.id)) ||
                (d.video_url && item.video_url && d.video_url === item.video_url) ||
                (d.image_url && item.image_url && d.image_url === item.image_url)
            );
            idx = found >= 0 ? found : 0;
          }
          setSlides(data);
          setInitialIndex(idx);
        } catch {
          setSlides(item ? [item] : []);
          setInitialIndex(0);
        }
      })();
      return () => { cancelled = true; };
    }, [items, item]);
  
    // jump to correct slide BEFORE enabling snap
    useLayoutEffect(() => {
      const el = feedRef.current;
      if (!el || slides.length === 0) return;
  
      setSnapReady(false);
      const idx = clamp(initialIndex, 0, slides.length - 1);
  
      const tryScroll = () => {
        const child = el.children[idx];
        if (!child) return false;
        el.scrollTo({ top: child.offsetTop, behavior: "auto" });
        setSnapReady(true);
        return true;
      };
  
      if (tryScroll()) return;
  
      let tries = 0;
      const loop = () => {
        tries += 1;
        if (tryScroll() || tries >= 10) return;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }, [slides, initialIndex]);
  
    // swipe-down to close
    const touchStartY = useRef(null);
    const onTouchStart = (e) => (touchStartY.current = e.touches?.[0]?.clientY ?? null);
    const onTouchEnd = (e) => {
      const s = touchStartY.current;
      touchStartY.current = null;
      if (s == null) return;
      const end = e.changedTouches?.[0]?.clientY ?? s;
      if (end - s > 140) onClose?.();
    };
  
    // ESC to close (handy on desktop)
    useEffect(() => {
      const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);
  
    if (slides.length === 0) {
      return (
        <div style={root}>
          <button style={closeBtn} onClick={onClose} aria-label="Close">✕</button>
          <div style={{ ...stage, color: "#bbb" }}>No media available</div>
        </div>
      );
    }
  
    return (
      <div style={root} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <button style={closeBtn} onClick={onClose} aria-label="Close">✕</button>
  
        <div
          ref={feedRef}
          style={{ ...feed, ...(snapReady ? {} : noSnap) }}
          role="list"
          aria-label="Reel feed"
        >
          {slides.map((data, i) => (
            <Slide key={data.id ?? i} data={data} showToast={showToast} />
          ))}
        </div>
  
        {toast && <div style={toastBox}>{toast}</div>}
      </div>
    );
  }
  
  /* -------------------- Slide -------------------- */
  
  function Slide({ data, showToast }) {
    const { kind, src, poster } = useMemo(() => pickMediaSources(data), [data]);
    const videoRef = useRef(null);
  
    const [likes, setLikes] = useState(0);
    const [liked, setLiked] = useState(false);
    const [commentsOpen, setCommentsOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(false);
    const [comments, setComments] = useState([]);
    const [text, setText] = useState("");
    const [following, setFollowing] = useState(false);
    const [saved, setSaved] = useState(false);
  
    const token = localStorage.getItem("token");
    const auth = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
    const user = safeParse(localStorage.getItem("user")) || {};
  
    const authorId =
      data?.user_id || data?.owner_id || data?.author_id || data?.userId || null;
    const canFollow = Boolean(authorId) && user?.id !== authorId;
  
    // preload states
    useEffect(() => {
      let mounted = true;
  
      (async () => {
        try {
          const r = await api.get(`/api/videos/${data.id}/likes`, auth);
          if (!mounted) return;
          setLikes(r.data?.count || 0);
          setLiked(Boolean(r.data?.liked));
        } catch {}
  
        try {
            const r = await api.get(`/api/videos/${data.id}/comments`, auth);
             if (!mounted) return;
             setComments(r.data || []);
        } catch {
          try {
            if (data.video_url) {
              const enc = encodeURIComponent(data.video_url);
              const r2 = await api.get(`/api/comments/${enc}`, auth);
              if (!mounted) return setComments(r2.data || []);
            }
          } catch {}
        }
  
        if (canFollow) {
          try {
            const r = await api.get(`/api/is-following/${authorId}`, auth);
            if (!mounted) return setFollowing(Boolean(r.data?.following ?? r.data));
          } catch {
            const local = safeParse(localStorage.getItem("followedUsers")) || [];
            setFollowing(local.includes(authorId));
          }
        }
  
        try {
          const r = await api.get(`/api/videos/${data.id}/is-saved`, auth);
          if (!mounted) return setSaved(Boolean(r.data?.saved ?? r.data));
        } catch {
          const arr = safeParse(localStorage.getItem("savedReels")) || [];
          setSaved(arr.includes(data.id));
        }
      })();
  
      return () => { mounted = false; };
    }, [data?.id, data?.video_url, canFollow, authorId, token]);
  
    // autoplay/pause when visible
    useEffect(() => {
      if (kind !== "video" || !videoRef.current) return;
      const node = videoRef.current;
      const io = new IntersectionObserver(
        (entries) => {
          const e = entries[0];
          if (!e) return;
          if (e.isIntersecting && e.intersectionRatio > 0.6) {
            node.muted = true;
            node.play().catch(() => {});
          } else {
            node.pause();
          }
        },
        { threshold: [0, 0.6, 1] }
      );
      io.observe(node);
      return () => io.disconnect();
    }, [kind]);
  
    /* interactions */
    const toggleLike = async () => {
      try {
        const r = await api.post(`/api/videos/${data.id}/like`, null, auth);
        const now = Boolean(r.data?.liked);
        setLiked(now);
        setLikes((c) => Math.max(0, c + (now ? 1 : -1)));
      } catch {}
    };
  
    const postComment = async () => {
      const t = text.trim();
      if (!t) return;
      try {
        const body = { video_id: data.id, comment: t };
    const r = await api.post("/api/comments", body, auth);
    setComments((arr) => [r.data || body, ...arr]);
    setText("");
  } catch {
    showToast("Couldn't post comment");
  }
};
  
    const followLocalToggle = (next) => {
      const key = "followedUsers";
      const arr = safeParse(localStorage.getItem(key)) || [];
      const i = arr.indexOf(authorId);
      if (next) { if (i < 0) arr.push(authorId); setFollowing(true); }
      else { if (i >= 0) arr.splice(i, 1); setFollowing(false); }
      localStorage.setItem(key, JSON.stringify(arr));
    };
  
    const toggleFollow = async () => {
      if (!canFollow) return;
      if (!token) { followLocalToggle(!following); showToast(!following ? "Following" : "Unfollowed"); return; }
      try {
        if (following) {
          try { await api.delete(`/api/users/${authorId}/follow`, auth); setFollowing(false); showToast("Unfollowed"); return; } catch {}
          try { await api.post(`/api/follow/${authorId}/unfollow`, null, auth); setFollowing(false); showToast("Unfollowed"); return; } catch {}
          await api.post(`/api/follow`, { target_id: authorId, action: "unfollow" }, auth);
          setFollowing(false); showToast("Unfollowed");
        } else {
          try { await api.post(`/api/users/${authorId}/follow`, null, auth); setFollowing(true); showToast("Following"); return; } catch {}
          try { await api.post(`/api/follow/${authorId}`, null, auth); setFollowing(true); showToast("Following"); return; } catch {}
          await api.post(`/api/follow`, { target_id: authorId, action: "follow" }, auth);
          setFollowing(true); showToast("Following");
        }
      } catch {
        followLocalToggle(!following);
        showToast("Updated (local)");
      }
    };
  
    const toggleSave = async () => {
      const key = "savedReels";
      const localToggle = (next) => {
        const arr = safeParse(localStorage.getItem(key)) || [];
        const i = arr.indexOf(data.id);
        if (next) { if (i < 0) arr.push(data.id); setSaved(true); }
        else { if (i >= 0) arr.splice(i, 1); setSaved(false); }
        localStorage.setItem(key, JSON.stringify(arr));
      };
      try {
        const next = !saved;
        try {
          const r = await api.post(`/api/videos/${data.id}/save`, { save: next }, auth);
          setSaved(Boolean(r.data?.saved ?? next));
          showToast(next ? "Saved" : "Removed");
          return;
        } catch {}
        try {
          await api.post(`/api/videos/${data.id}/toggle-save`, null, auth);
          setSaved(next);
          showToast(next ? "Saved" : "Removed");
          return;
        } catch {}
        localToggle(next);
        showToast(next ? "Saved (local)" : "Removed (local)");
      } catch {
        localToggle(!saved);
        showToast(!saved ? "Saved (local)" : "Removed (local)");
      }
    };
  
    const share = async () => {
      const shareUrl = data?.permalink || data?.share_url || src || window.location.href;
      const title = `${data.username || "Surfer"} at ${data.spot_name || data?.metadata?.spotName || "Unknown spot"}`;
      const text = data?.caption || "";
      if (navigator.share) { try { await navigator.share({ title, text, url: shareUrl }); return; } catch {} }
      try { await navigator.clipboard.writeText(shareUrl); showToast("Link copied"); }
      catch { showToast("Couldn't copy link"); }
    };
  
    // double-tap like / single-tap play-pause
    const lastTapRef = useRef(0);
    const onTap = () => {
      const now = Date.now();
      if (now - lastTapRef.current < 300) {
        toggleLike();
      } else if (kind === "video" && videoRef.current) {
        const v = videoRef.current;
        if (v.paused) v.play().catch(() => {}); else v.pause();
      }
      lastTapRef.current = now;
    };
  
    const m = data?.metadata || {};
    const spot = data.spot_name || m.spotName || "Unknown Spot";
    const date = m.date || (data.upload_time ? new Date(data.upload_time).toISOString().split("T")[0] : "");
    const caption = data.caption || m.description || "";
    const username = data.username || data?.user?.username || "Surfer";
    const info = [
      ["Spot", spot],
      ["Date", date || "—"],
      ["Wave Height", m.waveHeight ?? "—"],
      ["Weather", m.weather || "—"],
      ["Wind", m.windDirection || "—"],
      ["Crowd", m.crowd || "—"],
      ["Caption", caption || "—"],
      ["Tags", Array.isArray(data.tags) ? data.tags.join(", ") : Array.isArray(m.tags) ? m.tags.join(", ") : "—"],
    ];
  
    return (
      <section style={slide} role="listitem" aria-label={spot}>
        <div style={stage} onClick={onTap}>
          {kind === "video" ? (
            <video
              key={src}
              ref={videoRef}
              src={src}
              poster={poster || undefined}
              playsInline
              muted
              loop
              autoPlay
              controls={false}
              preload="metadata"
              style={VIDEO_FIT === "contain" ? mediaContain : mediaCover}
            />
          ) : (
            <img src={src} alt={spot} style={mediaContain} />
          )}
  
          {/* legibility gradients */}
          <div style={topGrad} />
          <div style={bottomGrad} />
  
          {/* top chip */}
          <div style={topLeft}>
            <div style={chip}>
              <span style={{ fontWeight: 700, marginRight: 8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {spot}
              </span>
              {canFollow && (
                <button
                  onClick={(e) => { e.stopPropagation(); toggleFollow(); }}
                  style={{ ...followBtn, background: following ? "#0ea5e9" : "#22c55e" }}
                  aria-label={following ? "Unfollow" : "Follow"}
                  title={following ? "Unfollow" : "Follow"}
                >
                  {following ? "Following" : "Follow"}
                </button>
              )}
            </div>
          </div>
  
          {/* right rail */}
          <div style={rail}>
            <RailBtn label={liked ? "Unlike" : "Like"} onClick={toggleLike}>
              <div style={{ fontSize: 22 }}>{liked ? "❤️" : "🤍"}</div>
              <div style={railCount}>{likes}</div>
            </RailBtn>
            <RailBtn label="Comments" onClick={() => setCommentsOpen(true)}>💬</RailBtn>
            {canFollow && <RailBtn label={following ? "Unfollow" : "Follow"} onClick={toggleFollow}>{following ? "👥" : "👤"}</RailBtn>}
            <RailBtn label="Share" onClick={share}>📤</RailBtn>
            <RailBtn label={saved ? "Unsave" : "Save"} onClick={toggleSave}>{saved ? "🔖" : "📑"}</RailBtn>
            <RailBtn label="Details" onClick={() => setInfoOpen(true)}>ℹ️</RailBtn>
          </div>
  
          {/* bottom caption */}
          <div style={captionBar}>
            <div style={captionUser}>@{username}</div>
            {caption && <div style={captionText}>{caption}</div>}
            <div style={captionMeta}>{date ? `• ${date}` : ""}</div>
          </div>
        </div>
  
        {/* comments drawer */}
        {commentsOpen && (
          <Drawer title="Comments" onClose={() => setCommentsOpen(false)}>
            <div style={commentsList}>
              {comments.map((c) => (
                <div key={c.id || c.created_at} style={commentRow}>
                  <div style={{ fontWeight: 700, marginBottom: 2 }}>{c.username || "User"}</div>
                  <div>{c.comment}</div>
                </div>
              ))}
              {comments.length === 0 && <div style={{ opacity: 0.6 }}>No comments yet.</div>}
            </div>
            <div style={commentInputRow}>
              <input
                placeholder="Write a comment…"
                value={text}
                onChange={(e) => setText(e.target.value)}
                style={input}
              />
              <button onClick={postComment} style={sendBtn}>Send</button>
            </div>
          </Drawer>
        )}
  
        {/* info drawer */}
        {infoOpen && (
          <Drawer title="Details" onClose={() => setInfoOpen(false)}>
            <div style={{ padding: 12 }}>
              <table style={table}>
                <tbody>
                  {info.map(([k, v]) => (
                    <tr key={k}>
                      <td style={th}>{k}</td>
                      <td style={td}>{String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Drawer>
        )}
      </section>
    );
  }
  
  /* -------- small bits -------- */
  
  function Drawer({ title, children, onClose }) {
    return (
      <div style={drawer}>
        <div style={drawerHead}>
          <strong>{title}</strong>
          <button onClick={onClose} style={xBtn} aria-label={`Close ${title}`}>✕</button>
        </div>
        {children}
        <div style={{ height: "env(safe-area-inset-bottom)" }} />
      </div>
    );
  }
  
  function RailBtn({ onClick, children, label }) {
    return (
      <button
        onClick={onClick}
        style={fab}
        aria-label={label || "action"}
        title={label || undefined}
      >
        {children}
      </button>
    );
  }
  
  /* -------- helpers & styles -------- */
  
  const safeParse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  
  /* container */
  const root = {
    position: "fixed",
    inset: 0,
    background: "#000",
    color: "#fff",
    zIndex: 60,
    height: "100svh",
    maxHeight: "100vh",
    paddingTop: "env(safe-area-inset-top)",
    paddingBottom: "env(safe-area-inset-bottom)",
    paddingLeft: "env(safe-area-inset-left)",
    paddingRight: "env(safe-area-inset-right)",
  };
  const feed = {
    height: "100%",
    overflowY: "auto",
    scrollSnapType: "y mandatory",
    overscrollBehaviorY: "contain",
    WebkitOverflowScrolling: "touch",
  };
  const noSnap = { scrollSnapType: "none" };
  
  const slide = {
    height: "100svh",
    maxHeight: "100vh",
    width: "100%",
    position: "relative",
    scrollSnapAlign: "start",
    background: "#000",
  };
  
  const stage = {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    touchAction: "pan-y",
  };
  
  /* media fit */
  const mediaContain = {
    maxWidth: "100%",
    maxHeight: "100%",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
  };
  const mediaCover = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  };
  
  /* overlays */
  const topGrad = {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 96,
    background: "linear-gradient(to bottom, rgba(0,0,0,.55), rgba(0,0,0,0))",
    pointerEvents: "none",
  };
  const bottomGrad = {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 160,
    background: "linear-gradient(to top, rgba(0,0,0,.6), rgba(0,0,0,0))",
    pointerEvents: "none",
  };
  
  /* top chip */
  const topLeft = {
    position: "absolute",
    top: 10,
    left: 12,
    right: 84,
    zIndex: 2,
  };
  const chip = {
    display: "inline-flex",
    alignItems: "center",
    padding: "6px 10px",
    borderRadius: 12,
    background: "rgba(15,15,15,.55)",
    border: "1px solid rgba(255,255,255,.12)",
    fontSize: 14,
  };
  const followBtn = {
    border: "none",
    color: "#fff",
    padding: "6px 10px",
    borderRadius: 999,
    fontWeight: 700,
    cursor: "pointer",
  };
  
  /* right rail (clear safe area, larger hit area) */
  const rail = {
    position: "absolute",
    right: "max(12px, env(safe-area-inset-right))",
    bottom: "calc(16px + env(safe-area-inset-bottom))",
    display: "grid",
    gap: 12,
    zIndex: 2,
  };
  const fab = {
    width: 56,
    height: 56,
    borderRadius: 999,
    background: "rgba(18,18,18,.72)",
    color: "#fff",
    border: "1px solid rgba(255,255,255,.18)",
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    WebkitTapHighlightColor: "transparent",
    backdropFilter: "saturate(120%) blur(2px)",
  };
  const railCount = { fontSize: 11, marginTop: 4, opacity: 0.9 };
  
  /* caption */
  const captionBar = {
    position: "absolute",
    left: 12,
    right: 84,
    bottom: "calc(14px + env(safe-area-inset-bottom))",
    color: "#fff",
    fontSize: 13,
    display: "grid",
    gap: 4,
    zIndex: 2,
    textShadow: "0 1px 2px rgba(0,0,0,.5)",
  };
  const captionUser = { fontWeight: 700 };
  const captionText = {
    opacity: 0.95,
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  };
  const captionMeta = { opacity: 0.85 };
  
  /* close */
  const closeBtn = {
    position: "absolute",
    top: "max(12px, env(safe-area-inset-top))",
    right: "max(12px, env(safe-area-inset-right))",
    width: 44,
    height: 44,
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,.18)",
    background: "rgba(20,20,20,.75)",
    color: "#fff",
    cursor: "pointer",
    zIndex: 3,
  };
  
  /* drawers */
  const drawer = {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    background: "#0f1115",
    borderTop: "1px solid #222",
    color: "#fff",
    maxHeight: "70vh",
    zIndex: 3,
    boxShadow: "0 -12px 26px rgba(0,0,0,.45)",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  };
  const drawerHead = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 14px",
    borderBottom: "1px solid #222",
  };
  const xBtn = {
    background: "transparent",
    border: "none",
    color: "#fff",
    fontSize: 18,
    cursor: "pointer",
  };
  const commentsList = {
    maxHeight: 280,
    overflow: "auto",
    padding: 12,
    display: "grid",
    gap: 10,
  };
  const commentRow = {
    background: "rgba(255,255,255,.04)",
    padding: "8px 10px",
    borderRadius: 10,
  };
  const commentInputRow = {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    gap: 8,
    padding: 10,
    borderTop: "1px solid #222",
  };
  const input = {
    background: "#0b0d11",
    color: "#fff",
    border: "1px solid #222",
    borderRadius: 10,
    padding: "10px 12px",
  };
  const sendBtn = {
    background: "#1d4ed8",
    color: "#fff",
    border: "none",
    borderRadius: 10,
    padding: "10px 14px",
    cursor: "pointer",
  };
  
  /* table */
  const table = { width: "100%", borderCollapse: "separate", borderSpacing: "0 6px", fontSize: 14 };
  const th = { opacity: 0.7, paddingRight: 12, width: 130, verticalAlign: "top" };
  const td = { fontWeight: 600, wordBreak: "break-word" };
  
  /* toast */
  const toastBox = {
    position: "fixed",
    left: "50%",
    bottom: "calc(24px + env(safe-area-inset-bottom))",
    transform: "translateX(-50%)",
    background: "rgba(20,20,20,.9)",
    color: "#fff",
    padding: "10px 14px",
    borderRadius: 999,
    fontSize: 13,
    zIndex: 4,
  };
  