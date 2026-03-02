import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import useAuth from "../hooks/useAuth";

export default function ChatBox() {
  const { userId } = useParams();
  const { token, user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");

  useEffect(() => {
    fetch(`http://localhost:3001/api/messages/conversation/${userId}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(setMessages);
  }, [userId, token]);

  const sendMessage = async () => {
    if (!input.trim()) return;
    await fetch("http://localhost:3001/api/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        sender_id: user.id,
        receiver_id: userId,
        message_text: input
      })
    });
    setInput("");
    const res = await fetch(`http://localhost:3001/api/messages/conversation/${userId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();
    setMessages(data);
  };

  return (
    <div>
      <h2>Chat with {userId}</h2>
      <div style={{ maxHeight: 300, overflowY: 'scroll' }}>
        {messages.map((msg, idx) => (
          <div key={idx}>
            <b>{msg.sender_id === user.id ? "Me" : "Them"}:</b> {msg.message_text}
          </div>
        ))}
      </div>
      <input value={input} onChange={e => setInput(e.target.value)} placeholder="Type a message..." />
      <button onClick={sendMessage}>Send</button>
    </div>
  );
}
