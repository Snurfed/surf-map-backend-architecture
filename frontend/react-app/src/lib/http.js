// src/lib/http.js
import { API_BASE } from "../utils/apiBase";

function authToken() {
  return (
    localStorage.getItem("token") ||
    localStorage.getItem("authToken") ||
    localStorage.getItem("jwt") ||
    ""
  );
}

function join(base, path) {
  if (!path) return base;
  if (/^https?:\/\//i.test(path)) return path;
  return `${String(base).replace(/\/+$/, "")}/${String(path).replace(/^\/+/, "")}`;
}

async function request(method, path, body, extra = {}) {
  const url = join(API_BASE, path);
  const headers = new Headers(extra.headers || {});
  const token = authToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (body != null && !headers.has("Content-Type") && !(body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body == null ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    ...extra,
  });

  // Try to parse JSON either way
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }

  if (!res.ok) {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const get  = (path, extra)        => request("GET", path, null, extra);
export const post = (path, body, extra)  => request("POST", path, body, extra);
export const put  = (path, body, extra)  => request("PUT", path, body, extra);
export const del  = (path, body, extra)  => request("DELETE", path, body, extra);

// Optional: tiny helper if you ever need the absolute URL
export const apiUrl = (path) => join(API_BASE, path);
