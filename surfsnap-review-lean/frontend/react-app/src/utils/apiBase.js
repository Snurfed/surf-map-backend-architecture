// src/utils/apiBase.js
export const API_BASE =
  (import.meta?.env?.VITE_API_BASE) ||
  process.env.REACT_APP_API_BASE ||
  process.env.REACT_APP_API_URL ||
  'http://localhost:3001';

export const getMediaUrl = (p) => {
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  const clean = p.replace(/^\/+/, '');
  return `${API_BASE}/${encodeURI(clean)}`;
};
