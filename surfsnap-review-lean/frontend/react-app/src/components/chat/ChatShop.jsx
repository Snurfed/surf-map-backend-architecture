// src/components/chat/ChatShop.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import moment from "moment";

const API_BASE = "http://localhost:3001";

export default function ChatShop() {
  const { shopId: shopIdParam } = useParams();
  const shopId = Number(shopIdParam);
  const navigate = useNavigate();
  const location = useLocation();

  const token = localStorage.getItem("token");

  const [meId, setMeId] = useState(null);
  const [ownerId, setOwnerId] = useState(null);
  const [shop, setShop] = useState(null);

  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState(location.state?.prefill || "");
  const [isTyping, setIsTyping] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");

  const socketRef = useRef(null);
  const messagesEndRef = useRef(null);
  const typingTimeout = useRef(null);

  // Smooth scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Require auth
  useEffect(() => {
    if (!token) navigate("/login");
  }, [token, navigate]);

  // Init: who am I?
  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const u = await r.json();
        if (r.ok) setMeId(u.id);
      } catch {}
    })();
  }, [token]);

  // Resolve shop + owner
  useEffect(() => {
    if (!shopId) return;
    // 1) Prefer state.toUserId
    const sOwner = location.state?.toUserId
      ? Number(location.state.toUserId)
      : null;
    if (sOwner) setOwnerId(sOwner);

    // 2) Or ?owner= in query
    const sp = new URLSearchParams(location.search);
    const qOwner = sp.get("owner");
    if (!sOwner && qOwner && Number(qOwner)) setOwnerId(Number(qOwner));

    // 3) Load shops list and pick the one
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/shops`);
        const all = (await r.json()) || [];
        const found = all.find((x) => Number(x.id) === shopId) || null;
        setShop(found || null);
        if (!sOwner && !qOwner && found?.owner_user_id) {
          setOwnerId(Number(found.owner_user_id));
        }
      } catch (e) {
        // non-fatal
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId]);

  // Socket.IO
  useEffect(() => {
    if (!meId) return;
    const socket = io(API_BASE);
    socketRef.current = socket;
    socket.emit("joinRoom", meId);

    // incoming new message (shop-scoped)
    socket.on("newMessage", (msg) => {
      if (
        Number(msg.shop_id) === Number(shopId) &&
        ((Number(msg.sender_id) === Number(ownerId) &&
          Number(msg.receiver_id) === Number(meId)) ||
          (Number(msg.sender_id) === Number(meId) &&
            Number(msg.receiver_id) === Number(ownerId)))
      ) {
        setMessages((prev) => [...prev, msg]);
      }
    });

    // typing scoped by shop_id
    socket.on("typing", (data) => {
      if (
        Number(data.from) === Number(ownerId) &&
        Number(data.shop_id) === Number(shopId)
      ) {
        setIsTyping(true);
        clearTimeout(typingTimeout.current);
        typingTimeout.current = setTimeout(() => setIsTyping(false), 1800);
      }
    });

    return () => socket.disconnect();
  }, [meId, ownerId, shopId]);

  // Load conversation once owner known
  useEffect(() => {
    if (!token || !meId || !ownerId || !shopId) return;
    setLoading(true);
    setLoadErr("");
    fetch(
      `${API_BASE}/api/messages/conversation/${ownerId}?shopId=${encodeURIComponent(
        shopId
      )}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    )
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.error || "Failed to load messages");
        setMessages(Array.isArray(data) ? data : []);
      })
      .catch((e) => setLoadErr(e.message || "Failed to load"))
      .finally(() => setLoading(false));
  }, [token, meId, ownerId, shopId]);

  const handleSend = async () => {
    const text = (newMessage || "").trim();
    if (!text || !meId || !ownerId || !shopId) return;

    const res = await fetch(`${API_BASE}/api/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sender_id: meId,
        receiver_id: ownerId,
        message_text: text,
        shop_id: shopId, // 👈 IMPORTANT: scope this thread to the shop
      }),
    });

    const saved = await res.json().catch(() => null);
    if (!res.ok) {
      alert(saved?.error || "Failed to send message");
      return;
    }

    // optimistic append + notify recipient
    setMessages((prev) => [...prev, saved]);
    socketRef.current?.emit("sendMessage", saved);
    setNewMessage("");
  };

  const onType = (e) => {
    setNewMessage(e.target.value);
    if (socketRef.current && ownerId && meId && shopId) {
      socketRef.current.emit("typing", {
        to: ownerId,
        from: meId,
        shop_id: shopId,
      });
    }
  };

  const headerTitle = useMemo(() => {
    if (shop?.name) return shop.name;
    if (location.state?.shopName) return location.state.shopName;
    return "Shop Chat";
  }, [shop, location.state]);

  const canChat = Boolean(ownerId && meId && ownerId !== meId);

  return (
    <div style={S.container}>
      <div style={S.header}>
        <button onClick={() => navigate(-1)} style={S.backBtn} aria-label="Back">
          ←
        </button>
        <div style={S.headerMeta}>
          <div style={S.title}>{headerTitle}</div>
          <div style={S.subTitle}>Shop conversation</div>
        </div>
        <div style={{ width: 32 }} />
      </div>

      {!canChat && (
        <div style={S.banner}>
          {ownerId === meId
            ? "You own this shop — you can’t message yourself."
            : "This shop doesn’t have an owner account set up yet."}
        </div>
      )}

      {loadErr && <div style={S.err}>❌ {loadErr}</div>}
      {loading && <div style={S.info}>Loading conversation…</div>}

      <div style={S.messages}>
        {messages.map((m) => {
          const mine = Number(m.sender_id) === Number(meId);
          const media = typeof m.message_text === "string" && m.message_text.startsWith("http");
          const isVoice = media && m.message_text.endsWith(".webm");
          return (
            <div
              key={m.id || `${m.created_at}-${Math.random()}`}
              style={{
                ...S.bubble,
                alignSelf: mine ? "flex-end" : "flex-start",
                background: mine ? "#00B4D8" : "#e5e7eb",
                color: mine ? "#fff" : "#111827",
              }}
            >
              {media ? (
                isVoice ? (
                  <audio controls src={m.message_text} />
                ) : (
                  <img
                    src={m.message_text}
                    alt="attachment"
                    style={{ maxWidth: 220, borderRadius: 10, display: "block" }}
                  />
                )
              ) : (
                m.message_text
              )}
              <div style={S.time}>
                {moment(m.created_at || m.timestamp).fromNow()}
              </div>
            </div>
          );
        })}
        {isTyping && <div style={S.typing}>💬 Shop is typing…</div>}
        <div ref={messagesEndRef} />
      </div>

      <div style={S.inputBar}>
        <input
          value={newMessage}
          onChange={onType}
          placeholder={canChat ? "Type a message…" : "Messaging unavailable"}
          disabled={!canChat}
          style={S.input}
        />
        <button
          onClick={handleSend}
          disabled={!canChat || !newMessage.trim()}
          style={S.sendBtn}
          title="Send"
        >
          ➤
        </button>
      </div>
    </div>
  );
}

/* lightweight inline styles */
const S = {
  container: {
    display: "grid",
    gridTemplateRows: "56px 1fr auto",
    height: "100vh",
    background: "#f8fafc",
  },
  header: {
    display: "grid",
    gridTemplateColumns: "40px 1fr 40px",
    alignItems: "center",
    padding: "0 8px",
    borderBottom: "1px solid #e5e7eb",
    background: "#fff",
    position: "sticky",
    top: 0,
    zIndex: 10,
  },
  backBtn: {
    height: 36,
    width: 36,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  headerMeta: { display: "grid", gap: 2, alignContent: "center", textAlign: "center" },
  title: { fontWeight: 800, color: "#0f172a" },
  subTitle: { fontSize: 12, color: "#64748b" },
  banner: {
    margin: 8,
    background: "#fff3cd",
    border: "1px solid #ffe69c",
    color: "#664d03",
    borderRadius: 10,
    padding: "8px 10px",
  },
  err: {
    margin: 8,
    background: "#f8d7da",
    border: "1px solid #f5c2c7",
    color: "#842029",
    borderRadius: 10,
    padding: "8px 10px",
  },
  info: {
    margin: 8,
    background: "#eef2ff",
    border: "1px solid #c7d2fe",
    color: "#3730a3",
    borderRadius: 10,
    padding: "8px 10px",
  },
  messages: {
    padding: 10,
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  bubble: {
    padding: "10px 12px",
    borderRadius: 14,
    maxWidth: "75%",
    wordBreak: "break-word",
    boxShadow: "0 1px 2px rgba(0,0,0,.04)",
  },
  time: { fontSize: 10, opacity: 0.65, marginTop: 4 },
  typing: { fontStyle: "italic", fontSize: 13, color: "#64748b", margin: "4px 8px" },
  inputBar: {
    display: "grid",
    gridTemplateColumns: "1fr 44px",
    gap: 8,
    padding: 8,
    borderTop: "1px solid #e5e7eb",
    background: "#fff",
  },
  input: {
    padding: "10px 12px",
    borderRadius: 16,
    border: "1px solid #cbd5e1",
    outline: "none",
    fontSize: 14,
  },
  sendBtn: {
    borderRadius: 12,
    border: "1px solid #0ea5e9",
    background: "#e0f2fe",
    cursor: "pointer",
    fontWeight: 800,
  },
};
