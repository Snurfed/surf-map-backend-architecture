// src/components/market/ListingModal.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import styles from "./styles";
import { API_BASE, clamp, postRating, toAbsoluteUrl, displayPrice } from "./utils";

const log = (...a) => console.debug("[market]", ...a);

// iOS Safari auto-zooms if focused input font-size < 16px
const IOS_INPUT_FONT_PX = 17;

/* ---------- stars ---------- */
function Stars({ value = 0, size = 14 }) {
  const full = Math.floor(value);
  const half = value - full >= 0.5;
  return (
    <span aria-label={`${value?.toFixed?.(1) || 0} stars`} style={{ display: "inline-flex", gap: 2 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < full;
        const showHalf = !filled && i === full && half;
        return (
          <span
            key={i}
            style={{
              fontSize: size,
              lineHeight: 1,
              color: filled || showHalf ? "#f59e0b" : "#d1d5db",
              userSelect: "none",
            }}
          >
            {showHalf ? "⯪" : "★"}
          </span>
        );
      })}
    </span>
  );
}
function StarInput({ value, onChange, size = 20 }) {
  return (
    <div style={{ display: "inline-flex", gap: 4 }}>
      {Array.from({ length: 5 }).map((_, i) => {
        const filled = i < value;
        return (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i + 1)}
            aria-label={`Rate ${i + 1}`}
            style={{
              border: "none",
              background: "transparent",
              cursor: "pointer",
              padding: 6,
              lineHeight: 1,
              borderRadius: 8,
            }}
          >
            <span style={{ fontSize: size, color: filled ? "#f59e0b" : "#d1d5db" }}>★</span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- helpers ---------- */
const parseContact = (raw) => {
  if (!raw) return {};
  const c = String(raw).trim();
  const phone = /\d/.test(c) ? c.replace(/[^\d+]/g, "") : null;
  const email = c.includes("@") ? c : null;
  const url = /^https?:\/\//i.test(c) ? c : null;
  const ig = /instagram\.com|^@/.test(c)
    ? (c.startsWith("@") ? `https://instagram.com/${c.slice(1)}` : c)
    : null;
  return { phone, email, url: ig || url };
};
const fmtDateAgo = (d) => {
  if (!d) return "";
  const ms = Date.now() - new Date(d).getTime();
  const days = Math.max(0, Math.floor(ms / 86400000));
  if (days === 0) return "today";
  if (days === 1) return "1 d ago";
  if (days < 7) return `${days} d ago`;
  const w = Math.floor(days / 7);
  return w === 1 ? "1 wk ago" : `${w} wks ago`;
};

// avatar (photo or initials fallback)
function Avatar({ src, name, size = 44 }) {
  const initials =
    (name || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "U";
  const base = { width: size, height: size, borderRadius: "50%", border: "1px solid #e5e7eb" };
  if (src) {
    return (
      <img
        src={toAbsoluteUrl(src)}
        alt=""
        loading="lazy"
        style={{ ...base, objectFit: "cover", imageOrientation: "from-image" }}
      />
    );
  }
  return (
    <div
      aria-hidden
      style={{
        ...base,
        display: "grid",
        placeItems: "center",
        background: "#e2e8f0",
        color: "#334155",
        fontWeight: 800,
      }}
    >
      {initials}
    </div>
  );
}

/* saved cache */
const LS_SAVED = "market_cache_saved_v1";
const getSavedSet = () => {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_SAVED) || "[]");
    return new Set(arr.map(String));
  } catch {
    return new Set();
  }
};
const setSavedSet = (set) => {
  try {
    localStorage.setItem(LS_SAVED, JSON.stringify(Array.from(set)));
  } catch {}
};

/* ratings cache */
const LS_RATINGS = "market_ratings_cache_v1";
const readRatingsCache = () => {
  try {
    return JSON.parse(localStorage.getItem(LS_RATINGS) || "{}");
  } catch {
    return {};
  }
};
const writeRatingsCache = (obj) => {
  try {
    localStorage.setItem(LS_RATINGS, JSON.stringify(obj));
  } catch {}
};
const getCached = (id) => (id ? readRatingsCache()[String(id)] || null : null);
const setCached = (id, patch) => {
  if (!id) return;
  const all = readRatingsCache();
  const cur = all[String(id)] || {};
  all[String(id)] = { ...cur, ...patch, _ts: Date.now() };
  writeRatingsCache(all);
};

export default function ListingModal({
  item,
  meId,
  onClose,
  onEdited,
  onDeleted,
  startInEdit,
}) {
  const navigate = useNavigate();
  const token = localStorage.getItem("token") || null;

  // robust current-user id
  const myId = (() => {
    const fromLS = Number(localStorage.getItem("userId"));
    if (Number.isFinite(fromLS) && fromLS > 0) return fromLS;
    const n = Number(meId);
    return Number.isFinite(n) && n > 0 ? n : null;
  })();

  const [localItem, setLocalItem] = useState(item);
  useEffect(() => setLocalItem(item), [item]);
  const view = localItem || item || {};

  /* images */
  const imgs = useMemo(
    () => (Array.isArray(view.images) ? view.images.map(toAbsoluteUrl) : []),
    [view]
  );
  const [i, setI] = useState(0);
  const wrap = (d) =>
    setI((v) => (imgs.length ? (v + d + imgs.length) % imgs.length : 0));

  /* owner detection (broad) */
  const rawOwner =
    view?.seller_user_id ??
    view?.owner_user_id ??
    view?.owner_id ??
    view?.user_id ??
    view?.userId ??
    view?.sellerId ??
    view?.created_by ??
    view?.createdBy ??
    view?.posted_by ??
    view?.postedBy ??
    view?.seller?.id ??
    view?.user?.id ??
    view?.owner?.id ??
    null;

  const sellerId = rawOwner != null ? Number(rawOwner) : null;
  const isOwner = !!myId && !!sellerId && Number(sellerId) === Number(myId);

  /* responsive + safe areas + keyboard inset */
  const contentRef = useRef(null);
  const [narrow, setNarrow] = useState(false);
  const [bottomPad, setBottomPad] = useState(0);
  const [kbInset, setKbInset] = useState(0); // visual keyboard height

  useEffect(() => {
    const el = contentRef.current;
    const probe = () => {
      const w =
        el?.clientWidth || window.innerWidth || document.documentElement.clientWidth;
      setNarrow(w < 740);

      // detect bottom nav height (best-effort)
      const nav =
        document.querySelector("[data-bottom-nav]") ||
        document.querySelector(".bottom-nav") ||
        document.querySelector("#bottom-nav") ||
        document.querySelector("#bottomNav");
      const cssVar = parseInt(
        getComputedStyle(document.documentElement)
          .getPropertyValue("--bottom-nav-h")
          .trim(),
        10
      ) || 0;
      const h = (nav && nav.offsetHeight) || cssVar || 72;
      setBottomPad(h);
    };
    probe();
    window.addEventListener("resize", probe);

    // keyboard / visual viewport
    const vv = window.visualViewport;
    const onVV = () => {
      if (!vv) return;
      const diff = Math.max(0, window.innerHeight - vv.height);
      setKbInset(diff); // grows when keyboard is open
    };
    if (vv) {
      vv.addEventListener("resize", onVV);
      vv.addEventListener("scroll", onVV);
      onVV();
    }

    return () => {
      window.removeEventListener("resize", probe);
      if (vv) {
        vv.removeEventListener("resize", onVV);
        vv.removeEventListener("scroll", onVV);
      }
    };
  }, []);

  /* close guards */
  const [editing, setEditing] = useState(Boolean(startInEdit && isOwner));
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    title: view.title || "",
    price: view.price ?? "",
    description: view.description || "",
    contact: view.contact || "",
    location: view.location || "",
    remove: [],
    addImages: [],
  });

  const hasChanges = () => {
    const base = {
      title: view.title || "",
      price: view.price ?? "",
      description: view.description || "",
      contact: view.contact || "",
      location: view.location || "",
    };
    const changed =
      base.title !== form.title ||
      String(base.price ?? "") !== String(form.price ?? "") ||
      base.description !== form.description ||
      base.contact !== form.contact ||
      base.location !== form.location;
    return (
      changed ||
      (form.remove?.length || 0) > 0 ||
      (form.addImages?.length || 0) > 0
    );
  };
  const safeClose = () => {
    if (editing && hasChanges() && !window.confirm("Discard unsaved changes?"))
      return;
    onClose?.();
  };

  /* url param + esc/back */
  useEffect(() => {
    const url = new URL(window.location.href);
    if (view?.id) {
      url.searchParams.set("listing", String(view.id));
      if (editing) url.searchParams.set("edit", "1");
      else url.searchParams.delete("edit");
      window.history.pushState(
        { listing: view.id, edit: editing ? 1 : 0 },
        "",
        url.toString()
      );
    }
    const onPop = () => safeClose();
    const onEsc = (e) => e.key === "Escape" && safeClose();
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onEsc);

    const params = new URLSearchParams(window.location.search);
    if (params.get("edit") === "1" && isOwner) setEditing(true);

    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onEsc);
      const clean = new URL(window.location.href);
      clean.searchParams.delete("listing");
      clean.searchParams.delete("edit");
      window.history.replaceState({}, "", clean.toString());
    };
  }, [view?.id, editing, isOwner]);

  /* arrow keys for photos */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "ArrowLeft") wrap(-1);
      if (e.key === "ArrowRight") wrap(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [imgs.length]);

  /* share */
  const copyLink = async () => {
    const url = new URL(window.location.href);
    if (view?.id) {
      url.searchParams.set("listing", String(view.id));
      if (editing) url.searchParams.set("edit", "1");
    }
    try {
      await navigator.clipboard.writeText(url.toString());
      alert("Link copied!");
    } catch {
      alert("Could not copy link");
    }
  };

  /* ratings / reviews state (prefill from cache if any) */
  const cached = useMemo(() => getCached(view?.id), [view?.id]);
  const [avg, setAvg] = useState(
    cached?.avg ??
      (typeof view.avg_rating === "number" ? view.avg_rating : null)
  );
  const [count, setCount] = useState(
    cached?.count ?? (Number(view.rating_count) || 0)
  );
  const [showReviews, setShowReviews] = useState(false);
  const [reviews, setReviews] = useState(cached?.reviews || []);
  const [reviewsBusy, setReviewsBusy] = useState(false);
  const [reviewsSupported, setReviewsSupported] = useState(true);

  // persist rating cache when these change
  useEffect(() => {
    if (!view?.id) return;
    setCached(view.id, { avg, count, reviews });
  }, [view?.id, avg, count, reviews]);

  // Normalize a single review into a consistent shape
  const normalizeReview = (rv) => {
    const user = rv.user || {
      id: rv.user_id ?? rv.author_id ?? null,
      username: rv.user_name ?? rv.username ?? rv.author ?? null,
      display_name: rv.display_name ?? rv.name ?? rv.user_full_name ?? null,
      avatar_url:
        rv.user_avatar_url ??
        rv.avatar_url ??
        rv.photo_url ??
        rv.profile_pic_url ??
        null,
    };
    return {
      id: rv.id ?? rv.review_id ?? `${user.id}-${rv.created_at || rv.ts || ""}`,
      rating: Number(rv.rating ?? rv.stars ?? rv.score ?? 0),
      comment: rv.comment ?? rv.text ?? rv.body ?? "",
      created_at: rv.created_at ?? rv.createdAt ?? rv.updated_at ?? rv.ts ?? null,
      user: {
        id: user.id,
        username: user.username,
        display_name: user.display_name || user.username || "User",
        avatar_url: toAbsoluteUrl(user.avatar_url),
      },
    };
  };

  // Load reviews + update summary
  const loadReviews = async () => {
    if (!view?.id) return;
    setReviewsBusy(true);
    try {
      const listURL = `${API_BASE}/api/market/listings/${view.id}/reviews?limit=100`;
      log("GET reviews for listing", view.id);
      const r = await fetch(listURL, {
        headers: {
          Accept: "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (r.status === 404) {
        setReviewsSupported(false);
        log("reviews endpoint 404 — falling back to cache only");
      } else if (r.ok) {
        const payload = await r.json().catch(() => []);
        const rawItems =
          (payload && (payload.reviews || payload.items || payload.data)) ||
          (Array.isArray(payload) ? payload : []);
        const normalized = rawItems.map(normalizeReview);
        setReviews(normalized);
        setReviewsSupported(true);
      }

      const aggURL = `${API_BASE}/api/market/listings/${view.id}/ratings`;
      log("GET ratings summary for listing", view.id);
      const agg = await fetch(aggURL, {
        headers: {
          Accept: "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (agg.ok) {
        const a = await agg.json().catch(() => ({}));
        const nextAvg =
          Number.isFinite(+a.avg) ? +a.avg :
          Number.isFinite(+a.average) ? +a.average :
          Number.isFinite(+a.avg_rating) ? +a.avg_rating :
          null;
        const nextCount =
          Number.isFinite(+a.count) ? +a.count :
          Number.isFinite(+a.rating_count) ? +a.rating_count :
          Number.isFinite(+a.total) ? +a.total :
          null;

        if ((nextCount ?? 0) > 0) {
          setAvg(nextAvg ?? avg);
          setCount(nextCount);
        } else if (reviews?.length) {
          const sum = reviews.reduce((s, x) => s + (Number(x.rating) || 0), 0);
          setAvg(sum / reviews.length);
          setCount(reviews.length);
        }
      }
    } finally {
      setReviewsBusy(false);
    }
  };

  // Load when the panel is opened
  useEffect(() => {
    if (showReviews) loadReviews();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showReviews, view?.id]);

  const [myRating, setMyRating] = useState(0);
  const [comment, setComment] = useState("");
  const [ratingBusy, setRatingBusy] = useState(false);

  const submitRating = async () => {
    if (!myRating) return alert("Tap stars to rate 1–5.");
    try {
      setRatingBusy(true);
      log("POST rate listing", `${API_BASE}/api/market/listings/${view.id}`, {
        rating: myRating,
        hasComment: !!comment,
      });

      const res = await postRating({
        target: "listing",
        id: view.id,
        rating: clamp(myRating, 1, 5),
        comment: comment?.trim() || undefined,
        token,
      });

      const serverAvg =
        Number.isFinite(+res?.avg) ? +res.avg :
        Number.isFinite(+res?.avg_rating) ? +res.avg_rating :
        Number.isFinite(+res?.average) ? +res.average :
        null;
      const serverCount =
        Number.isFinite(+res?.count) ? +res.count :
        Number.isFinite(+res?.rating_count) ? +res?.rating_count :
        null;

      if ((serverCount ?? 0) > 0) {
        setAvg(serverAvg ?? avg);
        setCount(serverCount);
      } else {
        const nextCount = (count || 0) + 1;
        const nextAvg = (Number(avg || 0) * (count || 0) + myRating) / nextCount;
        setAvg(nextAvg);
        setCount(nextCount);
      }

      const mine = {
        id: `local-${Date.now()}`,
        rating: myRating,
        comment: comment?.trim(),
        created_at: new Date().toISOString(),
        user: {
          id: myId || 0,
          display_name: "You",
          username: null,
          avatar_url: null,
        },
      };
      setReviews((curr) => [mine, ...curr]);

      alert("Thanks for rating!");
      setMyRating(0);
      setComment("");

      setShowReviews(true);
      await loadReviews();
    } catch (e) {
      alert(e.message || "Rating failed");
    } finally {
      setRatingBusy(false);
    }
  };

  /* edit sync */
  useEffect(() => {
    setForm({
      title: view.title || "",
      price: view.price ?? "",
      description: view.description || "",
      contact: view.contact || "",
      location: view.location || "",
      remove: [],
      addImages: [],
    });
  }, [view.id]);

  // preview picked images
  const [previews, setPreviews] = useState([]);
  useEffect(() => {
    (previews || []).forEach((u) => URL.revokeObjectURL(u));
    const next = (form.addImages || []).map((f) => URL.createObjectURL(f));
    setPreviews(next);
    return () => next.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.addImages?.length]);

  const onPickAdd = (e) =>
    setForm((f) => ({ ...f, addImages: Array.from(e.target.files || []) }));
  const removeNewPreview = (idx) =>
    setForm((f) => ({
      ...f,
      addImages: (f.addImages || []).filter((_, i) => i !== idx),
    }));

  const saveEdit = async () => {
    try {
      setBusy(true);
      const fd = new FormData();
      const priceVal =
        String(form.price).trim() === ""
          ? ""
          : Number.isFinite(Number(form.price))
          ? String(form.price)
          : String(
              parseFloat(String(form.price).replace(/[^\d.]/g, "")) || ""
            );
      fd.append("title", form.title || "");
      fd.append("price", priceVal);
      fd.append("description", form.description || "");
      fd.append("contact", form.contact || "");
      fd.append("location", form.location || "");
      if (form.remove.length) fd.append("remove", JSON.stringify(form.remove));
      (form.addImages || []).forEach((f) => fd.append("images", f));

      const r = await fetch(`${API_BASE}/api/market/listings/${view.id}`, {
        method: "PATCH",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const text = await r.text();
      if (!r.ok) throw new Error(text || "Update failed");
      let updated;
      try {
        updated = JSON.parse(text);
      } catch {
        updated = {
          ...view,
          title: form.title,
          price: priceVal === "" ? null : Number(priceVal),
          description: form.description,
          contact: form.contact,
          location: form.location,
          images: imgs.filter((src) => !form.remove.includes(src)),
        };
      }
      onEdited?.(updated);
      setLocalItem(updated);
      setEditing(false);
      setForm((f) => ({ ...f, remove: [], addImages: [] }));
      alert("Listing updated.");
    } catch (e) {
      alert(e.message || "Update failed");
    } finally {
      setBusy(false);
    }
  };

  const deleteListing = async () => {
    if (!window.confirm("Delete this listing?")) return;
    try {
      setBusy(true);
      const r = await fetch(`${API_BASE}/api/market/listings/${view.id}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const t = await r.text();
      if (!r.ok) throw new Error(t || "Delete failed");
      onDeleted?.(view.id);
      onClose?.();
    } catch (e) {
      alert(e.message || "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  /* chat */
  const contact = parseContact(view?.contact);
  const goToChat = () => {
    if (sellerId && !(myId && Number(sellerId) === Number(myId))) {
      if (!token) return navigate("/login");
      return navigate(
        `/chat/${sellerId}?from=listing&listingId=${encodeURIComponent(
          view.id
        )}`
      );
    }
    if (sellerId && myId && Number(sellerId) === Number(myId)) {
      return alert("This is your listing.");
    }
    if (contact.phone) return (window.location.href = `sms:${contact.phone}`);
    if (contact.email) return (window.location.href = `mailto:${contact.email}`);
    if (contact.url)
      return window.open(contact.url, "_blank", "noopener,noreferrer");
    alert("Seller not available.");
  };

  /* saved */
  const [saved, setSaved] = useState(() => getSavedSet().has(String(view.id)));
  useEffect(() => setSaved(getSavedSet().has(String(view.id))), [view.id]);
  const toggleSave = async () => {
    const set = getSavedSet();
    const key = String(view.id);
    let nowSaved;
    if (set.has(key)) {
      set.delete(key);
      nowSaved = false;
    } else {
      set.add(key);
      nowSaved = true;
    }
    setSavedSet(set);
    setSaved(nowSaved);
    try {
      window.dispatchEvent(
        new CustomEvent("market:saved-changed", {
          detail: { id: view.id, saved: nowSaved },
        })
      );
    } catch {}
    if (nowSaved) {
      try {
        localStorage.setItem("market_active_tab", "saved");
      } catch {}
    }
    if (token) {
      try {
        const method = nowSaved ? "POST" : "DELETE";
        await fetch(`${API_BASE}/api/market/listings/${view.id}/save`, {
          method,
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {}
    }
  };

  const saveBtnStyle = (active) => ({
    ...styles.iconBtn,
    border: active ? "1.5px solid #0ea5e9" : "1px solid #e5e7eb",
    background: active ? "#e0f2fe" : styles.iconBtn?.background || "transparent",
    color: active ? "#0ea5e9" : styles.iconBtn?.color || "inherit",
  });

  /* seller mini profile (best-effort) */
  const [seller, setSeller] = useState(null);
  useEffect(() => {
    let cancelled = false;
    if (!sellerId) {
      setSeller(null);
      return;
    }
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/api/users/${sellerId}`);
        if (r.ok) {
          const u = await r.json();
          if (!cancelled) {
            setSeller({
              id: u.id,
              username: u.username || null,
              display_name:
                u.display_name || u.full_name || u.name || u.username || null,
              avatar_url:
                toAbsoluteUrl(
                  u.avatar_url ||
                    u.profile_pic ||
                    u.photo_url ||
                    u.image_url ||
                    u.profile_pic_url
                ) || null,
            });
          }
        } else {
          if (!cancelled)
            setSeller({
              id: sellerId,
              username: view.seller_username || null,
              display_name: view.seller_name || null,
              avatar_url:
                toAbsoluteUrl(
                  view.seller_avatar_url || view.seller_profile_pic
                ) || null,
            });
        }
      } catch {
        if (!cancelled)
          setSeller({
            id: sellerId,
            username: view.seller_username || null,
            display_name: view.seller_name || null,
            avatar_url:
              toAbsoluteUrl(
                view.seller_avatar_url || view.seller_profile_pic
              ) || null,
          });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sellerId, view.seller_username, view.seller_name, view.seller_avatar_url, view.seller_profile_pic]);

  /** Navigate to seller profile */
  const goToSellerProfile = (e) => {
    e?.stopPropagation?.();
    if (!sellerId) return;

    if (myId && Number(sellerId) === Number(myId)) {
      onClose?.();
      setTimeout(() => navigate("/profile"), 0);
      return;
    }
    try {
      const clean = new URL(window.location.href);
      clean.searchParams.delete("listing");
      clean.searchParams.delete("edit");
      window.history.replaceState({}, "", clean.toString());
    } catch {}
    onClose?.();
    setTimeout(() => {
      navigate(`/profile/${encodeURIComponent(String(sellerId))}`);
    }, 0);
  };

  /* layout constants */
  const TOP_BAR_H = 56;
  const showTopBar = !narrow; // hide modal top bar on mobile

  const titleRef = useRef(null);
  useEffect(() => {
    if (editing) titleRef.current?.focus();
  }, [editing]);

  /* ---------- render ---------- */
  return (
    <div
      style={{
        ...styles.lbBackdrop,
        backdropFilter: "blur(2px)",
        background: "rgba(0,0,0,0.45)",
        zIndex: 2000,
      }}
      onClick={safeClose}
    >
      <div
        ref={contentRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          ...styles.lbContent,
          width: narrow ? "100vw" : "min(1100px, 96vw)",
          height: narrow ? "100dvh" : "min(92vh, 1040px)",
          borderRadius: narrow ? 0 : (styles.lbContent?.borderRadius || 12),
          display: "grid",
          gridTemplateRows: showTopBar ? `${TOP_BAR_H}px 1fr` : "1fr",
          gap: 8,
          paddingTop: showTopBar ? 0 : "env(safe-area-inset-top)", // when no top bar, clear the notch
        }}
      >
        {/* Floating back button on mobile */}
        {narrow && (
          <button
            onClick={safeClose}
            aria-label="Back"
            style={{
              position: "fixed",
              top: "calc(env(safe-area-inset-top) + 10px)",
              left: 10,
              zIndex: 5,
              background: "#fff",
              border: "1px solid #e5e7eb",
              borderRadius: 999,
              padding: "8px 12px",
              fontWeight: 700,
              boxShadow: "0 2px 12px rgba(0,0,0,.12)",
            }}
          >
            ← Back
          </button>
        )}

        {/* Top bar (desktop only) */}
        {showTopBar && (
          <div
            style={{
              ...styles.lbTopBar,
              position: "sticky",
              top: 0,
              zIndex: 3,
              background: "#fff",
              borderBottom: "1px solid #e5e7eb",
              height: TOP_BAR_H,
            }}
          >
            <button className="backBtn" style={{ ...styles.ghostBtn, paddingInline: 10 }} onClick={safeClose}>
              ← Back
            </button>
            <div
              style={{
                fontWeight: 800,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {view.title || "Listing"}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {isOwner && !editing && (
                <button style={styles.ghostBtn} onClick={() => setEditing(true)}>
                  Edit
                </button>
              )}
              <button style={styles.lbClose} onClick={safeClose} aria-label="Close">
                ✕
              </button>
            </div>
          </div>
        )}

        {/* Main area */}
        <div
          style={{
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: narrow
              ? "1fr"
              : "minmax(0,1.05fr) minmax(0,0.95fr)",
            alignItems: "stretch",
            gap: 16,
          }}
        >
          {/* Photos */}
          <div
            style={{
              ...styles.lbLeft,
              minHeight: 0,
              display: "grid",
              gridTemplateRows: "1fr auto",
              gap: 8,
            }}
          >
            <div style={{ ...styles.carousel, minHeight: 0 }}>
              {imgs.length > 0 ? (
                <img
                  src={imgs[i]}
                  alt=""
                  style={{ ...styles.carouselImg, height: "100%" }}
                  draggable={false}
                />
              ) : (
                <div style={styles.carouselEmpty}>No photos</div>
              )}
              {imgs.length > 1 && (
                <div style={styles.lbControls}>
                  <button style={styles.lbBtn} onClick={() => wrap(-1)} aria-label="Previous photo">
                    ‹
                  </button>
                  <div style={styles.lbDots}>
                    {imgs.map((_, idx) => (
                      <span
                        key={idx}
                        style={{
                          ...styles.lbDot,
                          ...(idx === i ? styles.lbDotActive : {}),
                        }}
                      />
                    ))}
                  </div>
                  <button style={styles.lbBtn} onClick={() => wrap(1)} aria-label="Next photo">
                    ›
                  </button>
                </div>
              )}
            </div>
            {imgs.length > 1 && (
              <div style={styles.thumbStrip}>
                {imgs.map((src, idx) => (
                  <button
                    key={src + idx}
                    onClick={() => setI(idx)}
                    style={{
                      ...styles.thumbBtn,
                      ...(idx === i ? styles.thumbBtnActive : {}),
                    }}
                    aria-label={`Image ${idx + 1}`}
                  >
                    <img src={src} alt="" style={styles.thumbImg} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Details */}
          <div
            style={{
              ...styles.lbRight,
              minWidth: 0,
              minHeight: 0,
              overflow: "auto",
              paddingRight: 4,
             // Always clear the bottom nav using the published var, plus keyboard/safe-area.
              paddingBottom: `calc(var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom) + ${Math.max(
                  16,
                  kbInset
                )}px)`,
              overscrollBehavior: "contain",
            }}
          >
            {/* Price / meta header — NOT sticky */}
            <div
              style={{
                ...styles.detailHead,
                position: "static",
                background: "#fff",
                paddingBlock: 6,
              }}
            >
              <div style={styles.detailPrice}>{displayPrice(view.price)}</div>
              <div style={styles.detailSub}>
                <span>📍 {view.location || "—"}</span>
                {view.created_at || view.createdAt ? (
                  <>
                    <span style={{ opacity: 0.35 }}> • </span>
                    <span>{fmtDateAgo(view.created_at || view.createdAt)}</span>
                  </>
                ) : null}
              </div>
            </div>

            <div
   className="quickRow"
   style={{
     ...styles.quickRow,
     gap: 8,
     flexWrap: "wrap",
     position: "sticky",
     bottom: "calc(var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom))",
     background: "#ffffffee",
     backdropFilter: "saturate(160%) blur(8px)",
     padding: "8px 6px",
     margin: "4px -6px 0",       // pull full-width look in the column
     border: "1px solid #e5e7eb",
     borderRadius: 12,
     zIndex: 1,
   }}
 >
              {!isOwner && (
                <button style={styles.primaryBtn} onClick={goToChat}>
                  Message seller
                </button>
              )}
              <button
                aria-pressed={saved}
                style={saveBtnStyle(saved)}
                onClick={toggleSave}
              >
                {saved ? "♥ Saved" : "♡ Save"}
              </button>
              <button style={styles.ghostBtn} onClick={copyLink}>
                Share
              </button>
              {isOwner && (
                <>
                  {!editing && (
                    <button
                      style={styles.ghostBtn}
                      onClick={() => setEditing(true)}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    style={styles.dangerBtn}
                    onClick={deleteListing}
                    disabled={busy}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>

            {/* Seller card */}
            <div style={styles.sectionCard}>
              <div style={styles.sectionTitle}>Seller</div>
              <div
                style={{
                  ...styles.sectionBody,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  paddingTop: 6,
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={goToSellerProfile}
                  onKeyDown={(e) => (e.key === "Enter" ? goToSellerProfile(e) : null)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    cursor: sellerId ? "pointer" : "default",
                  }}
                >
                  <Avatar
                    src={seller?.avatar_url}
                    name={seller?.display_name || seller?.username || "User"}
                  />
                  <div style={{ lineHeight: 1.2 }}>
                    <div style={{ fontWeight: 800 }}>
                      {seller?.display_name || seller?.username || "—"}
                    </div>
                    {seller?.username && (
                      <div style={{ fontSize: 12, color: "#64748b" }}>
                        @{seller.username}
                      </div>
                    )}
                  </div>
                </div>
                {sellerId && (
                  <button
                    style={styles.ghostBtn}
                    onClick={(e) => goToSellerProfile(e)}
                    title="View profile"
                  >
                    View profile ↗
                  </button>
                )}
              </div>
            </div>

            {view.description && (
              <div style={styles.sectionCard}>
                <div style={styles.sectionTitle}>Description</div>
                <div style={styles.sectionBody}>{view.description}</div>
              </div>
            )}

            {view.location && (
              <div style={styles.sectionCard}>
                <div style={styles.sectionTitle}>Seller location</div>
                <div style={styles.sectionBody}>📍 {view.location}</div>
              </div>
            )}

            {/* Ratings + write a review */}
            <div style={styles.rateBlock}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <b>Rating</b>
                <Stars value={avg || 0} />
                <span style={{ color: "#64748b", fontSize: 12 }}>
                  {avg ? `${avg.toFixed(1)} • ` : ""}
                  {count || 0} rating{(count || 0) === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!showReviews) loadReviews(); // load on first open
                    setShowReviews((v) => !v);
                  }}
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "#0ea5e9",
                    textDecoration: "underline",
                    cursor: "pointer",
                    padding: 0,
                    fontSize: 13,
                  }}
                >
                  {showReviews ? "Hide reviews" : "View reviews"}
                </button>
              </div>

              {!reviewsSupported && showReviews && (
                <div style={{ marginTop: 6, color: "#64748b", fontSize: 13 }}>
                  Reviews list isn’t available on this server yet. Your rating still
                  counts toward the average.
                </div>
              )}

              <div style={{ marginTop: 8 }}>
                <StarInput value={myRating} onChange={setMyRating} />
              </div>
              <textarea
                rows={2}
                placeholder="Optional comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                style={{
                  ...styles.textarea,
                  marginTop: 6,
                  fontSize: IOS_INPUT_FONT_PX,
                  WebkitTextSizeAdjust: "100%",
                  WebkitAppearance: "none",
                }}
              />
              <button
                disabled={ratingBusy}
                onClick={submitRating}
                style={styles.primaryBtn}
              >
                {ratingBusy ? "Submitting…" : "Submit rating"}
              </button>

              {/* Reviews list */}
              {showReviews && (
                <div style={{ marginTop: 12 }}>
                  {reviewsBusy ? (
                    <div style={{ color: "#64748b" }}>Loading…</div>
                  ) : reviews.length === 0 ? (
                    <div style={{ color: "#64748b" }}>
                      No reviews yet — be the first!
                    </div>
                  ) : (
                    <div style={{ display: "grid", gap: 12 }}>
                      {reviews.map((r) => (
                        <div
                          key={r.id || `${r.user?.id}-${r.created_at}`}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "auto 1fr",
                            gap: 10,
                            alignItems: "start",
                          }}
                        >
                          <Avatar
                            src={r.user?.avatar_url}
                            name={r.user?.display_name || r.user?.username}
                            size={36}
                          />
                          <div>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                                flexWrap: "wrap",
                              }}
                            >
                              <strong>
                                {r.user?.display_name ||
                                  r.user?.username ||
                                  "User"}
                              </strong>
                              <Stars value={r.rating} />
                              <span style={{ color: "#64748b", fontSize: 12 }}>
                                {fmtDateAgo(r.created_at)}
                              </span>
                            </div>
                            {r.comment && (
                              <div style={{ marginTop: 2 }}>{r.comment}</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ----- Edit panel (inside scroll column) ----- */}
            {editing && (
              <div id="edit-panel" style={{ padding: 12, borderTop: "1px solid #e5e7eb", marginTop: 12, background: "#fff", borderRadius: 10 }}>
                <div style={{ display: "grid", gap: 8 }}>
                  <input
                    ref={titleRef}
                    style={{
                      ...styles.input,
                      fontSize: IOS_INPUT_FONT_PX,
                      WebkitTextSizeAdjust: "100%",
                      WebkitAppearance: "none",
                    }}
                    placeholder="Title"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                  />
                  <input
                    style={{
                      ...styles.input,
                      fontSize: IOS_INPUT_FONT_PX,
                      WebkitTextSizeAdjust: "100%",
                      WebkitAppearance: "none",
                    }}
                    placeholder="Price"
                    value={form.price}
                    inputMode="decimal"
                    onChange={(e) =>
                      setForm({
                        ...form,
                        price: e.target.value.replace(/[^\d.]/g, ""),
                      })
                    }
                  />
                  <input
                    style={{
                      ...styles.input,
                      fontSize: IOS_INPUT_FONT_PX,
                      WebkitTextSizeAdjust: "100%",
                      WebkitAppearance: "none",
                    }}
                    placeholder="Location"
                    value={form.location}
                    onChange={(e) =>
                      setForm({ ...form, location: e.target.value })
                    }
                  />
                  <textarea
                    style={{
                      ...styles.textarea,
                      fontSize: IOS_INPUT_FONT_PX,
                      WebkitTextSizeAdjust: "100%",
                      WebkitAppearance: "none",
                    }}
                    rows={3}
                    placeholder="Description"
                    value={form.description}
                    onChange={(e) =>
                      setForm({ ...form, description: e.target.value })
                    }
                  />
                  <input
                    style={{
                      ...styles.input,
                      fontSize: IOS_INPUT_FONT_PX,
                      WebkitTextSizeAdjust: "100%",
                      WebkitAppearance: "none",
                    }}
                    placeholder="Contact (phone / email / link)"
                    value={form.contact}
                    onChange={(e) =>
                      setForm({ ...form, contact: e.target.value })
                    }
                  />

                  {imgs.length > 0 && (
                    <div style={{ fontSize: 13 }}>
                      Remove images:
                      <div
                        style={{
                          display: "flex",
                          gap: 8,
                          flexWrap: "wrap",
                          marginTop: 6,
                        }}
                      >
                        {imgs.map((src) => {
                          const checked = form.remove.includes(src);
                          return (
                            <label key={src} style={styles.removeBox}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setForm((f) => ({
                                    ...f,
                                    remove: e.target.checked
                                      ? [...f.remove, src]
                                      : f.remove.filter((u) => u !== src),
                                  }))
                                }
                              />
                              <img
                                src={src}
                                alt="to-remove"
                                width={64}
                                height={64}
                                style={{
                                  objectFit: "cover",
                                  borderRadius: 8,
                                  imageOrientation: "from-image",
                                }}
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div style={{ display: "grid", gap: 6 }}>
                    <div style={{ fontSize: 13, color: "#555" }}>Add photos</div>
                    <input
  type="file"
  accept="image/*,.heic,.HEIC,.heif,.HEIF"
  multiple
  onChange={onPickAdd}
  style={styles.file}
/>

                    {!!previews.length && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {previews.map((src, idx) => (
                          <div key={src} style={{ position: "relative" }}>
                            <img
                              src={src}
                              alt="new"
                              width={64}
                              height={64}
                              style={{ objectFit: "cover", borderRadius: 8 }}
                            />
                            <button
                              type="button"
                              aria-label="Remove"
                              onClick={() => removeNewPreview(idx)}
                              style={{
                                position: "absolute",
                                top: -6,
                                right: -6,
                                width: 22,
                                height: 22,
                                borderRadius: 999,
                                border: "1px solid #e5e7eb",
                                background: "#fff",
                                cursor: "pointer",
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Sticky actions inside the scroll area */}
                  <div
    style={{
      position: "sticky",
      bottom: 0,
      zIndex: 2,
      background: "linear-gradient(180deg, rgba(255,255,255,0) 0px, #fff 24px)",
      paddingTop: 16,
      paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)",
    }}
  >
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={saveEdit} style={styles.primaryBtn} disabled={busy}>
                        {busy ? "Saving…" : "Save"}
                      </button>
                      <button
                        onClick={() => {
                          if (hasChanges() && !window.confirm("Discard unsaved changes?")) return;
                          setEditing(false);
                          setForm({
                            title: view.title || "",
                            price: view.price ?? "",
                            description: view.description || "",
                            contact: view.contact || "",
                            location: view.location || "",
                            remove: [],
                            addImages: [],
                          });
                        }}
                        style={styles.ghostBtn}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {/* ----- end Edit panel ----- */}
          </div>
        </div>
      </div>
    </div>
  );
}
