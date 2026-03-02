// src/components/chat/ChatUser.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import ChatBase from "./ChatBase";
import { API_BASE } from "../../utils/apiBase";

/** Decode JWT payload (quick, no verify) */
function getUserIdFromToken(rawToken) {
  try {
    if (!rawToken) return null;
    const t = rawToken.startsWith("Bearer ") ? rawToken.slice(7) : rawToken;
    const [, payload] = t.split(".");
    if (!payload) return null;
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "="));
    const obj = JSON.parse(json);
    const n = Number(obj?.userId || obj?.id);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export default function ChatUser() {
  // Support /chat/:id, /chat/user/:userId, /chat/user/:peerId
  const { id, userId, peerId } = useParams();
  const idStr = userId ?? peerId ?? id;

  const peerIdNum = useMemo(() => {
    const n = Number(idStr);
    return Number.isFinite(n) ? n : null;
  }, [idStr]);

  const navigate = useNavigate();
  const location = useLocation();

  // Token from localStorage (same as other parts of app)
  const storedToken = localStorage.getItem("token") || "";
  const authHeader = storedToken
    ? storedToken.startsWith("Bearer ")
      ? storedToken
      : `Bearer ${storedToken}`
    : "";

  const [meId, setMeId] = useState(() => getUserIdFromToken(storedToken));
  const [peer, setPeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // IMPORTANT: do NOT create a new Socket.IO client here.
  // App.jsx owns the socket and exposes it as window.socket
  const socketRef = useRef(null);

  const prefill = (location.state && location.state.prefill) || "";

  const meReady = meId != null;
  const isSelf = meReady && peerIdNum != null && meId === peerIdNum;

  /* ───────────────── Load current user (me) from backend ───────────────── */
  useEffect(() => {
    if (!authHeader) return;
    // Only refresh if we don't have meId
    if (meId != null) return;

    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: authHeader },
        });
        if (!r.ok) return;
        const me = await r.json();
        if (me && Number.isFinite(+me.id)) {
          setMeId(+me.id);
        }
      } catch {
        /* ignore */
      }
    })();
  }, [authHeader, meId]);

  /* ───────────────── Prevent chatting with myself ───────────────── */
  useEffect(() => {
    if (!meReady || peerIdNum == null) return;
    if (isSelf) {
      navigate("/chat/inbox", { replace: true });
    }
  }, [meReady, isSelf, peerIdNum, navigate]);

  /* ───────────────── Load peer + conversation history ───────────────── */
  useEffect(() => {
    if (!authHeader || !meReady || peerIdNum == null || isSelf) return;

    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [uRes, convRes] = await Promise.all([
          fetch(`${API_BASE}/api/user/${peerIdNum}`, {
            headers: { Authorization: authHeader },
          }),
          fetch(`${API_BASE}/api/messages/conversation/${peerIdNum}`, {
            headers: { Authorization: authHeader },
          }),
        ]);

        if (!uRes.ok) {
          throw new Error("Failed to load user.");
        }
        const uJson = await uRes.json();
        const convJson = convRes.ok ? await convRes.json() : [];

        if (!cancelled) {
          setPeer(uJson);
          setMessages(Array.isArray(convJson) ? convJson : []);
        }

        // Mark messages as read for this thread
        try {
          await fetch(`${API_BASE}/api/messages/threads/${peerIdNum}/read`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: authHeader,
            },
            body: JSON.stringify({}),
          });
        } catch {
          /* ignore */
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err?.message || "Failed to load conversation.");
          setMessages([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authHeader, meReady, peerIdNum, isSelf]);

  /* ───────────────── Socket.IO: realtime new messages ───────────────── */
  useEffect(() => {
    if (!authHeader || !meReady || isSelf || peerIdNum == null) return;

    const s = window.socket || null;
    socketRef.current = s;

    if (!s) {
      // Not fatal; chat still works without realtime
      // eslint-disable-next-line no-console
      console.warn("[chat] window.socket not ready; realtime disabled");
      return;
    }

    // Join room (if your server uses this)
    try {
      if (meId) s.emit("joinRoom", meId);
    } catch {
      /* ignore */
    }

    const handleIncoming = (msg) => {
      if (!msg) return;
      const a = Number(msg.sender_id);
      const b = Number(msg.receiver_id);
      if (
        Number.isFinite(a) &&
        Number.isFinite(b) &&
        ((a === meId && b === peerIdNum) || (a === peerIdNum && b === meId))
      ) {
        setMessages((prev) => [...prev, msg]);
      }
    };

    s.on("message:new", handleIncoming);
    s.on("messages:new", handleIncoming);
    s.on("newMessage", handleIncoming);
    s.on("msg:new", handleIncoming);

    return () => {
      try {
        s.off("message:new", handleIncoming);
        s.off("messages:new", handleIncoming);
        s.off("newMessage", handleIncoming);
        s.off("msg:new", handleIncoming);
      } catch {
        /* ignore */
      }
    };
  }, [authHeader, meReady, meId, peerIdNum, isSelf]);

  /* ───────────────── Send text message ───────────────── */
  const handleSend = async (text) => {
    if (!meReady || peerIdNum == null || isSelf) return;
    const body = String(text || "").trim();
    if (!body) return;

    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender_id: meId,
      receiver_id: peerIdNum,
      message_text: body,
      media_url: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({
          receiver_id: peerIdNum,
          message_text: body,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);

      setMessages((prev) =>
        prev.map((m) => (m.id === optimistic.id ? data : m))
      );

      try {
        socketRef.current?.emit("sendMessage", data);
      } catch {
        /* ignore */
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      alert(`Couldn't send message: ${err.message || err}`);
    }
  };

  /* ───────────────── Send attachment (photo / video / audio) ───────────────── */
  const handleAttach = async (file) => {
    if (!file || !meReady || peerIdNum == null || isSelf) return;

    // Local preview while we upload
    const previewUrl = URL.createObjectURL(file);
    const optimistic = {
      id: `tmp-media-${Date.now()}`,
      sender_id: meId,
      receiver_id: peerIdNum,
      message_text: previewUrl,
      media_url: previewUrl,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      // 1) Upload file to /api/messages/media
      const fd = new FormData();
      fd.append("media", file);

      const upRes = await fetch(`${API_BASE}/api/messages/media`, {
        method: "POST",
        headers: {
          Authorization: authHeader,
        },
        body: fd,
      });

      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upData?.url) {
        throw new Error(upData?.error || "Upload failed");
      }

      const finalUrl = upData.url;

      // 2) Create message row with media_url
      const sendRes = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({
          receiver_id: peerIdNum,
          media_url: finalUrl,
          // keep URL in text for backward compatibility with older UIs
          message_text: finalUrl,
        }),
      });

      const saved = await sendRes.json().catch(() => ({}));
      if (!sendRes.ok) {
        throw new Error(saved?.error || `HTTP ${sendRes.status}`);
      }

      setMessages((prev) =>
        prev.map((m) => (m.id === optimistic.id ? saved : m))
      );

      try {
        socketRef.current?.emit("sendMessage", saved);
      } catch {
        /* ignore */
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      alert(`Couldn't send attachment: ${err.message || err}`);
    } finally {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {
        /* ignore */
      }
    }
  };

  /* ───────────────── Calls: placeholder for now (Option 2) ───────────────── */
  const handleVoiceCall = () => {
    alert("Voice calls are coming soon. Messaging with photos/videos/voice memos works now.");
  };

  const handleVideoCall = () => {
    alert("Video calls are coming soon. Messaging with photos/videos/voice memos works now.");
  };

  /* ───────────────── Peer profile shortcut ───────────────── */
  const openPeerProfile = () => {
    if (peerIdNum != null) navigate(`/user/${peerIdNum}`);
  };

  if (!peerIdNum) {
    return <div style={{ padding: 16 }}>Invalid or missing user.</div>;
  }
  if (isSelf) return null;

  if (loading && !messages.length) {
    return <div style={{ padding: 16 }}>Loading chat…</div>;
  }
  if (loadError && !messages.length) {
    return (
      <div style={{ padding: 16 }}>
        <h2>Chat</h2>
        <p>{loadError}</p>
        <button onClick={() => navigate(-1)}>&larr; Back</button>
      </div>
    );
  }

  return (
    <ChatBase
      peer={{
        username: peer?.username,
        title: peer?.username || "Chat",
        avatarUrl: peer?.profile_pic,
      }}
      messages={messages}
      meId={meId}
      prefill={prefill}
      onBack={() => navigate(-1)}
      onSend={handleSend}
      onTyping={() => {
        try {
          socketRef.current?.emit("typing", {
            to: peerIdNum,
            from: meId,
          });
        } catch {
          /* ignore */
        }
      }}
      onAttach={handleAttach}
      onVoiceCall={handleVoiceCall}
      onVideoCall={handleVideoCall}
      onOpenPeerProfile={openPeerProfile}
      key={`chat-${peerIdNum}`}
    />
  );
}
