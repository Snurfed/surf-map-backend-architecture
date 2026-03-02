// src/components/market/ShopCard.jsx
import React from "react";
import styles from "./styles";
import { mapsLink, phoneLink, toAbsoluteUrl, websiteHost } from "./utils";

function StopBubble({ children, ...rest }) {
  return (
    <a
      {...rest}
      onClick={(e) => {
        e.stopPropagation();
        rest.onClick && rest.onClick(e);
      }}
    >
      {children}
    </a>
  );
}

export default function ShopCard({
  shop,
  onOpen,
  onEdit,
  onDelete,
  isOwner,
  editing,
  shopEdit,
  setShopEdit,
  saveEdit,
  cancelEdit,
  setLogo,
  onMessage,
}) {
  return (
    <div role="button" onClick={onOpen} style={{ cursor: "pointer" }}>
      <div style={{ display: "grid", gridTemplateColumns: "64px 1fr", gap: 12 }}>
        <img
          src={
            toAbsoluteUrl(shop.logo_url) ||
            "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg"
          }
          alt={`${shop.name} logo`}
          width={64}
          height={64}
          style={{
            objectFit: "cover",
            borderRadius: 12,
            border: "1px solid #eee",
            imageOrientation: "from-image",
          }}
          loading="lazy"
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{shop.name}</div>
          {shop.address && (
            <div style={{ color: "#444", fontSize: 13, marginTop: 2 }}>{shop.address}</div>
          )}
          {shop.hours && (
            <div style={{ color: "#0b6b4d", fontSize: 12, marginTop: 2 }}>Hours: {shop.hours}</div>
          )}

          <div
            style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            {shop.website_url && (
              <StopBubble
                href={shop.website_url}
                target="_blank"
                rel="sponsored noopener nofollow"
                style={styles.linkBtn}
              >
                Visit {websiteHost(shop.website_url)} ↗
              </StopBubble>
            )}
            {shop.phone && (
              <StopBubble href={phoneLink(shop.phone)} style={styles.ghostBtn}>
                Call
              </StopBubble>
            )}
            {typeof shop.lat === "number" && typeof shop.lng === "number" && (
              <StopBubble
                href={mapsLink(shop.lat, shop.lng, shop.name)}
                target="_blank"
                rel="noopener"
                style={styles.ghostBtn}
              >
                Open in Maps
              </StopBubble>
            )}
            <button className="viewMoreBtn" style={styles.ghostBtn} onClick={onOpen}>
              View details
            </button>
            <button className="messageShopBtn" style={styles.ghostBtn} onClick={onMessage}>
              Message shop
            </button>
          </div>
        </div>
      </div>

      {isOwner && (
        <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {editing ? (
            <div style={{ display: "grid", gap: 6, width: "100%" }} onClick={(e) => e.stopPropagation()}>
              <input
                style={styles.input}
                placeholder="Name"
                value={shopEdit.name}
                onChange={(e) => setShopEdit({ ...shopEdit, name: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Website"
                value={shopEdit.website_url}
                onChange={(e) => setShopEdit({ ...shopEdit, website_url: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Phone"
                value={shopEdit.phone}
                onChange={(e) => setShopEdit({ ...shopEdit, phone: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Address"
                value={shopEdit.address}
                onChange={(e) => setShopEdit({ ...shopEdit, address: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Nearest spot"
                value={shopEdit.nearest_spot}
                onChange={(e) => setShopEdit({ ...shopEdit, nearest_spot: e.target.value })}
              />
              <textarea
                style={styles.textarea}
                rows={2}
                placeholder="Description"
                value={shopEdit.description}
                onChange={(e) => setShopEdit({ ...shopEdit, description: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Categories (comma separated)"
                value={shopEdit.categories}
                onChange={(e) => setShopEdit({ ...shopEdit, categories: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Hours (e.g., Mon–Fri 9–6, Sat 10–4)"
                value={shopEdit.hours}
                onChange={(e) => setShopEdit({ ...shopEdit, hours: e.target.value })}
              />
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setLogo(e.target.files?.[0] || null)}
                style={styles.file}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={saveEdit} style={styles.primaryBtn}>Save</button>
                <button onClick={cancelEdit} style={styles.ghostBtn}>Cancel</button>
              </div>
            </div>
          ) : (
            <>
              <button style={styles.ghostBtn} onClick={(e) => { e.stopPropagation(); onEdit(); }}>
                Edit
              </button>
              <button style={styles.dangerBtn} onClick={(e) => { e.stopPropagation(); onDelete(); }}>
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
