// src/components/chat/ChatUser.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import ChatBase from "./ChatBase";
import { io } from "socket.io-client";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

/** Decode JWT payload (URL-safe) without verifying, to read userId quickly */
function getUserIdFromToken(rawToken) {
  try {
    if (!rawToken) return null;
    const t = rawToken.startsWith("Bearer ") ? rawToken.slice(7) : rawToken;
    const [, payload] = t.split(".");
    if (!payload) return null;
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "="));
    const obj = JSON.parse(json);
    const n = Number(obj?.userId);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export default function ChatUser() {
  // Support /chat/:id, /chat/user/:userId, legacy /chat/user/:peerId
  const { id, userId, peerId } = useParams();
  const idStr = userId ?? peerId ?? id;
  const peerIdNum = useMemo(() => {
    const n = Number(idStr);
    return Number.isFinite(n) ? n : null;
  }, [idStr]);

  const navigate = useNavigate();
  const location = useLocation();

  const stored = localStorage.getItem("token") || "";
  const rawJwt = stored.startsWith("Bearer ") ? stored.slice(7) : stored;
  const authHeader = stored
    ? (stored.startsWith("Bearer ") ? stored : `Bearer ${stored}`)
    : "";

  // Initialize meId immediately from JWT so we can self-guard before any fetch
  const meIdFromJwt = useMemo(() => getUserIdFromToken(stored), [stored]);
  const [meId, setMeId] = useState(meIdFromJwt);
  const [peer, setPeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const socketRef = useRef(null);

  // Optional prefill (not required by ChatBase but harmless)
  const prefill = (location.state && location.state.prefill) || "";

  // Hydrate/confirm “me” from server (also gives username, avatar)
  useEffect(() => {
    if (!authHeader) return;
    fetch(`${API_BASE}/api/user-profile`, {
      headers: { Authorization: authHeader },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (me && Number.isFinite(+me.id)) setMeId(me.id);
      })
      .catch(() => {});
  }, [authHeader]);

  const meReady = meId !== null;
  const isSelf = meReady && peerIdNum !== null && meId === peerIdNum;

  // Redirect if trying to chat with yourself
  useEffect(() => {
    if (!meReady || peerIdNum === null) return;
    if (isSelf) navigate("/chat/inbox", { replace: true });
  }, [meReady, isSelf, peerIdNum, navigate]);

  // Load peer & conversation — only if not self
  useEffect(() => {
    if (!authHeader || !meReady || peerIdNum === null || isSelf) return;

    (async () => {
      setLoading(true);
      try {
        const [uRes, hRes] = await Promise.all([
          fetch(`${API_BASE}/api/user/${peerIdNum}`, {
            headers: { Authorization: authHeader },
          }),
          fetch(`${API_BASE}/api/messages/conversation/${peerIdNum}`, {
            headers: { Authorization: authHeader },
          }),
        ]);

        if (uRes.ok) setPeer(await uRes.json());
        if (hRes.ok) {
          const arr = await hRes.json();
          setMessages(Array.isArray(arr) ? arr : []);
        } else {
          setMessages([]);
        }
      } catch {
        setMessages([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [authHeader, meReady, peerIdNum, isSelf]);

  // Realtime socket — only if not self
  useEffect(() => {
    if (!authHeader || !meReady || isSelf) return;

    const s = io(API_BASE, {
      transports: ["websocket", "polling"], // allow fallback
      withCredentials: true,
      // Server strips Bearer from *Authorization header*,
      // and expects *raw* token in auth.token (no "Bearer " prefix)
      extraHeaders: { Authorization: authHeader },
      auth: { token: rawJwt },
    });
    socketRef.current = s;

    s.on("connect", () => {
      try {
        if (meId) s.emit("joinRoom", meId);
      } catch {}
    });

    const onIncoming = (msg) => {
      if (!msg) return;
      const a = Number(msg.sender_id);
      const b = Number(msg.receiver_id);
      if ((a === meId && b === peerIdNum) || (a === peerIdNum && b === meId)) {
        setMessages((prev) => [...prev, msg]);
      }
    };

    // Your server emits "newMessage", but keep these aliases for safety
    s.on("newMessage", onIncoming);
    s.on("message:new", onIncoming);
    s.on("msg:new", onIncoming);

    return () => {
      try {
        s.off("newMessage", onIncoming);
        s.off("message:new", onIncoming);
        s.off("msg:new", onIncoming);
        s.disconnect();
      } catch {}
    };
  }, [authHeader, rawJwt, meReady, isSelf, meId, peerIdNum]);

  // --- Actions wired into ChatBase ---

  // Text send (optimistic)
  const handleSend = async (text) => {
    if (!meReady || peerIdNum === null || isSelf) return;
    const t = String(text || "").trim();
    if (!t) return;

    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender_id: meId,
      receiver_id: peerIdNum,
      message_text: t,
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
          message_text: t,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);

      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? data : m)));
      try {
        socketRef.current?.emit("sendMessage", data);
      } catch {}
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      alert(`Couldn't send message: ${err.message || err}`);
    }
  };

  // Attachment (image/audio/voice) — ALWAYS send non-empty message_text to satisfy DB NOT NULL
  const handleAttach = async (file) => {
    if (!file || !meReady || peerIdNum === null || isSelf) return;

    // Optimistic: use a blob URL so UI shows preview immediately
    const previewUrl = URL.createObjectURL(file);
    const optimistic = {
      id: `tmp-media-${Date.now()}`,
      sender_id: meId,
      receiver_id: peerIdNum,
      message_text: previewUrl, // non-empty so UI & constraints are safe
      media_url: previewUrl,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      // 1) Upload file to /api/messages/media
      const fd = new FormData();
      fd.append("media", file);
      const up = await fetch(`${API_BASE}/api/messages/media`, {
        method: "POST",
        headers: { Authorization: authHeader },
        body: fd,
      });
      const upData = await up.json().catch(() => ({}));
      if (!up.ok || !upData?.url) throw new Error(upData?.error || "Upload failed");
      const finalUrl = upData.url;

      // 2) Persist message: send BOTH mediaUrl and message_text (use URL as text)
      const send = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authHeader },
        body: JSON.stringify({
          receiver_id: peerIdNum,
          mediaUrl: finalUrl,
          message_text: finalUrl, // key change: NOT empty
        }),
      });
      const saved = await send.json().catch(() => ({}));
      if (!send.ok) throw new Error(saved?.error || `HTTP ${send.status}`);

      setMessages((prev) => prev.map((m) => (m.id === optimistic.id ? saved : m)));
      try {
        socketRef.current?.emit("sendMessage", saved);
      } catch {}
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      alert(`Couldn't send attachment: ${err.message || err}`);
    } finally {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {}
    }
  };

  if (!peerIdNum) return <div style={{ padding: 16 }}>Invalid user.</div>;
  if (isSelf) return null; // brief guard while redirecting

  return (
    <ChatBase
      peer={{ username: peer?.username, title: peer?.username, avatarUrl: peer?.profile_pic }}
      context={null}
      messages={messages}
      meId={meId}
      onBack={() => navigate(-1)}
      onSend={handleSend}
      onTyping={() => {
        try {
          socketRef.current?.emit("typing", { to: peerIdNum, from: meId });
        } catch {}
      }}
      onAttach={handleAttach}
    />
  );
}
