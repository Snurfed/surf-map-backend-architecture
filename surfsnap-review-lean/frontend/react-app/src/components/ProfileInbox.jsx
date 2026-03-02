// src/components/ProfileInbox.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export default function ProfileInbox() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);

  useEffect(() => {
    (async () => {
      const r = await fetch(`${API_BASE}/api/messages/inbox`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (r.ok) setRows(await r.json());
    })();
  }, [token]);

  const onOpen = (m) => {
    const other = m.sender_id === user?.id ? m.recipient_id : m.sender_id;
    const qs = m.listing_id ? `?listingId=${m.listing_id}` : m.shop_id ? `?shopId=${m.shop_id}` : "";
    navigate(`/chat/user/${other}${qs}`);
  };

  const niceWhen = (ts) => new Date(ts).toLocaleString();

  return (
    <div className="max-w-2xl mx-auto">
      <h2 className="text-lg font-semibold mb-3">Messages</h2>
      <div className="divide-y rounded-2xl border bg-white">
        {rows.map(m => {
          const isMine = m.sender_id === user?.id;
          const label =
            m.listing_id ? `Listing #${m.listing_id}` :
            m.shop_id    ? `Shop #${m.shop_id}`    : "Direct";
          return (
            <button
              key={m.id}
              onClick={() => onOpen(m)}
              className="w-full text-left px-4 py-3 hover:bg-gray-50 flex items-center justify-between"
            >
              <div>
                <div className="font-medium">
                  {isMine ? `You → User #${m.recipient_id}` : `User #${m.sender_id} → You`}
                  <span className="ml-2 text-xs text-gray-500">{label}</span>
                </div>
                <div className="text-sm text-gray-600 truncate max-w-[36rem]">
                  {m.text || (m.media_url ? "[attachment]" : "")}
                </div>
              </div>
              <div className="text-xs text-gray-500">{niceWhen(m.created_at)}</div>
            </button>
          );
        })}
        {rows.length === 0 && (
          <div className="px-4 py-10 text-center text-gray-500">No conversations yet.</div>
        )}
      </div>
    </div>
  );
}
