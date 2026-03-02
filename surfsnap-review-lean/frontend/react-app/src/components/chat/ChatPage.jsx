// src/components/ChatPage.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import useAuth from "../hooks/useAuth";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export default function ChatPage() {
  const { user, token } = useAuth();
  const { userId: paramUserId } = useParams(); // route: /chat/user/:userId
  const location = useLocation();
  const navigate = useNavigate();

  const [otherUser, setOtherUser] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const listingId = location.state?.listingId || new URLSearchParams(location.search).get("listingId");
  const shopId    = location.state?.shopId    || new URLSearchParams(location.search).get("shopId");

  const otherId = useMemo(() => {
    const n = Number(paramUserId);
    return Number.isFinite(n) ? n : null;
  }, [paramUserId]);

  useEffect(() => {
    if (!otherId) {
      setError("Invalid user.");
      return;
    }
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/user/${otherId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!r.ok) throw new Error("not found");
        const u = await r.json();
        setOtherUser(u);
      } catch {
        setError("Invalid user.");
      }
    })();
  }, [otherId, token]);

  const loadConversation = async () => {
    if (!otherId) return;
    const qs = listingId ? `?listingId=${listingId}` : shopId ? `?shopId=${shopId}` : "";
    const r = await fetch(`${API_BASE}/api/messages/conversation/${otherId}${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (r.ok) {
      setMsgs(await r.json());
    }
  };

  useEffect(() => { loadConversation(); /* eslint-disable-next-line */ }, [otherId, listingId, shopId, token]);

  const send = async (e) => {
    e?.preventDefault?.();
    if (!text.trim() || sending || !otherId) return;
    setSending(true);
    try {
      const r = await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          toUserId: otherId,
          text: text.trim(),
          listingId: listingId ? Number(listingId) : undefined,
          shopId: shopId ? Number(shopId) : undefined,
        }),
      });
      if (!r.ok) throw new Error("send failed");
      setText("");
      await loadConversation();
    } catch {
      alert("Failed to send.");
    } finally {
      setSending(false);
    }
  };

  const onPickMedia = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // 1) upload file
    const fd = new FormData();
    fd.append("media", file);
    const up = await fetch(`${API_BASE}/api/messages/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    if (!up.ok) return alert("Upload failed.");
    const { url } = await up.json();
    // 2) send message with mediaUrl
    const r = await fetch(`${API_BASE}/api/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        toUserId: otherId,
        mediaUrl: url,
        listingId: listingId ? Number(listingId) : undefined,
        shopId: shopId ? Number(shopId) : undefined,
      }),
    });
    if (!r.ok) return alert("Failed to send.");
    await loadConversation();
  };

  if (error) return (
    <div style={{ padding: 16 }}>
      <h2>Chat</h2>
      <p>{error}</p>
      <button onClick={() => navigate(-1)}>&larr; Back</button>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-gray-50">
      <div className="sticky top-0 z-10 bg-white border-b">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="rounded-xl px-3 py-2 border">&larr;</button>
          <div className="font-semibold">
            {otherUser ? (otherUser.username || `User #${otherId}`) : "…"}
            {listingId ? <span className="ml-2 text-xs text-gray-500">Listing #{listingId}</span> : null}
            {shopId ? <span className="ml-2 text-xs text-gray-500">Shop #{shopId}</span> : null}
          </div>
        </div>
      </div>

      <div className="flex-1 max-w-2xl w-full mx-auto px-4 py-4 space-y-3">
        {msgs.map(m => {
          const mine = m.sender_id === user?.id;
          const hasMedia = !!m.media_url;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`rounded-2xl px-4 py-2 ${mine ? "bg-cyan-600 text-white" : "bg-gray-200"}`}>
                {hasMedia ? (
                  m.media_url.match(/^.*\.(mp3|m4a|wav|ogg)$/i)
                    ? <audio src={m.media_url} controls />
                    : <img src={m.media_url} alt="attachment" className="max-w-[240px] rounded-lg" />
                ) : null}
                {m.text ? <div>{m.text}</div> : null}
                <div className="text-[10px] opacity-70 mt-1">{new Date(m.created_at).toLocaleString()}</div>
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={send} className="sticky bottom-0 bg-white border-t">
        <div className="max-w-2xl mx-auto px-3 py-2 flex items-center gap-2">
          <label className="px-3 py-2 rounded-xl border cursor-pointer">
            + Media
            <input type="file" accept="image/*,audio/*" className="hidden" onChange={onPickMedia} />
          </label>
          <input
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="Type a message…"
            className="flex-1 px-3 py-2 rounded-xl border"
          />
          <button disabled={sending || !text.trim()} className="px-4 py-2 rounded-xl bg-cyan-600 text-white">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
