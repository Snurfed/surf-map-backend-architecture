import React, { useState } from "react";
import { useSettings } from "../components/settings/SettingsProvider";
import { sx } from "../utils/styles";

export default function AccountSecurityPanel() {
  const { settings, handleToggle, changeEmail, changePassword, logoutAll, saving } = useSettings();
  const [email, setEmail] = useState({ newEmail: "" });
  const [pw, setPw] = useState({ oldPassword: "", newPassword: "", confirm: "" });

  async function onEmailSubmit(e) {
    e.preventDefault();
    if (await changeEmail(email.newEmail)) {
      setEmail({ newEmail: "" });
    }
  }

  async function onPwSubmit(e) {
    e.preventDefault();
    if (!pw.newPassword || pw.newPassword !== pw.confirm) {
      return alert("Passwords don’t match.");
    }
    const ok = await changePassword(pw.oldPassword, pw.newPassword);
    if (ok) setPw({ oldPassword: "", newPassword: "", confirm: "" });
  }

  return (
    <section style={sx.card}>
      <h3 style={sx.h3}>Account & Security</h3>

      <form onSubmit={onEmailSubmit} style={sx.rowStack}>
        <label style={sx.label}>Change Email</label>
        <div style={sx.inlineRow}>
          <input
            style={sx.input}
            type="email"
            placeholder="new-email@example.com"
            value={email.newEmail}
            onChange={(e) => setEmail({ newEmail: e.target.value })}
            required
          />
          <button type="submit" style={sx.primaryBtn} disabled={saving}>Update</button>
        </div>
        <p style={sx.hint}>We’ll send a verification link to confirm.</p>
      </form>

      <form onSubmit={onPwSubmit} style={sx.rowStack}>
        <label style={sx.label}>Change Password</label>
        <input
          style={sx.input}
          type="password"
          placeholder="Current password"
          value={pw.oldPassword}
          onChange={(e) => setPw({ ...pw, oldPassword: e.target.value })}
          required
        />
        <input
          style={sx.input}
          type="password"
          placeholder="New password"
          value={pw.newPassword}
          onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
          required
        />
        <input
          style={sx.input}
          type="password"
          placeholder="Confirm new password"
          value={pw.confirm}
          onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
          required
        />
        <button type="submit" style={sx.primaryBtn} disabled={saving}>Update Password</button>
      </form>

      <div style={sx.switchRow}>
        <span>Two-factor authentication</span>
        <input
          aria-label="Two factor"
          type="checkbox"
          checked={!!settings.security.twoFactorEnabled}
          onChange={(e) => handleToggle("security.twoFactorEnabled", e.target.checked)}
        />
      </div>

      <button style={sx.ghostBtn} onClick={logoutAll}>Log out of all devices</button>
    </section>
  );
}
