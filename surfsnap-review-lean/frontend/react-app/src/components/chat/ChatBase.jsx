// src/components/chat/ChatBase.jsx
import React, { useEffect, useRef, useState } from "react";
import EmojiPicker from "emoji-picker-react";
import moment from "moment";

/**
 * Generic chat UI shell.
 *
 * Props:
 * - peer: { title?: string, username?: string, avatarUrl?: string }
 * - context: { type: 'user' | 'shop' | 'listing', id?: number, title?: string }
 * - messages: Array<{ id?, sender_id, receiver_id, message_text, created_at?, timestamp? }>
 * - meId: number
 * - onBack: () => void
 * - onSend: (text: string) => Promise<void> | void
 * - onTyping: () => void            // called on input change
 * - onAttach: (file: File) => void  // parent handles upload, then emits message
 */
export default function ChatBase({
  peer = {},
  context = {},
  messages = [],
  meId,
  onBack,
  onSend,
  onTyping,
  onAttach,
}) {
  // --- defensive fallbacks ---
  const safeMessages = Array.isArray(messages) ? messages : [];
  const peerTitle = peer?.title || peer?.username || "Chat";
  const messagesEndRef = useRef(null);

  const [text, setText] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [recording, setRecording] = useState(false);
  const mediaInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [safeMessages.length]);

  // --- helpers ---
  const isMediaUrl = (s) => /^https?:\/\//i.test(s || "");
  const isVoiceUrl = (s) => (s || "").toLowerCase().endsWith(".webm");

  const handleChange = (e) => {
    setText(e.target.value);
    onTyping?.();
  };

  const handleSend = async () => {
    const t = text.trim();
    if (!t) return;
    await onSend?.(t);
    setText("");
    setShowEmoji(false);
  };

  const handlePickEmoji = (emojiData) => {
    setText((prev) => prev + (emojiData?.emoji || ""));
    setShowEmoji(false);
  };

  const openFilePicker = () => mediaInputRef.current?.click();

  const handleFile = (e) => {
    const f = (e.target.files || [])[0];
    if (f) onAttach?.(f);
    e.target.value = "";
  };

  const startVoice = async () => {
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      mediaRecorderRef.current = rec;
      audioChunksRef.current = [];
      rec.ondataavailable = (ev) => audioChunksRef.current.push(ev.data);
      rec.onstop = async () => {
        setRecording(false);
        try {
          const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
          const file = new File([blob], `voice-${Date.now()}.webm`, { type: "audio/webm" });
          onAttach?.(file);
        } catch {}
        stream.getTracks().forEach((t) => t.stop());
      };
      setRecording(true);
      rec.start();
    } catch {
      setRecording(false);
      // silently ignore mic errors in UI shell
    }
  };
  const stopVoice = () => {
    if (!recording) return;
    try { mediaRecorderRef.current?.stop(); } catch {}
  };

  return (
    <div style={sx.wrap}>
      {/* Header */}
      <div style={sx.header}>
        <button onClick={onBack} style={sx.back} aria-label="Back">←</button>
        <div style={sx.headerMiddle}>
          <div style={sx.peerName}>{peerTitle}</div>
          {context?.type && (
            <div style={sx.contextRow}>
              <span style={sx.contextPill}>
                {context.type}
                {context.id ? ` #${context.id}` : ""}
              </span>
              {context.title ? <span style={sx.contextTitle}>{context.title}</span> : null}
            </div>
          )}
        </div>
        <div style={{ width: 36 }} />
      </div>

      {/* Messages */}
      <div style={sx.body}>
        {safeMessages.length === 0 && (
          <div style={sx.empty}>No messages yet — say hi 👋</div>
        )}

        {safeMessages.map((m) => {
          const key = m.id ?? `${m.sender_id}-${m.receiver_id}-${m.created_at ?? m.timestamp ?? Math.random()}`;
          const mine = m.sender_id === meId;
          const txt = String(m.message_text ?? "");
          const when = m.created_at || m.timestamp;

          return (
            <div
              key={key}
              style={{
                ...sx.bubble,
                alignSelf: mine ? "flex-end" : "flex-start",
                background: mine ? "#0ea5e9" : "#e5e7eb",
                color: mine ? "#fff" : "#111827",
              }}
            >
              {isMediaUrl(txt) ? (
                isVoiceUrl(txt) ? (
                  <audio controls src={txt} />
                ) : (
                  <img
                    src={txt}
                    alt="attachment"
                    style={{ maxWidth: 200, borderRadius: 10, display: "block" }}
                  />
                )
              ) : (
                txt
              )}
              <div style={sx.time}>
                {when ? moment(when).fromNow() : ""}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <div style={sx.inputBar}>
        <button
          type="button"
          onClick={() => setShowEmoji((v) => !v)}
          aria-label="Emoji"
          style={sx.iconBtn}
        >
          😊
        </button>

        <input
          value={text}
          onChange={handleChange}
          placeholder="Type a message..."
          style={sx.input}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />

        <input
          ref={mediaInputRef}
          type="file"
          accept="image/*,audio/*"
          onChange={handleFile}
          style={{ display: "none" }}
        />
        <button type="button" onClick={openFilePicker} aria-label="Attach" style={sx.iconBtn}>
          📎
        </button>

        {!recording ? (
          <button type="button" onClick={startVoice} aria-label="Record voice" style={sx.iconBtn}>
            🎤
          </button>
        ) : (
          <button type="button" onClick={stopVoice} aria-label="Stop recording" style={sx.iconBtn}>
            ⏹
          </button>
        )}

        <button type="button" onClick={handleSend} aria-label="Send" style={sx.sendBtn}>
          ➤
        </button>
      </div>

      {showEmoji && (
        <div style={sx.emojiWrap}>
          <EmojiPicker theme="light" onEmojiClick={handlePickEmoji} />
        </div>
      )}
    </div>
  );
}

const sx = {
  wrap: {
    display: "grid",
    gridTemplateRows: "56px 1fr auto",
    height: "100vh",
    background: "#f7f8fa",
    position: "relative",
  },
  header: {
    display: "grid",
    gridTemplateColumns: "36px 1fr 36px",
    alignItems: "center",
    gap: 8,
    padding: "8px 10px",
    background: "#fff",
    borderBottom: "1px solid #e5e7eb",
    position: "sticky",
    top: 0,
    zIndex: 5,
  },
  back: {
    width: 32,
    height: 32,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  headerMiddle: { overflow: "hidden" },
  peerName: {
    fontWeight: 800,
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    overflow: "hidden",
  },
  contextRow: { display: "flex", gap: 6, marginTop: 2, alignItems: "baseline" },
  contextPill: {
    fontSize: 11,
    background: "#eef2ff",
    color: "#3730a3",
    border: "1px solid #c7d2fe",
    borderRadius: 999,
    padding: "2px 8px",
    fontWeight: 700,
  },
  contextTitle: { fontSize: 12, color: "#475569" },

  body: {
    overflowY: "auto",
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  empty: { color: "#94a3b8", textAlign: "center", marginTop: 24 },

  bubble: {
    maxWidth: "75%",
    padding: "10px 12px",
    borderRadius: 16,
    boxShadow: "0 1px 0 rgba(0,0,0,.04)",
    wordBreak: "break-word",
  },
  time: { fontSize: 10, opacity: 0.65, marginTop: 4 },

  inputBar: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: 8,
    background: "#fff",
    borderTop: "1px solid #e5e7eb",
  },
  input: {
    flex: 1,
    padding: "10px 12px",
    borderRadius: 20,
    border: "1px solid #e5e7eb",
    background: "#fff",
    fontSize: 14,
    outline: "none",
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    border: "1px solid #e5e7eb",
    background: "#fff",
    cursor: "pointer",
  },
  sendBtn: {
    width: 40,
    height: 36,
    borderRadius: 10,
    border: "none",
    background: "#0ea5e9",
    color: "#fff",
    fontWeight: 800,
    cursor: "pointer",
  },
  emojiWrap: {
    position: "absolute",
    right: 8,
    bottom: 64,
    zIndex: 10,
    boxShadow: "0 10px 24px rgba(0,0,0,.12)",
  },
};
