// src/components/alerts/AlertsToaster.jsx
/* eslint-env browser */
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { onToast } from "./toastBus";

const MAX_TOASTS = 3;
const DEFAULT_DURATION = 4000;
const MAX_DURATION = 15000;

/* --------------------------- notifications gate -------------------------- */
/**
 * Read notifications.enabled from localStorage('ui_settings') and keep in sync.
 * IMPORTANT: default is ON (true) when ui_settings is missing or malformed.
 */
function readEnabledFromStorage() {
  try {
    const raw = localStorage.getItem("ui_settings");
    if (!raw) return true; // default ON for fresh installs
    const j = JSON.parse(raw || "{}");
    if (typeof j?.notifications?.enabled === "boolean") return j.notifications.enabled;
    return true; // default ON if key is missing
  } catch {
    return true; // default ON even if parse fails
  }
}

function useNotificationsEnabled() {
  const [enabled, setEnabled] = React.useState(() => readEnabledFromStorage());

  React.useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "ui_settings") {
        // When some other tab updates the setting
        setEnabled(readEnabledFromStorage());
      }
    };
    window.addEventListener("storage", onStorage);

    // Also re-check on focus/visibility (iOS/webview can be quirky about storage events)
    const onFocus = () => setEnabled(readEnabledFromStorage());
    const onVis = () => {
      if (document.visibilityState === "visible") setEnabled(readEnabledFromStorage());
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return enabled;
}

/* ------------------------------ utilities -------------------------------- */

// ——— Safe ID generator (no globalThis) ———
function randomId() {
  // Prefer window.crypto.randomUUID
  if (typeof window !== "undefined" && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  // RFC4122-ish fallback using getRandomValues
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    // Set version & variant
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0"));
    return (
      hex.slice(0, 4).join("") +
      "-" +
      hex.slice(4, 6).join("") +
      "-" +
      hex.slice(6, 8).join("") +
      "-" +
      hex.slice(8, 10).join("") +
      "-" +
      hex.slice(10, 16).join("")
    );
  }

  // Last resort
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function useIsReducedMotion() {
  const [pref, setPref] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPref(!!mq.matches);
    update();
    if (mq.addEventListener) mq.addEventListener("change", update);
    else mq.addListener?.(update);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", update);
      else mq.removeListener?.(update);
    };
  }, []);
  return pref;
}

/* --------------------------------- Toast --------------------------------- */

function ToastItem({ t, onClose, index }) {
  const navigate = useNavigate();
  const timerRef = useRef(null);
  const hoverRef = useRef(false);
  const startTimeRef = useRef(0);
  const remainingRef = useRef(0);

  const isError = (t.variant || t.type) === "error";
  const durationRaw = t.duration ?? DEFAULT_DURATION;
  const duration = Math.min(Math.max(durationRaw, 0), MAX_DURATION);

  const startTimer = useCallback(() => {
    if (duration === 0) return; // sticky toast
    clearTimeout(timerRef.current);
    startTimeRef.current = Date.now();
    timerRef.current = setTimeout(onClose, remainingRef.current || duration);
  }, [duration, onClose]);

  const pauseTimer = useCallback(() => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const elapsed = Date.now() - startTimeRef.current;
    remainingRef.current = Math.max(
      0,
      (remainingRef.current || duration) - elapsed
    );
  }, [duration]);

  useEffect(() => {
    const handleVis = () =>
      document.visibilityState === "hidden"
        ? pauseTimer()
        : !hoverRef.current && startTimer();

    document.addEventListener("visibilitychange", handleVis);
    startTimer();

    return () => {
      document.removeEventListener("visibilitychange", handleVis);
      clearTimeout(timerRef.current);
    };
  }, [startTimer, pauseTimer]);

  const onMouseEnter = () => {
    hoverRef.current = true;
    pauseTimer();
  };
  const onMouseLeave = () => {
    hoverRef.current = false;
    startTimer();
  };

  const handleClick = (e) => {
    if (t.dismissOnClick === false) return;
    if (typeof t.onClick === "function") t.onClick(e);
    if (t.href) {
      if (e.metaKey || e.ctrlKey) {
        window.open(t.href, "_blank", "noopener,noreferrer");
      } else {
        navigate(t.href);
      }
    }
    onClose();
  };

  const dotColor =
    t.color ||
    (t.variant === "success" || t.type === "message"
      ? "#10b981"
      : t.variant === "error"
      ? "#ef4444"
      : "#111");

  return (
    <div
      role="status"
      aria-live={isError ? "assertive" : "polite"}
      aria-atomic="true"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={handleClick}
      style={{
        pointerEvents: "auto",
        marginTop: index ? 8 : 0,
        padding: "10px 12px",
        background: "#111",
        color: "#fff",
        borderRadius: 12,
        boxShadow: "0 6px 20px rgba(0,0,0,.25)",
        minWidth: 240,
        maxWidth: 360,
        cursor: t.href || t.onClick ? "pointer" : "default",
        display: "flex",
        gap: 10,
        alignItems: "center",
        opacity: 0.98,
        transform: "translateY(0)",
        transition: "opacity 140ms ease, transform 140ms ease",
      }}
    >
      {/* close button first for keyboard users */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Close notification"
        style={{
          background: "transparent",
          border: 0,
          color: "#fff",
          fontSize: 16,
          lineHeight: "16px",
          cursor: "pointer",
          opacity: 0.85,
          order: 3,
          marginLeft: 6,
        }}
      >
        ×
      </button>

      <div
        style={{
          width: 10,
          height: 10,
          borderRadius: 10,
          background: dotColor,
          marginTop: 2,
          flexShrink: 0,
          order: 0,
        }}
      />

      <div style={{ flex: 1, order: 1 }}>
        <div style={{ fontWeight: 700, fontSize: 13, lineHeight: "16px" }}>
          {t.title || "Notification"}
        </div>
        {t.body && (
          <div
            style={{
              fontSize: 12,
              lineHeight: "16px",
              opacity: 0.9,
              marginTop: 2,
            }}
          >
            {t.body}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- Container ------------------------------- */

export default function AlertsToaster() {
  const notificationsEnabled = useNotificationsEnabled();
  const [toasts, setToasts] = useState([]);
  const queueRef = useRef([]);

  const reduced = useIsReducedMotion();

  // Create or reuse a single portal container (resilient to HMR)
  // NOTE: we create the container regardless, but we only render content when enabled.
  const container = useMemo(() => {
    if (typeof document === "undefined") return null;
    const existing = document.getElementById("toast-portal");
    if (existing) return existing;
    const el = document.createElement("div");
    el.setAttribute("id", "toast-portal");
    document.body.appendChild(el);
    return el;
  }, []);

  // Cleanup container if we created it (only if attached and empty)
  useEffect(() => {
    if (typeof document === "undefined") return () => {};
    return () => {
      const el = document.getElementById("toast-portal");
      if (el && el.childElementCount === 0) {
        try {
          document.body.removeChild(el);
        } catch {
          /* noop */
        }
      }
    };
  }, []);

  // Subscribe to the toast bus (always subscribe; if disabled we just ignore + clear)
  useEffect(() => {
    return onToast((t) => {
      if (!notificationsEnabled) {
        // If muted, keep state clean and ignore incoming toasts.
        queueRef.current = [];
        setToasts([]);
        return;
      }

      const id = randomId();
      const next = [{ id, ...t }, ...queueRef.current];

      // De-dup exact title+body to prevent bursts
      const deduped = next.filter(
        (item, idx, arr) =>
          arr.findIndex(
            (x) => x.title === item.title && x.body === item.body
          ) === idx
      );

      queueRef.current = deduped.slice(0, MAX_TOASTS);
      setToasts(queueRef.current);
    });
  }, [notificationsEnabled]);

  // If notifications get turned off while toasts exist, clear them.
  useEffect(() => {
    if (!notificationsEnabled) {
      queueRef.current = [];
      setToasts([]);
    }
  }, [notificationsEnabled]);

  const remove = useCallback((id) => {
    queueRef.current = queueRef.current.filter((x) => x.id !== id);
    setToasts(queueRef.current);
  }, []);

  // ESC closes the most recent toast (only when enabled)
  useEffect(() => {
    if (!notificationsEnabled || typeof document === "undefined") return () => {};
    const onKey = (e) => {
      if (e.key === "Escape" && queueRef.current.length) {
        const latest = queueRef.current[0]?.id;
        if (latest) remove(latest);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [notificationsEnabled, remove]);

  if (!container) return null; // SSR guard
  if (!notificationsEnabled) return null; // muted: render nothing

  const stack = (
    <div
      aria-live="polite"
      style={{
        position: "fixed",
        top: `calc(56px + env(safe-area-inset-top, 0px))`,
        right: `calc(8px + env(safe-area-inset-right, 0px))`,
        zIndex: 1000,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        padding: "8px 12px",
        pointerEvents: "none",
        transition: reduced ? "none" : "transform 160ms ease",
      }}
    >
      {toasts.map((t, i) => (
        <ToastItem key={t.id} t={t} index={i} onClose={() => remove(t.id)} />
      ))}
    </div>
  );

  return createPortal(stack, container);
}
