// src/components/AdaptiveVideo.jsx
import React, { useRef, useEffect, useState } from "react";
import Hls from "hls.js";

export default function AdaptiveVideo({ src, poster }) {
  const videoRef = useRef();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    let hls;

    // Native HLS support (Safari)
    if (video.canPlayType("application/vnd.apple.mpegURL")) {
      video.src = src;
      video.onloadedmetadata = () => {
        setLoading(false);
        video.play();
      };
    }
    // Hls.js fallback
    else if (Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLoading(false);
        video.play();
      });
    }

    return () => {
      if (hls) {
        hls.destroy();
      }
    };
  }, [src]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      {loading && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0,0,0,0.5)",
            color: "#fff",
            zIndex: 1
          }}
        >
          Loading…
        </div>
      )}
      <video
        ref={videoRef}
        poster={poster}
        controls
        muted
        loop
        playsInline
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    </div>
  );
}
