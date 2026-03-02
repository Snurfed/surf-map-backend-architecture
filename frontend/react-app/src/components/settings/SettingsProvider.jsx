// src/components/settings/SettingsProvider.jsx
import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { DEFAULTS } from "../../utils/constants";
import {
  getSettings,
  patchSettings as patchSettingsApi,
  getBlocked,
  unblockUser as unblockUserApi,
  changeEmail as changeEmailApi,
  changePassword as changePasswordApi,
  logoutAll as logoutAllApi,
  deleteAccount as deleteAccountApi,
} from "../../utils/api";

const SettingsContext = createContext(null);
export const useSettings = () => useContext(SettingsContext);

/* ───────────────── helpers that PRESERVE false/0 ───────────────── */

function deepClone(x) {
  if (x == null || typeof x !== "object") return x;
  if (Array.isArray(x)) return x.map(deepClone);
  const out = {};
  for (const k of Object.keys(x)) out[k] = deepClone(x[k]);
  return out;
}

function deepMergeDefined(a, b) {
  const base = deepClone(a);
  if (!b || typeof b !== "object") return base;
  for (const k of Object.keys(b)) {
    const v = b[k];
    if (v === undefined) continue;
    if (
      v && typeof v === "object" && !Array.isArray(v) &&
      typeof base[k] === "object" && base[k] !== null && !Array.isArray(base[k])
    ) {
      base[k] = deepMergeDefined(base[k], v);
    } else {
      base[k] = v; // keep false/0/""
    }
  }
  return base;
}

function getByPath(obj, path) {
  if (!obj) return undefined;
  return path.split(".").reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
}

function deepSetByPath(obj, path, value) {
  const out = deepClone(obj);
  const segs = path.split(".");
  let cur = out;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (!cur[s] || typeof cur[s] !== "object") cur[s] = {};
    cur = cur[s];
  }
  cur[segs[segs.length - 1]] = value;
  return out;
}

/** Ensure we always have the simple notifications shape */
function withSimpleNotifications(obj) {
  const base = obj || {};
  const notifications = base.notifications || {};
  return {
    ...base,
    notifications: { enabled: notifications.enabled ?? false },
  };
}

/* ────────────── broadcast helpers ───────────── */

function broadcastUiSettings(next) {
  const key = "ui_settings";
  const value = JSON.stringify(next);
  localStorage.setItem(key, value);

  try {
    const evt = new StorageEvent("storage", {
      key,
      newValue: value,
      oldValue: null,
      storageArea: localStorage,
    });
    window.dispatchEvent(evt);
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent("ui:settings-changed", { detail: next }));
  } catch {}
}

/* ────────────── JWT -> me decoding ────────────── */
function decodeJwtUserId(token) {
  try {
    if (!token) return null;
    const [, payload] = token.split(".");
    if (!payload) return null;
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(b64));
    const id = json?.userId ?? json?.id ?? null;
    return id ? { id } : null;
  } catch {
    return null;
  }
}

/* ────────────── client-only "location" helpers ────────────── */

function normalizeLocation(loc) {
  const L = loc && typeof loc === "object" ? loc : {};
  const enabled = (L.enabled !== undefined ? L.enabled : L.share) ?? false; // legacy support
  return { enabled: !!enabled };
}


function applyCachedLocation(base) {
  // Prefer what the caller just computed in memory,
  // only fall back to what's in localStorage if missing.
  const next = { ...base };

  const hasBaseLoc =
    next.location && typeof next.location === "object";

  // Normalize the in-memory value if present
  if (hasBaseLoc) {
    next.location = normalizeLocation(next.location);
    return next;
  }

  // Otherwise, try localStorage
  try {
    const cache = JSON.parse(localStorage.getItem("ui_settings") || "{}");
    if (cache && cache.location) {
      next.location = normalizeLocation(cache.location);
      return next;
    }
  } catch {
    // ignore cache read errors
  }

 // Default when nothing is set (app default = ON)
  next.location = { enabled: true };
  return next;
}


function stripClientOnlyKeys(patch) {
  if (!patch || typeof patch !== "object") return {};
  const copy = deepClone(patch);
  delete copy.location; // never send to server
  return copy;
}

/* ───────────────── provider ───────────────── */

export default function SettingsProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("token") || "");
  useEffect(() => {
    const onStorage = (e) => e.key === "token" && setToken(e.newValue || "");
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const [me, setMe] = useState(() => decodeJwtUserId(token));
  useEffect(() => {
    setMe(decodeJwtUserId(token));
  }, [token]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  // Initialize from defaults + cached location
  const [settings, setSettings] = useState(
    applyCachedLocation(withSimpleNotifications(DEFAULTS))
  );
  const [blocked, setBlocked] = useState([]);

  // Load settings (server → UI) and overlay client-only location
  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      try {
        const server = await getSettings(token);
        const merged = applyCachedLocation(
          withSimpleNotifications(deepMergeDefined(DEFAULTS, server || {}))
        );
        if (!mounted) return;
        setSettings(merged);
        broadcastUiSettings(merged);
      } catch {
        const cache = localStorage.getItem("ui_settings");
        const next = cache
          ? applyCachedLocation(
              withSimpleNotifications(
                deepMergeDefined(DEFAULTS, JSON.parse(cache) || {})
              )
            )
          : applyCachedLocation(withSimpleNotifications(DEFAULTS));
        if (mounted) {
          setSettings(next);
          broadcastUiSettings(next);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [token]);

  // Load blocked list
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const list = await getBlocked(token);
        if (mounted) {
          setBlocked(list || []);
          localStorage.setItem("ui_blocked", JSON.stringify(list || []));
        }
      } catch {
        const cache = localStorage.getItem("ui_blocked");
        if (mounted && cache) setBlocked(JSON.parse(cache));
      }
    })();
    return () => {
      mounted = false;
    };
  }, [token]);

  async function refreshBlocked() {
    try {
      const list = await getBlocked(token);
      setBlocked(list || []);
      localStorage.setItem("ui_blocked", JSON.stringify(list || []));
      return true;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    const onBumped = () => {
      refreshBlocked();
    };
    window.addEventListener("ui:blocked-updated", onBumped);
    return () => window.removeEventListener("ui:blocked-updated", onBumped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  /** Patch with optimistic update; strips client-only keys for server call. */
  async function patchSettings(patch) {
    setSaving(true);
    setMsg("");

    const optimistic = applyCachedLocation(
      withSimpleNotifications(deepMergeDefined(settings, patch))
    );
    setSettings(optimistic);
    broadcastUiSettings(optimistic);

    const serverPatch = stripClientOnlyKeys(patch);
    const hasServerKeys = Object.keys(serverPatch).length > 0;

    try {
      if (hasServerKeys) await patchSettingsApi(token, serverPatch);
      setMsg(hasServerKeys ? "Saved." : "Saved locally.");
    } catch {
      setMsg("Saved locally.");
    } finally {
      setSaving(false);
    }
  }

    /** Robust toggle:
   *  - accepts "location.share" or "location.enabled"
   *  - if value is undefined, it inverts the current value correctly
   *  - skips server for client-only location
   */
    async function handleToggle(path, value) {
      console.log("[handleToggle fired]", { path, value });
  
      let usePath = path;
      let [root, key] = path.split(".");
      if (root === "location" && key === "share") {
        usePath = "location.enabled"; // legacy mapping
        root = "location";
        key = "enabled";
      }
  
      // 1️⃣ read current value directly from settings
      const cur = getByPath(settings, usePath);
      let nextValue = value;
      if (nextValue === undefined) {
        nextValue = !Boolean(cur);
      }
      console.log("[toggle]", { cur, nextValue });
  
      // 2️⃣ update in-memory settings immediately
      const next = deepSetByPath(settings, usePath, nextValue);
      const applied = applyCachedLocation(next);
  
      // 3️⃣ update React state and localStorage
      setSettings(applied);
      localStorage.setItem("ui_settings", JSON.stringify(applied));
      broadcastUiSettings(applied);
      console.log("[after setSettings]", applied.location);

      // If user disabled location, proactively clear any in-memory position
     if (root === "location" && key === "enabled" && nextValue === false) {
          try { window.currentUserLocation = null; } catch {}
        }
  
      // 4️⃣ persist only server-managed settings
      if (root === "location") {
        setMsg("Saved locally.");
        return;
      }
  
      await patchSettings({
        [root]: { ...(settings[root] || {}), [key]: nextValue },
      });
    }
  
  async function unblock(userId) {
    const prev = blocked;
    const next = blocked.filter((u) => String(u.id) !== String(userId));
    setBlocked(next);
    localStorage.setItem("ui_blocked", JSON.stringify(next));
    const ok = await unblockUserApi(token, userId);
    if (!ok) {
      setBlocked(prev);
      localStorage.setItem("ui_blocked", JSON.stringify(prev));
      alert("Couldn’t unblock right now. Try again later.");
    }
  }

  // ───────────────── account actions ─────────────────

  function setNewToken(nextToken) {
    if (typeof nextToken === "string" && nextToken.length > 0) {
      localStorage.setItem("token", nextToken);
      setToken(nextToken);
    }
  }

  const forceReauth = (qs = "reAuth=1") => {
    try {
      localStorage.removeItem("token");
    } catch {}
    window.location.assign(`/login?${qs}`);
  };

  async function changeEmail(newEmail) {
    setSaving(true);
    try {
      const ok = await changeEmailApi(token, newEmail);
      alert(ok ? "Email change requested. Check your inbox to verify." : "Couldn’t update email.");
      return ok;
    } catch (e) {
      const msg = String(e?.message || e);
      if (msg.includes("INVALID_TOKEN") || msg.includes("401")) {
        forceReauth("reAuth=1&reason=token");
        return false;
      }
      alert(msg || "Failed to change email");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(oldPassword, newPassword) {
    setSaving(true);
    try {
      const res = await changePasswordApi(token, { oldPassword, newPassword });
      if (res && typeof res === "object" && res.token) {
        setNewToken(res.token);
        alert("Password updated.");
        return true;
      }
      alert("Password updated. Please sign in again.");
      forceReauth("pwChanged=1");
      return true;
    } catch (e) {
      const msg = String(e?.message || e);
      alert(msg || "Couldn’t update password.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  function logout() {
    try {
      localStorage.removeItem("token");
    } catch {}
    window.location.assign("/");
  }

  async function logoutAll() {
    if (!window.confirm("Log out of all devices?")) return;
    const ok = await logoutAllApi(token);
    if (ok) {
      alert("Done. You’ll need to log in again.");
      try { localStorage.removeItem("token"); } catch {}
      window.location.assign("/");
    } else {
      alert("Couldn’t complete right now.");
    }
  }

  async function deleteAccount() {
    const text = window.prompt(
      "This will permanently delete your account and media.\nType DELETE to confirm."
    );
    if (text !== "DELETE") return;
    const ok = await deleteAccountApi(token);
    if (ok) {
      alert("Account deleted. Aloha 🤙");
      try { localStorage.removeItem("token"); } catch {}
      window.location.assign("/");
    } else {
      alert("Delete failed. Try again later.");
    }
  }

  const value = useMemo(
    () => ({
      // state
      loading,
      saving,
      msg,
      settings,
      blocked,
      me,
      // helpers / actions
      setMsg,
      handleToggle,
      patchSettings,
      refreshBlocked,
      unblock,
      changeEmail,
      changePassword,
      logout,
      logoutAll,
      deleteAccount,
    }),
    [loading, saving, msg, settings, blocked, me]
  );

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  );
}
