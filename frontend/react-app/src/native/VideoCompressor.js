// frontend/react-app/src/native/VideoCompressor.js

import { Capacitor } from "@capacitor/core";

/**
 * Return true only when running inside a native Capacitor shell (iOS/Android).
 * On Netlify / regular web this will be false, so we skip native compression.
 */
export function isNativePlatform() {
  try {
    if (typeof Capacitor !== "undefined") {
      if (typeof Capacitor.isNativePlatform === "function") {
        return Capacitor.isNativePlatform();
      }
      if (typeof Capacitor.getPlatform === "function") {
        const platform = Capacitor.getPlatform();
        return platform === "ios" || platform === "android";
      }
    }
  } catch (err) {
    console.warn("[VideoCompressor] isNativePlatform check failed:", err);
  }
  return false;
}

/**
 * Web stub for the native VideoCompressor plugin.
 * On web we don't actually compress; we just give back the original path.
 * The real compression happens only in the native plugin (Swift) on device.
 */
export const VideoCompressor = {
  async compress(options) {
    console.warn(
      "[VideoCompressor] Web stub called. Returning original path.",
      options
    );
    return {
      path: options?.path,
    };
  },
};
