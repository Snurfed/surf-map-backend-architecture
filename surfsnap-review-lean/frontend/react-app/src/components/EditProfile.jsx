import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const API_BASE = "http://localhost:3001";

export default function EditProfile() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [homeSpot, setHomeSpot] = useState("");
  const [error, setError] = useState(null);

  const token = localStorage.getItem("token");

  // ✅ Fetch current user profile
  useEffect(() => {
    if (!token) {
      navigate("/");
      return;
    }

    async function fetchProfile() {
      try {
        const res = await fetch(`${API_BASE}/api/user-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error("Failed to fetch profile");
        const data = await res.json();

        setUsername(data.username || "");
        setBio(data.bio || "");
        setHomeSpot(data.home_spot || "");
      } catch (err) {
        console.error("❌ Error fetching profile:", err);
        setError("Failed to load profile");
      } finally {
        setLoading(false);
      }
    }

    fetchProfile();
  }, [token, navigate]);

  // ✅ Save updated profile
  const handleSave = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/update-profile`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ username, bio, home_spot: homeSpot }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update profile");

      alert("✅ Profile updated!");
      navigate("/profile");
    } catch (err) {
      console.error("❌ Error updating profile:", err);
      alert("❌ Failed to update profile");
    }
  };

  if (loading) return <div style={styles.page}>Loading profile...</div>;
  if (error) return <div style={styles.page}>{error}</div>;

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        <h2 style={styles.heading}>Edit Profile</h2>

        <label style={styles.label}>Username</label>
        <input
          style={styles.input}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />

        <label style={styles.label}>Bio</label>
        <textarea
          style={styles.textarea}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />

        <label style={styles.label}>Home Surf Spot</label>
        <input
          style={styles.input}
          value={homeSpot}
          onChange={(e) => setHomeSpot(e.target.value)}
        />

        <div style={styles.buttonRow}>
          <button style={styles.cancelButton} onClick={() => navigate("/profile")}>
            Cancel
          </button>
          <button style={styles.saveButton} onClick={handleSave}>
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#f9f9f9",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: "20px",
  },
  card: {
    background: "#fff",
    padding: "20px",
    borderRadius: "12px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
    maxWidth: "400px",
    width: "100%",
  },
  heading: {
    marginBottom: "15px",
    textAlign: "center",
  },
  label: {
    display: "block",
    marginBottom: "6px",
    fontWeight: "bold",
    fontSize: "14px",
  },
  input: {
    width: "100%",
    padding: "10px",
    marginBottom: "15px",
    borderRadius: "8px",
    border: "1px solid #ccc",
  },
  textarea: {
    width: "100%",
    height: "80px",
    padding: "10px",
    marginBottom: "15px",
    borderRadius: "8px",
    border: "1px solid #ccc",
    resize: "vertical",
  },
  buttonRow: {
    display: "flex",
    justifyContent: "space-between",
    marginTop: "10px",
  },
  cancelButton: {
    background: "#ccc",
    color: "#333",
    padding: "8px 12px",
    border: "none",
    borderRadius: "8px",
    cursor: "pointer",
  },
  saveButton: {
    background: "#0077B6",
    color: "#fff",
    padding: "8px 12px",
    border: "none",
    borderRadius: "8px",
    cursor: "pointer",
  },
};
