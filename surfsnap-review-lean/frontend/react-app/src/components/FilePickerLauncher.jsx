// src/components/FilePickerLauncher.jsx
import React, { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { setMediaFile as setStoreMediaFile } from "../utils/MediaTransferStore";

export default function FilePickerLauncher() {
  const inputRef = useRef(null);
  const navigate = useNavigate();

  const goToEditor = (file) => {
    if (!file) return;

    console.log("📤 Selected file:", file);
    console.log("✅ MIME:", file.type, "🧮 size:", file.size);

    setStoreMediaFile(file);

    const mediaUri = URL.createObjectURL(file);
    const mediaType = file.type.includes("video") ? "video" : "image";

    console.log("➡️ Navigating with state:", { mediaType, hasUri: !!mediaUri });
    navigate("/edit-media", {
      replace: true,
      state: { mediaFile: file, mediaUri, mediaType },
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

  return (
    <div style={{ padding: 24 }}>
      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        style={{
          width: 360,
          height: 160,
          border: "2px dashed #bbb",
          borderRadius: 12,
          display: "grid",
          placeItems: "center",
          cursor: "pointer",
          background: "#fafafa",
        }}
      >
        📥 Tap or drop media here to upload
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,image/heic,image/heif,video/*"
        style={{ display: "none" }}
        onClick={(e) => { e.currentTarget.value = ""; }}  // re-pick same file
        onChange={onPick}
      />
    </div>
  );
}
