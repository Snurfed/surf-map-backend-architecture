// src/components/chat/ChatShop.jsx
// Redirects: /chat/shop/:shopId (or :id) -> /chat/user/:ownerId?shopId=:shopId
import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";

const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

// Tolerant owner extractor (covers different backend shapes)
function ownerIdOf(s) {
  return (
    s?.owner_user_id ??
    s?.ownerId ??
    s?.owner_id ??
    s?.user_id ??
    s?.userId ??
    s?.creator_id ??
    s?.created_by_user_id ??
    s?.seller_user_id ??
    s?.sellerId ??
    s?.created_by ??
    s?.createdBy ??
    s?.posted_by ??
    s?.postedBy ??
    s?.owner?.id ??
    s?.user?.id ??
    s?.seller?.id ??
    null
  );
}

export default function ChatShopRedirect() {
  // Support both path param names: /chat/shop/:id and /chat/shop/:shopId
  const { id, shopId: shopIdParam } = useParams();
  const shopId = Number(shopIdParam ?? id);

  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    (async () => {
      // 1) Owner may be provided via navigation state or querystring
      const qs = new URLSearchParams(location.search);
      const ownerFromState =
        Number(location.state?.toUserId ?? location.state?.ownerId) || null;
      const ownerFromQuery =
        Number(qs.get("owner") ?? qs.get("toUserId") ?? qs.get("user")) || null;

      let ownerId = ownerFromState || ownerFromQuery || null;

      // 2) If still unknown and we have a shopId, fetch the shop and read owner
      if (!ownerId && Number.isFinite(shopId)) {
        try {
          const r = await fetch(`${API_BASE}/api/shops/${shopId}`);
          if (r.ok) {
            const s = await r.json();
            const maybe = Number(ownerIdOf(s));
            if (Number.isFinite(maybe) && maybe > 0) ownerId = maybe;
          }
        } catch {
          /* ignore; we'll fall back below */
        }
      }

      // 3) If owner still missing, go to inbox (unclaimed shop or unknown owner)
      if (!ownerId) {
        navigate("/chat/inbox", { replace: true });
        return;
      }

      // 4) Forward to ChatUser with shop context; keep prefill if provided
      const prefill = location.state?.prefill || "";
      const nextUrl = `/chat/user/${ownerId}?shopId=${encodeURIComponent(
        shopId
      )}`;

      navigate(nextUrl, {
        replace: true,
        state: prefill ? { prefill } : undefined,
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId, navigate, location.pathname, location.search]);

  return null;
}
