import React, { forwardRef, useEffect, useMemo, useRef, useState } from "react";

/*
  AdaptiveVideo
  - Plays HLS via native HLS on iOS Safari/WKWebView, or via hls.js elsewhere.
  - Plays direct MP4/MOV/WebM directly when src is a file URL.
  - Falls back to a direct mp4/mov URL when provided.

  Fixes included:
  ✅ Prevent “quality gets worse later” by reducing sticky low-ABR behavior
  ✅ (Optional) On iOS native HLS: prefer a specific rung (default 720p v2) for autoplay reels
  ✅ Better hls.js ABR ramp-up + optional min/max level clamps
  ✅ IMPORTANT FIX: Don’t treat every non-empty src as HLS (removes swipe-to-next delay for MP4/MOV)

  Notes:
  - iOS autoplay is strict: muted + playsinline must be set BEFORE src/load.
  - iOS native HLS has limited programmatic ABR control; best practical fix is using a specific variant playlist.
*/

function mergeRefs(...refs) {
  return (node) => {
    refs.forEach((r) => {
      if (!r) return;
      if (typeof r === "function") r(node);
      else r.current = node;
    });
  };
}

function isHlsJsSupported() {
  try {
    return typeof window !== "undefined" && !!window.MediaSource;
  } catch {
    return false;
  }
}

function isHlsUrl(u) {
  return /\.m3u8(\?|#|$)/i.test(String(u || ""));
}

function isDirectVideoUrl(u) {
  return /\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(String(u || ""));
}

async function tryPlay(videoEl, debugLog) {
  if (!videoEl) return;
  try {
    const p = videoEl.play();
    if (p && typeof p.then === "function") await p;
  } catch (e) {
    debugLog?.("[AdaptiveVideo] play() failed", e);
  }
}

function rewriteHlsToR2(url) {
  const base = (process.env.REACT_APP_R2_PUBLIC_BASE || "")
    .trim()
    .replace(/\/+$/, "");
  if (!base) return url;

  try {
    const u = new URL(url, window.location.origin);
    const p = u.pathname;

    let rel = p.replace(/^\/uploads\//, "");
    rel = rel.replace(/^\/+/, "");
    const encoded = rel.split("/").map(encodeURIComponent).join("/");
    return `${base}/${encoded}`;
  } catch {
    return url;
  }
}

/**
 * Convert .../master.m3u8 into .../v{rung}.m3u8
 * Example:
 *   /uploads/hls/666/master.m3u8 -> /uploads/hls/666/v2.m3u8
 */
function toVariantPlaylist(hlsUrl, rung) {
  if (typeof rung !== "number") return null;
  if (rung < 0) return null;

  try {
    const u = new URL(hlsUrl, window.location.origin);
    const parts = u.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1];

    if (last !== "master.m3u8") return null;

    parts[parts.length - 1] = `v${rung}.m3u8`;
    u.pathname = "/" + parts.join("/");
    return u.toString();
  } catch {
    return null;
  }
}

function asV0(hlsUrl) {
  try {
    const u = new URL(hlsUrl, window.location.origin);
    const parts = u.pathname.split("/");
    if (parts[parts.length - 1] === "master.m3u8") {
      parts.splice(parts.length - 1, 0, "v0");
      u.pathname = parts.join("/");
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function enforceInlineAndMuted(videoEl, { playsInline, muted }) {
  if (!videoEl) return;

  // iOS needs these BEFORE src/load for autoplay-on-scroll
  if (playsInline) {
    videoEl.playsInline = true;
    videoEl.setAttribute("playsinline", "true");
    videoEl.setAttribute("webkit-playsinline", "true");
  }

  // muted: set property + attribute
  videoEl.muted = !!muted;
  if (muted) {
    videoEl.setAttribute("muted", ""); // important for some WKWebView cases
  } else {
    videoEl.removeAttribute("muted");
  }
}

const AdaptiveVideo = forwardRef(function AdaptiveVideo(
  {
    src,
    fallbackSrc,
    poster,
    className,
    style,
    preload = "auto",
    autoPlay = false,
    muted = true,
    loop = true,
    controls = false,
    playsInline = true,
    onLoaded,
    onError,
    debug = false,

    // Existing prop (kept)
    hlsStartLevel,

    // NEW (optional):
    // If true, when using native iOS HLS and autoPlay is true,
    // we load a fixed variant playlist instead of master to avoid ABR sticking low.
    // Default: true for autoplay reels.
    preferIosVariant,

    // Which rung to prefer on iOS native HLS if preferIosVariant is enabled.
    // Default: 2 (720p), since 1080p can be heavy on cellular.
    iosPreferRung = 2,

    // Optional hls.js clamps (levels are 0..n-1 as reported by hls.js)
    hlsMinLevel,
    hlsMaxLevel,

    // Optional: improve initial ABR estimate to reduce “start low then never recover”
    // (Only affects hls.js mode)
    abrDefaultEstimateKbps = 8000, // 8 Mbps “optimistic but not crazy”
  },
  ref
) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const triedV0Ref = useRef(false);
  const loadedOnceRef = useRef(false);

  const onLoadedRef = useRef(onLoaded);
  const onErrorRef = useRef(onError);
  const debugRef = useRef(debug);

  useEffect(() => {
    onLoadedRef.current = onLoaded;
  }, [onLoaded]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    debugRef.current = debug;
  }, [debug]);

  const debugLog = (...args) => {
    if (debugRef.current) console.log(...args);
  };

  // IMPORTANT:
  // - Only rewrite HLS URLs to R2 base (keeps segment paths consistent).
  // - Direct MP4/MOV/etc should be used as-is (no HLS pipeline).
  const resolvedSrc = useMemo(() => {
    if (!src) return "";
    if (isHlsUrl(src)) return rewriteHlsToR2(src);
    return src;
  }, [src]);

  // mode is derived from src (HLS only if .m3u8)
  const [mode, setMode] = useState(() => (isHlsUrl(src) ? "hls" : "direct"));
  const [currentSrc, setCurrentSrc] = useState(resolvedSrc || "");

  useEffect(() => {
    setMode(isHlsUrl(src) ? "hls" : "direct");
    setCurrentSrc(resolvedSrc || "");
    triedV0Ref.current = false;
  }, [src, resolvedSrc]);

  useEffect(() => {
    loadedOnceRef.current = false;
  }, [mode, currentSrc, fallbackSrc]);

  // Lightweight attribute updates (NO pipeline re-init)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    v.preload = preload || "auto";
    v.loop = !!loop;
    v.controls = !!controls;

    enforceInlineAndMuted(v, { playsInline, muted });

    if (poster) v.poster = poster;
  }, [preload, loop, controls, playsInline, muted, poster]);

  // -------------------------
  // 1) INIT / TEARDOWN effect
  // Only depends on source/mode changes (NOT autoPlay)
  // -------------------------
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;

    const cleanupHls = () => {
      const h = hlsRef.current;
      if (h) {
        try {
          h.destroy();
        } catch {}
      }
      hlsRef.current = null;
    };

    const detachSrc = () => {
      try {
        videoEl.pause();
      } catch {}
      try {
        videoEl.removeAttribute("src");
      } catch {}
      try {
        videoEl.load();
      } catch {}
    };

    const signalLoadedOnce = () => {
      if (loadedOnceRef.current) return;
      loadedOnceRef.current = true;
      onLoadedRef.current?.({ mode, src: currentSrc });
    };

    const onVideoError = (e) => {
      const mediaErr = videoEl.error;
      debugLog("[AdaptiveVideo] video error", mediaErr, e);

      onErrorRef.current?.(mediaErr || e);

      if (cancelled) return;

      // If HLS fails, switch to direct fallback immediately (and set currentSrc)
      if (mode === "hls" && fallbackSrc) {
        debugLog("[AdaptiveVideo] switching to direct fallback", fallbackSrc);
        cleanupHls();
        setMode("direct");
        setCurrentSrc(fallbackSrc);
        return;
      }

      // If HLS master fails, try v0 once
      if (mode === "hls" && !triedV0Ref.current) {
        const v0 = asV0(currentSrc);
        if (v0 && v0 !== currentSrc) {
          triedV0Ref.current = true;
          debugLog("[AdaptiveVideo] retrying HLS with v0 variant", v0);
          cleanupHls();
          setCurrentSrc(v0);
          return;
        }
      }
    };

    const onLoadedMetadata = () => {
      debugLog("[AdaptiveVideo] loadedmetadata");
      signalLoadedOnce();
    };
    const onCanPlay = () => {
      debugLog("[AdaptiveVideo] canplay");
      signalLoadedOnce();
    };

    videoEl.addEventListener("error", onVideoError);
    videoEl.addEventListener("loadedmetadata", onLoadedMetadata);
    videoEl.addEventListener("canplay", onCanPlay);

    (async () => {
      cleanupHls();

      // CRITICAL: set muted + playsinline BEFORE src/load (iOS autoplay)
      enforceInlineAndMuted(videoEl, { playsInline, muted });

      const hlsUrl = mode === "hls" ? (currentSrc || "") : "";

      // In direct mode, prefer currentSrc (which is src), else fallbackSrc.
      // In hls mode, directUrl is only used as a fallback.
      const directUrl =
        mode === "direct"
          ? (currentSrc || fallbackSrc || "")
          : (fallbackSrc || "");

      if (!hlsUrl && !directUrl) {
        detachSrc();
        return;
      }

      const canNativeHls =
        !!hlsUrl &&
        typeof videoEl.canPlayType === "function" &&
        !!videoEl.canPlayType("application/vnd.apple.mpegurl");

      // -------------------------
      // Native HLS path (iOS Safari / WKWebView)
      // -------------------------
      if (hlsUrl && canNativeHls) {
        // Don’t tie variant selection to autoPlay here.
        // ReelViewer should explicitly pass preferIosVariant when desired.
        const wantPrefer =
          typeof preferIosVariant === "boolean" ? preferIosVariant : true;

        const preferred =
          wantPrefer && typeof iosPreferRung === "number"
            ? toVariantPlaylist(hlsUrl, iosPreferRung)
            : null;

        const finalUrl = preferred || hlsUrl;

        debugLog("[AdaptiveVideo] init native HLS", {
          url: finalUrl,
          preferred: !!preferred,
          iosPreferRung,
        });

        detachSrc();

        // Re-enforce immediately after detach/load resets some state on iOS
        enforceInlineAndMuted(videoEl, { playsInline, muted });
        videoEl.src = finalUrl;

        try {
          videoEl.load();
        } catch {}

        return;
      }

      // -------------------------
      // hls.js path (MSE)
      // -------------------------
      if (hlsUrl && isHlsJsSupported()) {
        debugLog("[AdaptiveVideo] init hls.js", hlsUrl);
        const Hls = (await import("hls.js")).default;
        if (cancelled) return;

        const clampMin = Number.isFinite(Number(hlsMinLevel))
          ? Number(hlsMinLevel)
          : null;
        const clampMax = Number.isFinite(Number(hlsMaxLevel))
          ? Number(hlsMaxLevel)
          : null;

        // A more “optimistic” estimate helps prevent sticky low quality after a transient stall.
        const abrEstimate =
          Number.isFinite(Number(abrDefaultEstimateKbps)) &&
          Number(abrDefaultEstimateKbps) > 0
            ? Math.round(Number(abrDefaultEstimateKbps) * 1000)
            : 8000000;

        const h = new Hls({
          enableWorker: true,
          lowLatencyMode: false, // avoid weird heuristics if you're not doing LL-HLS
          backBufferLength: 30,

          // Big quality stability levers:
          abrEwmaFastLive: 3,
          abrEwmaSlowLive: 9,
          abrEwmaFastVoD: 3,
          abrEwmaSlowVoD: 9,
          abrEwmaDefaultEstimate: abrEstimate,

          // Don’t cap quality due to CSS sizing (can accidentally limit to low rungs)
          capLevelToPlayerSize: false,

          // Start level:
          startLevel: typeof hlsStartLevel === "number" ? hlsStartLevel : -1,
        });

        hlsRef.current = h;

        const applyClamps = () => {
          try {
            if (clampMax !== null) h.autoLevelCapping = clampMax;
            if (clampMin !== null) {
              h.minAutoLevel = clampMin;
            }
          } catch {}
        };

        h.attachMedia(videoEl);

        h.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (cancelled) return;
          h.loadSource(hlsUrl);
          try {
            h.startLoad(-1);
          } catch {}
        });

        h.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          if (cancelled) return;

          applyClamps();

          const levels = data?.levels || h.levels || [];
          debugLog("[AdaptiveVideo] manifest parsed", {
            levelCount: levels.length,
            levels: levels.map((l) => ({
              w: l?.width,
              h: l?.height,
              br: l?.bitrate,
            })),
            startLevel: hlsStartLevel,
            minAutoLevel: h.minAutoLevel,
            autoCap: h.autoLevelCapping,
          });

          signalLoadedOnce();
        });

        // Log actual rung changes (debug-only)
        h.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
          if (!debugRef.current) return;
          const lvl = data?.level;
          const info = h.levels?.[lvl];
          debugLog("[AdaptiveVideo] level switched", {
            level: lvl,
            w: info?.width,
            h: info?.height,
            bitrate: info?.bitrate,
          });
        });

        h.on(Hls.Events.ERROR, (_evt, data) => {
          debugLog("[AdaptiveVideo] hls.js error", data);
          if (cancelled) return;

          if (data?.fatal) {
            onErrorRef.current?.(data);
            if (fallbackSrc) {
              debugLog(
                "[AdaptiveVideo] fatal HLS; falling back to direct",
                fallbackSrc
              );
              cleanupHls();
              setMode("direct");
              setCurrentSrc(fallbackSrc);
            }
          }
        });

        return;
      }

      // -------------------------
      // Direct path
      // -------------------------
      if (directUrl) {
        debugLog("[AdaptiveVideo] init direct", directUrl);
        detachSrc();
        enforceInlineAndMuted(videoEl, { playsInline, muted });
        videoEl.src = directUrl;
        try {
          videoEl.load();
        } catch {}
      } else {
        detachSrc();
      }
    })();

    return () => {
      cancelled = true;
      videoEl.removeEventListener("error", onVideoError);
      videoEl.removeEventListener("loadedmetadata", onLoadedMetadata);
      videoEl.removeEventListener("canplay", onCanPlay);

      cleanupHls();
      detachSrc();
    };
  }, [
    mode,
    currentSrc,
    fallbackSrc,
    hlsStartLevel,
    playsInline,
    muted,
    hlsMinLevel,
    hlsMaxLevel,
    abrDefaultEstimateKbps,
    iosPreferRung,
    preferIosVariant,
  ]);

  // -------------------------
  // 2) PLAY/PAUSE effect
  // Responds to autoPlay/muted WITHOUT re-init
  // -------------------------
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    let cancelled = false;

    const attempt = async () => {
      if (cancelled) return;

      // Ensure muted is applied before play() (autoplay compatibility)
      enforceInlineAndMuted(v, { playsInline, muted });

      await tryPlay(v, debugLog);

      if (!cancelled && v.paused && !v.muted) {
        try {
          v.muted = true;
          v.setAttribute("muted", "");
          await tryPlay(v, debugLog);
        } catch {}
      }
    };

    if (autoPlay) {
      if (v.readyState >= 2) {
        attempt();
      } else {
        const onReady = () => attempt();
        v.addEventListener("canplay", onReady, { once: true });
        v.addEventListener("loadeddata", onReady, { once: true });
        return () => {
          cancelled = true;
          v.removeEventListener("canplay", onReady);
          v.removeEventListener("loadeddata", onReady);
        };
      }
    } else {
      try {
        v.pause();
      } catch {}
    }

    return () => {
      cancelled = true;
    };
  }, [autoPlay, muted, playsInline, mode, currentSrc]);

  return (
    <video
      ref={mergeRefs(videoRef, ref)}
      className={className}
      style={style}
      preload={preload}
      muted={muted}
      playsInline={playsInline}
      loop={loop}
      controls={controls}
      poster={poster}
    />
  );
});

export default AdaptiveVideo;
