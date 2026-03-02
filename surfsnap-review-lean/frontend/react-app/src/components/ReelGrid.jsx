// ===============================
// src/components/ReelGrid.jsx
// ===============================
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import debounce from "lodash.debounce";
import { useLocation } from "react-router-dom";
import AdaptiveVideo from "./AdaptiveVideo";
import ReelViewer from "./ReelViewer";
import "./ReelGrid.css";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

const getMediaUrl = (path) => {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path.trim();
  const clean = String(path).trim().replace(/^\/+/, "");
  return `${API_BASE}/${clean}`.replace(/([^:]\/)\/+/g, "$1");
};

// extension helper ignoring query/hash
const extOf = (raw) =>
  (String(raw).split("?")[0].split("#")[0].split(".").pop() || "")
    .trim()
    .toLowerCase();

const buildImgFallbacks = (url) => {
  const ext = extOf(url);
  const list = [url];

  // jpeg <-> jpg
  if (ext === "jpeg") list.push(url.replace(/\.jpeg(\?|#|$)/i, ".jpg$1"));
  if (ext === "jpg") list.push(url.replace(/\.jpg(\?|#|$)/i, ".jpeg$1"));

  // heic/heif -> common web formats
  if (ext === "heic" || ext === "heif") {
    list.push(
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".jpg$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".jpeg$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".png$2"),
      url.replace(/\.(heic|heif)(\?|#|$)/i, ".webp$2")
    );
  }
  return Array.from(new Set(list));
};

/* ---------- Single tile in the grid ---------- */
function MediaCard({ item, index, onOpen }) {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [vidFailed, setVidFailed] = useState(false);

  const raw = (item?.video_url || item?.image_url || "").trim();
  const primaryUrl = getMediaUrl(raw);
  const primaryExt = extOf(primaryUrl);

  const isHls = primaryExt === "m3u8";
  const isVideo = ["mp4", "mov", "webm", "m4v"].includes(primaryExt);
  const isImage = ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "jfif"].includes(
    primaryExt
  );

  // image candidate list and index
  const imgCandidates = useMemo(() => buildImgFallbacks(primaryUrl), [primaryUrl]);
  const [imgIdx, setImgIdx] = useState(0);

  useEffect(() => {
    setImgIdx(0);
    setLoaded(false);
    setVidFailed(false);
  }, [primaryUrl]);

  // Lazy reveal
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

  // Autoplay muted previews for videos (if supported)
  useEffect(() => {
    if (!visible || !videoRef.current) return;
    const v = videoRef.current;
    const onCanPlay = () => v.play().catch(() => {});
    v.addEventListener("canplay", onCanPlay);
    v.load();
    return () => v.removeEventListener("canplay", onCanPlay);
  }, [visible]);

  // Render content
  let content = <div style={{ background: "#1a1a1a", width: "100%", height: "100%" }} />;

  if (visible && primaryUrl) {
    if (isVideo && !vidFailed) {
      // Try previewing; if it errors (often with .mov), fall back to placeholder
      content = (
        <video
          ref={videoRef}
          className="grid-video"
          src={primaryUrl}
          preload="metadata"
          muted
          loop
          playsInline
          autoPlay
          onLoadedData={() => setLoaded(true)}
          onError={(e) => {
            setLoaded(true);
            setVidFailed(true);
            console.warn("Video failed in grid:", primaryUrl, e);
          }}
        />
      );
    } else if (isHls && !vidFailed) {
      content = (
        <AdaptiveVideo
          src={primaryUrl}
          preload="metadata"
          muted
          loop
          onLoaded={() => setLoaded(true)}
          onError={() => {
            setLoaded(true);
            setVidFailed(true);
          }}
        />
      );
    } else {
      // Treat anything else as an image (also used when video failed)
      const bust = item?.updated_at || item?.upload_time || item?.created_at || "";
      const candidate = imgCandidates[imgIdx] || "";
      const withBust =
        candidate && bust
          ? `${candidate}${candidate.includes("?") ? "&" : "?"}v=${encodeURIComponent(bust)}`
          : candidate;

      content = candidate ? (
        <img
          className="reel-image"
          src={withBust}
          alt={item?.metadata?.description || "surf image"}
          loading="lazy"
          decoding="async"
          width={800}
          height={1000}
          onLoad={() => setLoaded(true)}
          onError={() => {
            const next = imgIdx + 1;
            if (next < imgCandidates.length) {
              setImgIdx(next);
            } else {
              setLoaded(true);
              console.warn("Image failed in grid:", candidate);
            }
          }}
        />
      ) : (
        <div
          style={{
            background:
              "linear-gradient(135deg, rgba(0,180,216,0.18), rgba(0,180,216,0.05))",
            width: "100%",
            height: "100%",
            display: "grid",
            placeItems: "center",
            color: "#fff",
            fontSize: 22,
          }}
        >
          <span>🎬</span>
        </div>
      );
    }
  }

  return (
    <button
      ref={containerRef}
      className={`media-card ${loaded ? "loaded" : "loading"}`}
      onClick={() => onOpen(index)}
      tabIndex={0}
      style={{ padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
      aria-label={`Open item ${index}`}
    >
      {content}
      <div className="spot-tag">{item?.spot_name || "🏝"}</div>
    </button>
  );
}

/* ---------- Grid + overlay viewer ---------- */
export default function ReelGrid() {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const spotFromUrl = query.get("spot")?.trim() || "";
  const startIdxFromUrl = Number.isFinite(+query.get("start"))
    ? parseInt(query.get("start"), 10)
    : null;

  const [media, setMedia] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);

  const [inputVal, setInputVal] = useState("");
  const [searchTerm, setSearchTerm] = useState("");

  // viewer overlay
  const [showViewer, setShowViewer] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pendingStart, setPendingStart] = useState(startIdxFromUrl);

  const loaderRef = useRef(null);
  const fetchedPagesRef = useRef(new Set());

  const debouncedSearch = useMemo(
    () => debounce((val) => setSearchTerm(val.trim().toLowerCase()), 300),
    []
  );
  useEffect(() => () => debouncedSearch.cancel(), [debouncedSearch]);

  // Reset when spot changes
  useEffect(() => {
    setMedia([]);
    setFiltered([]);
    setPage(1);
    setHasMore(true);
    setLoading(false);
    setPendingStart(startIdxFromUrl);
    fetchedPagesRef.current.clear();
  }, [spotFromUrl, startIdxFromUrl]);

  // Fetch a page (idempotent per scope+page)
  const fetchPage = useCallback(
    async (pageToGet) => {
      setLoading(true);
      try {
        const endpoint = spotFromUrl
          ? `${API_BASE}/api/videos-by-spot?spot=${encodeURIComponent(
              spotFromUrl
            )}&page=${pageToGet}&limit=24`
          : `${API_BASE}/api/all-media?page=${pageToGet}&limit=24`;

        const token = localStorage.getItem("token");
        const res = await fetch(endpoint, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        setMedia((prev) => {
          const map = new Map(prev.map((i) => [i.id, i]));
          (Array.isArray(data) ? data : []).forEach((i) => map.set(i.id, i));
          return Array.from(map.values()).sort(
            (a, b) =>
              new Date(b.upload_time || 0) - new Date(a.upload_time || 0)
          );
        });
        setHasMore(Array.isArray(data) && data.length > 0);
      } catch (e) {
        console.error("fetchPage error:", e);
      } finally {
        setLoading(false);
      }
    },
    [spotFromUrl]
  );

  // Only fetch each (scope, page) once
  useEffect(() => {
    if (!hasMore) return;
    const scope = spotFromUrl || "ALL";
    const key = `${scope}:${page}`;
    if (fetchedPagesRef.current.has(key)) return;
    fetchedPagesRef.current.add(key);
    fetchPage(page);
  }, [page, spotFromUrl, hasMore, fetchPage]);

  // Infinite scroll sentry
  useEffect(() => {
    const node = loaderRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !loading && hasMore) {
          setPage((p) => p + 1);
        }
      },
      { rootMargin: "150px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [loading, hasMore]);

  // Search filter
  useEffect(() => {
    const q = searchTerm;
    const list = !q
      ? media
      : media.filter(({ spot_name, metadata }) => {
          const name = (spot_name || "").toLowerCase();
          const desc =
            metadata?.description?.toLowerCase() ||
            metadata?.caption?.toLowerCase() ||
            "";
          return name.includes(q) || desc.includes(q);
        });
    setFiltered(list);
  }, [media, searchTerm]);

  // Auto-open viewer when start index provided in URL and data is ready
  useEffect(() => {
    if (pendingStart == null) return;
    if (filtered.length > pendingStart) {
      setCurrentIndex(pendingStart);
      setShowViewer(true);
      setPendingStart(null);
    }
  }, [filtered, pendingStart]);

  const handleSearch = (e) => {
    const val = e.target.value;
    setInputVal(val);
    debouncedSearch(val);
  };

  const openViewer = (idx) => {
    setCurrentIndex(idx);
    setShowViewer(true);
  };
  const closeViewer = () => setShowViewer(false);

  const next = () => setCurrentIndex((i) => Math.min(i + 1, filtered.length - 1));
  const prev = () => setCurrentIndex((i) => Math.max(i - 1, 0));

  // keyboard nav inside viewer
  useEffect(() => {
    if (!showViewer) return;
    const onKey = (e) => {
      if (e.key === "Escape") closeViewer();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showViewer, filtered.length]);

  return (
    <div className="reel-grid-container">
      <div className="reel-search-bar">
        <input
          className="reel-search-input"
          placeholder={
            spotFromUrl
              ? `Showing: ${spotFromUrl} — search within…`
              : "Search spots or descriptions…"
          }
          value={inputVal}
          onChange={handleSearch}
        />
      </div>

      <div className="reel-grid">
        {filtered.map((item, i) => (
          <MediaCard
            key={item.id != null ? item.id : `${i}-${item.video_url || item.image_url}`}
            item={item}
            index={i}
            onOpen={openViewer}
          />
        ))}
      </div>

      {hasMore && (
        <div ref={loaderRef} className="loader">
          🔄 Loading more…
        </div>
      )}

      {!hasMore && !loading && (
        <div className="loader" style={{ opacity: 0.6 }}>
          ✅ No more media
        </div>
      )}

      {/* ---------- Overlay viewer ---------- */}
      {showViewer && filtered[currentIndex] && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,.95)",
            zIndex: 1000,
          }}
        >
          <ReelViewer item={filtered[currentIndex]} onClose={closeViewer} />
          {/* optional prev/next hotspots */}
          <div
            onClick={prev}
            style={{ position: "fixed", left: 0, top: 0, bottom: 0, width: "22%" }}
          />
          <div
            onClick={next}
            style={{ position: "fixed", right: 0, top: 0, bottom: 0, width: "22%" }}
          />
        </div>
      )}
    </div>
  );
}
