// src/components/FilePickerLauncher.jsx
import React, { useRef, useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setMediaFile as setStoreMediaFile } from "../utils/MediaTransferStore";
import { Capacitor } from "@capacitor/core";

let CameraMod = null;
async function getCamera() {
  if (CameraMod) return CameraMod;
  try {
    CameraMod = await import("@capacitor/camera");
    return CameraMod;
  } catch {
    return null;
  }
}

export default function FilePickerLauncher() {
  const inputRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();

  // Prevent multiple permission requests / double taps
  const permInFlightRef = useRef(false);
  const permDoneRef = useRef(false);

  const incomingState = location.state || {};

  const normalizedIncomingState = {
    ...incomingState,
    mapCtx:
      incomingState.mapCtx === "ski"
        ? "snow"
        : incomingState.mapCtx === "surf"
        ? "surf"
        : incomingState.mapCtx,
    spotName: incomingState.spotName || incomingState.resortName || incomingState.spot || "",
    spotKey: incomingState.spotKey || incomingState.spotId || incomingState.spot_id || "",
  };

  const goToEditor = (file) => {
    if (!file) return;

    setStoreMediaFile(file);

    const mediaUri = URL.createObjectURL(file);
    const mediaType =
      file.type?.startsWith("video/") || /\.mov$/i.test(file.name) ? "video" : "image";

    navigate("/edit-media", {
      replace: false,
      state: {
        ...normalizedIncomingState,
        mediaFile: file,
        mediaUri,
        mediaType,
        fromLauncher: true,
      },
    });
  };

  const onPick = (e) => {
    const file = e.target.files?.[0] || null;
    goToEditor(file);
  };

  const onDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0] || null;
    goToEditor(file);
  };

  /**
   * Request Photos permission ONLY if needed.
   * - No custom alerts
   * - No repeated prompting
   * - Safe if plugin isn't available
   */
  const ensurePhotosPermissionIfNeeded = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    if (permDoneRef.current) return;
    if (permInFlightRef.current) return;

    permInFlightRef.current = true;
    try {
      const cam = await getCamera();
      if (!cam?.Camera) {
        // If camera plugin isn't present, we just skip (system picker still works)
        permDoneRef.current = true;
        return;
      }

      // Check current permission state
      const current = await cam.Camera.checkPermissions();

      // If iOS says photos is "prompt", requesting will show Apple's UI once.
      // If already granted/limited/denied, do not spam requests.
      const photosState = current?.photos;

      if (photosState === "prompt") {
        await cam.Camera.requestPermissions({ permissions: ["photos"] });
      }

      permDoneRef.current = true;
    } catch {
      // Fail silently — do NOT interrupt the picker flow
      permDoneRef.current = true;
    } finally {
      permInFlightRef.current = false;
    }
  }, []);

  const onTap = useCallback(async () => {
    // Only triggers Apple permission UI when iOS says it's needed
    await ensurePhotosPermissionIfNeeded();

    // Open system picker
    inputRef.current?.click();
  }, [ensurePhotosPermissionIfNeeded]);

  return (
    <div
      style={{
        minHeight: "var(--vvh, 100vh)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#000",
        color: "#fff",
        padding: 16,
      }}
    >
      <div
        onClick={onTap}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        style={{
          width: "100%",
          maxWidth: 420,
          height: 220,
          border: "2px dashed rgba(148,163,184,0.8)",
          borderRadius: 24,
          display: "grid",
          placeItems: "center",
          cursor: "pointer",
          background:
            "linear-gradient(145deg, rgba(15,23,42,0.95), rgba(30,64,175,0.9))",
          boxShadow: "0 18px 45px rgba(15,23,42,0.6)",
          textAlign: "center",
          padding: 16,
        }}
      >
        <div style={{ fontSize: 32, marginBottom: 8 }}>📷</div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>
          Tap to choose photo or video
        </div>
        <div style={{ fontSize: 13, opacity: 0.8 }}>
          Or drag & drop media here to start editing.
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,image/heic,image/heif,video/*,.mov,.mp4,.webm"
        style={{ display: "none" }}
        onClick={(e) => {
          // allow picking the same file twice
          e.currentTarget.value = "";
        }}
        onChange={onPick}
      />
    </div>
  );
}
