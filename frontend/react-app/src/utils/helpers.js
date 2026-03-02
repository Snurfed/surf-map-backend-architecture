import { DEFAULTS } from "./constants";

export function mergeDefaults(incoming = {}) {
  return {
    privacy: { ...DEFAULTS.privacy, ...(incoming.privacy || {}) },
    notifications: { ...DEFAULTS.notifications, ...(incoming.notifications || {}) },
    security: { ...DEFAULTS.security, ...(incoming.security || {}) },
    payments: { ...DEFAULTS.payments, ...(incoming.payments || {}) },
  };
}

export function authHeaders(token) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}
