// src/components/chat/ChatBase.jsx
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const SAB = "env(safe-area-inset-bottom, 0px)";
const SAT = "env(safe-area-inset-top, 0px)";

const API_BASE = String(
  process.env.REACT_APP_API_BASE ||
    process.env.REACT_APP_API_URL ||
    "http://localhost:3001"
).replace(/\/+$/, "");

/* ----------------------- URL helpers ----------------------- */
const isAbs = (u) => /^(https?:|blob:|data:)/i.test(String(u || ""));
const resolveMediaUrl = (u) => {
  if (!u) return null;
  const s = String(u).trim();
  if (!s) return null;
  if (isAbs(s)) return s;
  if (typeof window !== "undefined" && s.startsWith("//"))
    return `${window.location.protocol}${s}`;
  if (s.startsWith("/")) return `${API_BASE}${s}`;
  return `${API_BASE}/${s.replace(/^\/+/, "")}`;
};

/* ----------------------- platform helpers ----------------------- */
const isIOS = () => {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
};

/* ----------------------- Recorder helpers ----------------------- */
const pickRecorderMime = () => {
  // Prefer iOS-friendly first, then broadly supported.
  const prefs = [
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/aac",
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return prefs.find((t) => MediaRecorder.isTypeSupported(t)) || "";
};

const extFromMime = (mime) => {
  const m = String(mime || "").toLowerCase();
  if (m.includes("audio/mp4") || m.includes("mp4a") || m.includes("aac")) return "m4a";
  if (m.includes("audio/ogg")) return "ogg";
  if (m.includes("audio/webm")) return "webm";
  if (m.includes("audio/wav")) return "wav";
  return "webm";
};

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

/* ----------------------- Audio bubble (custom UI) ----------------------- */
function VoiceBubble({ src, isMine }) {
  const audioRef = useRef(null);
  const rafRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(0);
  const [cur, setCur] = useState(0);
  const [seeking, setSeeking] = useState(false);

  const fmt = (s) => {
    const v = Number.isFinite(s) ? s : 0;
    const mm = Math.floor(v / 60);
    const ss = Math.floor(v % 60);
    return `${mm}:${String(ss).padStart(2, "0")}`;
  };

  const tick = () => {
    const a = audioRef.current;
    if (!a) return;
    setCur(a.currentTime || 0);
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;

    const onLoaded = () => {
      setDur(a.duration || 0);
      setReady(true);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
      setCur(0);
    };

    a.addEventListener("loadedmetadata", onLoaded);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnded);

    return () => {
      a.removeEventListener("loadedmetadata", onLoaded);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnded);
    };
  }, []);

  useEffect(() => {
    // stop rAF when not playing
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a) return;
    try {
      if (a.paused) await a.play();
      else a.pause();
    } catch (e) {
      console.warn("[chat] audio play failed", e);
    }
  };

  const pct = dur > 0 ? clamp(cur / dur, 0, 1) : 0;

  const wrap = {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "min(320px, 70vw)",
  };

  const btn = {
    width: 36,
    height: 36,
    borderRadius: 999,
    border: "none",
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    background: isMine ? "rgba(255,255,255,.18)" : "rgba(2,6,23,.08)",
    color: isMine ? "#fff" : "#0f172a",
  };

  const track = {
    position: "relative",
    flex: 1,
    height: 10,
    borderRadius: 999,
    background: isMine ? "rgba(255,255,255,.18)" : "rgba(2,6,23,.10)",
    overflow: "hidden",
    cursor: ready ? "pointer" : "default",
  };

  const fill = {
    position: "absolute",
    inset: 0,
    width: `${pct * 100}%`,
    background: isMine ? "rgba(255,255,255,.55)" : "rgba(14,165,233,.75)",
  };

  const knob = {
    position: "absolute",
    top: "50%",
    left: `${pct * 100}%`,
    transform: "translate(-50%,-50%)",
    width: 14,
    height: 14,
    borderRadius: 999,
    background: isMine ? "#fff" : "#0ea5e9",
    boxShadow: "0 2px 6px rgba(15,23,42,.18)",
    opacity: ready ? 1 : 0.4,
    pointerEvents: "none",
  };

  const times = {
    display: "flex",
    justifyContent: "space-between",
    fontSize: 11,
    marginTop: 6,
    opacity: isMine ? 0.85 : 0.75,
  };

  const onSeek = (e) => {
    const a = audioRef.current;
    if (!a || !ready || !dur) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const p = clamp(x / rect.width, 0, 1);
    a.currentTime = p * dur;
    setCur(a.currentTime);
  };

  return (
    <div>
      <div style={wrap}>
        <button
          type="button"
          style={btn}
          onClick={toggle}
          aria-label={playing ? "Pause voice memo" : "Play voice memo"}
        >
          {playing ? "⏸" : "▶"}
        </button>

        <div
          style={track}
          onMouseDown={(e) => {
            setSeeking(true);
            onSeek(e);
          }}
          onMouseMove={(e) => {
            if (!seeking) return;
            onSeek(e);
          }}
          onMouseUp={() => setSeeking(false)}
          onMouseLeave={() => setSeeking(false)}
          onTouchStart={(e) => {
            setSeeking(true);
            const t = e.touches?.[0];
            if (t) onSeek({ ...e, clientX: t.clientX, currentTarget: e.currentTarget });
          }}
          onTouchMove={(e) => {
            if (!seeking) return;
            const t = e.touches?.[0];
            if (t) onSeek({ ...e, clientX: t.clientX, currentTarget: e.currentTarget });
          }}
          onTouchEnd={() => setSeeking(false)}
          role="slider"
          aria-label="Voice memo scrubber"
          aria-valuemin={0}
          aria-valuemax={Math.round(dur || 0)}
          aria-valuenow={Math.round(cur || 0)}
        >
          <div style={fill} />
          <div style={knob} />
        </div>

        {/* hidden native audio element */}
        <audio ref={audioRef} src={src} preload="metadata" />
      </div>

      <div style={times}>
        <span>{fmt(cur)}</span>
        <span>{ready ? fmt(dur) : "…"}</span>
      </div>
    </div>
  );
}

/**
 * ChatBase
 * - Header (back + user)
 * - Messages (text + image + video + audio)
 * - Composer (attach + text + mic + send)
 */
export default function ChatBase({
  peer,
  messages = [],
  meId,
  prefill = "",
  onBack,
  onSend,
  onTyping,
  onAttach,
  onOpenPeerProfile,
}) {
  const [value, setValue] = useState(prefill);
  const [sending, setSending] = useState(false);

  // voice memo state
  const [recState, setRecState] = useState("idle"); // idle | recording | saving
  const [recSecs, setRecSecs] = useState(0);

  const [pendingVoice, setPendingVoice] = useState(null); // { file, url, secs }
  const recSecsRef = useRef(0);

  // NEW: pending voice playback
  const pendingAudioRef = useRef(null);
  const [pendingPlaying, setPendingPlaying] = useState(false);


  const mediaRecRef = useRef(null);
  const recStreamRef = useRef(null);
  const recMimeRef = useRef("");
  const chunksRef = useRef([]);
  const recTickRef = useRef(null);

  const listRef = useRef(null);
  const endRef = useRef(null);
  const textRef = useRef(null);
  const mediaInputRef = useRef(null);

  useEffect(() => {
    if (prefill && !value) setValue(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  /* ───────────────── Scroll to bottom on new messages ───────────────── */
  useLayoutEffect(() => {
    if (!endRef.current) return;
    try {
      endRef.current.scrollIntoView({ block: "end" });
    } catch {
      /* ignore */
    }
  }, [messages.length]);

  const scrollToBottomSoon = () => {
    if (!endRef.current) return;
    requestAnimationFrame(() => {
      try {
        endRef.current.scrollIntoView({ block: "end" });
      } catch {}
    });
  };

  /* ───────────────── iOS viewport-fit & zoom guard ───────────────── */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const meta =
      document.querySelector('meta[name="viewport"]') ||
      (() => {
        const m = document.createElement("meta");
        m.name = "viewport";
        document.head.appendChild(m);
        return m;
      })();
    const base = meta.getAttribute("content") || "width=device-width,initial-scale=1,maximum-scale=1";
    if (!/viewport-fit=cover/.test(base)) {
      meta.setAttribute("content", `${base},viewport-fit=cover`);
    }
  }, []);

  /* ───────────────── Auto-grow textarea ───────────────── */
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "0px";
    const max = 120; // ~5-6 lines
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  }, [value]);

  /* ───────────────── Cleanup recorder + blob URLs on unmount ───────────────── */
  useEffect(() => {
    return () => {
      try {
        mediaRecRef.current?.stop?.();
      } catch {}
      try {
        recStreamRef.current?.getTracks?.().forEach((t) => t.stop());
      } catch {}
      if (recTickRef.current) clearInterval(recTickRef.current);

      // revoke any pending voice url
      try {
        setPendingVoice((pv) => {
          try {
            if (pv?.url) URL.revokeObjectURL(pv.url);
          } catch {}
          return null;
        });
      } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ───────────────── Message helpers ───────────────── */
  const looksLikeUrl = (str) => typeof str === "string" && /^https?:\/\/\S+$/i.test(str.trim());

  const detectMedia = (msg) => {
    const rawText = (msg.message_text || msg.text || "").toString();
    const trimmed = rawText.trim();

    const firstNonEmpty = (...vals) =>
      vals.find((v) => typeof v === "string" && v.trim().length > 0) || null;

    let mediaUrl = firstNonEmpty(
      msg.media_url,
      msg.mediaUrl,
      msg.attachment_url,
      msg.attachmentUrl,
      msg.video_url,
      msg.videoUrl,
      msg.image_url,
      msg.imageUrl,
      msg.file_url,
      msg.fileUrl,
      msg.audio_url,
      msg.audioUrl,
      msg.media && (msg.media.url || msg.media.path || msg.media.href),
      looksLikeUrl(trimmed) ? trimmed : null
    );

    if (!mediaUrl && Array.isArray(msg.attachments) && msg.attachments.length) {
      const a = msg.attachments[0] || {};
      mediaUrl = a.url || a.href || a.path || (typeof a === "string" ? a : null) || null;
    }

    mediaUrl = resolveMediaUrl(mediaUrl);

    if (!mediaUrl) return { rawText, trimmed, mediaUrl: null, kind: "text" };

    const lc = mediaUrl.toLowerCase();
    const isVideoExt = /\.(mp4|mov|m4v|webm|mkv|m3u8)$/i.test(lc);
    const isAudioExt = /\.(m4a|mp3|aac|wav|ogg|oga|webm|caf)$/i.test(lc);
    const isImageExt = /\.(png|jpe?g|webp|gif|heic|heif|avif)$/i.test(lc);

    let kind = "file";
    if (isImageExt) kind = "image";
    else if (isAudioExt) kind = "audio";
    else if (isVideoExt) kind = "video";

    // MIME hints
    if (kind === "file") {
      const mime =
        msg.mime_type ||
        msg.mimetype ||
        (msg.media && (msg.media.mime_type || msg.media.content_type)) ||
        msg.content_type ||
        "";
      if (typeof mime === "string" && mime) {
        const mlc = mime.toLowerCase();
        if (mlc.startsWith("image/")) kind = "image";
        else if (mlc.startsWith("audio/")) kind = "audio";
        else if (mlc.startsWith("video/")) kind = "video";
      }
    }

    return { rawText, trimmed, mediaUrl, kind };
  };

  const formatTime = (ts) => {
    try {
      const d = new Date(ts || Date.now());
      return d.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    } catch {
      return "";
    }
  };

  const fmtSecs = (s) => {
    const v = Math.max(0, Number(s) || 0);
    const mm = Math.floor(v / 60);
    const ss = String(v % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  };

  /* ───────────────── Send text ───────────────── */
  const sendNow = async () => {
    const t = (value || "").trim();
    if (!t || sending) return;
    if (!onSend) return;

    setSending(true);
    try {
      await onSend(t);
      setValue("");
      scrollToBottomSoon();
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendNow();
    }
  };

  /* ───────────────── Attachments ───────────────── */
  const triggerMediaInput = () => {
    mediaInputRef.current?.click();
  };

  const handleFileChange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (onAttach) onAttach(file);
    e.target.value = ""; // reset
  };

  /* ───────────────── Voice memo (MediaRecorder) ─────────────────
     Fix: do NOT auto-send on stop. Create a pending preview with delete/send.
  ──────────────────────────────────────────────────────────────── */

  const startRec = async () => {
    if (recState !== "idle") return;
    if (pendingVoice) return; // don't start new recording while a pending memo exists

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      alert("Voice recording isn't supported on this device/browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      recStreamRef.current = stream;

      const mimeType = pickRecorderMime();
      recMimeRef.current = mimeType;

      let mr;
      try {
        mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      } catch {
        mr = new MediaRecorder(stream);
        recMimeRef.current = mr.mimeType || "";
      }

      mediaRecRef.current = mr;
      chunksRef.current = [];
      setRecSecs(0);
      recSecsRef.current = 0;
      setRecState("recording");

      if (recTickRef.current) clearInterval(recTickRef.current);
      recTickRef.current = setInterval(() => {
        setRecSecs((s) => {
          const n = s + 1;
          recSecsRef.current = n;
          return n;
        });
      }, 1000);

      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      mr.onerror = (e) => {
        console.warn("MediaRecorder onerror", e);
      };

      mr.onstop = async () => {
        try {
          if (recTickRef.current) clearInterval(recTickRef.current);
          recTickRef.current = null;

          // Try to flush a last chunk for finicky WebViews
          try {
            mr.requestData?.();
          } catch {}
          await new Promise((r) => setTimeout(r, 80));

          const inferredType =
            chunksRef.current[0]?.type || mr.mimeType || recMimeRef.current || "audio/webm";

          const blob = new Blob(chunksRef.current, { type: inferredType });
          chunksRef.current = [];

          // Stop mic ASAP
          try {
            recStreamRef.current?.getTracks?.().forEach((t) => t.stop());
          } catch {}
          recStreamRef.current = null;

          if (!blob || blob.size < 1024) {
            console.warn("[voice] blob too small", { size: blob?.size, inferredType });
            alert(
              isIOS()
                ? "Recording failed (iOS WebView). Try again, and make sure microphone permission is allowed."
                : "Recording failed. Please try again."
            );
            return;
          }

          const ext = extFromMime(inferredType);
          const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: inferredType });

          // revoke previous pending url, if any
          setPendingVoice((pv) => {
            try {
              if (pv?.url) URL.revokeObjectURL(pv.url);
            } catch {}
            return pv;
          });

          const url = URL.createObjectURL(blob);
          setPendingVoice({
            file,
            url,
            secs: recSecsRef.current || 0,
          });

          scrollToBottomSoon();
        } catch (err) {
          console.warn("Voice memo finalize failed", err);
          alert("Could not create voice memo. Please try again.");
        } finally {
          setRecState("idle"); // IMPORTANT: stopping recording does NOT mean “sending”
          setRecSecs(0);
          recSecsRef.current = 0;
        }
      };

      // Always timeslice. This is the most reliable across WebViews.
      mr.start(1000);
    } catch (err) {
      console.warn("MediaRecorder start error", err);
      alert("Couldn't start recording (check mic permissions).");
      setRecState("idle");
      setRecSecs(0);
      recSecsRef.current = 0;
      try {
        recStreamRef.current?.getTracks?.().forEach((t) => t.stop());
      } catch {}
      recStreamRef.current = null;
    }
  };

  const stopRec = () => {
    if (recState !== "recording") return;

    // Flush then stop after a tiny delay (helps prevent truncation)
    try {
      mediaRecRef.current?.requestData?.();
    } catch {}

    setTimeout(() => {
      try {
        mediaRecRef.current?.stop?.();
      } catch (e) {
        console.warn("[voice] stop failed", e);
        setRecState("idle");
        setRecSecs(0);
        recSecsRef.current = 0;
      }
    }, 120);
  };

  const toggleRec = () => {
    if (recState === "idle") startRec();
    else if (recState === "recording") stopRec();
  };

  // Auto-stop recording if tab/app backgrounded (prevents stuck mic)
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && recState === "recording") stopRec();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVis);
      return () => document.removeEventListener("visibilitychange", onVis);
    }
  }, [recState]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearPendingVoice = () => {
    try {
      const a = pendingAudioRef.current;
      if (a) {
        a.pause();
        a.currentTime = 0;
      }
    } catch {}
    setPendingPlaying(false);

    setPendingVoice((pv) => {
      try {
        if (pv?.url) URL.revokeObjectURL(pv.url);
      } catch {}
      return null;
    });
  };


  const sendPendingVoice = async () => {
    if (!pendingVoice?.file || !onAttach) return;
    if (recState === "saving") return;

    setRecState("saving");
    try {
      try {
        const a = pendingAudioRef.current;
        if (a) {
          a.pause();
          a.currentTime = 0;
        }
      } catch {}
      setPendingPlaying(false);

      await onAttach(pendingVoice.file);
      clearPendingVoice();
      scrollToBottomSoon();

    } catch (e) {
      console.warn("[voice] sendPendingVoice failed", e);
      alert("Could not send voice memo. Please try again.");
    } finally {
      setRecState("idle");
      setRecSecs(0);
      recSecsRef.current = 0;
    }
  };

  const togglePendingPlayback = async () => {
    const a = pendingAudioRef.current;
    if (!a || !pendingVoice?.url) return;

    try {
      if (a.paused) {
        await a.play();
        setPendingPlaying(true);
      } else {
        a.pause();
        setPendingPlaying(false);
      }
    } catch (e) {
      console.warn("[chat] pending audio play failed", e);
      setPendingPlaying(false);
    }
  };


  /* ───────────────── Layout styles ───────────────── */
  const isDesktop = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia?.("(min-width: 900px)")?.matches || false;
  }, []);

  const displayName = peer?.username || peer?.title || "Chat";
  const displaySubtitle =
    peer?.title && peer?.username && peer.title !== peer.username ? peer.title : "";

  const avatarInitial = (displayName && displayName.trim().charAt(0)) || "?";
  const recIsActive = recState === "recording";

  const shell = {
    position: "fixed",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    background:
      "radial-gradient(1200px 600px at 20% -10%, rgba(14,165,233,.16), transparent 60%)," +
      "radial-gradient(900px 500px at 90% 10%, rgba(99,102,241,.10), transparent 60%)," +
      "#f3f4f6",
    zIndex: 1200,
  };

  const header = {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 12px 10px",
    paddingTop: `calc(${SAT} + 10px)`,
    background: "linear-gradient(90deg, #0284c7, #0ea5e9)",
    color: "#fff",
    boxShadow: "0 8px 20px rgba(2,6,23,.10)",
    zIndex: 2,
  };

  const backBtn = {
    border: "none",
    background: "rgba(255,255,255,.12)",
    color: "#fff",
    fontSize: 20,
    width: 42,
    height: 42,
    borderRadius: 12,
    display: "grid",
    placeItems: "center",
    cursor: "pointer",
  };

  const titleArea = {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 10,
    marginLeft: 10,
    cursor: onOpenPeerProfile ? "pointer" : "default",
  };

  const avatarWrap = {
    width: 36,
    height: 36,
    borderRadius: 999,
    overflow: "hidden",
    background: "rgba(255,255,255,.18)",
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
  };

  const avatarText = {
    fontWeight: 700,
    fontSize: 16,
    textTransform: "uppercase",
    color: "#fff",
  };

  const avatarImg = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  };

  const titleTextWrap = {
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    minWidth: 0,
  };

  const name = {
    fontWeight: 700,
    fontSize: 16,
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    overflow: "hidden",
    lineHeight: 1.1,
  };

  const subtitle = {
    fontSize: 12,
    opacity: 0.85,
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    overflow: "hidden",
    lineHeight: 1.1,
    marginTop: 2,
  };

  const headerRight = {
    width: 42,
    height: 42,
  };

  const listOuter = {
    flex: 1,
    overflowY: "auto",
    WebkitOverflowScrolling: "touch",
    padding: "12px 10px 12px",
    display: "flex",
    justifyContent: "center",
  };

  const listInner = {
    width: "100%",
    maxWidth: isDesktop ? 860 : 720,
  };

  const row = (isMine) => ({
    display: "flex",
    justifyContent: isMine ? "flex-end" : "flex-start",
    marginBottom: 10,
  });

  const bubbleBase = {
    maxWidth: "min(78%, 520px)",
    borderRadius: 18,
    padding: "10px 12px 8px",
    fontSize: 14,
    lineHeight: 1.4,
    wordBreak: "break-word",
    boxShadow: "0 8px 18px rgba(2,6,23,.08)",
    border: "1px solid rgba(2,6,23,.06)",
    backdropFilter: "blur(6px)",
  };

  const bubbleMine = {
    ...bubbleBase,
    background: "linear-gradient(180deg, rgba(14,165,233,.95), rgba(2,132,199,.95))",
    color: "#ecfeff",
    borderBottomRightRadius: 6,
  };

  const bubbleTheirs = {
    ...bubbleBase,
    background: "rgba(255,255,255,.92)",
    color: "#0f172a",
    borderBottomLeftRadius: 6,
  };

  const timeStyle = (isMine) => ({
    marginTop: 6,
    fontSize: 11,
    opacity: isMine ? 0.75 : 0.6,
  });

  const mediaImg = {
    maxWidth: "min(70vw, 380px)",
    borderRadius: 14,
    display: "block",
  };

  const mediaVideo = {
    maxWidth: "min(70vw, 380px)",
    borderRadius: 14,
    display: "block",
  };

  const composer = {
    flexShrink: 0,
    padding: "8px 10px 8px",
    paddingBottom: `calc(6px + ${SAB})`,
    borderTop: "1px solid rgba(148,163,184,.45)",
    background: "rgba(249,250,251,.92)",
    backdropFilter: "blur(10px)",
  };

  const composerInner = {
    display: "flex",
    alignItems: "flex-end",
    gap: 8,
    maxWidth: isDesktop ? 860 : "100%",
    margin: "0 auto",
  };

  const iconBtn = (active) => ({
    width: 42,
    height: 42,
    borderRadius: 14,
    border: "1px solid rgba(2,6,23,.08)",
    background: active ? "rgba(239,68,68,.12)" : "rgba(255,255,255,.92)",
    display: "grid",
    placeItems: "center",
    fontSize: 20,
    cursor: "pointer",
    color: active ? "#ef4444" : "#0f172a",
    boxShadow: "0 6px 16px rgba(2,6,23,.06)",
  });

  const inputWrap = {
    flex: 1,
    borderRadius: 18,
    background: "rgba(226,232,240,.9)",
    border: "1px solid rgba(2,6,23,.08)",
    padding: "10px 12px",
    display: "flex",
    boxShadow: "0 6px 16px rgba(2,6,23,.05)",
  };

  const textarea = {
    flex: 1,
    border: "none",
    outline: "none",
    resize: "none",
    fontSize: 16,
    lineHeight: "20px",
    background: "transparent",
    color: "#0f172a",
  };

  const sendBtn = {
    width: 46,
    height: 42,
    border: "none",
    borderRadius: 14,
    background: sending || !value.trim() ? "rgba(148,163,184,.9)" : "#0ea5e9",
    color: "#fff",
    fontSize: 18,
    fontWeight: 800,
    cursor: sending || !value.trim() ? "default" : "pointer",
    boxShadow: "0 8px 18px rgba(14,165,233,.25)",
  };

  const statusLine = {
    marginTop: 8,
    fontSize: 12,
    textAlign: "center",
    color: recIsActive ? "#b91c1c" : "#475569",
  };

  const recLabel = () => {
    if (recState === "saving") return "Sending voice memo…";
    if (recState === "recording") {
      const mm = Math.floor(recSecs / 60);
      const ss = String(recSecs % 60).padStart(2, "0");
      return `Recording… ${mm}:${ss} (tap mic to stop)`;
    }
    return "";
  };

  const pendingBarWave = {
    height: 10,
    borderRadius: 999,
    background:
      "repeating-linear-gradient(90deg, rgba(2,132,199,.45) 0 4px, rgba(2,132,199,.12) 4px 8px)",
    opacity: 0.9,
  };

  return (
    <div style={shell}>
      {/* Header */}
      <div style={header}>
        <button type="button" style={backBtn} onClick={onBack} aria-label="Back">
          ←
        </button>

        <div
          style={titleArea}
          onClick={() => {
            if (onOpenPeerProfile) onOpenPeerProfile();
          }}
          role={onOpenPeerProfile ? "button" : undefined}
          aria-label={onOpenPeerProfile ? "Open profile" : undefined}
        >
          <div style={avatarWrap}>
            {peer?.avatarUrl ? (
              <img
                src={peer.avatarUrl}
                alt={displayName}
                style={avatarImg}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            ) : (
              <span style={avatarText}>{avatarInitial}</span>
            )}
          </div>

          <div style={titleTextWrap}>
            <div style={name}>{displayName}</div>
            {displaySubtitle ? <div style={subtitle}>{displaySubtitle}</div> : null}
          </div>
        </div>

        <div style={headerRight} />
      </div>

      {/* Messages */}
      <div style={listOuter} ref={listRef}>
        <div style={listInner}>
          {messages.map((m) => {
            const isMine = Number(m.sender_id) === Number(meId);
            const { rawText, trimmed, mediaUrl, kind } = detectMedia(m);
            const shouldShowText = trimmed && (!mediaUrl || trimmed !== mediaUrl);

            return (
              <div key={m.id ?? `${m.sender_id}-${m.created_at}`} style={row(isMine)}>
                <div style={isMine ? bubbleMine : bubbleTheirs}>
                  {mediaUrl &&
                    (() => {
                      if (kind === "image") {
                        return (
                          <img
                            src={mediaUrl}
                            alt=""
                            style={{ ...mediaImg, marginBottom: shouldShowText ? 8 : 2 }}
                            onLoad={scrollToBottomSoon}
                            onError={() => console.warn("[chat] image failed to load", mediaUrl)}
                          />
                        );
                      }
                      if (kind === "video") {
                        return (
                          <video
                            src={mediaUrl}
                            controls
                            playsInline
                            style={{ ...mediaVideo, marginBottom: shouldShowText ? 8 : 2 }}
                            onLoadedMetadata={scrollToBottomSoon}
                            onError={() => console.warn("[chat] video failed to load", mediaUrl)}
                          />
                        );
                      }
                      if (kind === "audio") {
                        return (
                          <div style={{ marginBottom: shouldShowText ? 8 : 2 }}>
                            <VoiceBubble src={mediaUrl} isMine={isMine} />
                          </div>
                        );
                      }
                      return (
                        <a
                          href={mediaUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "10px 12px",
                            borderRadius: 14,
                            background: isMine ? "rgba(255,255,255,.16)" : "rgba(2,6,23,.06)",
                            color: isMine ? "#fff" : "#0f172a",
                            textDecoration: "none",
                            marginBottom: shouldShowText ? 8 : 2,
                          }}
                        >
                          📎 Open attachment
                        </a>
                      );
                    })()}

                  {shouldShowText && <div style={{ whiteSpace: "pre-wrap" }}>{rawText}</div>}
                  <div style={timeStyle(isMine)}>{formatTime(m.created_at)}</div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      </div>

      {/* Composer */}
      <div style={composer}>
        <div style={composerInner}>
          <button
            type="button"
            style={iconBtn(false)}
            onClick={triggerMediaInput}
            aria-label="Send photo or video"
            title="Attach"
          >
            📷
          </button>

          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            style={{ display: "none" }}
            onChange={handleFileChange}
          />

          <div style={inputWrap}>
            <textarea
              ref={textRef}
              rows={1}
              style={textarea}
              placeholder="Message"
              value={value}
              inputMode="text"
              onChange={(e) => {
                setValue(e.target.value);
                if (onTyping) onTyping();
              }}
              onKeyDown={onKeyDown}
            />
          </div>

          <button
            type="button"
            style={iconBtn(recIsActive)}
            onClick={toggleRec}
            aria-label={recIsActive ? "Stop voice recording" : "Start voice recording"}
            title={recIsActive ? "Stop" : "Voice"}
            disabled={recState === "saving" || !!pendingVoice}
          >
            🎙
          </button>

          <button
            type="button"
            style={sendBtn}
            onClick={sendNow}
            aria-label="Send"
            disabled={sending || !value.trim()}
            title="Send"
          >
            ➤
          </button>
        </div>
        {/* Pending voice memo preview (Instagram-style control + playback) */}
        {pendingVoice && (
          <div
            style={{
              marginTop: 10,
              display: "flex",
              alignItems: "center",
              gap: 10,
              maxWidth: isDesktop ? 860 : "100%",
              marginLeft: "auto",
              marginRight: "auto",
              padding: "10px 12px",
              borderRadius: 18,
              background: "rgba(255,255,255,.92)",
              border: "1px solid rgba(2,6,23,.10)",
              boxShadow: "0 6px 16px rgba(2,6,23,.06)",
            }}
          >
            {/* Delete */}
            <button
              type="button"
              onClick={clearPendingVoice}
              aria-label="Delete voice memo"
              title="Delete"
              style={{
                width: 42,
                height: 42,
                borderRadius: 14,
                border: "1px solid rgba(2,6,23,.10)",
                background: "rgba(239,68,68,.10)",
                color: "#b91c1c",
                fontSize: 18,
                cursor: "pointer",
              }}
            >
              🗑
            </button>

            {/* IG-ish preview row WITH playback */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginBottom: 8,
                }}
              >
                {/* Play/Pause */}
                <button
                  type="button"
                  onClick={togglePendingPlayback}
                  aria-label={pendingPlaying ? "Pause voice memo" : "Play voice memo"}
                  title={pendingPlaying ? "Pause" : "Play"}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 999,
                    border: "1px solid rgba(2,6,23,.10)",
                    background: "rgba(14,165,233,.10)",
                    color: "#0369a1",
                    fontSize: 18,
                    cursor: "pointer",
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                  }}
                >
                  {pendingPlaying ? "⏸" : "▶"}
                </button>

                {/* Wave bar */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={pendingBarWave} />
                </div>

                {/* Duration */}
                <div style={{ fontSize: 12, color: "#334155", minWidth: 44, textAlign: "right" }}>
                  {fmtSecs(pendingVoice.secs)}
                </div>

                {/* Hidden audio element that the play button controls */}
                <audio
                  ref={pendingAudioRef}
                  src={pendingVoice.url}
                  preload="metadata"
                  onEnded={() => setPendingPlaying(false)}
                  onPause={() => setPendingPlaying(false)}
                  onPlay={() => setPendingPlaying(true)}
                />
              </div>

              <div style={{ fontSize: 12, color: "#475569" }}>
                Voice memo ready — tap send or delete
              </div>
            </div>

            {/* Send */}
            <button
              type="button"
              onClick={sendPendingVoice}
              aria-label="Send voice memo"
              title="Send voice memo"
              disabled={recState === "saving"}
              style={{
                width: 46,
                height: 42,
                border: "none",
                borderRadius: 14,
                background: recState === "saving" ? "rgba(148,163,184,.9)" : "#0ea5e9",
                color: "#fff",
                fontSize: 18,
                fontWeight: 800,
                cursor: recState === "saving" ? "default" : "pointer",
                boxShadow: "0 8px 18px rgba(14,165,233,.25)",
              }}
            >
              ➤
            </button>
          </div>
        )}

        {(recState === "recording" || recState === "saving") && (
          <div style={statusLine}>{recLabel()}</div>
        )}
      </div>
    </div>
  );
}
