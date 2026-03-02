// Canonical token utilities. Use these everywhere.
const KEYS = ["authToken", "token", "jwt"];

export function getToken() {
  for (const k of KEYS) {
    const v = localStorage.getItem(k);
    if (v) return v;
  }
  return null;
}

export function setToken(t) {
  if (!t) return;
  for (const k of KEYS) localStorage.setItem(k, t);
}

export function clearToken() {
  for (const k of KEYS) localStorage.removeItem(k);
}
