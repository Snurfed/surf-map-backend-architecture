import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

// NOTE: utils live at src/utils now
import { DEFAULTS } from "../../utils/constants";
import { mergeDefaults as mergeDefaultsHelper } from "../../utils/helpers";
import {
  getSettings,
  patchSettings as patchSettingsApi,
  getBlocked,
  unblockUser as unblockUserApi,
  changeEmail as changeEmailApi,
  changePassword as changePasswordApi,
  logoutAll as logoutAllApi,
  billingPortal,
  requestExport as requestExportApi,
  deleteAccount as deleteAccountApi,
} from "../../utils/api";

const SettingsContext = createContext(null);
export const useSettings = () => useContext(SettingsContext);

export default function SettingsProvider({ children }) {
  const token = useMemo(() => localStorage.getItem("token") || "", []);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [settings, setSettings] = useState(DEFAULTS);
  const [blocked, setBlocked] = useState([]);

  // helpers
  const mergeDefaults = (incoming) => mergeDefaultsHelper(incoming);

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      try {
        const s = await getSettings(token);
        if (s) {
          const next = mergeDefaults(s);
          if (!mounted) return;
          setSettings(next);
          localStorage.setItem("ui_settings", JSON.stringify(next));
        } else {
          const cache = localStorage.getItem("ui_settings");
          const next = cache ? mergeDefaults(JSON.parse(cache)) : DEFAULTS;
          if (!mounted) return;
          setSettings(next);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [token]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const list = await getBlocked(token);
      if (mounted) {
        setBlocked(list || []);
        localStorage.setItem("ui_blocked", JSON.stringify(list || []));
      }
    })();
    return () => { mounted = false; };
  }, [token]);

  async function patchSettings(patch) {
    setSaving(true);
    setMsg("");
    const optimistic = mergeDefaults({ ...settings, ...patch });
    setSettings(optimistic);
    localStorage.setItem("ui_settings", JSON.stringify(optimistic));
    try {
      const ok = await patchSettingsApi(token, patch);
      setMsg(ok ? "Saved." : "Saved locally (server not available).");
    } catch {
      setMsg("Saved locally (server not available).");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(path, value) {
    // path like "privacy.isPrivate"
    const [root, key] = path.split(".");
    const patch = { [root]: { ...settings[root], [key]: value } };
    await patchSettings(patch);
  }

  async function unblock(userId) {
    const prev = blocked;
    const next = blocked.filter((u) => String(u.id) !== String(userId));
    setBlocked(next);
    localStorage.setItem("ui_blocked", JSON.stringify(next));
    const ok = await unblockUserApi(token, userId);
    if (!ok) {
      // rollback
      setBlocked(prev);
      localStorage.setItem("ui_blocked", JSON.stringify(prev));
      alert("Couldn’t unblock right now. Try again later.");
    }
  }

  async function changeEmail(newEmail) {
    setSaving(true);
    try {
      const ok = await changeEmailApi(token, newEmail);
      if (ok) alert("Email change requested. Check your inbox to verify.");
      else alert("Couldn’t update email.");
      return ok;
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(oldPassword, newPassword) {
    setSaving(true);
    try {
      const ok = await changePasswordApi(token, { oldPassword, newPassword });
      if (ok) alert("Password updated.");
      else alert("Couldn’t update password.");
      return ok;
    } finally {
      setSaving(false);
    }
  }

  async function logoutAll() {
    if (!window.confirm("Log out of all devices?")) return;
    const ok = await logoutAllApi(token);
    if (ok) {
      alert("Done. You’ll need to log in again.");
      localStorage.removeItem("token");
      window.location.assign("/"); // simple redirect
    } else {
      alert("Couldn’t complete right now.");
    }
  }

  async function openBillingPortal() {
    const url = await billingPortal(token);
    if (url) window.location.href = url;
    else alert("Billing portal unavailable.");
  }

  async function requestExport() {
    const ok = await requestExportApi(token);
    alert(ok ? "Export requested. We’ll email you a download link." : "Couldn’t request export.");
  }

  async function deleteAccount() {
    const text = window.prompt(
      "This will permanently delete your account and media.\nType DELETE to confirm."
    );
    if (text !== "DELETE") return;
    const ok = await deleteAccountApi(token);
    if (ok) {
      alert("Account deleted. Aloha 🤙");
      localStorage.removeItem("token");
      window.location.assign("/");
    } else {
      alert("Delete failed. Try again later.");
    }
  }

  const value = {
    loading,
    saving,
    msg,
    settings,
    blocked,
    setMsg,
    handleToggle,
    patchSettings,
    unblock,
    changeEmail,
    changePassword,
    logoutAll,
    openBillingPortal,
    requestExport,
    deleteAccount,
  };

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
