// src/components/VerifyEmail.jsx
import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { API_BASE } from "../utils/apiBase"; // ← unified API base

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const nav = useNavigate();

  // loading | success | already | error | missing
  const [status, setStatus] = useState("loading");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    document.title = "Verify your email • Snurfed";

    if (!token) {
      setStatus("missing");
      setMsg("Missing verification token.");
      return;
    }

    (async () => {
      try {
        // Call the signup verification endpoint (uses verify_token_hash)
        const res = await fetch(`${API_BASE}/api/auth/verify-email`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ token }),
        });

        let json = null;
        let text = "";

        try {
          json = await res.json();
        } catch {
          try {
            text = await res.text();
          } catch {
            text = "";
          }
        }

        const message =
          (json && json.message) ||
          (typeof text === "string" ? text : "") ||
          "";

        const lowerMsg = message.toLowerCase();

        if (res.ok && json && json.ok) {
          // Already verified case
          if (lowerMsg.includes("already")) {
            setStatus("already");
            setMsg("Your email is already verified. Redirecting…");
            setTimeout(() => nav("/login"), 800);
            return;
          }

          // Fresh success
          setStatus("success");
          setMsg("Email verified! Redirecting…");
          setTimeout(() => nav("/login"), 800);
          return;
        }

        // Non-2xx responses
        if (lowerMsg.includes("already")) {
          setStatus("already");
          setMsg("Your email is already verified. Redirecting…");
          setTimeout(() => nav("/login"), 800);
          return;
        }

        setStatus("error");
        setMsg(
          message ||
            "Verification failed. The link may be invalid or expired."
        );
      } catch {
        setStatus("error");
        setMsg("Network error. Please try again.");
      }
    })();
  }, [token, nav]);

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <h2 style={styles.title}>
          {status === "success" || status === "already"
            ? "Email verified"
            : "Verifying your email…"}
        </h2>
        <p style={styles.text}>
          {status === "loading" ? "Please wait…" : msg}
        </p>

        {(status === "error" || status === "missing") && (
          <>
            <a href="/login" style={styles.link}>
              Back to log in
            </a>
            <p style={{ marginTop: 10, fontSize: 14 }}>
              Need a new link? Use “Resend verification email” on the
              log-in page.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

const styles = {
  container: {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "#CAF0F8",
    padding: 20,
  },
  card: {
    background: "#fff",
    borderRadius: 16,
    padding: 28,
    width: "100%",
    maxWidth: 460,
    boxShadow: "0 8px 20px rgba(0,0,0,.1)",
    textAlign: "center",
  },
  title: { margin: 0, color: "#0077B6" },
  text: { marginTop: 12, fontSize: 16 },
  link: { color: "#0077B6", textDecoration: "none", fontWeight: 600 },
};
