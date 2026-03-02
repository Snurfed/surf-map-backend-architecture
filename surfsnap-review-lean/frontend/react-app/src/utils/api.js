// src/utils/api.js
import { API_BASE } from "./apiBase";

/* --------------------------------- helpers -------------------------------- */

function authHeaders(token, extra = {}) {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function jsonFetch(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ----------------------------- auth & security ----------------------------- */
/**
 * Flexible changePassword:
 *  - changePassword(token, oldPassword, newPassword)
 *  - changePassword(oldPassword, newPassword, token)
 *  - changePassword(token, { oldPassword, currentPassword?, password?, newPassword })
 *  - changePassword({ token?, oldPassword?, currentPassword?, password?, newPassword })
 *  - changePassword(oldPassword, newPassword)  // token from localStorage
 */
export async function changePassword(...args) {
  const looksJWT = (str) =>
    typeof str === "string" &&
    str.split(".").length === 3 &&
    /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(str);

  const pickToken = (t) => t ?? localStorage.getItem("token") ?? undefined;

  // Extract {oldPw,newPw} from any object shape (supports nested newPassword object)
  const extractPair = (obj = {}) => {
    if (!obj || typeof obj !== "object") return { oldPw: undefined, newPw: undefined };
    const topOld =
      obj.oldPassword ?? obj.currentPassword ?? obj.password ?? undefined;
    const topNew = obj.newPassword ?? obj.passwordNew ?? obj.new_password ?? undefined;

    // If newPassword itself is an object like { oldPassword, newPassword }
    if (topNew && typeof topNew === "object") {
      return {
        oldPw: topNew.oldPassword ?? topOld,
        newPw:
          topNew.newPassword ??
          topNew.passwordNew ??
          topNew.password ??
          undefined,
      };
    }
    return { oldPw: topOld, newPw: topNew };
  };

  let token, oldPw, newPw;

  // 1 arg (object)
  if (args.length === 1 && args[0] && typeof args[0] === "object") {
    const obj = args[0];
    token = pickToken(obj.token);
    ({ oldPw, newPw } = extractPair(obj));
  }
  // 2 args
  else if (args.length === 2) {
    const [a, b] = args;
    // Pattern: (token, { ... })
    if (typeof a === "string" && looksJWT(a) && typeof b === "object") {
      token = pickToken(a);
      ({ oldPw, newPw } = extractPair(b));
    }
    // Pattern: ({ ... }, token)
    else if (typeof a === "object" && typeof b === "string" && looksJWT(b)) {
      token = pickToken(b);
      ({ oldPw, newPw } = extractPair(a));
    }
    // Pattern: (oldPw, newPw) — token from storage
    else {
      oldPw = a;
      newPw = b;
      token = pickToken(undefined);
    }
  }
  // 3 args
  else if (args.length === 3) {
    const [a, b, c] = args;
    // (token, { ... }, undefined | null)
    if (typeof a === "string" && looksJWT(a) && typeof b === "object" && (c == null)) {
      token = pickToken(a);
      ({ oldPw, newPw } = extractPair(b));
    }
    // (token, old, new)
    else if (typeof a === "string" && looksJWT(a)) {
      token = pickToken(a);
      oldPw = b;
      newPw = c;
    }
    // (old, new, token)
    else if (typeof c === "string" && looksJWT(c)) {
      token = pickToken(c);
      oldPw = a;
      newPw = b;
    } else {
      // Fallback: assume (old, new, tokenLikeButNotJWT)
      oldPw = a;
      newPw = b;
      token = pickToken(c);
    }
  } else {
    // 0 args or unexpected shapes
    token = pickToken(undefined);
  }

  // Guard against accidental JWT in oldPw
  if (looksJWT(oldPw) && token) {
    oldPw = undefined; // force "Missing fields" unless we can recover
  }

  if (!oldPw || !newPw || typeof oldPw !== "string" || typeof newPw !== "string") {
    throw new Error("Missing fields");
  }

  // Send both key names for maximum backend compatibility
  const payload = JSON.stringify({
    oldPassword: oldPw,
    currentPassword: oldPw,
    newPassword: newPw,
  });

  const headers = authHeaders(token);

  try {
    return await jsonFetch(`${API_BASE}/api/auth/change-password`, {
      method: "POST",
      headers,
      body: payload,
    });
  } catch (e1) {
    if (e1.status !== 404) throw e1;
    try {
      return await jsonFetch(`${API_BASE}/api/change-password`, {
        method: "POST",
        headers,
        body: payload,
      });
    } catch (e2) {
      if (e2.status === 404) {
        const err = new Error(
          "Password endpoint not found on the server. Make sure your backend defines /api/auth/change-password (or /api/change-password) and is restarted."
        );
        err.status = 404;
        throw err;
      }
      throw e2;
    }
  }
}

/* ------------------------ settings & blocked users ------------------------ */

export async function getSettings(token) {
  return jsonFetch(`${API_BASE}/api/settings/me`, {
    headers: authHeaders(token),
  });
}

export async function patchSettings(token, patch) {
  return jsonFetch(`${API_BASE}/api/settings/me`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify(patch),
  });
}

export async function getBlocked(token) {
  return jsonFetch(`${API_BASE}/api/users/blocked`, {
    headers: authHeaders(token),
  });
}

export async function unblockUser(token, userId) {
  return jsonFetch(`${API_BASE}/api/users/${encodeURIComponent(userId)}/block`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
}

/* ------------------------------ account ops ------------------------------ */

export async function changeEmail(token, newEmail) {
  return jsonFetch(`${API_BASE}/api/auth/change-email`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ newEmail }),
  });
}

export async function logoutAll(token) {
  return jsonFetch(`${API_BASE}/api/auth/logout-all`, {
    method: "POST",
    headers: authHeaders(token),
  });
}

export async function requestExport(token) {
  return jsonFetch(`${API_BASE}/api/settings/export`, {
    method: "POST",
    headers: authHeaders(token),
  });
}

export async function billingPortal(token) {
  return jsonFetch(`${API_BASE}/api/billing/portal`, {
    method: "POST",
    headers: authHeaders(token),
  });
}

export async function deleteAccount(token) {
  return jsonFetch(`${API_BASE}/api/users/me`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
}
