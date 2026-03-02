// src/lib/socket.js

/**
 * IMPORTANT:
 * App.jsx owns the single Socket.IO connection and exposes it as `window.socket`.
 * This module must NOT create its own socket (that causes connect/disconnect churn).
 *
 * Use: `getSocket()` anywhere you need the shared socket instance.
 */
export function getSocket() {
  if (typeof window === "undefined") return null;
  return window.socket || null;
}
