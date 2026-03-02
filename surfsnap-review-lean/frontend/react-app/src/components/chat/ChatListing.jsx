import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import moment from "moment";

const API_BASE = "http://localhost:3001";

export default function ChatListing() {
  const { listingId: listingIdParam } = useParams();
  const listingId = Number(listingIdParam);
  const navigate = useNavigate();
  const location = useLocation();

  const token = localStorage.getItem("token") || null;

  const [meId, setMeId] = useState(null);

  const [listing, setListing] = useState(null);
  const [sellerId, setSellerId] = useState(
    Number(new URLSearchParams(location.search).get("seller")) ||
      Number(location.state?.sellerId) ||
      Number(location.state?.toUserId) ||
      null
  );
  const [seller, setSeller] = useState(null);

  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState(
    location.state?.prefill ||
      (listing ? `Hi, is "${listing.title}" still available?` : "")
  );
  const [isTyping, setIsTyping] = useState(false);
  const typingTimeout = useRef(null);

  const socketRef = useRef(null);
  const mediaInputRef = useRef(null);
  const messagesEndRef = useRef(null);

  // convenience
  const headerTitle = useMemo(() => {
    if (!listing) return "Listing";
    const t = (listing.title || "").trim();
    return t.length > 40 ? `${t.slice(0, 37)}…` : t || "Listing";
  }, [listing]);

  // scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // guard / auth bootstrap
  useEffect(() => {
    if (!Number.isFinite(listingId)) {
      navigate("/market", { replace: true });
      return;
    }
    if (!token) {
      navigate("/", { replace: true });
      return;
    }
    (async () => {
      try {
        // who am I
        const meRes = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        console.log("👤 GET /api/user-profile →", meRes.status);
        if (!meRes.ok) throw new Error("Auth required");
        const me = await meRes.json();
        console.log("   me:", me);
        setMeId(me.id);

        // ensure we know the listing + seller
        let l = null;
        // Try GET /api/market/listings/:id if your route exists
        const byId = await fetch(`${API_BASE}/api/market/listings/${listingId}`);
        console.log("📦 GET /api/market/listings/:id →", byId.status);
        if (byId.ok) {
          l = await byId.json();
        } else {
          // fallback: fetch all and find
          const all = await fetch(`${API_BASE}/api/market/listings`);
          console.log("📦 GET /api/market/listings →", all.status);
          if (all.ok) {
            const arr = await all.json();
            l = (Array.isArray(arr) ? arr : []).find((x) => Number(x.id) === listingId) || null;
          }
        }
        if (!l) throw new Error("Listing not found");
        console.log("   listing payload:", l);
        setListing(l);

        const discoveredSellerId =
          sellerId ||
          l.owner_user_id ||
          l.user_id ||
          l.seller_user_id ||
          l.user?.id ||
          l.owner?.id ||
          l.seller?.id ||
          Number(location.state?.toUserId) ||
          null;

        console.log("🧭 discoveredSellerId:", discoveredSellerId, {
          fromState: location.state,
          lKeys: Object.keys(l || {}),
        });

        if (!discoveredSellerId || !Number.isFinite(discoveredSellerId)) {
          throw new Error("Seller not available for messaging");
        }
        setSellerId(discoveredSellerId);

        const userRes = await fetch(`${API_BASE}/api/user/${discoveredSellerId}`);
        console.log("👥 GET /api/user/:id →", userRes.status);
        if (userRes.ok) {
          const u = await userRes.json();
          console.log("   seller user:", u);
          setSeller(u);
        }
      } catch (e) {
        console.warn("ChatListing init error:", e);
        alert(e.message || "Unable to open listing chat.");
        navigate(-1);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId, token]);

  // socket wiring
  useEffect(() => {
    if (!meId) return;
    const s = io(API_BASE, { auth: { token } });
    socketRef.current = s;

    console.log("🔌 socket connect init (auth token present:", !!token, ")");

    // join user room (server joins `user_<id>`)
    s.emit("joinRoom", meId);
    console.log("📡 emitted joinRoom:", meId);

    s.on("connect", () => console.log("🔗 WS connected id:", s.id));
    s.on("disconnect", () => console.log("❌ WS disconnected"));

    s.on("typing", (data) => {
      // support both scoped (with context) and legacy typing events
      console.log("✍️ typing event:", data);
      if (
        Number(data.from) === Number(sellerId) &&
        (!data.context || data.context === `listing:${listingId}` || Number(data.listing_id) === Number(listingId))
      ) {
        setIsTyping(true);
        clearTimeout(typingTimeout.current);
        typingTimeout.current = setTimeout(() => setIsTyping(false), 1500);
      }
    });

    s.on("newMessage", (msg) => {
      console.log("📥 newMessage event:", msg);
      // only accept messages for this listing thread + peer
      if (
        Number(msg.listing_id) === Number(listingId) &&
        ((Number(msg.sender_id) === Number(sellerId) &&
          Number(msg.receiver_id) === Number(meId)) ||
          (Number(msg.sender_id) === Number(meId) &&
            Number(msg.receiver_id) === Number(sellerId)))
      ) {
        setMessages((prev) => [...prev, msg]);
      }
    });

    return () => {
      s.disconnect();
    };
  }, [meId, sellerId, listingId, token]);

  // load the conversation (scoped to listing)
  useEffect(() => {
    if (!meId || !sellerId) return;
    (async () => {
      try {
        const url = `${API_BASE}/api/messages/conversation/${sellerId}?listingId=${listingId}`;
        console.log("🧵 GET conversation:", { url, sellerId, listingId, hasToken: !!token });
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        console.log("🧵 GET conversation →", res.status);
        if (!res.ok) throw new Error("Failed to load conversation");
        const data = await res.json();
        console.log("   conversation rows:", data?.length ?? 0);
        setMessages(Array.isArray(data) ? data : []);

        // Extra recovery: if sellerId was somehow null earlier, infer from thread
        if (!sellerId && Array.isArray(data) && data.length) {
          const other = data.find((m) => Number(m.sender_id) !== Number(meId))?.sender_id
            || data.find((m) => Number(m.receiver_id) !== Number(meId))?.receiver_id
            || null;
          if (other) {
            console.log("🆘 inferred sellerId from thread:", other);
            setSellerId(other);
          }
        }
      } catch (e) {
        console.warn("load conv failed:", e);
        setMessages([]);
      }
    })();
  }, [meId, sellerId, listingId, token]);

  // send text
  const handleSend = async () => {
    const text = (newMessage || "").trim();
    if (!text || !meId || !sellerId) return;

    const body = {
      sender_id: meId,
      receiver_id: sellerId,
      message_text: text,
      listing_id: listingId,
    };
    console.log("🚚 POST /api/messages body:", body);

    try {
      const res = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const txt = await res.text();
      console.log("🚚 POST /api/messages →", res.status, txt);
      if (!res.ok) throw new Error(txt || "send failed");
      const saved = JSON.parse(txt);
      setMessages((prev) => [...prev, saved]);

      // notify via socket (works if your server forwards to receiver room)
      socketRef.current?.emit?.("sendMessage", {
        ...saved,
        context: `listing:${listingId}`,
      });

      setNewMessage("");
    } catch (e) {
      alert(e.message || "Failed to send message");
    }
  };

  // typing
  const onType = (e) => {
    setNewMessage(e.target.value);
    socketRef.current?.emit?.("typing", {
      to: sellerId,
      from: meId,
      listing_id: listingId,
      context: `listing:${listingId}`,
    });
  };

  // media (optional): upload to /api/messages/media if you have it
  const onPickMedia = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append("media", file);
      fd.append("receiver_id", String(sellerId));
      fd.append("listing_id", String(listingId));
      const res = await fetch(`${API_BASE}/api/messages/media`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      console.log("📎 POST /api/messages/media →", res.status);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const mediaMsg = {
        id: data.id || `tmp-${Date.now()}`,
        sender_id: meId,
        receiver_id: sellerId,
        message_text: data.url, // your media endpoint should return url
        listing_id: listingId,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, mediaMsg]);
      socketRef.current?.emit?.("sendMessage", {
        ...mediaMsg,
        context: `listing:${listingId}`,
      });
    } catch (err) {
      alert(err.message || "Upload failed");
    } finally {
      if (mediaInputRef.current) mediaInputRef.current.value = "";
    }
  };

  // expose quick console helper
  useEffect(() => {
    window.__diagChatListing = async (id = listingId) => {
      const r = await fetch(`${API_BASE}/api/__diag/listing/${id}`);
      console.log("GET /api/__diag/listing", id, r.status);
      console.log(await r.json());
    };
  }, [listingId]);

  const isReady = meId && sellerId && Number.isFinite(listingId);

  return (
    <div style={sx.page}>
      <div style={sx.header}>
        <button aria-label="Back" onClick={() => navigate(-1)} style={sx.backBtn}>
          ←
        </button>
        <div style={sx.headerCenter}>
          <div style={sx.title}>{headerTitle}</div>
          {seller?.username ? (
            <div style={sx.subtitle}>with {seller.username}</div>
          ) : null}
        </div>
        {/* view listing */}
        <button
          style={sx.viewBtn}
          onClick={() => {
            // deep-link back to marketplace modal if you use ?listing=
            const u = new URL(window.location.origin + "/market");
            u.searchParams.set("listing", String(listingId));
            window.location.href = u.toString();
          }}
        >
          View
        </button>
      </div>

      <div style={sx.body}>
        {!isReady ? (
          <div style={sx.info}>
            {(!meId || !token) ? "Loading chat…" : (!sellerId ? "Resolving seller…" : "Loading chat…")}
          </div>
        ) : (
          <>
            <div style={sx.messages}>
              {messages.map((m) => {
                const isMe = Number(m.sender_id) === Number(meId);
                const text = String(m.message_text || "");
                const isMedia =
                  /^https?:\/\//i.test(text) &&
                  /\.(png|jpe?g|webp|gif|mp4|mov|webm)$/i.test(text.split("?")[0]);

                return (
                  <div
                    key={m.id || `${m.created_at}-${Math.random()}`}
                    style={{
                      ...sx.bubble,
                      alignSelf: isMe ? "flex-end" : "flex-start",
                      background: isMe ? "#00B4D8" : "#eee",
                      color: isMe ? "#fff" : "#111",
                    }}
                  >
                    {isMedia ? (
                      /\.(mp4|mov|webm)$/i.test(text.split("?")[0]) ? (
                        <video
                          src={text}
                          controls
                          style={{ maxWidth: 220, borderRadius: 8, display: "block" }}
                        />
                      ) : (
                        <img
                          src={text}
                          alt="attachment"
                          style={{ maxWidth: 220, borderRadius: 8, display: "block" }}
                        />
                      )
                    ) : (
                      text
                    )}
                    <div style={sx.time}>
                      {moment(m.created_at || m.timestamp).fromNow()}
                    </div>
                  </div>
                );
              })}
              {isTyping ? <div style={sx.typing}>…typing</div> : null}
              <div ref={messagesEndRef} />
            </div>

            <div style={sx.inputBar}>
              <input
                value={newMessage}
                onChange={onType}
                placeholder="Type a message…"
                style={sx.input}
              />
              <input
                type="file"
                ref={mediaInputRef}
                style={{ display: "none" }}
                accept="image/*,video/*"
                onChange={onPickMedia}
              />
              <button onClick={() => mediaInputRef.current?.click()} style={sx.iconBtn}>
                📎
              </button>
              <button onClick={handleSend} style={sx.sendBtn}>
                ➤
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const sx = {
  page: { display: "flex", flexDirection: "column", height: "100vh", background: "#f7f8fa" },
  header: {
    height: 56,
    display: "grid",
    gridTemplateColumns: "40px 1fr 60px",
    alignItems: "center",
    borderBottom: "1px solid #eee",
    background: "#fff",
    padding: "0 8px",
    position: "sticky",
    top: 0,
    zIndex: 5,
  },
  backBtn: {
    height: 36,
    width: 36,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  viewBtn: {
    justifySelf: "end",
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  headerCenter: { textAlign: "center" },
  title: { fontWeight: 800, lineHeight: 1.1 },
  subtitle: { fontSize: 12, color: "#64748b", marginTop: 2 },
  body: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
  info: { padding: 12, color: "#555" },
  messages: {
    flex: 1,
    overflowY: "auto",
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  bubble: {
    padding: "10px 12px",
    borderRadius: 14,
    maxWidth: "70%",
    wordBreak: "break-word",
  },
  time: { fontSize: 10, opacity: 0.7, marginTop: 4 },
  typing: { fontSize: 12, color: "#64748b", margin: "0 8px" },
  inputBar: {
    display: "grid",
    gridTemplateColumns: "1fr 40px 48px",
    gap: 8,
    padding: 8,
    borderTop: "1px solid #eee",
    background: "#fff",
  },
  input: {
    padding: "10px 12px",
    borderRadius: 999,
    border: "1px solid #e5e7eb",
    outline: "none",
  },
  iconBtn: {
    border: "1px solid #e5e7eb",
    background: "#fff",
    borderRadius: 10,
    cursor: "pointer",
  },
  sendBtn: {
    background: "#00B4D8",
    color: "#fff",
    border: "none",
    borderRadius: 10,
    cursor: "pointer",
    fontWeight: 700,
  },
};
