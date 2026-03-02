// src/components/FollowRequests.jsx
import { useEffect, useState, useCallback } from "react";
import {
  listFollowRequests,
  acceptFollowRequest,
  denyFollowRequest,
} from "../api/follow";

const AVATAR_FALLBACK =
  "https://upload.wikimedia.org/wikipedia/commons/7/7e/Person-icon.png";

export default function FollowRequests() {
  const [incoming, setIncoming] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      setErr("");
      setLoading(true);
      // backend returns { requests: [...] } for type=incoming
      const { requests } = await listFollowRequests("incoming");
      setIncoming(Array.isArray(requests) ? requests : []);
    } catch (e) {
      setErr(e?.message || "Failed to load");
      setIncoming([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // ✅ live updates via the ONE global socket from App.jsx
  useEffect(() => {
    const s = window.socket || null;

    if (!s) {
      // Not fatal — UI still works without realtime
      // eslint-disable-next-line no-console
      console.warn("[follow-requests] window.socket not ready; realtime disabled");
      return;
    }

    const onAnyFollowEvent = () => load();

    s.on("follow:request", onAnyFollowEvent);
    s.on("follow:accepted", onAnyFollowEvent);
    s.on("follow:denied", onAnyFollowEvent);
    // if your server also emits something generic:
    s.on("follow:updated", onAnyFollowEvent);

    return () => {
      try {
        s.off("follow:request", onAnyFollowEvent);
        s.off("follow:accepted", onAnyFollowEvent);
        s.off("follow:denied", onAnyFollowEvent);
        s.off("follow:updated", onAnyFollowEvent);
      } catch {
        /* ignore */
      }
    };
  }, [load]);

  const onAccept = async (id) => {
    try {
      await acceptFollowRequest(id);
      setIncoming((list) => list.filter((r) => r.id !== id));
    } catch (e) {
      alert("Could not accept. Please try again.");
      load();
    }
  };

  const onDeny = async (id) => {
    try {
      await denyFollowRequest(id);
      setIncoming((list) => list.filter((r) => r.id !== id));
    } catch (e) {
      alert("Could not deny. Please try again.");
      load();
    }
  };

  const fmt = (iso) => {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleString();
    } catch {
      return "";
    }
  };

  if (loading) return <div>Loading follow requests…</div>;
  if (err) return <div style={{ color: "crimson" }}>{err}</div>;
  if (!incoming.length) return <div>No pending follow requests.</div>;

  return (
    <div className="follow-requests">
      <h3>Follow requests</h3>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {incoming.map((r) => (
          <li
            key={r.id}
            style={{
              display: "flex",
              gap: 12,
              alignItems: "center",
              padding: "10px 0",
              borderBottom: "1px solid #eee",
            }}
          >
            <img
              src={r.requester_profile_pic || AVATAR_FALLBACK}
              onError={(e) => {
                e.currentTarget.src = AVATAR_FALLBACK;
              }}
              alt="avatar"
              style={{
                width: 40,
                height: 40,
                borderRadius: "50%",
                objectFit: "cover",
                border: "1px solid #e5e7eb",
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}>
                {r.requester_username || `User ${r.requester_id}`}
              </div>
              <div style={{ fontSize: 12, opacity: 0.7 }}>
                requested to follow you {fmt(r.created_at) ? `• ${fmt(r.created_at)}` : ""}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => onAccept(r.id)}>Accept</button>
              <button onClick={() => onDeny(r.id)} style={{ opacity: 0.8 }}>
                Deny
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
