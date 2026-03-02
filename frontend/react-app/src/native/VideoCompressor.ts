// frontend/react-app/src/native/VideoCompressor.ts

import { Capacitor, registerPlugin } from "@capacitor/core";

/* ───────────── types ───────────── */

export interface CompressOptions {
  path: string;              // input file path (from Capacitor Filesystem or temp file)
  maxDurationSeconds?: number;
  maxWidth?: number;
  maxHeight?: number;
  bitrate?: number;
}

export interface CompressResult {
  path: string;              // output (compressed) file path
  duration?: number;
  size?: number;
  originalPath?: string;
}

export interface VideoCompressorPlugin {
  compress(options: CompressOptions): Promise<CompressResult>;
}

/* ───────────── native plugin handle ───────────── */

const NativeVideoCompressor = registerPlugin<VideoCompressorPlugin>("VideoCompressor");

/* ───────────── platform helper ───────────── */

/**
 * Returns true only when running inside a native Capacitor shell (iOS/Android).
 * On Netlify / normal web builds this will be false, so we skip native compression.
 */
export function isNativePlatform(): boolean {
  try {
    if (typeof Capacitor !== "undefined") {
      // Capacitor v4+ has isNativePlatform
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const capAny: any = Capacitor as any;
      if (typeof capAny.isNativePlatform === "function") {
        return capAny.isNativePlatform();
      }
      if (typeof capAny.getPlatform === "function") {
        const platform = capAny.getPlatform();
        return platform === "ios" || platform === "android";
      }
    }
  } catch (err) {
    console.warn("[VideoCompressor] isNativePlatform check failed:", err);
  }
  return false;
}

/* ───────────── exported wrapper ───────────── */

/**
 * Unified wrapper that:
 * - On native (iOS/Android): calls through to the Swift plugin.
 * - On web: logs a warning and just returns the original path.
 */
export const VideoCompressor = {
  async compress(options: CompressOptions): Promise<CompressResult> {
    if (!options?.path) {
      throw new Error("[VideoCompressor] compress() requires options.path");
    }

    // Web / Netlify / non-native: do nothing and return original path
    if (!isNativePlatform()) {
      console.warn(
        "[VideoCompressor] Web/stub compress called; returning original file path.",
        options
      );
      return {
        path: options.path,
        originalPath: options.path,
      };
    }

    try {
      // Native path: call into the Capacitor plugin implemented in Swift
      const result = await NativeVideoCompressor.compress(options);
      if (!result?.path) {
        console.warn(
          "[VideoCompressor] Native compress returned no path; falling back to original."
        );
        return {
          path: options.path,
          originalPath: options.path,
        };
      }
      return result;
    } catch (err) {
      console.error(
        "[VideoCompressor] Native compress failed; falling back to original path:",
        err
      );
      return {
        path: options.path,
        originalPath: options.path,
      };
    }
  },
};
