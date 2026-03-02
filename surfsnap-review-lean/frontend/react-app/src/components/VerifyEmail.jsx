import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const nav = useNavigate();

  const [status, setStatus] = useState("loading"); // loading | success | already | error | missing
  const [msg, setMsg] = useState("");

  useEffect(() => {
    document.title = "Verify your email • SurfSnap";

    if (!token) {
      setStatus("missing");
      setMsg("Missing verification token.");
      return;
    }

    (async () => {
      try {
        const res = await fetch(
          `${API_BASE}/api/auth/verify?token=${encodeURIComponent(token)}`
        );
        const data = await res.json().catch(() => ({}));

        if (res.ok && data?.token) {
          localStorage.setItem("token", data.token);
          setStatus("success");
          setMsg("Email verified! Redirecting...");
          setTimeout(() => nav("/surfmap"), 800);
          return;
        }

        if (res.ok && data?.message === "Already verified") {
          if (data?.token) localStorage.setItem("token", data.token);
          setStatus("already");
          setMsg("Your email is already verified. Redirecting…");
          setTimeout(() => nav("/surfmap"), 800);
          return;
        }

        setStatus("error");
        setMsg(data?.message || "Verification failed. The link may be invalid or expired.");
      } catch {
        setStatus("error");
        setMsg("Network error. Please try again.");
      }
    })();
  }, [token, nav]);

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <h2 style={styles.title}>Verifying your email…</h2>
        <p style={styles.text}>
          {status === "loading" ? "Please wait…" : msg}
        </p>

        {(status === "error" || status === "missing") && (
          <>
            <a href="/" style={styles.link}>Back to sign in</a>
            <p style={{ marginTop: 10, fontSize: 14 }}>
              Need a new link? Use “Resend verification email” on the sign-in page.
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
