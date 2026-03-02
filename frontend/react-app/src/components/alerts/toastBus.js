// src/components/alerts/toastBus.js
// Tiny, SSR-safe toast bus with cross-tab support + optional de-dupe
// - Works in Safari/iOS (CustomEvent quirks handled)
// - Avoids EventTarget on older WebViews by falling back to simple listener set
// - Cross-tab: BroadcastChannel when available, else localStorage "storage" event
// - Provides showToast() + onToast()

/* ───────────────────────── polyfills / guards ───────────────────────── */
const hasWindow = typeof window !== "undefined";
const hasDocument = typeof document !== "undefined";

// Safari / older WebViews: CustomEvent may not be constructible
(function polyfillCustomEvent() {
  if (!hasWindow) return;
  try {
    // eslint-disable-next-line no-new
    new window.CustomEvent("x");
  } catch {
    function CustomEvent(event, params) {
      params = params || { bubbles: false, cancelable: false, detail: undefined };
      const evt = document.createEvent("CustomEvent");
      evt.initCustomEvent(event, params.bubbles, params.cancelable, params.detail);
      return evt;
    }
    CustomEvent.prototype = window.Event.prototype;
    window.CustomEvent = CustomEvent;
  }
})();

/* ───────────────────────── core primitives ───────────────────────── */
const TOPIC = "toast";

// Some embedded iOS webviews have EventTarget but with edge-case issues.
// We'll use a small internal pub-sub that never throws.
const listeners = new Set();

function emit(detail) {
  for (const fn of [...listeners]) {
    try {
      fn(detail);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[toastBus] listener error:", err);
    }
  }
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// BroadcastChannel (cross-tab) if available
const _chan =
  hasWindow && typeof window.BroadcastChannel !== "undefined"
    ? new window.BroadcastChannel("app:toasts")
    : null;

// localStorage key for cross-tab fallback
const STORAGE_KEY = "__toast__";

// localStorage fallback for older browsers / cross-tab
function _broadcastStorage(payload) {
  if (!hasWindow) return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ payload, ts: Date.now() })
    );
    // Clean soon after to avoid clutter
    setTimeout(() => {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }, 500);
  } catch {
    /* ignore */
  }
}

/* ───────────────────────── cross-tab wiring ───────────────────────── */

// BroadcastChannel → local emit
if (_chan) {
  _chan.onmessage = (e) => {
    try {
      const data = e?.data;
      if (!data) return;
      emit(data);
    } catch {
      /* ignore */
    }
  };
}

// localStorage "storage" → local emit (fallback)
// NOTE: this only fires in *other* tabs/windows.
if (hasWindow) {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue);
      if (!parsed?.payload) return;
      emit(parsed.payload);
    } catch {
      /* ignore */
    }
  });
}

/* ───────────────────────── utils ───────────────────────── */

function uid() {
  // Prefer crypto.randomUUID if available
  if (hasWindow && window.crypto?.randomUUID) return window.crypto.randomUUID();

  // Fallback: RFC-ish id using getRandomValues if present
  if (hasWindow && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `t_${Date.now()}_${hex}`;
  }

  // Last resort
  return `t_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const recent = new Map();
const RECENT_TTL_MS = 4000;

function purgeRecent() {
  const now = Date.now();
  for (const [k, ts] of recent) {
    if (now - ts > RECENT_TTL_MS) recent.delete(k);
  }
}

function normalizePayload(payload) {
  if (typeof payload === "string") return { title: payload };
  if (payload && typeof payload === "object") return payload;
  return {};
}

/* ───────────────────────── API ───────────────────────── */
/**
 * Fire a toast.
 * @param {object|string} payload - if string, treated as { title: string }
 * @param {object} [opts]
 * @param {boolean} [opts.crossTab=true] - also broadcast to other tabs
 * @param {boolean} [opts.dedupe=true] - ignore duplicates for a short TTL
 * @returns {string|undefined} id
 */
export function showToast(payload, opts = {}) {
  if (!hasWindow) return; // SSR/no DOM

  const { crossTab = true, dedupe = true } = opts;
  const norm = normalizePayload(payload);

  const enriched = {
    id: norm.id || uid(),
    ts: Date.now(),
    ...norm,
  };

  // de-dupe by (title|body|href) key
  if (dedupe) {
    purgeRecent();
    const key = `${enriched.title ?? ""}|${enriched.body ?? ""}|${enriched.href ?? ""}`;
    if (recent.has(key)) return; // duplicate within TTL
    recent.set(key, Date.now());
  }

  // Local emit
  emit(enriched);

  // Cross-tab emit
  if (crossTab) {
    try {
      if (_chan) _chan.postMessage(enriched);
      else _broadcastStorage(enriched);
    } catch {
      /* ignore cloning/broadcast errors */
    }
  }

  return enriched.id;
}

/**
 * Subscribe to toasts.
 * @param {(payload:any)=>void} handler
 * @param {{once?:boolean}} [opts]
 * @returns {()=>void} unsubscribe
 */
export function onToast(handler, opts = {}) {
  if (!hasWindow) return () => {}; // SSR/no DOM

  const { once = false } = opts;

  const wrapped = (detail) => {
    try {
      handler(detail);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[toastBus] listener error:", err);
    } finally {
      if (once) {
        try {
          unsub();
        } catch {
          /* ignore */
        }
      }
    }
  };

  const unsub = subscribe(wrapped);
  return unsub;
}

/* ───────────────────────── housekeeping / debug ───────────────────────── */

// Optional: tidy up BroadcastChannel on unload
if (hasWindow && _chan) {
  window.addEventListener("beforeunload", () => {
    try {
      _chan.close();
    } catch {
      /* ignore */
    }
  });
}

// Quick debug helper: window.__EMIT_TOAST__({ title, body, href })
if (hasWindow && !window.__EMIT_TOAST__) {
  window.__EMIT_TOAST__ = (p) => showToast(p);
}

// Extra: allow manual subscription debugging in console
if (hasWindow && !window.__TOAST_LISTENERS__) {
  window.__TOAST_LISTENERS__ = listeners;
}
