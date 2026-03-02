// src/api/axios.js
import axios from "axios";

const api = axios.create({
  baseURL: process.env.REACT_APP_API_BASE || "http://localhost:3001",
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers["Authorization"] = `Bearer ${token}`;
    config.headers["x-auth-token"] = token; // optional for now
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status;
    const code = err?.response?.data?.error;
    if (status === 401 && (code === "TOKEN_EXPIRED" || code === "INVALID_TOKEN" || code === "MISSING_TOKEN")) {
      // clear and kick to login
      localStorage.removeItem("token");
      // Avoid infinite loops during login page itself
      if (!window.location.pathname.includes("/login")) {
        window.location.replace("/login");
      }
    }
    return Promise.reject(err);
  }
);

export default api;
