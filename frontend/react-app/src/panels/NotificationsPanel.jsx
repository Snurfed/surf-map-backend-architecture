// src/pages/NotificationsPanel.jsx
import React, { useEffect, useMemo, useState } from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

const API_BASE = process.env.REACT_APP_API_BASE || "http://localhost:3001";

export default function NotificationsPanel({ authToken: authTokenProp }) {
  const { settings, handleToggle } = useSettings();

  // ---- Auth token (prop > localStorage) ------------------------------------
  const authToken = useMemo(
    () => authTokenProp || localStorage.getItem("token") || "",
    [authTokenProp]
  );
  const authHdr = useMemo(
    () => (authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    [authToken]
  );

  // ---- Alerts settings state ----------------------------------------------
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const [pushEnabled, setPushEnabled] = useState(true);
  const [pushMessages, setPushMessages] = useState(true);
  const [pushWaves, setPushWaves] = useState(true);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState("22:00");
  const [quietEnd, setQuietEnd] = useState("07:00");

  // ---- Device registration token (optional/manual fallback) ----------------
  const [deviceToken, setDeviceToken] = useState(
    localStorage.getItem("pushToken") || ""
  );
  const [deviceStatus, setDeviceStatus] = useState("");

  // ---- Wave subscriptions ---------------------------------------------------
  const [subs, setSubs] = useState([]);
  const [subSaving, setSubSaving] = useState(false);
  const [newSub, setNewSub] = useState({ spot_id: "", min_height: "0", max_height: "100" });

  // --------------------------------------------------------------------------
  async function loadAlertsSettings() {
    setErr("");
    setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/api/alerts/settings`, { headers: { ...authHdr } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const s = await r.json();
      setPushEnabled(!!s.push_enabled);
      setPushMessages(!!s.messages);
      setPushWaves(!!s.wave_alerts);
      setQuietEnabled(!!s.quiet_hours_enabled);
      setQuietStart((s.quiet_start || "22:00").slice(0, 5));
      setQuietEnd((s.quiet_end || "07:00").slice(0, 5));
    } catch (e) {
      setErr(e.message || "Failed to load alert settings");
    } finally {
      setLoading(false);
    }
  }

  async function saveAlertsSettings() {
    setSaving(true);
    setErr("");
    try {
      const r = await fetch(`${API_BASE}/api/alerts/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHdr },
        body: JSON.stringify({
          push_enabled: !!pushEnabled,
          messages: !!pushMessages,
          wave_alerts: !!pushWaves,
          quiet_hours_enabled: !!quietEnabled,
          quiet_start: quietStart || "22:00",
          quiet_end: quietEnd || "07:00",
        }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await r.json();
    } catch (e) {
      setErr(e.message || "Failed to save alert settings");
    } finally {
      setSaving(false);
    }
  }

  async function loadWaveSubs() {
    try {
      const r = await fetch(`${API_BASE}/api/alerts/wave/subscriptions`, { headers: { ...authHdr } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setSubs(await r.json());
    } catch (e) {
      // non-fatal
    }
  }

  async function upsertSub({ spot_id, min_height, max_height, enabled = true }) {
    setSubSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/alerts/wave/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHdr },
        body: JSON.stringify({
          spot_id: Number(spot_id),
          min_height: parseFloat(min_height ?? 0),
          max_height: parseFloat(max_height ?? 100),
          enabled: !!enabled,
        }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await r.json();
      await loadWaveSubs();
    } catch (e) {
      alert(e.message || "Failed to save subscription");
    } finally {
      setSubSaving(false);
    }
  }

  async function deleteSub(spot_id) {
    setSubSaving(true);
    try {
      const r = await fetch(`${API_BASE}/api/alerts/wave/subscribe/${spot_id}`, {
        method: "DELETE",
        headers: { ...authHdr },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await loadWaveSubs();
    } catch (e) {
      alert(e.message || "Failed to delete subscription");
    } finally {
      setSubSaving(false);
    }
  }

  async function registerThisDevice() {
    setDeviceStatus("");
    try {
      // Best effort: use an existing token your app may have produced earlier.
      // If you use Firebase/FCM or web-push, store token in localStorage as 'pushToken'.
      let token = deviceToken || localStorage.getItem("pushToken") || "";

      // Optional: try Notification permission prompt (web)
      if (!token && "Notification" in window) {
        try { await Notification.requestPermission(); } catch {}
      }

      if (!token) {
        setDeviceStatus("No device token found. Paste one and try again.");
        return;
      }

      const platform =
        /iphone|ipad|ipod/i.test(navigator.userAgent) ? "ios" :
        /android/i.test(navigator.userAgent) ? "android" : "web";

      const r = await fetch(`${API_BASE}/api/alerts/register-device`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHdr },
        body: JSON.stringify({ platform, token }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      localStorage.setItem("pushToken", token);
      setDeviceStatus("✅ Registered for push on this device");
    } catch (e) {
      setDeviceStatus(`❌ ${e.message || "Failed to register device"}`);
    }
  }

  async function sendTestPing() {
    try {
      const r = await fetch(`${API_BASE}/api/alerts/debug/ping`, {
        method: "POST",
        headers: { ...authHdr },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setDeviceStatus("🎉 Test alert created — check your Alerts & push!");
    } catch (e) {
      setDeviceStatus(`❌ ${e.message || "Ping failed"}`);
    }
  }

  useEffect(() => {
    if (!authToken) return;
    loadAlertsSettings();
    loadWaveSubs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  if (!authToken) {
    return (
      <section style={sx.card}>
        <h3 style={sx.h3}>Notifications</h3>
        <div style={{ color: "#b91c1c", fontSize: 14 }}>
          You’re not logged in. Please log in to manage notification settings.
        </div>
      </section>
    );
  }

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Notifications</h3>

      {loading ? (
        <div style={{ padding: 8 }}>Loading…</div>
      ) : (
        <>
          {err && (
            <div
              style={{
                marginBottom: 12,
                padding: 10,
                borderRadius: 8,
                background: "#fff7ed",
                border: "1px solid #fed7aa",
                color: "#9a3412",
                fontSize: 13,
              }}
            >
              {err}
            </div>
          )}

          {/* ---- Existing email & mention toggles (kept) ------------------- */}
          <div style={sx.switchRow}>
            <span>Email: new messages</span>
            <input
              type="checkbox"
              checked={!!settings.notifications.emailMessages}
              onChange={(e) =>
                handleToggle("notifications.emailMessages", e.target.checked)
              }
            />
          </div>
          <div style={sx.switchRow}>
            <span>Email: new followers</span>
            <input
              type="checkbox"
              checked={!!settings.notifications.emailFollows}
              onChange={(e) =>
                handleToggle("notifications.emailFollows", e.target.checked)
              }
            />
          </div>
          <div style={sx.hr} />

          {/* ---- Push master + categories ---------------------------------- */}
          <div style={sx.switchRow}>
            <span>Push: enabled</span>
            <input
              type="checkbox"
              checked={!!pushEnabled}
              onChange={(e) => setPushEnabled(e.target.checked)}
            />
          </div>
          <div style={sx.switchRow}>
            <span>Push: messages</span>
            <input
              type="checkbox"
              checked={!!pushMessages}
              onChange={(e) => setPushMessages(e.target.checked)}
              disabled={!pushEnabled}
            />
          </div>
          <div style={sx.switchRow}>
            <span>Push: wave alerts</span>
            <input
              type="checkbox"
              checked={!!pushWaves}
              onChange={(e) => setPushWaves(e.target.checked)}
              disabled={!pushEnabled}
            />
          </div>

          {/* ---- Quiet hours ------------------------------------------------ */}
          <div style={{ ...sx.switchRow, marginTop: 10 }}>
            <span>Quiet hours</span>
            <input
              type="checkbox"
              checked={!!quietEnabled}
              onChange={(e) => setQuietEnabled(e.target.checked)}
            />
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
            <label style={{ fontSize: 13, color: "#475569" }}>
              Start{" "}
              <input
                type="time"
                value={quietStart}
                onChange={(e) => setQuietStart(e.target.value)}
                disabled={!quietEnabled}
              />
            </label>
            <label style={{ fontSize: 13, color: "#475569" }}>
              End{" "}
              <input
                type="time"
                value={quietEnd}
                onChange={(e) => setQuietEnd(e.target.value)}
                disabled={!quietEnabled}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <button
              onClick={saveAlertsSettings}
              disabled={saving}
              style={buttonPrimary(saving)}
            >
              {saving ? "Saving…" : "Save notification settings"}
            </button>
            <button onClick={sendTestPing} style={buttonGhost()}>
              Send test alert
            </button>
          </div>

          <div style={sx.hr} />

          {/* ---- Device registration (push) -------------------------------- */}
          <h4 style={{ ...sx.h4, marginTop: 6 }}>Register this device for push</h4>
          <div style={{ fontSize: 13, color: "#475569", marginBottom: 6 }}>
            If your app generates a push token, it should be in localStorage as <code>pushToken</code>.
            Paste one below if needed.
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <input
              value={deviceToken}
              onChange={(e) => setDeviceToken(e.target.value)}
              placeholder="Device push token (FCM/APNs/WebPush)"
              style={{ flex: 1, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8 }}
            />
            <button onClick={registerThisDevice} style={buttonSecondary()}>
              Register device
            </button>
          </div>
          {deviceStatus && (
            <div style={{ fontSize: 12, color: deviceStatus.startsWith("✅") || deviceStatus.startsWith("🎉") ? "#166534" : "#991b1b" }}>
              {deviceStatus}
            </div>
          )}

          <div style={sx.hr} />

          {/* ---- Wave subscriptions manager -------------------------------- */}
          <h4 style={{ ...sx.h4, marginTop: 6 }}>Wave alert subscriptions</h4>
          {subs.length === 0 ? (
            <div style={{ fontSize: 13, color: "#64748b", marginBottom: 8 }}>
              No subscriptions yet. Add one below (you can add by internal spot ID).
            </div>
          ) : (
            <ul style={{ listStyle: "none", padding: 0, margin: "0 0 12px 0" }}>
              {subs.map((s) => (
                <li
                  key={s.spot_id}
                  style={{
                    border: "1px solid #e2e8f0",
                    borderRadius: 10,
                    padding: 10,
                    marginBottom: 8,
                    background: s.enabled ? "#fff" : "#f8fafc",
                  }}
                >
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <strong>Spot ID: {s.spot_id}</strong>
                    <label style={chip()}>
                      Min
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        defaultValue={s.min_height}
                        onBlur={(e) =>
                          upsertSub({
                            ...s,
                            min_height: e.target.value || "0",
                          })
                        }
                        style={numInput()}
                      />
                      ft
                    </label>
                    <label style={chip()}>
                      Max
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        defaultValue={s.max_height}
                        onBlur={(e) =>
                          upsertSub({
                            ...s,
                            max_height: e.target.value || "100",
                          })
                        }
                        style={numInput()}
                      />
                      ft
                    </label>
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                      Enabled
                      <input
                        type="checkbox"
                        defaultChecked={!!s.enabled}
                        onChange={(e) => upsertSub({ ...s, enabled: e.target.checked })}
                      />
                    </label>
                    <div style={{ flex: 1 }} />
                    <button onClick={() => deleteSub(s.spot_id)} style={buttonDanger()}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div
            style={{
              border: "1px dashed #cbd5e1",
              borderRadius: 10,
              padding: 10,
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
              marginBottom: 6,
            }}
          >
            <input
              type="number"
              placeholder="Spot ID"
              value={newSub.spot_id}
              onChange={(e) => setNewSub({ ...newSub, spot_id: e.target.value })}
              style={{ ...textInput(), maxWidth: 120 }}
            />
            <label style={chip()}>
              Min
              <input
                type="number"
                min="0"
                step="0.1"
                value={newSub.min_height}
                onChange={(e) => setNewSub({ ...newSub, min_height: e.target.value })}
                style={numInput()}
              />
              ft
            </label>
            <label style={chip()}>
              Max
              <input
                type="number"
                min="0"
                step="0.1"
                value={newSub.max_height}
                onChange={(e) => setNewSub({ ...newSub, max_height: e.target.value })}
                style={numInput()}
              />
              ft
            </label>
            <button
              disabled={subSaving || !newSub.spot_id}
              onClick={async () => {
                await upsertSub({
                  spot_id: newSub.spot_id,
                  min_height: newSub.min_height,
                  max_height: newSub.max_height,
                  enabled: true,
                });
                setNewSub({ spot_id: "", min_height: "0", max_height: "100" });
              }}
              style={buttonSecondary(subSaving)}
            >
              {subSaving ? "Adding…" : "Add subscription"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/* ------------------------------ tiny styles ------------------------------- */
const buttonPrimary = (disabled) => ({
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid #111827",
  background: disabled ? "#6b7280" : "#111827",
  color: "#fff",
  cursor: disabled ? "default" : "pointer",
});
const buttonSecondary = (disabled) => ({
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  background: disabled ? "#e5e7eb" : "#fff",
  cursor: disabled ? "default" : "pointer",
});
const buttonGhost = () => ({
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid #e5e7eb",
  background: "#fff",
  cursor: "pointer",
});
const buttonDanger = () => ({
  padding: "6px 10px",
  borderRadius: 8,
  border: "1px solid #fecaca",
  background: "#fef2f2",
  color: "#991b1b",
  cursor: "pointer",
});
const chip = () => ({
  display: "inline-flex",
  gap: 6,
  alignItems: "center",
  padding: "4px 8px",
  background: "#f1f5f9",
  borderRadius: 999,
  fontSize: 13,
});
const numInput = () => ({
  width: 70,
  padding: "4px 6px",
  border: "1px solid #e2e8f0",
  borderRadius: 6,
  marginLeft: 6,
});
const textInput = () => ({
  padding: "8px 10px",
  border: "1px solid #e2e8f0",
  borderRadius: 8,
});

/* Add to your sx util if missing
sx.h4 = { margin: 0, fontSize: 16, fontWeight: 600 };
sx.hr = { height: 1, background: "#e2e8f0", margin: "12px 0" };
sx.switchRow = { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0" };
*/
