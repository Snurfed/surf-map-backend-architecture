// src/bootstrap/authFetch.js
import { API_BASE } from "../utils/apiBase";

(function patchFetchAndAxios() {
  if (typeof window === "undefined" || window.__AUTH_PATCHED__) return;

  const origFetch = window.fetch.bind(window);

  // Normalize API_BASE → URL instance ending with a trailing slash
  const api = new URL(String(API_BASE || "").replace(/\/+$/, "") + "/");

  const isPlainObject = (v) => Object.prototype.toString.call(v) === "[object Object]";

  function readCookieToken() {
    try {
      const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : "";
    } catch {
      return "";
    }
  }

  function getToken() {
    return (
      localStorage.getItem("token") ||
      localStorage.getItem("authToken") ||
      localStorage.getItem("jwt") ||
      sessionStorage.getItem("token") ||
      sessionStorage.getItem("authToken") ||
      sessionStorage.getItem("jwt") ||
      readCookieToken() ||
      ""
    );
  }

  function sameApiHost(u) {
    try {
      const url = new URL(u, window.location.origin);
      return (
        url.hostname === api.hostname &&
        (url.port || "") === (api.port || "") &&
        url.protocol === api.protocol
      );
    } catch {
      return false;
    }
  }

  // Promote relative '/api/...'(or 'api/...') → absolute URL on API_BASE
  function toApiAbsolute(u) {
    try {
      const str = String(u || "");
      if (/^\/?api\//i.test(str)) {
        const path = str.replace(/^\/+/, ""); // strip leading slashes
        return new URL(path, api).toString(); // http://API_BASE/api/...
      }
    } catch {
      /* noop */
    }
    return u;
  }

  // ------------------------------ fetch patch --------------------------------
  window.fetch = async (input, init = {}) => {
    let url = input;
    let opts = { ...init };

    // String URL case
    if (typeof url === "string") {
      url = toApiAbsolute(url);
    }

    // Request object case
    if (input instanceof Request) {
      const mergedHeaders = new Headers(input.headers || {});
      if (init.headers) new Headers(init.headers).forEach((v, k) => mergedHeaders.set(k, v));

      // Keep original Request settings but let init override
      opts = { ...input, ...init, headers: mergedHeaders, body: init.body ?? input.body };
      url = toApiAbsolute(input.url);
    }

    try {
      // For requests already pointing at API_BASE host, attach auth + JSON encode
      if (sameApiHost(url)) {
        const token = getToken();
        const headers = new Headers(opts.headers || {});

        if (token) {
          if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
          if (!headers.has("x-auth-token")) headers.set("x-auth-token", token); // legacy
        }

        // If body is a plain object, JSON-ify it and set header
        if (opts.body && isPlainObject(opts.body)) {
          if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
          opts.body = JSON.stringify(opts.body);
        }

        opts.headers = headers;
      }
    } catch {
      /* noop */
    }

    const resp = await origFetch(url, opts);

    // -------- Optional diagnostics + blocked signal ----------
    if (sameApiHost(url)) {
      if (window.__AUTH_DEBUG__ && resp.status === 401) {
        console.warn("[authFetch] 401 Unauthorized:", url);
      }
      if (window.__AUTH_DEBUG__ && resp.status === 404) {
        console.warn("[authFetch] 404 Not Found:", url);
      }

      // If we hit the user-profile endpoint and server says "BLOCKED", notify the app.
      // This is a no-op for unrelated routes.
      try {
        const u = new URL(url);
        // Match /api/users/:id (numeric or slug) with a GET 403
        const isUserShow =
          u.pathname.startsWith("/api/users/") &&
          (opts.method || "GET").toUpperCase() === "GET";

        if (isUserShow && resp.status === 403) {
          // Try to peek response payload without consuming the original
          const clone = resp.clone();
          let blocked = false;
          try {
            const data = await clone.json();
            const err = String(data?.error || data?.code || "").toUpperCase();
            blocked = err === "BLOCKED" || err === "FORBIDDEN";
          } catch {
            // ignore parse errors
          }
          if (blocked && typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("api:blocked-profile", {
                detail: { url: u.toString(), userPath: u.pathname },
              })
            );
          }
        }
      } catch {
        /* noop */
      }
    }

    return resp;
  };

  // ------------------------------ axios patch --------------------------------
  if (window.axios && typeof window.axios === "function") {
    try {
      window.axios.interceptors.request.use((config) => {
        try {
          const token = getToken();

          // Promote '/api/...' to API_BASE for axios too
          if (config.url && /^\/?api\//i.test(String(config.url))) {
            config.baseURL = String(API_BASE || "").replace(/\/+$/, "");
          }

          const reqUrl = new URL(
            config.url || "",
            config.baseURL || window.location.origin
          );

          const isApi =
            reqUrl.hostname === api.hostname &&
            (reqUrl.port || "") === (api.port || "") &&
            reqUrl.protocol === api.protocol;

          if (isApi && token) {
            config.headers = config.headers || {};
            if (!config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
            if (!config.headers["x-auth-token"]) config.headers["x-auth-token"] = token;
          }
        } catch {
          /* noop */
        }
        return config;
      });
    } catch {
      /* noop */
    }
  }

  window.__AUTH_PATCHED__ = true;
})();
