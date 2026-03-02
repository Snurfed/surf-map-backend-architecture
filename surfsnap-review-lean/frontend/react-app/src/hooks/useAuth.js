// src/hooks/useAuth.js
export default function useAuth() {
  const token = localStorage.getItem("token");

  let user = null;
  try {
    const stored = localStorage.getItem("user");
    user = stored ? JSON.parse(stored) : null;
  } catch (e) {
    console.warn("⚠️ Invalid JSON in localStorage for 'user':", e);
    localStorage.removeItem("user"); // Clear the broken data
  }

  return { token, user };
}
