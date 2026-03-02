// src/components/layout/AppHeader.jsx
import React, { useEffect, useState, useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AlertsBell from "../alerts/AlertsBell";
import { get } from "../../lib/http";                  // shared HTTP helper
import { getMediaUrl } from "../../utils/apiBase";     // resolves uploads to API host
import UserAvatar from "../common/UserAvatar";         // ← new reusable avatar

/* Flowing header in the normal document flow */
const HEADER_CSS = `
:root { --header-h: 56px; }

.appHeader{
  position: relative;
  z-index: 1000;
  padding-top: env(safe-area-inset-top, 0px);
  margin: 0;
  background: transparent;
}
@supports (padding-top: constant(safe-area-inset-top)) {
  .appHeader { padding-top: constant(safe-area-inset-top); }
}

.appHeader__bar{
  min-height: var(--header-h);
  margin: 0 12px 6px;
  padding: 8px 12px;
  border-radius: 12px;
  background: rgba(255,255,255,0.92);
  backdrop-filter: saturate(130%) blur(6px);
  box-shadow: 0 1px 0 rgba(0,0,0,0.06);
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
}

/* Brand (text only now) */
.appHeader__brand{
  display: inline-flex;
  align-items: center;
  gap: 0;
  font-weight: 800;
  font-size: 18px;
  letter-spacing: 0.2px;
  color: #111;
  text-decoration: none;
  padding-left: env(safe-area-inset-left, 0px);
  white-space: nowrap;
}
.appHeader__brandName{ line-height: 1; }

/* Actions cluster */
.appHeader__actions{
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-right: env(safe-area-inset-right, 0px);
}

/* Avatar button */
.appHeader__avatarBtn{
  display:inline-flex; align-items:center; justify-content:center;
  width:32px; height:32px; border-radius:999px;
  border:1px solid rgba(0,0,0,0.08); background:#fff; padding:0; overflow:hidden;
}

/* Map switch pill */
.appHeader__switch{
  display:inline-flex; align-items:center; gap: 6px;
  height: 32px; padding: 0 10px; border-radius: 999px;
  border: 1px solid #e3e3e3; background: #fff;
  font-size: 13px; font-weight: 600; line-height: 32px; cursor: pointer;
  user-select: none; box-shadow: 0 1px 0 rgba(0,0,0,0.04);
}
.appHeader__switch:active{ transform: translateY(0.5px); }

.appHeader + .page, .appHeader + main, .appHeader + *{ margin-top:0 !important; }
.page > :first-child{ margin-top:0 !important; }

@media (max-width: 480px){
  .appHeader__bar{ margin: 0 10px 4px; padding: 6px 10px; }
  .appHeader__brand{ font-size: 17px; }
}
`;

export default function AppHeader() {
  const [me, setMe] = useState(null);
  const loc = useLocation();
  const navigate = useNavigate();

  const isSkiMap = useMemo(() => /^\/skimap(?:$|[/?#])/.test(loc.pathname), [loc.pathname]);
  const switchLabel = isSkiMap ? "Surf" : "Snow";
  const switchTo   = isSkiMap ? "/surfmap" : "/skimap";
  const switchIcon = isSkiMap ? "🌊" : "🏔️";

  // Load current user once on mount (uses Authorization header from http.js)
  useEffect(() => {
    let canceled = false;
    (async () => {
      try {
        const data = await get("/api/me");
        if (!canceled) setMe(data || null);
      } catch {
        if (!canceled) setMe(null);
      }
    })();
    return () => { canceled = true; };
  }, []);

  useEffect(() => { if (typeof document !== "undefined") document.title = "Snurfed"; }, []);

  // Keep raw path for UserAvatar (it resolves relative via API base)
  const rawAvatar =
    me?.profile_pic || me?.profilePic || me?.avatar || "uploads/default-profile.png";

  return (
    <>
      <style>{HEADER_CSS}</style>
      <header className="appHeader" role="banner">
        <div className="appHeader__bar">
          <Link to="/surfmap" className="appHeader__brand" aria-label="Snurfed Home">
            <span className="appHeader__brandName">Snurfed</span>
          </Link>

          <div className="appHeader__actions">
            <button
              type="button"
              className="appHeader__switch"
              onClick={() => navigate(switchTo)}
              aria-label={`Switch to ${switchLabel} Map`}
            >
              <span aria-hidden="true">{switchIcon}</span>
              <span>{switchLabel}</span>
            </button>

            <AlertsBell
              token={
                localStorage.getItem("token") ||
                localStorage.getItem("authToken") ||
                localStorage.getItem("jwt") ||
                ""
              }
            />

            <Link to="/profile" className="appHeader__avatarBtn" aria-label="Profile">
              <UserAvatar
                src={rawAvatar}                     // accepts relative like "uploads/.."
                size={32}
                alt={me?.username ? `${me.username} profile` : "Profile"}
              />
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}
