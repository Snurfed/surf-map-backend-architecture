// src/components/settings/SettingsPage.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";

// utils & provider
import { sx } from "../../utils/styles";
import SettingsProvider, { useSettings } from "./SettingsProvider";

// Panels (kept for future inline actions if you want them)
import AccountSecurityPanel from "../../panels/AccountSecurityPanel";
import PrivacyPanel from "../../panels/PrivacyPanel";
import BlockedUsersPanel from "../../panels/BlockedUsersPanel";

/* ───────────────── feature flag ───────────────── */
const ENABLE_SUBSCRIPTIONS =
  String(process.env.REACT_APP_ENABLE_SUBSCRIPTIONS || "").toLowerCase() === "true";

/* ───────────────── helpers ───────────────── */
const card = (extra = {}) => ({ ...sx.card, padding: 16, ...extra });
const row = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};
const btn = (variant = "neutral") => {
  const base = {
    border: "1px solid #e5e7eb",
    borderRadius: 12,
    padding: "10px 14px",
    fontWeight: 600,
    cursor: "pointer",
    background: "#fff",
    color: "#111827",
  };
  if (variant === "primary")
    return { ...base, background: "#00bcd4", color: "#fff", borderColor: "#00bcd4" };
  if (variant === "danger")
    return { ...base, background: "#fff5f5", color: "#b91c1c", borderColor: "#fecaca" };
  return base;
};

const RAW_API_BASE = (
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  "http://localhost:3001"
).replace(/\/+$/, "");
const API_BASE = RAW_API_BASE;

const WEBSITE_BASE_URL = (process.env.REACT_APP_WEBSITE_BASE_URL || "https://snurfed.com")
  .toString()
  .replace(/\/+$/, "");

const PRIVACY_POLICY_URL = (
  process.env.REACT_APP_PRIVACY_POLICY_URL || `${WEBSITE_BASE_URL}/privacy`
).trim();
const TERMS_URL = (process.env.REACT_APP_TERMS_URL || `${WEBSITE_BASE_URL}/terms`).trim();

// Optional external URLs (you can keep these blank if you prefer fully in-app pages)
const PRIVACY_CHOICES_URL = (process.env.REACT_APP_PRIVACY_CHOICES_URL || "").trim();
const SUPPORT_URL = (process.env.REACT_APP_SUPPORT_URL || `${WEBSITE_BASE_URL}/support`).trim();

// Contact (used by the in-app Support / Privacy Choices pages)
const SUPPORT_EMAIL = (process.env.REACT_APP_SUPPORT_EMAIL || "jason@snurfed.com").trim();
const PRIVACY_CONTACT_EMAIL = (process.env.REACT_APP_PRIVACY_CONTACT_EMAIL || "jason@snurfed.com").trim();
const BUG_REPORT_URL = (process.env.REACT_APP_BUG_REPORT_URL || "").trim();

/**
 * Open an external URL.
 * - Normalizes relative URLs so they don't accidentally fall back to your SPA (and end up on the map).
 * - On native (Capacitor), uses @capacitor/browser for http(s) links.
 * - For mailto:/tel:, uses window.location (web) or the system handler (native).
 */
function normalizeExternalUrl(url) {
  if (!url) return "";
  const raw = String(url).trim();
  if (!raw) return "";

  // allow mailto / tel
  if (/^(mailto:|tel:)/i.test(raw)) return raw;

  // already absolute
  if (/^https?:\/\//i.test(raw)) return raw;

  // scheme-relative
  if (/^\/\//.test(raw)) return `https:${raw}`;

  // path-relative -> prefix website base
  if (raw.startsWith("/")) return `${WEBSITE_BASE_URL}${raw}`;

  // looks like a domain (e.g., snurfed.com/privacy)
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|\?|#|$)/i.test(raw)) return `https://${raw}`;

  // fallback: treat as path fragment
  return `${WEBSITE_BASE_URL}/${raw.replace(/^\/+/, "")}`;
}

async function openExternal(url) {
  const safeUrl = normalizeExternalUrl(url);
  if (!safeUrl) return;

  // mailto/tel should go to system handlers
  if (/^(mailto:|tel:)/i.test(safeUrl)) {
    try {
      window.location.href = safeUrl;
    } catch {}
    return;
  }

  try {
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor?.isNativePlatform?.()) {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url: safeUrl });
      return;
    }
  } catch {
    // fall through
  }

  try {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
  } catch {
    window.location.href = safeUrl;
  }
}

function BottomSpacer() {
  return (
    <div
      aria-hidden
      style={{
        height: "calc((var(--app-bottom-nav, 88px)) + env(safe-area-inset-bottom, 0px) + 24px)",
      }}
    />
  );
}

function Header({ title, onBack, showBack = true }) {
  const navigate = useNavigate();
  return (
    <div
      style={{
        position: "sticky",
        top: 0,
        zIndex: 30,
        background: "#fff",
        borderBottom: "1px solid #f1f5f9",
        padding: "8px 14px",
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 8px)",
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      {showBack && (
        <button
          onClick={onBack || (() => navigate(-1))}
          aria-label="Back"
          style={{
            height: 36,
            width: 36,
            borderRadius: 10,
            border: "1px solid #e5e7eb",
            background: "#fff",
            fontSize: 20,
            lineHeight: "34px",
          }}
        >
          ‹
        </button>
      )}
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h2>
      <div style={{ flex: 1 }} />
    </div>
  );
}

/* ───────────── Tab utils (query-string based subpages) ───────────── */
function useTab() {
  const location = useLocation();
  const navigate = useNavigate();
  const qs = useMemo(() => new URLSearchParams(location.search), [location.search]);
  let tab = qs.get("tab") || ""; // empty = hub

  // If subs are disabled and someone tries to open them directly, normalize to hub.
  if (!ENABLE_SUBSCRIPTIONS && tab === "subscriptions") {
    tab = "";
    const next = new URLSearchParams(location.search);
    next.delete("tab");
    navigate({ search: `?${next.toString()}` }, { replace: true });
  }

  function push(nextTab = "") {
    const next = new URLSearchParams(location.search);
    if (nextTab) next.set("tab", nextTab);
    else next.delete("tab");
    navigate({ search: `?${next.toString()}` }, { replace: false });
  }
  return { tab, push };
}

/* ───────────── Subpages ───────────── */

// Privacy & Security
function PrivacySecurityPage() {
  const { settings, handleToggle, changeEmail, changePassword, saving } = useSettings();
  const privacy = settings.privacy || {};
  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Privacy & Security" />
      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 10px" }}>Privacy</h3>
        <label style={row}>
          <span>Private account</span>
          <input
            type="checkbox"
            checked={!!privacy.isPrivate}
            onChange={(e) => handleToggle("privacy.isPrivate", e.target.checked)}
            disabled={saving}
          />
        </label>
        <label style={{ ...row, marginTop: 10 }}>
          <span>Show activity status</span>
          <input
            type="checkbox"
            checked={!!privacy.showActivity}
            onChange={(e) => handleToggle("privacy.showActivity", e.target.checked)}
            disabled={saving}
          />
        </label>
      </div>

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 10px" }}>Security</h3>
        <div style={{ fontSize: 14, color: "#6b7280", marginBottom: 10 }}>
          Manage email and password.
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            style={btn("neutral")}
            onClick={() => {
              const email = window.prompt("Enter new email:");
              if (email) changeEmail(email);
            }}
          >
            Change email
          </button>
          <button
            style={btn("neutral")}
            onClick={() => {
              const current = window.prompt("Current password:");
              if (!current) return;
              const next = window.prompt("New password:");
              if (next) changePassword(current, next);
            }}
          >
            Change password
          </button>
        </div>
      </div>

      <BottomSpacer />
    </div>
  );
}

// Interactions: likes & comments only
function InteractionsPage() {
  const { settings, handleToggle, saving } = useSettings();
  const interactions = settings.interactions || {};
  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Interactions" />
      <div style={{ ...card(), marginTop: 12 }}>
        <label style={row}>
          <span>Allow likes</span>
          <input
            type="checkbox"
            checked={!!interactions.allowLikes}
            onChange={(e) => handleToggle("interactions.allowLikes", e.target.checked)}
            disabled={saving}
          />
        </label>
        <label style={{ ...row, marginTop: 10 }}>
          <span>Allow comments</span>
          <input
            type="checkbox"
            checked={!!interactions.allowComments}
            onChange={(e) => handleToggle("interactions.allowComments", e.target.checked)}
            disabled={saving}
          />
        </label>
      </div>
      <BottomSpacer />
    </div>
  );
}

// Notifications
function NotificationsPage() {
  const { settings, handleToggle, saving } = useSettings();
  const notif = settings.notifications || {};

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Notifications" />
      <div style={{ ...card(), marginTop: 12 }}>
        <label style={row}>
          <span>Allow push notifications</span>
          <input
            type="checkbox"
            checked={!!notif.enabled}
            onChange={(e) => handleToggle("notifications.enabled", e.target.checked)}
            disabled={saving}
          />
        </label>
        <div style={{ marginTop: 8, fontSize: 13, color: "#6b7280" }}>
          When off, in-app toasts are muted and the bell badge is hidden. You can still open the bell
          to review alerts anytime.
        </div>
      </div>
      <BottomSpacer />
    </div>
  );
}

// Blocked + Search-to-block
function BlockedPage() {
  const { blocked, unblock, me, refreshBlocked } = useSettings();
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [blocking, setBlocking] = useState(0);
  const [highlight, setHighlight] = useState(-1);
  const inputRef = useRef(null);
  const popRef = useRef(null);
  const debounceRef = useRef(null);

  const token = typeof window !== "undefined" ? localStorage.getItem("token") || "" : "";

  // outside click closes
  useEffect(() => {
    function onClick(e) {
      if (!popRef.current && !inputRef.current) return;
      const inInput = inputRef.current?.contains(e.target);
      const inPop = popRef.current?.contains(e.target);
      if (!inInput && !inPop) setOpen(false);
    }
    window.addEventListener("click", onClick);
    return () => window.removeEventListener("click", onClick);
  }, []);

  // debounced live search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) {
      setResults([]);
      setOpen(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`${API_BASE}/api/users/search?q=${encodeURIComponent(q.trim())}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setResults(Array.isArray(data) ? data.slice(0, 20) : []);
          setOpen(true);
          setHighlight(-1);
        } else {
          setResults([]);
          setOpen(false);
        }
      } catch {
        setResults([]);
        setOpen(false);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(debounceRef.current);
  }, [q, token]);

  async function blockUser(userId) {
    if (!userId) return;
    if (String(userId) === String(me?.id || "")) {
      alert("You can’t block yourself.");
      return;
    }
    try {
      setBlocking(userId);
      const res = await fetch(`${API_BASE}/api/users/${userId}/block`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setResults((r) => r.filter((u) => String(u.id) !== String(userId)));
        await refreshBlocked?.();
        setOpen(false);
        alert("User blocked.");
      } else {
        const t = await res.text().catch(() => "");
        alert(`Couldn’t block user. ${t}`);
      }
    } catch {
      alert("Couldn’t block user right now.");
    } finally {
      setBlocking(0);
    }
  }

  const blockedIdSet = new Set((blocked || []).map((u) => String(u.id)));
  const myIdStr = String(me?.id || "");

  function onKeyDown(e) {
    if (!open || !results.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => (h + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (h - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = results[highlight] || results[0];
      if (!target) return;
      const disable = String(target.id) === myIdStr || blockedIdSet.has(String(target.id));
      if (!disable) blockUser(target.id);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Blocked users" />
      <div style={{ ...card(), marginTop: 12, position: "relative" }}>
        <div style={{ fontSize: 14, color: "#6b7280", marginBottom: 10 }}>
          Search and block users. Your blocked list appears below.
        </div>

        {/* Search input + dropdown */}
        <div style={{ position: "relative" }}>
          <input
            ref={inputRef}
            type="text"
            placeholder="Search users"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => q.trim() && setOpen(true)}
            onKeyDown={onKeyDown}
            style={{
              width: "100%",
              padding: "11px 12px",
              borderRadius: 12,
              border: "1px solid #e5e7eb",
              outline: "none",
            }}
          />
          {/* results dropdown */}
          {open && !!results.length && (
            <div
              ref={popRef}
              role="listbox"
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 0,
                right: 0,
                zIndex: 40,
                background: "#fff",
                border: "1px solid #e5e7eb",
                borderRadius: 12,
                boxShadow: "0 8px 24px rgba(0,0,0,.08)",
                overflow: "hidden",
                maxHeight: "52vh",
                overflowY: "auto",
              }}
            >
              {results.map((u, i) => {
                const idStr = String(u.id);
                const disable = idStr === myIdStr || blockedIdSet.has(idStr);
                const isActive = i === highlight;
                return (
                  <div
                    key={u.id}
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setHighlight(i)}
                    onMouseLeave={() => setHighlight(-1)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 12px",
                      background: isActive ? "#f8fafc" : "#fff",
                      borderTop: i === 0 ? "none" : "1px solid #f1f5f9",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                      <img
                        src={u.profile_pic || "https://via.placeholder.com/40"}
                        alt=""
                        width={40}
                        height={40}
                        style={{ borderRadius: 999, objectFit: "cover", flexShrink: 0 }}
                      />
                      <div style={{ overflow: "hidden" }}>
                        <div
                          style={{
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                            textOverflow: "ellipsis",
                            overflow: "hidden",
                          }}
                        >
                          @{u.username || `user${u.id}`}
                        </div>
                      </div>
                    </div>
                    <button
                      style={btn(disable ? "neutral" : "danger")}
                      onClick={() => !disable && blockUser(u.id)}
                      disabled={disable || blocking === u.id}
                      title={
                        idStr === myIdStr
                          ? "Cannot block yourself"
                          : blockedIdSet.has(idStr)
                          ? "Already blocked"
                          : ""
                      }
                    >
                      {blocking === u.id
                        ? "Blocking…"
                        : blockedIdSet.has(idStr)
                        ? "Blocked"
                        : "Block"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {loading && (
            <div style={{ fontSize: 12, color: "#6b7280", marginTop: 6 }}>Searching…</div>
          )}
        </div>
      </div>

      {/* Blocked list */}
      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 10px" }}>Blocked list</h3>
        {blocked && blocked.length ? (
          <div>
            {blocked.map((u) => (
              <div key={u.id} style={{ ...row, padding: "8px 0", borderTop: "1px solid #f3f4f6" }}>
                <span>{u.username || u.name || `User ${u.id}`}</span>
                <button style={btn("neutral")} onClick={() => unblock(u.id)}>
                  Unblock
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 14, color: "#6b7280" }}>No one is blocked.</div>
        )}
      </div>

      <BottomSpacer />
    </div>
  );
}

// Location sharing
function LocationSharingPage() {
  const { settings, handleToggle, saving } = useSettings();
  const loc = settings.location || {};
  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Location sharing" />
      <div style={{ ...card(), marginTop: 12 }}>
        <label style={row}>
          <span>Share my location</span>
          <input
            type="checkbox"
            checked={!!loc.enabled}
            onChange={() => handleToggle("location.enabled")} // provider inverts
            disabled={saving}
          />
        </label>
        <div style={{ marginTop: 10, fontSize: 12, color: "#6b7280" }}>
          We use your location to power features like Nearby Surfers and local spot discovery.
        </div>
      </div>
      <BottomSpacer />
    </div>
  );
}

// Subscriptions (kept, but behind flag)
function SubscriptionsPage() {
  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Subscriptions" />
      <div style={{ ...card(), marginTop: 24, textAlign: "center", padding: 40 }}>
        <div
          style={{
            width: 72,
            height: 72,
            borderRadius: 999,
            background: "#f3f4f6",
            display: "inline-grid",
            placeItems: "center",
            margin: "0 auto 12px",
            fontSize: 24,
          }}
        >
          ♛
        </div>
        <h3 style={{ margin: "0 0 8px" }}>You don't have any active subscriptions.</h3>
        <div style={{ color: "#6b7280" }}>
          When you subscribe to a creator, you’ll be able to manage it here.
        </div>
      </div>
      <BottomSpacer />
    </div>
  );
}

/* ───────────── Delete Account (new tab) ───────────── */

function DeleteAccountPage() {
  const { push } = useTab();
  const { deleteAccount, saving } = useSettings();
  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Delete account" onBack={() => push("")} />
      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Permanent deletion</h3>
        <div style={{ fontSize: 13, color: "#6b7280", lineHeight: 1.45 }}>
          This will permanently delete your Snurfed account and associated data. This cannot be
          undone.
        </div>

        <div style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap" }}>
          {/* NOT red (per your request) */}
          <button
            style={btn("neutral")}
            disabled={saving}
            onClick={() => deleteAccount()}
            aria-label="Delete account"
          >
            Delete account
          </button>

        </div>

        <p style={{ marginTop: 10, fontSize: 12, color: "rgba(0,0,0,0.55)" }}>
          Tip: If deletion fails, log out and log back in, then try again.
        </p>
      </div>

      <BottomSpacer />
    </div>
  );
}

/* ───────────── Legal ───────────── */

function LegalPage() {
  const { push } = useTab();

  const LinkRow = ({ title, subtitle, onClick }) => (
    <button
      onClick={onClick}
      style={{
        width: "100%",
        textAlign: "left",
        border: "none",
        background: "#fff",
        padding: "14px 14px",
        borderRadius: 14,
        boxShadow: "0 1px 0 rgba(0,0,0,0.06)",
        marginBottom: 10,
        cursor: "pointer",
      }}
      aria-label={title}
    >
      <div style={{ fontWeight: 700 }}>{title}</div>
      {subtitle ? (
        <div style={{ fontSize: 13, color: "rgba(0,0,0,0.55)", marginTop: 2 }}>{subtitle}</div>
      ) : null}
    </button>
  );

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      {/* Back goes to the Settings hub (not the map) */}
      <Header title="Legal" onBack={() => push("")} />

      <div style={{ padding: "10px 14px" }}>
        <LinkRow
          title="Privacy Policy"
          subtitle="How we collect, use, and protect data"
          onClick={() => openExternal(PRIVACY_POLICY_URL)}
        />
        <LinkRow
          title="Terms of Service"
          subtitle="Rules for using Snurfed"
          onClick={() => openExternal(TERMS_URL)}
        />
        <LinkRow
          title="Privacy Choices"
          subtitle="Manage your data and privacy controls"
          onClick={() => push("privacy-choices")}
        />
        <LinkRow
          title="Support"
          subtitle="Help, contact, and FAQs"
          onClick={() =>
            openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Snurfed support")}`)
          }
        />
      </div>

      <BottomSpacer />
    </div>
  );
}

function PrivacyChoicesPage() {
  const { push } = useTab();

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Privacy Choices" onBack={() => push("legal")} />

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Manage your privacy</h3>
        <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 12 }}>
          Use these shortcuts to adjust privacy controls.
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button style={btn("neutral")} onClick={() => push("privacy")}>
            Privacy &amp; Security
          </button>
          <button style={btn("neutral")} onClick={() => push("interactions")}>
            Interactions
          </button>
          <button style={btn("neutral")} onClick={() => push("notifications")}>
            Notifications
          </button>
          <button style={btn("neutral")} onClick={() => push("location")}>
            Location sharing
          </button>
          <button style={btn("neutral")} onClick={() => push("blocked")}>
            Blocked users
          </button>
        </div>
      </div>

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Contact</h3>
        <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 12 }}>
          For privacy requests (export/correction), contact us.
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {PRIVACY_CONTACT_EMAIL ? (
            <button
              style={btn("neutral")}
              onClick={() =>
                openExternal(
                  `mailto:${PRIVACY_CONTACT_EMAIL}?subject=${encodeURIComponent(
                    "Snurfed privacy request"
                  )}`
                )
              }
            >
              Email privacy
            </button>
          ) : null}
          <button style={btn("neutral")} onClick={() => push("delete-account")}>
            Delete account
          </button>
        </div>
      </div>

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Legal documents</h3>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button style={btn("neutral")} onClick={() => openExternal(PRIVACY_POLICY_URL)}>
            Privacy Policy
          </button>
          <button style={btn("neutral")} onClick={() => openExternal(TERMS_URL)}>
            Terms of Service
          </button>
        </div>
      </div>

      <BottomSpacer />
    </div>
  );
}

function SupportPage() {
  const { push } = useTab();

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Support" onBack={() => push("legal")} />

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Contact</h3>
        <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 12 }}>
          Need help? Reach out and we’ll get back to you.
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {SUPPORT_EMAIL ? (
            <button
              style={btn("primary")}
              onClick={() =>
                openExternal(
                  `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Snurfed support request")}`
                )
              }
            >
              Email support
            </button>
          ) : null}
        </div>
      </div>

      <div style={{ ...card(), marginTop: 12 }}>
        <h3 style={{ margin: "0 0 8px" }}>Quick links</h3>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button style={btn("neutral")} onClick={() => openExternal(PRIVACY_POLICY_URL)}>
            Privacy Policy
          </button>
          <button style={btn("neutral")} onClick={() => openExternal(TERMS_URL)}>
            Terms of Service
          </button>
        </div>
      </div>

      <BottomSpacer />
    </div>
  );
}

/* ───────────── Hub (main) ───────────── */
function HubPage() {
  const { push } = useTab();

  function Item({ title, subtitle, to }) {
    return (
      <button
        onClick={() => push(to)}
        style={{
          width: "100%",
          textAlign: "left",
          background: "#fff",
          border: "1px solid #f1f5f9",
          borderRadius: 14,
          padding: "14px 16px",
          marginTop: 10,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div>
          <div style={{ fontWeight: 700 }}>{title}</div>
          {subtitle && <div style={{ color: "#6b7280", fontSize: 13 }}>{subtitle}</div>}
        </div>
        <span style={{ fontSize: 18, color: "#9ca3af" }}>›</span>
      </button>
    );
  }

  return (
    <div style={{ ...sx.pageWrap, paddingBottom: "calc(var(--app-bottom-nav, 88px) + 120px)" }}>
      <Header title="Settings" showBack />
      <div style={{ padding: "10px 14px" }}>
        <Item
          title="Privacy & Security"
          to="privacy"
          subtitle="Private account, activity status, credentials"
        />
        <Item title="Interactions" to="interactions" subtitle="Likes & comments" />
        <Item title="Notifications" to="notifications" subtitle="Alerts" />
        <Item title="Blocked users" to="blocked" subtitle="Manage block list, search & block" />
        <Item title="Location sharing" to="location" subtitle="Share your location" />
        <Item title="Legal" subtitle="Privacy policy, terms, support" to="legal" />

        {/* NEW: visible tab from Settings hub (not red) */}
        <Item
          title="Delete account"
          to="delete-account"
          subtitle="Permanently remove your account"
        />

        {ENABLE_SUBSCRIPTIONS && (
          <Item title="Subscriptions" to="subscriptions" subtitle="Manage creator subscriptions" />
        )}
      </div>

      <LogoutFooter />
      <BottomSpacer />
    </div>
  );
}

// Logout footer on hub (simple)
function LogoutFooter() {
  const { logout } = useSettings();
  return (
    <div style={{ ...card(), margin: "12px 14px" }}>
      <div style={row}>
        <button style={btn("neutral")} onClick={logout}>
          Log out
        </button>
      </div>
    </div>
  );
}

/* ───────────── Page Switcher / Outer export ───────────── */
function SettingsSwitch() {
  const { tab } = useTab();
  switch (tab) {
    case "privacy":
      return <PrivacySecurityPage />;
    case "interactions":
      return <InteractionsPage />;
    case "notifications":
      return <NotificationsPage />;
    case "blocked":
      return <BlockedPage />;
    case "location":
      return <LocationSharingPage />;
    case "legal":
      return <LegalPage />;
    case "privacy-choices":
      return <PrivacyChoicesPage />;
    case "support":
      return <SupportPage />;
    case "delete-account":
      return <DeleteAccountPage />;
    case "subscriptions":
      return ENABLE_SUBSCRIPTIONS ? <SubscriptionsPage /> : <HubPage />;
    default:
      return <HubPage />;
  }
}

export default function SettingsPage() {
  return (
    <SettingsProvider>
      <SettingsSwitch />
    </SettingsProvider>
  );
}
