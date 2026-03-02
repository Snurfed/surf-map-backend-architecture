// src/components/ChatBox.jsx
import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import useAuth from "../hooks/useAuth";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export default function ChatBox() {
  const { userId } = useParams();
  const { token, user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");

  // helper to build auth header
  const authHeader = token
    ? token.startsWith("Bearer ")
      ? token
      : `Bearer ${token}`
    : "";

  useEffect(() => {
    if (!authHeader || !userId) return;

    const load = async () => {
      try {
        const res = await fetch(
          `${API_BASE}/api/messages/conversation/${userId}`,
          {
            headers: { Authorization: authHeader },
          }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setMessages(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Failed to load messages", err);
        setMessages([]);
      }
    };

    load();
  }, [userId, authHeader]);

  const sendMessage = async () => {
    const t = (input || "").trim();
    if (!t || !authHeader || !user?.id || !userId) return;

    try {
      await fetch(`${API_BASE}/api/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({
          sender_id: user.id,
          receiver_id: Number(userId),
          message_text: t,
        }),
      });
      setInput("");

      // reload conversation
      const res = await fetch(
        `${API_BASE}/api/messages/conversation/${userId}`,
        {
          headers: { Authorization: authHeader },
        }
      );
      const data = await res.json();
      setMessages(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to send message", err);
      // optional: alert("Couldn't send message");
    }
  };

  return (
    <div style={{ padding: 16 }}>
      <h2>Chat with {userId}</h2>
      <div
        style={{
          maxHeight: 300,
          overflowY: "auto",
          border: "1px solid #e5e7eb",
          padding: 8,
          marginBottom: 8,
        }}
      >
        {messages.map((msg, idx) => {
          const isMe = msg.sender_id === user?.id;

          const rawText = (msg.message_text || "").toString().trim();
          const looksLikeUrl =
            rawText && /^https?:\/\/\S+$/i.test(rawText);

          // Prefer explicit media_url/mediaUrl, otherwise treat bare URL text as media
          const mediaUrl =
            msg.media_url ||
            msg.mediaUrl ||
            (looksLikeUrl ? rawText : null);

          const isImage =
            mediaUrl &&
            /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(mediaUrl);

          return (
            <div key={msg.id ?? idx} style={{ marginBottom: 8 }}>
              <b>{isMe ? "Me" : "Them"}:</b>{" "}
              {mediaUrl ? (
                isImage ? (
                  <div style={{ marginTop: 4 }}>
                    <img
                      src={mediaUrl}
                      alt=""
                      style={{
                        maxWidth: 240,
                        borderRadius: 8,
                        display: "block",
                      }}
                    />
                    {rawText &&
                      !looksLikeUrl && ( // caption text
                        <div style={{ marginTop: 4 }}>{rawText}</div>
                      )}
                  </div>
                ) : (
                  <a
                    href={mediaUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ marginLeft: 4 }}
                  >
                    📎 Attachment
                  </a>
                )
              ) : (
                rawText
              )}
            </div>
          );
        })}
      </div>

      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Type a message..."
        style={{
          width: "70%",
          padding: 6,
          marginRight: 8,
          border: "1px solid #e5e7eb",
          borderRadius: 4,
        }}
      />
      <button onClick={sendMessage}>Send</button>
    </div>
  );
}
