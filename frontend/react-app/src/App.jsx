// src/App.jsx

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";


import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
  useParams,
  useNavigate,
  useSearchParams,
  Outlet,
  useNavigationType,
  createRoutesFromChildren,
  matchRoutes,
} from "react-router-dom";

import { io } from "socket.io-client";

/* ───────── SENTRY (frontend) ───────── */
import * as Sentry from "@sentry/react";

/* Components & utilities */
import LandingPage from "./components/LandingPage";
import LoginPage from "./components/LoginPage";
import ForgotPassword from "./components/ForgotPassword";
import SignupPage from "./components/SignupPage";
import ResetPassword from "./components/ResetPassword";
import VerifyEmail from "./components/VerifyEmail";

import SurfMap from "./components/SurfMap";
import SkiMap from "./components/SkiMap";

import Profile from "./components/Profile";
import EditProfile from "./components/EditProfile";

import StoriesFeed from "./components/StoriesFeed";
import CheckinsPage from "./pages/CheckinsPage";
import QrNearby from "./pages/QrNearby";



import ReelGrid from "./components/ReelGrid";
import ReelViewer from "./components/ReelViewer";

import DiscoverUsers from "./components/DiscoverUsers";

import FilePickerLauncher from "./components/FilePickerLauncher";
import EditMediaScreen from "./components/EditMediaScreen";
import UploadScreen from "./components/UploadScreen";

import ShopSubmit from "./components/ShopSubmit";
import NearbyShops from "./components/market/NearbyShops";
import ShopMarketPage from "./components/market/ShopMarketPage";
import MarketCreateForm from "./components/market/MarketCreateForm";

import ChatInbox from "./components/chat/Inbox";
import ChatUser from "./components/chat/ChatUser";
import ChatShop from "./components/chat/ChatShop";
import ChatListing from "./components/chat/ChatListing";

import SettingsPage from "./components/settings/SettingsPage";

import AppHeader from "./components/layout/AppHeader";
import BottomNav from "./components/BottomNav";
import SavedMedia from "./components/SavedMedia";

import RequestsCenter from "./components/social/RequestsCenter";

import AlertsToaster from "./components/alerts/AlertsToaster";
import useSocketAlertToasts from "./components/alerts/useSocketAlertToasts";
import usePushNotifications from "./native/usePushNotifications";

import Privacy from "./components/Privacy";
import Terms from "./components/Terms";

import { API_BASE, SOCKET_URL } from "./utils/apiBase";



/* ───────── Sentry init (after ALL imports) ───────── */
const SENTRY_DSN =
  process.env.REACT_APP_SENTRY_DSN || process.env.SENTRY_DSN || "";
const SENTRY_RELEASE = String(process.env.REACT_APP_RELEASE || "dev-local");
const SENTRY_SAMPLE = Number(process.env.REACT_APP_SENTRY_SAMPLE ?? 0.2) || 0.2;

try {
  const already = !!Sentry.getCurrentHub?.()?.getClient?.();
  if (SENTRY_DSN && !already) {
    const tracingIntegration =
      typeof Sentry.browserTracingIntegration === "function"
        ? Sentry.browserTracingIntegration({
            routingInstrumentation: Sentry.reactRouterV6Instrumentation(
              React.useEffect,
              useLocation,
              useNavigationType,
              createRoutesFromChildren,
              matchRoutes
            ),
          })
        : // v7 fallback (lazy require)
          new (require("@sentry/tracing").BrowserTracing)({
            routingInstrumentation: Sentry.reactRouterV6Instrumentation(
              React.useEffect,
              useLocation,
              useNavigationType,
              createRoutesFromChildren,
              matchRoutes
            ),
          });

    Sentry.init({
      dsn: SENTRY_DSN,
      enabled: true,
      debug: false,
      environment: process.env.NODE_ENV || "development",
      release: SENTRY_RELEASE,
      integrations: [tracingIntegration].filter(Boolean),
      tracesSampleRate: SENTRY_SAMPLE,
      attachStacktrace: true,
      tracePropagationTargets: [
        /localhost:3001/i,
        /jasons-macbook-air\.local:3001/i,
        // add production API here later, e.g. /api\.snurfed\.com/i
      ],
      beforeSend(event) {
        try {
          if (event.request?.headers) {
            delete event.request.headers.Authorization;
            delete event.request.headers["x-auth-token"];
            delete event.request.headers.cookie;
          }
          if (event.request?.url) {
            const u = new URL(event.request.url);
            u.search = "";
            event.request.url = u.toString();
          }
        } catch {}
        return event;
      },
      beforeSendTransaction(txn) {
        try {
          const name = txn?.name || txn?.transaction || "";
          if (/^\/static\//.test(name)) return null;
          if (/basemaps\.cartocdn\.com/i.test(name)) return null;

          if (Array.isArray(txn?.spans)) {
            txn.spans = txn.spans.filter(
              (s) =>
                s?.op !== "resource.img" &&
                s?.op !== "resource.link" &&
                s?.op !== "resource.css"
            );
          }
        } catch {}
        return txn;
      },
      allowUrls: [/localhost:\d+/, /127\.0\.0\.1:\d+/],
    });

    const _dsn = Sentry.getCurrentHub?.()
      .getClient?.()
      ?.getOptions?.()
      ?.dsn;
    // eslint-disable-next-line no-console
    console.log(
      "[sentry] initialized dsn =",
      _dsn?.replace(/\/\/(.+?)@/, "//***@")
    );
  }
} catch (e) {
  // eslint-disable-next-line no-console
  console.warn("[sentry] init failed:", e?.message || e);
}

// Expose test helpers for dev
if (typeof window !== "undefined") {
  window.Sentry = Sentry;
  window.__sentryPing = () =>
    Sentry.captureMessage("Frontend Sentry test ✓", { level: "info" });
  window.__sentryBoom = () => {
    throw new Error("Frontend Sentry throw ✓");
  };
}

// Detect if we're running inside the native (iOS/Android) app
const IS_NATIVE_APP =
  typeof window !== "undefined" &&
  ((typeof Capacitor !== "undefined" &&
    typeof Capacitor.isNativePlatform === "function" &&
    Capacitor.isNativePlatform()) ||
    window.location.protocol === "capacitor:");

if (typeof window !== "undefined") {
  // eslint-disable-next-line no-console
  console.log(
    "[snurfed] IS_NATIVE_APP =",
    IS_NATIVE_APP,
    "protocol =",
    window.location.protocol
  );
}

/* ---------------- token helpers ---------------- */
function readCookieToken() {
  try {
    const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

function getTokenStable() {
  return (
    localStorage.getItem("token") ||
    localStorage.getItem("authToken") ||
    localStorage.getItem("jwt") ||
    sessionStorage.getItem("token") ||
    sessionStorage.getItem("authToken") ||
    sessionStorage.getItem("jwt") ||
    readCookieToken()
  );
}

function ensureUiSettingsDefaults() {
  try {
    const raw = localStorage.getItem("ui_settings");
    const j = raw ? JSON.parse(raw) : {};
    const hasNotif = typeof j?.notifications?.enabled === "boolean";

    // Only set defaults if the user has never chosen a setting
    if (!hasNotif) {
      const next = {
        ...j,
        notifications: { ...(j.notifications || {}), enabled: true },
      };
      localStorage.setItem("ui_settings", JSON.stringify(next));
    }
  } catch {
    // ignore parse/storage errors
  }
}

function getUiNotificationsEnabled() {
  try {
    const raw = localStorage.getItem("ui_settings");
    const j = raw ? JSON.parse(raw) : {};
    const v = j?.notifications?.enabled;
    return typeof v === "boolean" ? v : true;
  } catch {
    return true;
  }
}

/** Hardened PrivateRoute: retries token detection briefly (iOS/embedded cases). */
function PrivateRoute({ children }) {
  const [checked, setChecked] = useState(false);
  const [hasToken, setHasToken] = useState(() => !!getTokenStable());

  useEffect(() => {
    let alive = true;

    (async () => {
      if (getTokenStable()) {
        if (alive) {
          setHasToken(true);
          setChecked(true);
        }
        return;
      }

      const start = Date.now();
      while (Date.now() - start < 1200) {
        await new Promise((r) => setTimeout(r, 200));
        if (getTokenStable()) {
          if (alive) {
            setHasToken(true);
            setChecked(true);
          }
          return;
        }
      }

      if (alive) {
        setHasToken(false);
        setChecked(true);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  if (!checked) return null;
  return hasToken ? children : <Navigate to="/" replace />;
}

/* ---------- Profile visibility gate ---------- */
function ProfileGate({ children }) {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [ok, setOk] = useState(null); // null=loading, true=allow, false=deny

  useEffect(() => {
    if (!userId) {
      setOk(true);
      return;
    }

    const ctrl = new AbortController();
    const token = getTokenStable() || "";
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    (async () => {
      try {
        const url = `${API_BASE}/api/users/${encodeURIComponent(
          userId
        )}/visibility`;
        const res = await fetch(url, { headers, signal: ctrl.signal });

        if (!res.ok) {
          setOk(false);
          navigate("/surfmap", { replace: true });
          return;
        }

        const v = await res.json().catch(() => ({}));
        const blocked = !!(
          v?.blockedEitherWay ||
          v?.theyBlockedMe ||
          v?.iBlockedThem
        );

        if (blocked) {
          setOk(false);
          try {
            window?.alert?.("You can’t view this profile.");
          } catch {}
          navigate("/surfmap", { replace: true });
        } else {
          setOk(true);
        }
      } catch (err) {
        try {
          Sentry.captureException(err);
        } catch {}
        setOk(false);
        navigate("/surfmap", { replace: true });
      }
    })();

    return () => ctrl.abort();
  }, [userId, navigate]);

  if (ok === null) return null;
  return ok ? children : null;
}

/* --------------- Debug helpers --------------- */
function RouteLogger() {
  const loc = useLocation();
  useEffect(() => {
    // console.log("[ROUTE]", { path: loc.pathname + loc.search, ts: Date.now() });
  }, [loc.pathname, loc.search]);
  return null;
}

export function mkDebugNavigate(navigate, from) {
  return (to, opts, reason = "unknown") => {
    // console.log("[NAVIGATE]", { from, to, opts, reason, ts: Date.now() });
    return navigate(to, opts);
  };
}

/* -------- legacy/utility redirects -------- */
function LegacyChatRedirect() {
  const { recipientId } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/chat/${recipientId}${search}`} replace />;
}

function ChatQueryRedirect() {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const to = sp.get("to") || sp.get("userId") || sp.get("uid");
  const shopId = sp.get("shopId") || sp.get("shop");
  const listingId = sp.get("listingId") || sp.get("listing");

  useEffect(() => {
    if (shopId)
      navigate(`/chat/shop/${encodeURIComponent(shopId)}`, { replace: true });
    else if (listingId)
      navigate(`/chat/listing/${encodeURIComponent(listingId)}`, {
        replace: true,
      });
    else if (to) navigate(`/chat/${encodeURIComponent(to)}`, { replace: true });
    else navigate("/chat/inbox", { replace: true });
  }, [to, shopId, listingId, navigate]);

  return null;
}

// /users/:userId → /profile/:userId
function UsersToProfileRedirect() {
  const { userId } = useParams();
  return <Navigate to={`/profile/${encodeURIComponent(userId || "")}`} replace />;
}



/* -------- home route -------- */
function HomeRoute() {
  const loc = useLocation();
  const token = getTokenStable();
  const sp = new URLSearchParams(loc.search);
  const hasMapDeepLink = sp.get("t") === "shop" || (sp.has("lat") && sp.has("lng"));

  if (token && hasMapDeepLink) return <Navigate to={`/surfmap${loc.search}`} replace />;
  if (token) return <Navigate to="/surfmap" replace />;

  if (IS_NATIVE_APP) return <Navigate to="/login" replace />;
  return <LandingPage />;
}

/* -------- Handle/username → id redirect -------- */
function HandleToIdRedirect() {
  const params = useParams();
  const navigateRaw = useNavigate();
  const navigate = useMemo(
    () => mkDebugNavigate(navigateRaw, "HandleToIdRedirect"),
    [navigateRaw]
  );

  useEffect(() => {
    const run = async () => {
      const raw = String(params.handle ?? params.username ?? "").replace(/^@/, "");
      if (/^\d+$/.test(raw)) {
        navigate(`/profile/${raw}`, { replace: true }, "numeric handle");
        return;
      }

      const token = getTokenStable() || "";
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      const candidates = [
        `${API_BASE}/api/users/resolve-handle/${encodeURIComponent(raw)}`,
        `${API_BASE}/api/users/by-handle/${encodeURIComponent(raw)}`,
        `${API_BASE}/api/users/resolve/${encodeURIComponent(raw)}`,
      ];

      let id = null;
      for (const url of candidates) {
        try {
          const res = await fetch(url, { headers });
          if (!res.ok) continue;
          const data = await res.json().catch(() => ({}));
          id = data?.id ?? data?.userId ?? data?.uid ?? null;
          if (id) break;
        } catch (err) {
          try {
            Sentry.captureException(err);
          } catch {}
        }
      }

      if (id) {
        navigate(`/profile/${id}`, { replace: true }, "resolved handle");
      } else {
        navigate(`/profile?handle=${encodeURIComponent(raw)}`, { replace: true }, "unresolved handle");
      }
    };

    run();
  }, [params.handle, params.username, navigate]);

  return null;
}

/* ---------------- iOS viewport tuning ---------------- */
function useMobileTuning() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    // Ensure viewport meta has viewport-fit=cover
    const meta =
      document.querySelector('meta[name="viewport"]') ||
      (() => {
        const m = document.createElement("meta");
        m.name = "viewport";
        document.head.appendChild(m);
        return m;
      })();

    const base = meta.getAttribute("content") || "width=device-width,initial-scale=1";
    if (!/viewport-fit=cover/.test(base)) {
      meta.setAttribute("content", `${base},viewport-fit=cover`);
    }

    // Small global touch tweaks
    const style = document.createElement("style");
    style.textContent = `
      html, body { touch-action: manipulation; -webkit-tap-highlight-color: rgba(0,0,0,0); }
      button { -webkit-appearance: none; }
    `;
    document.head.appendChild(style);

    const vv = window.visualViewport;
    const docEl = document.documentElement;

    let lastStableNativeH = 0;

    const setVvh = (src = "unknown") => {
      const inner = window.innerHeight || 0;
      const client = docEl.clientHeight || 0;
      const vvH = vv?.height || 0;

      const candidateBrowser = vvH || inner || client || 0;

      let h = 0;
      if (IS_NATIVE_APP) {
        const next = inner || client || 0;
        if (!lastStableNativeH && next) lastStableNativeH = next;
        if (next && next > lastStableNativeH) lastStableNativeH = next;
        h = lastStableNativeH || next || 0;
      } else {
        h = candidateBrowser;
      }

      if (!h) return;
      docEl.style.setProperty("--vvh", `${h}px`);
      docEl.style.setProperty("--app-height", `${h}px`);
    };

    setVvh("mount");
    const t1 = setTimeout(() => setVvh("t+50ms"), 50);
    const t2 = setTimeout(() => setVvh("t+250ms"), 250);
    const t3 = setTimeout(() => setVvh("t+800ms"), 800);

    try {
      window.dispatchEvent(new Event("resize"));
    } catch {}

    const resizeHandler = () => setVvh("window.resize");
    const vvResizeHandler = () => setVvh("visualViewport.resize");
    const orientationHandler = () => setVvh("orientationchange");
    const pageshowHandler = () => setVvh("pageshow");
    const focusInHandler = () => setVvh("focusin");
    const focusOutHandler = () => setVvh("focusout");

    if (!IS_NATIVE_APP && vv) vv.addEventListener("resize", vvResizeHandler);
    window.addEventListener("resize", resizeHandler);
    window.addEventListener("orientationchange", orientationHandler);
    window.addEventListener("pageshow", pageshowHandler);
    window.addEventListener("focusin", focusInHandler);
    window.addEventListener("focusout", focusOutHandler);

    return () => {
      if (!IS_NATIVE_APP && vv) vv.removeEventListener("resize", vvResizeHandler);
      window.removeEventListener("resize", resizeHandler);
      window.removeEventListener("orientationchange", orientationHandler);
      window.removeEventListener("pageshow", pageshowHandler);
      window.removeEventListener("focusin", focusInHandler);
      window.removeEventListener("focusout", focusOutHandler);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      try {
        document.head.removeChild(style);
      } catch {}
    };
  }, []);
}

/* ---------- Reels landing: /reels decides surf vs snow ---------- */
function ReelsIndex() {
  const loc = useLocation();
  const qs = new URLSearchParams(loc.search);
  const sportRaw = (qs.get("sport") || qs.get("type") || "").toLowerCase();
  const isSnow = ["ski", "snow", "snowboard", "snowboarding"].includes(sportRaw);

  if (isSnow) qs.set("sport", "ski");
  else qs.set("sport", "surf");

  const search = qs.toString();
  return (
    <Navigate
      to={`/reels/${isSnow ? "snow" : "surf"}${search ? `?${search}` : ""}`}
      replace
    />
  );
}

/* ---------------- Shared shell ---------------- */
function ShellLayout() {
  const { pathname } = useLocation();
  const isViewer = /^\/reels\/[^/]+\/view/.test(pathname);

  useEffect(() => {
    document.body.style.paddingTop = "0px";
  }, []);

  return (
    <div
      className="app"
      style={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#f9f9f9",
      }}
    >
      {!isViewer && <AppHeader />}
      <AlertsToaster />
      <main
        className="page"
        role="main"
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          paddingTop: 0,
        }}
      >
        <Outlet />
      </main>
      {!isViewer && <BottomNav />}
      <style>{`.page > :first-child { margin-top: 0 !important; }`}</style>
    </div>
  );
}

/* ---------------- routes ---------------- */
function AppContent() {
  const location = useLocation();
  const navigateRaw = useNavigate();
  const navigate = useMemo(
    () => mkDebugNavigate(navigateRaw, "AppContent"),
    [navigateRaw]
  );

  // ✅ Deep links (Universal Links / App Links) → route inside React (run once + dedupe)
const navigateRef = useRef(navigate);
useEffect(() => {
  navigateRef.current = navigate;
}, [navigate]);

useEffect(() => {
  if (!IS_NATIVE_APP) return;

  let sub;
  let lastHandled = ""; // dedupe repeated iOS events

  const handle = (url) => {
    try {
      if (!url) return;

      // ✅ prevent blinking: ignore repeated same url
      if (url === lastHandled) return;
      lastHandled = url;

      const u = new URL(url);

      const host = String(u.host || "").toLowerCase();
      if (host !== "snurfed.com" && host !== "www.snurfed.com") return;

      let pathname = u.pathname || "/";

      // ✅ QR profile: /qr/profile/123 -> /profile/123
      const mProfile = pathname.match(/^\/qr\/profile\/(\d+)(?:\/|$)/);
      if (mProfile) pathname = `/profile/${mProfile[1]}`;

      // ✅ QR handle: /qr/u/jason -> /@jason
      const mHandle = pathname.match(/^\/qr\/u\/([^/]+)(?:\/|$)/);
      if (mHandle) pathname = `/@${mHandle[1]}`;

      // tag QR opens for UI
      const isQr = (u.pathname || "").startsWith("/qr/");
      const sp = new URLSearchParams(u.search || "");
      if (isQr && !sp.has("from")) sp.set("from", "qr");
      const qs = sp.toString();

      const path = `${pathname}${qs ? `?${qs}` : ""}${u.hash || ""}`;

      setTimeout(() => {
        try {
          navigateRef.current(path, {
            replace: false,
            state: { from: "deepLink" },
          });
        } catch {}
      }, 0);
    } catch {}
  };

  (async () => {
    try {
      const launch = await CapApp.getLaunchUrl();
      if (launch?.url) handle(launch.url);
    } catch {}

    try {
      sub = CapApp.addListener("appUrlOpen", (event) => handle(event?.url));
    } catch {}
  })();

  return () => {
    try {
      sub?.remove?.();
    } catch {}
  };
}, []);





  useEffect(() => {
    const fire = (label) => {
      try {
        // eslint-disable-next-line no-console
        console.log("[vvh] route changed; dispatch resize", label, location.pathname);
        window.dispatchEvent(new Event("resize"));
      } catch {}
    };
    fire("t+0");
    const t1 = setTimeout(() => fire("t+50"), 50);
    const t2 = setTimeout(() => fire("t+250"), 250);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [location.pathname]);

  useEffect(() => {
    // Expose navigate for native modules (push taps, bell, etc.)
    window.__APP_NAVIGATE = navigate;

    if (typeof window !== "undefined") {
      window.APP_CHAT_ROUTE_BASE = "/chat";
      window.APP_PROFILE_ROUTE_BASE = "/profile";
    }

    // ✅ Consume pending deep link from native push tap (cold-start safe)
    // usePushNotifications.js writes localStorage.pendingPushHref on tap.
    try {
      const pending = localStorage.getItem("pendingPushHref");
      if (pending) {
        localStorage.removeItem("pendingPushHref");

        // Defer a tick so Routes/ShellLayout are mounted
        setTimeout(() => {
          try {
            navigate(pending, { state: { from: "pushPending" } });
          } catch {}
        }, 0);
      }
    } catch {}

    return () => {
      try {
        delete window.__APP_NAVIGATE;
      } catch {}
    };
  }, [navigate]);

  return (
    <div
      style={{
        height: "var(--vvh, 100vh)",
        minHeight: 0,
        overflowX: "hidden",
        backgroundColor: "#f9f9f9",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Routes location={location}>
        <Route path="/" element={<HomeRoute />} />

        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />

        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />

        <Route
          element={
            <PrivateRoute>
              <ShellLayout />
            </PrivateRoute>
          }
        >
          <Route path="/surfmap" element={<SurfMap />} />
          <Route path="/skimap" element={<SkiMap />} />
          <Route path="/stories/:ctx?" element={<StoriesFeed />} />
          <Route path="/qr/nearby" element={<QrNearby />} />
          <Route path="/qr/profile/:userId" element={<UsersToProfileRedirect />} />
          <Route path="/checkins" element={<CheckinsPage />} />


          <Route path="/reels" element={<ReelsIndex />} />
          <Route
            path="/reels/surf"
            element={<ReelGrid key="reels-surf" sportPreset="surf" activityPreset="" />}
          />
          <Route
            path="/reels/snow"
            element={<ReelGrid key="reels-snow" sportPreset="ski" activityPreset="" />}
          />
          <Route path="/reels/:ctx/view" element={<ReelViewer />} />

          <Route path="/discover" element={<DiscoverUsers />} />

          <Route path="/profile" element={<Profile />} />
          <Route
            path="/profile/:userId"
            element={
              <ProfileGate>
                <Profile />
              </ProfileGate>
            }
          />
          <Route
            path="/user/:userId"
            element={
              <ProfileGate>
                <Profile />
              </ProfileGate>
            }
          />
          <Route path="/users/:userId" element={<UsersToProfileRedirect />} />
          <Route path="/user" element={<Navigate to="/profile" replace />} />
          <Route path="/@:username" element={<HandleToIdRedirect />} />
          <Route path="/u/:handle" element={<HandleToIdRedirect />} />

          <Route path="/requests" element={<RequestsCenter />} />
          <Route path="/follow-requests" element={<Navigate to="/requests" replace />} />

          <Route path="/saved" element={<SavedMedia />} />

          <Route path="/market" element={<ShopMarketPage />} />
          <Route path="/market/new" element={<MarketCreateForm token={getTokenStable() || ""} />} />
          <Route path="/market/create" element={<MarketCreateForm token={getTokenStable() || ""} />} />
          <Route path="/market/post" element={<MarketCreateForm token={getTokenStable() || ""} />} />

          <Route path="/shops" element={<NearbyShops />} />
          <Route path="/nearby-shops" element={<NearbyShops />} />
          <Route path="/nearby" element={<Navigate to="/nearby-shops" replace />} />
          <Route path="/shops/new" element={<ShopSubmit />} />
          <Route path="/shops/submitted" element={<ShopSubmit />} />
          <Route path="/shops/submit" element={<ShopSubmit />} />

          <Route path="/chat" element={<Navigate to="/chat/inbox" replace />} />
          <Route path="/chat/inbox" element={<ChatInbox />} />
          <Route path="/chat/:userId" element={<ChatUser />} />
          <Route path="/chat/user/:userId" element={<ChatUser />} />
          <Route path="/chat/shop/:shopId" element={<ChatShop />} />
          <Route path="/chat/listing/:listingId" element={<ChatListing />} />

          <Route path="/messages" element={<Navigate to="/chat/inbox" replace />} />
          <Route path="/messages/inbox" element={<ChatInbox />} />
          <Route path="/messages/chat" element={<ChatQueryRedirect />} />
          <Route path="/messages/:recipientId" element={<LegacyChatRedirect />} />

          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/edit-profile" element={<EditProfile />} />

          <Route path="/videos" element={<Navigate to="/reels/surf" replace />} />

          {/* Upload flow */}
          <Route path="/launch-upload" element={<FilePickerLauncher />} />
          <Route path="/edit-media" element={<EditMediaScreen />} />
          <Route path="/upload" element={<UploadScreen />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

/* ---------------- root ---------------- */
function AppInner() {
  useMobileTuning();

  // Make sure defaults exist BEFORE anything reads ui_settings
  useMemo(() => {
    ensureUiSettingsDefaults();
    return null;
  }, []);

  useSocketAlertToasts({ apiBase: API_BASE });

  const socketRef = useRef(null);
  const [token, setToken] = useState(() => getTokenStable() || "");

  // Gate push prompt until user interacts + has notifications enabled in UI settings
  const [hasInteracted, setHasInteracted] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(() => getUiNotificationsEnabled());

  // Mark first interaction (tap/scroll/keyboard). This is the "user action" Apple prefers.
  useEffect(() => {
    if (!IS_NATIVE_APP) return;
    if (hasInteracted) return;

    const mark = () => setHasInteracted(true);

    window.addEventListener("pointerdown", mark, { once: true, passive: true });
    window.addEventListener("touchstart", mark, { once: true, passive: true });
    window.addEventListener("keydown", mark, { once: true });
    window.addEventListener("wheel", mark, { once: true, passive: true });

    return () => {
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("touchstart", mark);
      window.removeEventListener("keydown", mark);
      window.removeEventListener("wheel", mark);
    };
  }, [hasInteracted]);

  // Keep notifEnabled in sync if Settings updates localStorage
  useEffect(() => {
    const refresh = () => setNotifEnabled(getUiNotificationsEnabled());
    window.addEventListener("storage", refresh);
    window.addEventListener("ui_settings_changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("ui_settings_changed", refresh);
    };
  }, []);

  const shouldEnablePush = IS_NATIVE_APP && hasInteracted && !!token && notifEnabled;

  usePushNotifications({
    apiBase: API_BASE,
    enabled: shouldEnablePush,
  });

  const SOCKET_PATH = useMemo(() => {
    return (
      (typeof window !== "undefined" && window.APP_SOCKET_PATH) ||
      process.env.REACT_APP_SOCKET_PATH ||
      "/socket.io"
    );
  }, []);

  // Attach Sentry user context if we can infer it
  useEffect(() => {
    try {
      const uid = localStorage.getItem("userId") || sessionStorage.getItem("userId") || null;
      const uname = localStorage.getItem("username") || sessionStorage.getItem("username") || null;
      if (uid || uname) Sentry.setUser({ id: uid || undefined, username: uname || undefined });
      else Sentry.setUser(null);
    } catch {}
  }, []);

  // Track token changes (including cross-tab)
  useEffect(() => {
    const read = () => setToken(getTokenStable() || "");
    const onStorage = (e) => {
      if (["token", "authToken", "jwt"].includes(e.key)) read();
    };
    window.addEventListener("storage", onStorage);

    const vis = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", vis);

    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  // When token changes, nudge layout
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      // eslint-disable-next-line no-console
      console.log("[vvh] token changed; dispatch synthetic resize");
      window.dispatchEvent(new Event("resize"));
    } catch {}
  }, [token]);

  useEffect(() => {
    if (!window.__LOGGED_ENDPOINTS__) {
      window.__LOGGED_ENDPOINTS__ = true;
      // eslint-disable-next-line no-console
      console.log("[config] API_BASE =", API_BASE, "| SOCKET_URL =", SOCKET_URL);
    }

    // If not logged in, tear down any existing socket
    if (!token) {
      try {
        socketRef.current?.disconnect();
      } catch {}
      socketRef.current = null;
      try {
        if (window.socket) delete window.socket;
      } catch {}
      return;
    }

    // ✅ If socket already exists, just refresh auth and ensure connected
    if (socketRef.current) {
      try {
        socketRef.current.auth = { token };
        // optional: if you implement this server-side
        socketRef.current.emit?.("auth:refresh", { token });
        if (!socketRef.current.connected) socketRef.current.connect();
      } catch {}
      return;
    }

    // ✅ Web vs Native transport strategy:
    // - Web: websocket-only (avoids xhr poll errors/timeouts)
    // - Native: allow polling fallback if a network blocks ws
    const transports = IS_NATIVE_APP ? ["websocket", "polling"] : ["websocket"];

    const s = io(SOCKET_URL, {
      path: SOCKET_PATH,

      // ✅ IMPORTANT: web uses websocket-only to avoid XHR/polling failures
      transports,
      upgrade: false,

      // Token auth (server should read socket.handshake.auth.token)
      auth: { token },

      // ✅ IMPORTANT for web: avoid cross-site credential/cookie behavior
      withCredentials: false,

      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
      timeout: 30000,

      // Prevent odd double-connect behavior; we call s.connect() manually
      autoConnect: false,
    });

    // Connect explicitly once we're fully set up
    try {
      s.connect();
    } catch {}

    // Debug counter (should stay at 1 while logged in)
    window.__socketCreateCount = (window.__socketCreateCount || 0) + 1;
    // eslint-disable-next-line no-console
    console.log("[socket] created instance count =", window.__socketCreateCount);

    window.socket = s;
    socketRef.current = s;

    // Engine-level diagnostics
    try {
      s.io.on("reconnect_attempt", (n) => console.log("[socket] reconnect_attempt", n));
      s.io.on("reconnect_error", (e) =>
        console.warn("[socket] reconnect_error", e?.message || e)
      );
      s.io.on("reconnect_failed", () => console.warn("[socket] reconnect_failed"));

      s.io.engine.on("close", (reason) => {
        console.warn("[socket] engine close:", reason);
      });

      s.io.engine.on("upgradeError", (err) => {
        console.warn("[socket] upgradeError:", err?.message || err);
      });
    } catch {}

    s.on("connect", () => {
      // eslint-disable-next-line no-console
      console.log("[socket] connected", s.id, "| transport=", s.io?.engine?.transport?.name);
    });

    s.on("disconnect", (reason) => {
      // eslint-disable-next-line no-console
      console.log(
        "[socket] disconnected:",
        reason,
        "| connected=",
        s.connected,
        "| transport=",
        s.io?.engine?.transport?.name
      );
    });

    s.on("connect_error", (e) => {
      // eslint-disable-next-line no-console
      console.warn("[socket] connect_error:", e?.message || e);
      try {
        Sentry.captureException(e);
      } catch {}
    });

    // Cleanup only if AppInner unmounts or token becomes empty (handled above)
    return () => {
      try {
        s.disconnect();
      } catch {}
      if (socketRef.current === s) socketRef.current = null;
      if (window.socket === s) delete window.socket;
    };
  }, [token, SOCKET_PATH]);

  useEffect(() => {
    window.refreshSocketAuth = (t) => {
      const next = t || getTokenStable() || "";
      setToken(next);
    };
    return () => {
      delete window.refreshSocketAuth;
    };
  }, []);

  return (
    <Router basename="/" future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <RouteLogger />
      <AppContent />
    </Router>
  );
}

/* Wrap the root with Sentry ErrorBoundary + Profiler */
function RootApp() {
  return (
    <Sentry.ErrorBoundary
      fallback={
        <div style={{ padding: 16 }}>
          <h2>Something went wrong.</h2>
          <p>We’ve logged the error and will take a look.</p>
        </div>
      }
      showDialog={false}
    >
      <AppInner />
    </Sentry.ErrorBoundary>
  );
}

const AppWithSentry = Sentry.withProfiler(RootApp);

export default AppWithSentry;
export { AppWithSentry as App };
