// src/api/follow.js
const BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

function getToken() {
  try {
    return (
      localStorage.getItem("token") ||
      sessionStorage.getItem("token") ||
      (document.cookie.match(/(?:^|; )token=([^;]+)/)?.[1] ?? null)
    );
  } catch {
    return null;
  }
}

function authHeaders(extra = {}) {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}`, ...extra } : { ...extra };
}

/** -------------------- Requests listing/decisions -------------------- **/

export async function listFollowRequests(type = "incoming") {
  // New canonical list endpoint
  const r = await fetch(`${BASE}/api/follow/requests?type=${encodeURIComponent(type)}`, {
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error("Failed to load follow requests");
  // shape: { requests: [...] }
  return r.json();
}

export async function listOutgoingFollowRequests() {
  return listFollowRequests("outgoing");
}

export async function acceptFollowRequest(requestId) {
  const r = await fetch(`${BASE}/api/follow/accept/${requestId}`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error("Failed to accept");
  return r.json();
}

export async function denyFollowRequest(requestId) {
  const r = await fetch(`${BASE}/api/follow/deny/${requestId}`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!r.ok) throw new Error("Failed to deny");
  return r.json();
}

/** Create a follow *request* explicitly (for private targets). */
export async function sendFollowRequest(targetUserId) {
  const r = await fetch(`${BASE}/api/follow/request`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ targetUserId }),
  });
  if (!r.ok) throw new Error("Failed to request follow");
  return r.json(); // { request: {...} }
}

/** -------------------- Follow/Unfollow (public+private smart) -------------------- **/

/**
 * Follow a user. Returns:
 *  - { status: 'accepted' } when public (or already following)
 *  - { status: 'pending' } when private (request created)
 */
export async function followUser(targetUserId) {
  // Prefer new canonical endpoint that auto-handles private/public
  // POST /api/follow/users/:targetId/follow  -> {status:'accepted'|'pending'}
  const primary = await fetch(`${BASE}/api/follow/users/${targetUserId}/follow`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (primary.ok) return primary.json();

  // Fallback to legacy public-follow endpoint
  // POST /api/users/:id/follow -> { ok:true,isFollowing:true } or 409 for private
  if (primary.status === 404 || primary.status === 405) {
    const legacy = await fetch(`${BASE}/api/users/${targetUserId}/follow`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (legacy.ok) return { status: "accepted" };

    // If legacy says "USE_FOLLOW_REQUEST_FLOW", auto-create the request
    if (legacy.status === 409) {
      try {
        const req = await sendFollowRequest(targetUserId);
        if (req?.request?.id) return { status: "pending", requestId: req.request.id };
      } catch {
        // ignore; fall through to error
      }
    }
  }

  throw new Error("Failed to follow user");
}

/** Unfollow (or cancel a pending request) for a target user id. */
export async function unfollowOrCancel(targetUserId) {
  // Try new canonical DELETE first (cancels pending or unfollows)
  let r = await fetch(`${BASE}/api/follow/users/${targetUserId}/follow`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (r.ok) return r.json();

  // Fallback to legacy
  if (r.status === 404 || r.status === 405) {
    r = await fetch(`${BASE}/api/users/${targetUserId}/follow`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (r.ok) return r.json();
  }

  throw new Error("Failed to unfollow/cancel");
}

/** -------------------- Status helpers -------------------- **/

/**
 * Check follow status.
 * Returns { status: 'accepted'|'pending'|'none', isFollowing: boolean }
 */
export async function getFollowStatus(targetUserId) {
  // New namespaced status endpoint
  let r = await fetch(`${BASE}/api/follow/is-following/${targetUserId}`, {
    headers: authHeaders(),
  });
  if (r.ok) {
    const data = await r.json();
    // data: { status: 'none'|'pending'|'accepted', isFollowing: boolean }
    return {
      status: data.status ?? (data.isFollowing ? "accepted" : "none"),
      isFollowing: !!data.isFollowing,
    };
  }

  // Fallback legacy endpoint only reports boolean
  if (r.status === 404 || r.status === 405) {
    r = await fetch(`${BASE}/api/is-following/${targetUserId}`, {
      headers: authHeaders(),
    });
    if (r.ok) {
      const data = await r.json(); // { isFollowing: boolean }
      return { status: data.isFollowing ? "accepted" : "none", isFollowing: !!data.isFollowing };
    }
  }

  throw new Error("Failed to check follow status");
}
