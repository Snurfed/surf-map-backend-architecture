// src/components/ReportSheet.jsx
import React, { useEffect, useMemo, useState } from "react";
import api from "../api/axios";

const REASONS_DEFAULT = [
  "Spam or scam",
  "Hate or harassment",
  "Nudity or sexual content",
  "Violence or dangerous behavior",
  "Illegal or regulated content",
  "Intellectual property",
  "Other",
];

const backdrop = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,.55)",
  zIndex: 3000,
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "center",
};

const sheet = {
  width: "min(720px, 100%)",
  background: "rgba(20,20,20,.98)",
  borderTopLeftRadius: 18,
  borderTopRightRadius: 18,
  border: "1px solid rgba(255,255,255,.10)",
  padding: 16,
  color: "#fff",
  boxShadow: "0 -18px 60px rgba(0,0,0,.4)",
};

const row = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
};

const btn = {
  border: "1px solid rgba(255,255,255,.16)",
  background: "rgba(255,255,255,.08)",
  color: "#fff",
  borderRadius: 12,
  padding: "10px 12px",
  fontWeight: 700,
};

const ghostBtn = {
  ...btn,
  background: "transparent",
};

const chip = (active) => ({
  width: "100%",
  textAlign: "left",
  borderRadius: 14,
  padding: "10px 12px",
  border: active ? "1px solid rgba(255,255,255,.36)" : "1px solid rgba(255,255,255,.12)",
  background: active ? "rgba(255,255,255,.10)" : "rgba(255,255,255,.06)",
  color: "#fff",
});

export default function ReportSheet({
  open,
  onClose,
  targetType = "media",
  targetId,
  targetLabel,
  bottomOffset = 0,
  reasons,
  onToast,
}) {
  const reasonsList = useMemo(() => reasons || REASONS_DEFAULT, [reasons]);
  const [reason, setReason] = useState(reasonsList[0] || "Spam or scam");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSent(false);
    setSending(false);
    setReason(reasonsList[0] || "Spam or scam");
    setDetails("");
  }, [open, reasonsList]);

  const toast = (msg) => {
    if (onToast) return onToast(msg);
    // keep minimal, avoid navigation
    window.alert(msg);
  };

  const submit = async () => {
    if (!targetId && targetId !== 0) {
      toast("Nothing to report.");
      return;
    }
    setSending(true);
    try {
      const context = {
        targetLabel: targetLabel || null,
        path: typeof window !== "undefined" ? window.location.pathname : null,
        ts: new Date().toISOString(),
      };

      await api.post("/api/reports", {
        targetType,
        targetId,
        reason,
        details,
        context,
      });

      setSent(true);
      toast("Thanks — your report was submitted.");
      // Auto-close after a short beat (but keep deterministic UX if user wants to read)
      setTimeout(() => onClose?.(), 500);
    } catch (e) {
      const status = e?.response?.status;
      if (status === 401) toast("Please sign in to submit a report.");
      else toast("Couldn’t submit the report. Please try again.");
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  return (
    <div
      style={backdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Report"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }}
    >
      <div
        style={{ ...sheet, paddingBottom: `calc(${bottomOffset}px + env(safe-area-inset-bottom))` }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div style={row}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 900 }}>Report</div>
            {targetLabel ? (
              <div style={{ opacity: 0.75, fontSize: 12, marginTop: 2 }}>
                Reporting: {targetLabel}
              </div>
            ) : null}
          </div>

          <button type="button" style={ghostBtn} onClick={onClose} aria-label="Close report">
            ✕
          </button>
        </div>

        <div style={{ marginTop: 14, opacity: 0.85, fontSize: 13 }}>
          What’s going on?
        </div>

        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
          {reasonsList.map((r) => (
            <button
              key={r}
              type="button"
              style={chip(reason === r)}
              onClick={() => setReason(r)}
              aria-pressed={reason === r}
            >
              {r}
            </button>
          ))}
        </div>

        <div style={{ marginTop: 14, opacity: 0.85, fontSize: 13 }}>
          Optional details
        </div>
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Add details that might help us review…"
          rows={4}
          style={{
            width: "100%",
            marginTop: 8,
            borderRadius: 14,
            border: "1px solid rgba(255,255,255,.12)",
            background: "rgba(255,255,255,.06)",
            color: "#fff",
            padding: 12,
            resize: "none",
            outline: "none",
          }}
        />

        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
          <button type="button" style={ghostBtn} onClick={onClose} disabled={sending}>
            Cancel
          </button>
          <button
            type="button"
            style={{ ...btn, flex: 1, opacity: sending ? 0.7 : 1 }}
            onClick={submit}
            disabled={sending || sent}
          >
            {sending ? "Submitting…" : sent ? "Submitted" : "Submit report"}
          </button>
        </div>

        <div style={{ marginTop: 10, opacity: 0.6, fontSize: 12, lineHeight: 1.35 }}>
          Reports are reviewed by Snurfed. Abuse of reporting may result in action on your account.
        </div>
      </div>
    </div>
  );
}
