// src/App.jsx
import React, { useEffect } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
  useParams,
  useNavigate,
  useSearchParams,
} from "react-router-dom";

import LandingPage from "./components/LandingPage";
import ForgotPassword from "./components/ForgotPassword";
import SignupPage from "./components/SignupPage";
import ResetPassword from "./components/ResetPassword";
import SurfMap from "./components/SurfMap";
import Profile from "./components/Profile";
import UploadScreen from "./components/UploadScreen";
import ReelGrid from "./components/ReelGrid";
import DiscoverUsers from "./components/DiscoverUsers";
import EditProfile from "./components/EditProfile";
import VerifyEmail from "./components/VerifyEmail";

import ShopSubmit from "./components/ShopSubmit";
import NearbyShops from "./components/market/NearbyShops";
import ShopMarketPage from "./components/market/ShopMarketPage";
import MarketCreateForm from "./components/market/MarketCreateForm";

import ChatInbox from "./components/chat/Inbox";
import ChatUser from "./components/chat/ChatUser";
import ChatShop from "./components/chat/ChatShop";
import ChatListing from "./components/chat/ChatListing";

// Settings
import SettingsPage from "./components/settings/SettingsPage";

// Use same API base as the market components
import { API_BASE } from "./components/market/utils";

/* ----------------------------- helpers ----------------------------- */

function PrivateRoute({ children }) {
  const token = localStorage.getItem("token");
  return token ? children : <Navigate to="/" replace />;
}

/** Legacy /chat/:recipientId -> canonical /chat/user/:userId */
function LegacyChatRedirect() {
  const { recipientId } = useParams();
  return <Navigate to={`/chat/user/${recipientId}`} replace />;
}

/** Query-based deep links, e.g. /messages/chat?shopId=123 */
function ChatQueryRedirect() {
  const navigate = useNavigate();
  const [sp] = useSearchParams();

  const to = sp.get("to") || sp.get("userId") || sp.get("uid");
  const shopId = sp.get("shopId") || sp.get("shop");
  const listingId = sp.get("listingId") || sp.get("listing");

  useEffect(() => {
    if (shopId) {
      navigate(`/chat/shop/${encodeURIComponent(shopId)}`, { replace: true });
    } else if (listingId) {
      navigate(`/chat/listing/${encodeURIComponent(listingId)}`, { replace: true });
    } else if (to) {
      navigate(`/chat/user/${encodeURIComponent(to)}`, { replace: true });
    } else {
      navigate("/chat/inbox", { replace: true });
    }
  }, [to, shopId, listingId, navigate]);

  return null;
}

/** Optional: quick route logger (remove anytime) */
function DebugRouteLogger() {
  const loc = useLocation();
  useEffect(() => {
    // eslint-disable-next-line no-console
    console.log("[route]", loc.pathname + loc.search);
  }, [loc]);
  return null;
}

/**
 * HomeRoute:
 * - If logged in and there is any deep-link query (e.g. t=shop&lat=..&lng=..),
 *   forward the *entire* search string to /surfmap so the map can focus the pin.
 * - If logged in without a deep-link, go to /surfmap.
 * - If not logged in, show the LandingPage (keeps any query).
 */
function HomeRoute() {
  const loc = useLocation();
  const token = localStorage.getItem("token");

  const sp = new URLSearchParams(loc.search);
  const hasMapDeepLink = sp.get("t") === "shop" || (sp.has("lat") && sp.has("lng"));

  if (token && hasMapDeepLink) {
    return <Navigate to={`/surfmap${loc.search}`} replace />;
  }
  if (token) {
    return <Navigate to="/surfmap" replace />;
  }
  return <LandingPage />;
}

/**
 * HandleToIdRedirect:
 * Accepts /@:username and looks up the numeric user id, then redirects to /profile/:id.
 * If lookup fails, falls back to /surfmap.
 */
function HandleToIdRedirect() {
  const { username } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const handle = String(username || "").replace(/^@/, "");

      // Try a few likely endpoints; stop at first success that returns an id.
      const tryUrls = [
        `${API_BASE}/api/users/by-username/${encodeURIComponent(handle)}`,
        `${API_BASE}/api/users/handle/${encodeURIComponent(handle)}`,
        `${API_BASE}/api/users/lookup?username=${encodeURIComponent(handle)}`,
      ];

      for (const url of tryUrls) {
        try {
          const r = await fetch(url, { headers: { Accept: "application/json" } });
          if (!r.ok) continue;
          const u = await r.json().catch(() => null);
          const id = Number(u?.id ?? u?.user_id ?? u?.data?.id ?? u?.user?.id ?? NaN);
          if (!cancelled && Number.isFinite(id) && id > 0) {
            navigate(`/profile/${id}`, { replace: true });
            return;
          }
        } catch {
          // keep trying next url
        }
      }

      // Couldn’t resolve → fall back
      if (!cancelled) navigate("/surfmap", { replace: true });
    })();

    return () => {
      cancelled = true;
    };
  }, [username, navigate]);

  return null;
}

/* ----------------------------- app content ----------------------------- */

function AppContent() {
  const location = useLocation();

  return (
    <div
      style={{
        minHeight: "100vh",
        overflowX: "hidden",
        backgroundColor: "#f9f9f9",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Routes location={location}>
        {/* Public root — preserves search for deep-links */}
        <Route path="/" element={<HomeRoute />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/login" element={<LandingPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />

        {/* Marketplace */}
        <Route
          path="/market"
          element={
            <PrivateRoute>
              <ShopMarketPage />
            </PrivateRoute>
          }
        />
        <Route
          path="/market/new"
          element={
            <PrivateRoute>
              <MarketCreateForm token={localStorage.getItem("token") || ""} />
            </PrivateRoute>
          }
        />
        <Route
          path="/market/create"
          element={
            <PrivateRoute>
              <MarketCreateForm token={localStorage.getItem("token") || ""} />
            </PrivateRoute>
          }
        />
        <Route
          path="/market/post"
          element={
            <PrivateRoute>
              <MarketCreateForm token={localStorage.getItem("token") || ""} />
            </PrivateRoute>
          }
        />

        {/* Shops */}
        <Route
          path="/shops"
          element={
            <PrivateRoute>
              <NearbyShops />
            </PrivateRoute>
          }
        />
        <Route
          path="/shops/new"
          element={
            <PrivateRoute>
              <ShopSubmit />
            </PrivateRoute>
          }
        />
        <Route
          path="/shops/submit"
          element={
            <PrivateRoute>
              <ShopSubmit />
            </PrivateRoute>
          }
        />

        {/* Core protected pages */}
        <Route
          path="/surfmap"
          element={
            <PrivateRoute>
              <SurfMap />
            </PrivateRoute>
          }
        />

        {/* Self profile */}
        <Route
          path="/profile"
          element={
            <PrivateRoute>
              <Profile />
            </PrivateRoute>
          }
        />

        {/* Other user's profile by numeric id */}
        <Route
          path="/profile/:userId"
          element={
            <PrivateRoute>
              <Profile />
            </PrivateRoute>
          }
        />

        {/* Back-compat: handle-based profile, e.g. /@jane */}
        <Route
          path="/@:username"
          element={
            <PrivateRoute>
              <HandleToIdRedirect />
            </PrivateRoute>
          }
        />

        {/* Upload/Reels/Discover */}
        <Route
          path="/upload"
          element={
            <PrivateRoute>
              <UploadScreen />
            </PrivateRoute>
          }
        />
        <Route
          path="/reels"
          element={
            <PrivateRoute>
              <ReelGrid />
            </PrivateRoute>
          }
        />
        <Route
          path="/discover"
          element={
            <PrivateRoute>
              <DiscoverUsers />
            </PrivateRoute>
          }
        />

        {/* Settings (protected) */}
        <Route
          path="/settings"
          element={
            <PrivateRoute>
              <SettingsPage />
            </PrivateRoute>
          }
        />

        {/* Back-compat redirects */}
        <Route path="/videos" element={<Navigate to="/reels" replace />} />
        <Route path="/edit-media" element={<Navigate to="/upload" replace />} />
        <Route path="/upload-screen" element={<Navigate to="/upload" replace />} />

        {/* Chat */}
        <Route path="/chat" element={<Navigate to="/chat/inbox" replace />} />
        <Route
          path="/chat/inbox"
          element={
            <PrivateRoute>
              <ChatInbox />
            </PrivateRoute>
          }
        />
        <Route
          path="/chat/user/:userId"
          element={
            <PrivateRoute>
              <ChatUser />
            </PrivateRoute>
          }
        />
        <Route
          path="/chat/shop/:shopId"
          element={
            <PrivateRoute>
              <ChatShop />
            </PrivateRoute>
          }
        />
        <Route
          path="/chat/listing/:listingId"
          element={
            <PrivateRoute>
              <ChatListing />
            </PrivateRoute>
          }
        />
        <Route
          path="/chat/:recipientId"
          element={
            <PrivateRoute>
              <LegacyChatRedirect />
            </PrivateRoute>
          }
        />
        <Route path="/messages" element={<Navigate to="/chat/inbox" replace />} />
        <Route
          path="/messages/inbox"
          element={
            <PrivateRoute>
              <ChatInbox />
            </PrivateRoute>
          }
        />
        <Route
          path="/messages/chat"
          element={
            <PrivateRoute>
              <ChatQueryRedirect />
            </PrivateRoute>
          }
        />

        {/* Profile edit */}
        <Route
          path="/edit-profile"
          element={
            <PrivateRoute>
              <EditProfile />
            </PrivateRoute>
          }
        />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

/* ------------------------------- root -------------------------------- */

export default function App() {
  return (
    <Router basename="/">
      <DebugRouteLogger />
      <AppContent />
    </Router>
  );
}
