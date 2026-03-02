// src/components/chat/ChatListing.jsx
// Unified redirect: /chat/listing/:listingId -> /chat/user/:sellerId?listingId=:listingId
import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export default function ChatListingRedirect() {
  const { listingId: listingIdParam } = useParams();
  const listingId = Number(listingIdParam);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    (async () => {
      // seller from state (?seller= also allowed)
      const s1 = Number(location.state?.sellerId || location.state?.toUserId) || null;
      const s2 = Number(new URLSearchParams(location.search).get("seller")) || null;
      let sellerId = s1 || s2 || null;

      if (!sellerId && Number.isFinite(listingId)) {
        try {
          const r = await fetch(`${API_BASE}/api/market/listings/${listingId}`);
          if (r.ok) {
            const l = await r.json();
            sellerId = Number(
              l.owner_user_id || l.user_id || l.seller_user_id || l?.user?.id || l?.owner?.id || l?.seller?.id
            ) || null;
          }
        } catch {}
      }

      if (!sellerId) {
        navigate("/chat/inbox", { replace: true });
        return;
      }

      const prefill =
        location.state?.prefill ||
        (location.state?.title ? `Hi, is "${location.state.title}" still available?` : "");
      navigate(`/chat/user/${sellerId}?listingId=${encodeURIComponent(listingId)}`, {
        replace: true,
        state: prefill ? { prefill } : undefined,
      });
    })();
  }, [listingId, navigate, location]);

  return null;
}
