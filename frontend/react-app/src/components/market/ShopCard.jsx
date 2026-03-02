import React, { useMemo, useState, useEffect } from "react";
import styles from "./styles";
import { mapsLink, phoneLink, toAbsoluteUrl, websiteHost } from "./utils";

/* ───────────────── shared ───────────────── */

function StopBubble({ as: Comp = "a", children, onClick, ...rest }) {
  const handle = (e) => {
    e.stopPropagation();
    onClick && onClick(e);
  };
  return (
    <Comp {...rest} onClick={handle}>
      {children}
    </Comp>
  );
}

const pill = {
  display: "inline-flex",
  alignItems: "center",
  height: 40,
  padding: "0 12px",
  borderRadius: 999,
  border: "1px solid #e5e7eb",
  background: "#fff",
  fontWeight: 700,
  fontSize: 14,
  color: "#334155",
  textDecoration: "none",
  cursor: "pointer",
  boxShadow: "0 2px 10px rgba(0,0,0,0.04)",
  WebkitTapHighlightColor: "transparent",
};

const row = { display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 };

/* Category presets */
const SURF_CATS = [
  "Rentals",
  "Lessons",
  "Repairs",
  "Retail",
  "Board Shaping",
  "Cafe",
];

const SNOW_CATS = [
  "Rentals",
  "Lessons",
  "Tuning/Wax",
  "Boot Fitting",
  "Retail",
  "Backcountry/Guides",
  "Avalanche Gear",
];

/* Helpers for CSV <-> array */
function toCsv(arr) {
  if (!arr || !arr.length) return "";
  return Array.from(new Set(arr.map((s) => String(s).trim()).filter(Boolean))).join(
    ", "
  );
}
function fromCsv(s) {
  if (!s) return [];
  return String(s)
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

/* Safe JSON helpers for meta */
function parseMeta(v) {
  if (!v) return {};
  try {
    return typeof v === "string" ? JSON.parse(v) : v || {};
  } catch {
    return {};
  }
}
function stringifyMeta(obj) {
  try {
    return JSON.stringify(obj || {});
  } catch {
    return "{}";
  }
}

/* ───────────────── component ───────────────── */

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
  const logoSrc =
    toAbsoluteUrl(shop.logo_url) ||
    "https://upload.wikimedia.org/wikipedia/commons/a/ac/No_image_available.svg";

  // derive effective sport
  const effectiveSport = (editing ? shopEdit?.sport : shop?.sport) || "surf";
  const isSnow = effectiveSport === "ski";

  // local state only while editing for meta JSON
  const [meta, setMeta] = useState(() => parseMeta(editing ? shopEdit?.meta : shop?.meta));

  // keep shopEdit.meta in sync (stringified)
  useEffect(() => {
    if (!editing) return;
    setShopEdit((prev) => ({ ...prev, meta: stringifyMeta(meta) }));
  }, [meta, editing, setShopEdit]);

  // categories control as array in edit UI; store back to CSV string
  const editCategories = useMemo(
    () => (editing ? fromCsv(shopEdit?.categories) : []),
    [editing, shopEdit?.categories]
  );

  const toggleCategory = (label) => {
    const next = new Set(editCategories);
    next.has(label) ? next.delete(label) : next.add(label);
    setShopEdit({ ...shopEdit, categories: toCsv([...next]) });
  };

  /* ─────────────── UI ─────────────── */

  return (
    <div role="button" onClick={onOpen} style={{ cursor: "pointer" }}>
      {/* Header */}
      <div style={{ display: "grid", gridTemplateColumns: "64px 1fr", gap: 12 }}>
        <img
          src={logoSrc}
          alt={`${shop.name} logo`}
          width={64}
          height={64}
          loading="lazy"
          style={{
            objectFit: "cover",
            borderRadius: 12,
            border: "1px solid #eee",
            imageOrientation: "from-image",
            background: "#f8fafc",
          }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ fontWeight: 800, fontSize: 16, lineHeight: 1.15 }}>
              {shop.name}
            </div>
            {/* sport badge */}
            <span
              aria-label={isSnow ? "Ski & Snow" : "Surf"}
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 999,
                border: "1px solid #e5e7eb",
                background: isSnow ? "#eef2ff" : "#ecfeff",
                color: isSnow ? "#3730a3" : "#155e75",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {isSnow ? "Ski & Snow" : "Surf"}
            </span>
          </div>

          {shop.address && (
            <div style={{ color: "#475569", fontSize: 13, marginTop: 2 }}>
              {shop.address}
            </div>
          )}
          {shop.hours && (
            <div style={{ color: "#0b6b4d", fontSize: 12, marginTop: 2 }}>
              Hours: {shop.hours}
            </div>
          )}

          {/* Actions */}
          <div style={row} onClick={(e) => e.stopPropagation()}>
            {shop.website_url && (
              <StopBubble
                href={shop.website_url}
                target="_blank"
                rel="noopener nofollow"
                as="a"
                style={pill}
              >
                Visit {websiteHost(shop.website_url)} ↗
              </StopBubble>
            )}

            {shop.phone && (
              <StopBubble href={phoneLink(shop.phone)} as="a" style={pill}>
                Call
              </StopBubble>
            )}

            {typeof shop.lat === "number" && typeof shop.lng === "number" && (
              <StopBubble
                href={mapsLink(shop.lat, shop.lng, shop.name)}
                target="_blank"
                rel="noopener"
                as="a"
                style={pill}
              >
                Open in Maps
              </StopBubble>
            )}

            <StopBubble as="button" style={pill} onClick={onOpen}>
              View details
            </StopBubble>

            <StopBubble as="button" style={pill} onClick={onMessage}>
              Message shop
            </StopBubble>
          </div>

          {/* Chips for categories in view mode */}
          {!editing && shop?.categories && (
            <div style={{ ...row, marginTop: 8 }}>
              {fromCsv(shop.categories).map((c) => (
                <span
                  key={c}
                  style={{
                    padding: "2px 10px",
                    borderRadius: 999,
                    border: "1px solid #e5e7eb",
                    fontSize: 12,
                    color: "#334155",
                    background: "#fff",
                  }}
                >
                  {c}
                </span>
              ))}
            </div>
          )}

          {/* Snow extras in view mode */}
          {!editing && isSnow && (
            <div style={{ marginTop: 8, color: "#475569", fontSize: 12 }}>
              {meta?.resortAffiliation && (
                <div>Resort: {meta.resortAffiliation}</div>
              )}
              {(meta?.rentalDelivery || meta?.shuttleService) && (
                <div>
                  Services:
                  <span> {meta?.rentalDelivery ? "Rental Delivery" : ""}</span>
                  {meta?.rentalDelivery && meta?.shuttleService ? " · " : ""}
                  <span> {meta?.shuttleService ? "Shuttle" : ""}</span>
                </div>
              )}
              {meta?.tuneTurnaround && (
                <div>Tune Turnaround: {meta.tuneTurnaround} hrs</div>
              )}
              {meta?.seasonDates && <div>Season: {meta.seasonDates}</div>}
            </div>
          )}
        </div>
      </div>

      {/* Owner edit controls */}
      {isOwner && (
        <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {editing ? (
            <div
              style={{ display: "grid", gap: 6, width: "100%" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* SPORT SELECT */}
              <label style={{ fontSize: 12, color: "#475569", fontWeight: 700 }}>
                Sport
              </label>
              <select
                style={styles.input}
                value={shopEdit.sport || "surf"}
                onChange={(e) =>
                  setShopEdit({ ...shopEdit, sport: e.target.value || "surf" })
                }
              >
                <option value="surf">Surf</option>
                <option value="ski">Ski & Snow</option>
              </select>

              <input
                style={styles.input}
                placeholder="Name"
                value={shopEdit.name || ""}
                onChange={(e) => setShopEdit({ ...shopEdit, name: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Website"
                value={shopEdit.website_url || ""}
                onChange={(e) =>
                  setShopEdit({ ...shopEdit, website_url: e.target.value })
                }
              />
              <input
                style={styles.input}
                placeholder="Email"
                value={shopEdit.email || ""}
                onChange={(e) => setShopEdit({ ...shopEdit, email: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Phone"
                value={shopEdit.phone || ""}
                onChange={(e) => setShopEdit({ ...shopEdit, phone: e.target.value })}
              />
              <input
                style={styles.input}
                placeholder="Address"
                value={shopEdit.address || ""}
                onChange={(e) => setShopEdit({ ...shopEdit, address: e.target.value })}
              />

              {/* Nearest location label changes by sport */}
              <input
                style={styles.input}
                placeholder={isSnow ? "Nearest Ski Resort" : "Nearest Surf Spot"}
                value={shopEdit.nearest_spot || ""}
                onChange={(e) =>
                  setShopEdit({ ...shopEdit, nearest_spot: e.target.value })
                }
              />

              <textarea
                style={styles.textarea}
                rows={2}
                placeholder="Description"
                value={shopEdit.description || ""}
                onChange={(e) =>
                  setShopEdit({ ...shopEdit, description: e.target.value })
                }
              />

              <input
                style={styles.input}
                placeholder="Hours (e.g., Mon–Fri 9–6, Sat 10–4)"
                value={shopEdit.hours || ""}
                onChange={(e) => setShopEdit({ ...shopEdit, hours: e.target.value })}
              />

              {/* Sport-specific categories */}
              <div style={{ marginTop: 6 }}>
                <div style={{ fontSize: 12, color: "#475569", fontWeight: 700 }}>
                  Categories ({isSnow ? "Ski & Snow" : "Surf"})
                </div>
                <div style={{ ...row, marginTop: 6 }}>
                  {(isSnow ? SNOW_CATS : SURF_CATS).map((c) => {
                    const checked = editCategories.includes(c);
                    return (
                      <label
                        key={c}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "6px 10px",
                          borderRadius: 999,
                          border: "1px solid #e5e7eb",
                          background: checked ? "#f0f9ff" : "#fff",
                          cursor: "pointer",
                          userSelect: "none",
                          fontSize: 12,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCategory(c)}
                        />
                        {c}
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Snow-specific extras */}
              {isSnow && (
                <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                  <input
                    style={styles.input}
                    placeholder="Resort Affiliation (e.g., Ikon, Epic, Local)"
                    value={meta.resortAffiliation || ""}
                    onChange={(e) =>
                      setMeta({ ...meta, resortAffiliation: e.target.value })
                    }
                  />
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <label style={{ fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={!!meta.rentalDelivery}
                        onChange={(e) =>
                          setMeta({ ...meta, rentalDelivery: e.target.checked })
                        }
                      />{" "}
                      Rental Delivery
                    </label>
                    <label style={{ fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={!!meta.shuttleService}
                        onChange={(e) =>
                          setMeta({ ...meta, shuttleService: e.target.checked })
                        }
                      />{" "}
                      Shuttle Service
                    </label>
                  </div>
                  <input
                    style={styles.input}
                    placeholder="Tune Turnaround (hours)"
                    value={meta.tuneTurnaround || ""}
                    onChange={(e) =>
                      setMeta({ ...meta, tuneTurnaround: e.target.value })
                    }
                  />
                  <input
                    style={styles.input}
                    placeholder="Season Dates (e.g., Nov–Apr)"
                    value={meta.seasonDates || ""}
                    onChange={(e) => setMeta({ ...meta, seasonDates: e.target.value })}
                  />
                </div>
              )}

              <input
                type="file"
                accept="image/*"
                onChange={(e) => setLogo(e.target.files?.[0] || null)}
                style={styles.file}
              />

              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={saveEdit} style={styles.primaryBtn}>
                  Save
                </button>
                <button onClick={cancelEdit} style={styles.ghostBtn}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                style={styles.ghostBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit();
                }}
              >
                Edit
              </button>
              <button
                style={styles.dangerBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
