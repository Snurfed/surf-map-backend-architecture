import React, { useRef, useEffect } from "react";

export default function VideoTester({ src, poster }) {
  const ref = useRef();

  useEffect(() => {
    const v = ref.current;
    if (!v) return;

    const events = [
      "loadstart",
      "loadedmetadata",
      "loadeddata",
      "canplay",
      "canplaythrough",
      "play",
      "playing",
      "waiting",
      "stalled",
      "error",
      "progress",
      "abort"
    ];

    events.forEach((evt) => {
      v.addEventListener(evt, () => {
        console.log(
          `%cvideo[${src}] %c${evt}`,
          "color: cyan; font-weight: bold;",
          "color: white;",
          "readyState=", v.readyState,
          "error=", v.error && v.error.code
        );
      });
    });

    return () =>
      events.forEach((evt) =>
        v.removeEventListener(evt, () => {})
      );
  }, [src]);

  return (
    <video
      ref={ref}
      src={src}
      poster={poster}
      preload="metadata"
      controls
      muted
      loop
      playsInline
      style={{ width: 320, height: 180, background: "#000" }}
    />
  );
}
