import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import styles from "./styles";
import { API_BASE } from "./utils";

export default function MarketCreateForm({ onCreated, token }) {
  const navigate = useNavigate();

  // ────────────────────────── local nav UI (inline) ──────────────────────────
  const ui = {
    wrap: { maxWidth: 1120, margin: "0 auto", padding: "12px 16px 40px" },
    topbar: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
      marginBottom: 12,
    },
    segs: {
      display: "inline-flex",
      gap: 8,
      background: "#fff",
      border: "1px solid #e5e7eb",
      borderRadius: 999,
      padding: 4,
      boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
    },
    seg: {
      border: 0,
      background: "transparent",
      padding: "8px 14px",
      borderRadius: 999,
      cursor: "pointer",
      fontWeight: 700,
      color: "#334155",
    },
    segActive: { background: "#0ea5e9", color: "#fff" },
    mapBtn: {
      border: "1px solid #e5e7eb",
      background: "#fff",
      borderRadius: 999,
      padding: "8px 12px",
      fontWeight: 700,
      cursor: "pointer",
    },
  };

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

  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    try {
      setBusy(true);
      const fd = new FormData();
      fd.append("title", newGear.title);
      if (newGear.price) fd.append("price", newGear.price);
      if (newGear.description) fd.append("description", newGear.description);
      if (newGear.contact) fd.append("contact", newGear.contact);
      if (newGear.location) fd.append("location", newGear.location);
      (newGear.images || []).forEach((f) => fd.append("images", f));

      const r = await fetch(`${API_BASE}/api/market/listings`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      if (!r.ok) throw new Error((await r.text().catch(() => "")) || "Server error");

      const item = await r.json();
      onCreated?.(item);
      setNewGear({
        title: "",
        price: "",
        description: "",
        contact: "",
        images: [],
        location: "",
      });
      alert("Listing posted!");
    } catch (e2) {
      setErr(e2.message || "Failed to post listing.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={ui.wrap}>
      {/* ───────── Marketplace tabs (match Nearby Shops) ───────── */}
      <div style={ui.topbar}>
        <div role="tablist" aria-label="Marketplace sections" style={ui.segs}>
          <button role="tab" aria-selected="false" style={ui.seg} onClick={() => navigate("/shops")}>
            Nearby Shops
          </button>
          <button role="tab" aria-selected="false" style={ui.seg} onClick={() => navigate("/shops/submit")}>
            List a Shop
          </button>
          <button role="tab" aria-selected="true" style={{ ...ui.seg, ...ui.segActive }} onClick={() => navigate("/market")}>
            Marketplace
          </button>
        </div>
        <button style={ui.mapBtn} onClick={() => navigate("/surfmap")}>🗺️ Open Map</button>
      </div>

      {/* ───────── Post a listing form ───────── */}
      <details style={styles.marketCard} open>
        <summary style={styles.summary}>Post a listing</summary>
        <form onSubmit={submit} style={styles.marketForm}>
          <input
            required
            placeholder="Item title (e.g., 6'2'' shortboard)"
            value={newGear.title}
            onChange={(e) => setNewGear((g) => ({ ...g, title: e.target.value }))}
            style={styles.input}
          />
          <input
            placeholder="Price (USD)"
            value={newGear.price}
            inputMode="numeric"
            onChange={(e) => setNewGear((g) => ({ ...g, price: e.target.value.replace(/[^\d.]/g, "") }))}
            style={styles.input}
          />
          <input
            placeholder="Location (optional)"
            value={newGear.location}
            onChange={(e) => setNewGear((g) => ({ ...g, location: e.target.value }))}
            style={styles.input}
          />
          <textarea
            placeholder="Description"
            rows={3}
            value={newGear.description}
            onChange={(e) => setNewGear((g) => ({ ...g, description: e.target.value }))}
            style={styles.textarea}
          />
          <input
            placeholder="Contact (email/phone/IG)"
            value={newGear.contact}
            onChange={(e) => setNewGear((g) => ({ ...g, contact: e.target.value }))}
            style={styles.input}
          />

          <div style={{ display: "grid", gap: 6 }}>
            <div style={{ fontSize: 13, color: "#555" }}>Photos (you can select multiple)</div>
            <input
              type="file"
              accept="image/*,.heic,.HEIC,.heif,.HEIF"
              multiple
              capture="environment"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                setNewGear((g) => ({ ...g, images: files }));
              }}
              style={styles.file}
            />
            {!!newGear.images?.length && (
              <div style={styles.previewRow}>
                {newGear.images.map((f, i) => {
                  const isHeic = /heic|heif/i.test(f.name) || /heic|heif/i.test(f.type);
                  const src = !isHeic ? URL.createObjectURL(f) : null;
                  return (
                    <div key={i} style={styles.previewChip}>
                      {src ? (
                        <img src={src} alt="" width={84} height={84} style={styles.previewImg} loading="lazy" />
                      ) : (
                        <div style={styles.previewHeic}>HEIC – preview not supported</div>
                      )}
                      <button
                        type="button"
                        title="Remove"
                        onClick={() =>
                          setNewGear((g) => ({ ...g, images: g.images.filter((_, idx) => idx !== i) }))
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

          <button type="submit" style={styles.primaryBtn} disabled={busy}>
            {busy ? "Posting…" : "Post listing"}
          </button>
          {err && <div style={styles.error}>❌ {err}</div>}
        </form>
      </details>
    </div>
  );
}
