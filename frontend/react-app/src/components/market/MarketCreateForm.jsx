// src/components/market/MarketCreateForm.jsx
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import TopTabs from "./TopTabs";
import styles from "./styles";
import { API_BASE } from "./utils";

const IOS_INPUT_FONT = 17; // prevent iOS Safari auto-zoom on focus

export default function MarketCreateForm({ onCreated, token }) {
  const navigate = useNavigate();

  const [newGear, setNewGear] = useState({
    title: "",
    price: "",
    description: "",
    contact: "",
    images: [],
    location: "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Keyboard-aware inset (visualViewport height drop when keyboard shows)
  const [kbInset, setKbInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    const onVV = () => {
      if (!vv) return;
      const diff = Math.max(0, window.innerHeight - vv.height);
      setKbInset(diff);
    };
    if (vv) {
      vv.addEventListener("resize", onVV);
      vv.addEventListener("scroll", onVV);
      onVV();
    }
    return () => {
      if (vv) {
        vv.removeEventListener("resize", onVV);
        vv.removeEventListener("scroll", onVV);
      }
    };
  }, []);

  // Preview object URLs (skip HEIC/HEIF which Safari won’t preview)
  const [previews, setPreviews] = useState([]);
  useEffect(() => {
    previews.forEach((u) => URL.revokeObjectURL(u));
    const urls = (newGear.images || [])
      .filter((f) => !/heic|heif/i.test(f.name || f.type))
      .map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [newGear.images]);

  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    if (!newGear.title.trim()) {
      setErr("Please enter a title.");
      return;
    }
    try {
      setBusy(true);
      const fd = new FormData();
      fd.append("title", newGear.title.trim());
      if (newGear.price !== "") fd.append("price", String(newGear.price));
      if (newGear.description) fd.append("description", newGear.description.trim());
      if (newGear.contact) fd.append("contact", newGear.contact.trim());
      if (newGear.location) fd.append("location", newGear.location.trim());
      (newGear.images || []).forEach((f) => fd.append("images", f));

      const r = await fetch(`${API_BASE}/api/market/listings`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const text = await r.text().catch(() => "");
      if (!r.ok) throw new Error(text || "Server error");

      let item = {};
      try {
        item = JSON.parse(text);
      } catch {}
      onCreated?.(item);

      setNewGear({
        title: "",
        price: "",
        description: "",
        contact: "",
        images: [],
        location: "",
      });
      setPreviews([]);
      alert("Listing posted!");
    } catch (e2) {
      setErr(e2.message || "Failed to post listing.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ background: "#f8fafc", minHeight: "100dvh" }}>
      {/* Sticky top tabs with notch padding; hide the Open Map button here */}
      <TopTabs hideOpenMap />

      <div
        style={{
          maxWidth: 1120,
          margin: "0 auto",
          padding: "12px 12px",
          paddingTop: "calc(env(safe-area-inset-top) + 12px)",
        }}
      >
        {/* ───────── Post a listing form ───────── */}
        <details style={{ ...styles.marketCard, maxWidth: 680, margin: "0 auto" }} open>
          <summary style={styles.summary}>Post a listing</summary>

          {/* Pad the form body so its end clears the bottom nav + home indicator + keyboard */}
          <form
            onSubmit={submit}
            style={{
              ...styles.marketForm,
              paddingBottom: `calc(var(--bottom-nav-h, 72px) + env(safe-area-inset-bottom) + ${Math.max(
                16,
                kbInset
              )}px)`,
            }}
          >
            <input
              required
              placeholder={`Item title (e.g., 6'2" shortboard)`}
              value={newGear.title}
              onChange={(e) =>
                setNewGear((g) => ({ ...g, title: e.target.value }))
              }
              style={{
                ...styles.input,
                fontSize: IOS_INPUT_FONT,
                WebkitTextSizeAdjust: "100%",
                WebkitAppearance: "none",
                autoComplete: "off",
              }}
            />

            <input
              placeholder="Price (USD)"
              inputMode="decimal"
              value={newGear.price}
              onChange={(e) =>
                setNewGear((g) => ({
                  ...g,
                  price: e.target.value.replace(/[^\d.]/g, ""),
                }))
              }
              style={{
                ...styles.input,
                fontSize: IOS_INPUT_FONT,
                WebkitTextSizeAdjust: "100%",
                WebkitAppearance: "none",
              }}
            />

            <input
              placeholder="Location (optional)"
              value={newGear.location}
              onChange={(e) =>
                setNewGear((g) => ({ ...g, location: e.target.value }))
              }
              style={{
                ...styles.input,
                fontSize: IOS_INPUT_FONT,
                WebkitTextSizeAdjust: "100%",
                WebkitAppearance: "none",
              }}
            />

            <textarea
              placeholder="Description"
              rows={3}
              value={newGear.description}
              onChange={(e) =>
                setNewGear((g) => ({ ...g, description: e.target.value }))
              }
              style={{
                ...styles.textarea,
                fontSize: IOS_INPUT_FONT,
                WebkitTextSizeAdjust: "100%",
                WebkitAppearance: "none",
              }}
            />

            <input
              placeholder="Contact (email/phone/IG)"
              value={newGear.contact}
              onChange={(e) =>
                setNewGear((g) => ({ ...g, contact: e.target.value }))
              }
              style={{
                ...styles.input,
                fontSize: IOS_INPUT_FONT,
                WebkitTextSizeAdjust: "100%",
                WebkitAppearance: "none",
              }}
            />

            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ fontSize: 13, color: "#555" }}>
                Photos (you can select multiple)
              </div>
              <input
                type="file"
                accept="image/*,.heic,.HEIC,.heif,.HEIF"
                multiple
                // No "capture" attribute so iOS offers the photo library like your upload page
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  setNewGear((g) => ({ ...g, images: files }));
                }}
                style={styles.file}
              />

              {!!newGear.images?.length && (
                <div style={styles.previewRow}>
                  {newGear.images.map((f, i) => {
                    const isHeic =
                      /heic|heif/i.test(f.name) || /heic|heif/i.test(f.type);
                    const src = !isHeic ? previews[i] || null : null;
                    return (
                      <div key={i} style={styles.previewChip}>
                        {src ? (
                          <img
                            src={src}
                            alt=""
                            width={84}
                            height={84}
                            style={styles.previewImg}
                            loading="lazy"
                          />
                        ) : (
                          <div style={styles.previewHeic}>
                            HEIC – preview not supported
                          </div>
                        )}
                        <button
                          type="button"
                          title="Remove"
                          onClick={() =>
                            setNewGear((g) => ({
                              ...g,
                              images: g.images.filter((_, idx) => idx !== i),
                            }))
                          }
                          style={styles.previewX}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sticky submit that stays above the bottom nav / home bar */}
            <div
              style={{
                position: "sticky",
                bottom: 0,
                marginTop: 8,
                paddingTop: 10,
                background:
                  "linear-gradient(180deg, rgba(255,255,255,0) 0px, #fff 22px)",
                // we don't need to add the nav height here as long as the form has paddingBottom,
                // but a small safe-area pad helps the last button breathe
                paddingBottom: "calc(env(safe-area-inset-bottom) + 6px)",
                zIndex: 1,
              }}
            >
              <button type="submit" style={styles.primaryBtn} disabled={busy}>
                {busy ? "Posting…" : "Post listing"}
              </button>
              {err && <div style={styles.error}>❌ {err}</div>}
            </div>
          </form>
        </details>
      </div>
    </div>
  );
}
