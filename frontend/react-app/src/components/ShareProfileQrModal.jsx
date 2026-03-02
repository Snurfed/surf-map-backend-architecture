// src/components/ShareProfileQrModal.jsx
import React from "react";
import QRCode from "react-qr-code";

/**
 * ShareProfileQrModal
 *
 * ✅ QR supports "smart" QR URLs:
 * - If `qrUrl` is provided, it will be used for the QR + copy link.
 * - Otherwise, it falls back to `profileUrl` (old behavior).
 */
export default function ShareProfileQrModal({
  open,
  onClose,
  profileUrl,
  displayName,

  // ✅ NEW (optional)
  qrUrl,
}) {
  if (!open) return null;

  const safeName = displayName || "this profile";

  // ✅ No hooks here (avoids conditional hook lint error)
  const shareUrl = String(qrUrl || profileUrl || "").trim();

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      alert("Link copied!");
    } catch {
      alert(shareUrl);
    }
  }

  if (!shareUrl) {
    return (
      <div
        style={styles.backdrop}
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label="Share profile QR code"
      >
        <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
          <h3 style={styles.title}>Share {safeName}</h3>
          <p style={styles.subtitle}>No share link available.</p>

          <div style={styles.buttonRow}>
            <button
              type="button"
              onClick={onClose}
              style={{ ...styles.button, ...styles.neutralButton }}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={styles.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Share profile QR code"
    >
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>Share {safeName}</h3>
        <p style={styles.subtitle}>Scan QR Code to Share</p>

        <div style={styles.qrWrapper}>
          <QRCode value={shareUrl} size={220} style={{ width: "100%", height: "auto" }} />
        </div>

        <p style={styles.linkText}>{shareUrl}</p>

        <div style={styles.buttonRow}>
          <button
            type="button"
            onClick={handleCopy}
            style={{ ...styles.button, ...styles.primaryButton }}
          >
            Copy Link
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{ ...styles.button, ...styles.neutralButton }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

const styles = {
  backdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.4)",
    zIndex: 2000,
    display: "grid",
    placeItems: "center",
  },
  modal: {
    width: "90vw",
    maxWidth: 420,
    background: "#ffffff",
    borderRadius: 18,
    padding: 20,
    boxShadow: "0 10px 35px rgba(0,0,0,0.25)",
  },
  title: {
    margin: 0,
    marginBottom: 4,
    fontSize: 18,
    fontWeight: 700,
  },
  subtitle: {
    marginTop: 0,
    marginBottom: 12,
    fontSize: 13,
    color: "#6b7280",
  },
  qrWrapper: {
    padding: 16,
    borderRadius: 16,
    background: "#f9fafb",
    display: "flex",
    justifyContent: "center",
    marginBottom: 8,
  },
  linkText: {
    fontSize: 11,
    color: "#6b7280",
    wordBreak: "break-all",
    textAlign: "center",
    marginTop: 4,
    marginBottom: 12,
  },
  buttonRow: {
    display: "flex",
    gap: 8,
    justifyContent: "flex-end",
    marginTop: 4,
  },
  button: {
    borderRadius: 999,
    border: "1px solid #d1d5db",
    padding: "8px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
    background: "#fff",
  },
  primaryButton: {
    background: "#0ea5e9",
    borderColor: "#0ea5e9",
    color: "#ffffff",
  },
  neutralButton: {
    background: "#f9fafb",
  },
};
