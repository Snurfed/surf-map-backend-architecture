"use strict";

/**
 * Minimal APNs HTTP/2 sender (no external deps)
 * Env required:
 *  - APNS_KEY_ID
 *  - APNS_TEAM_ID
 *  - APNS_BUNDLE_ID   (your iOS bundle id, e.g. com.snurfed.app)
 *  - APNS_P8_BASE64   (base64 of the .p8 file contents; no newlines)
 * Optional:
 *  - APNS_USE_SANDBOX = "1" to force sandbox endpoint
 */

const http2 = require("http2");
const crypto = require("crypto");

function must(name) {
  const v = String(process.env[name] || "").trim();
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

function base64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function decodeP8() {
  const b64 = String(process.env.APNS_P8_BASE64 || "").trim();
  if (!b64) throw new Error("Missing env APNS_P8_BASE64");

  const pem = Buffer.from(b64, "base64").toString("utf8").trim();
  if (!pem.includes("BEGIN PRIVATE KEY")) {
    throw new Error("APNS_P8_BASE64 did not decode to a PEM private key");
  }
  return pem.endsWith("\n") ? pem : pem + "\n";
}

// Cache JWT for up to ~50 minutes (Apple allows up to 60 minutes)
let cached = { token: null, exp: 0, kid: "", iss: "" };

function clearJwtCache() {
  cached = { token: null, exp: 0, kid: "", iss: "" };
}

function getJwt() {
  const now = Math.floor(Date.now() / 1000);

  const keyId = must("APNS_KEY_ID");
  const teamId = must("APNS_TEAM_ID");

  // If key/team changed, rebuild immediately
  if (cached.token && cached.kid === keyId && cached.iss === teamId && cached.exp - now > 60) {
    return cached.token;
  }

  const p8pem = decodeP8();

  const header = { alg: "ES256", kid: keyId };
  const payload = { iss: teamId, iat: now };

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const unsigned = `${encodedHeader}.${encodedPayload}`;

  // IMPORTANT:
  // APNs expects ES256 signature as raw R||S (IEEE-P1363), NOT DER.
  const sign = crypto.createSign("SHA256");
  sign.update(unsigned);
  sign.end();

  const sig = sign.sign({ key: p8pem, dsaEncoding: "ieee-p1363" }); // <-- critical fix
  const jwt = `${unsigned}.${base64url(sig)}`;

  cached = { token: jwt, exp: now + 50 * 60, kid: keyId, iss: teamId };
  return jwt;
}

function apnsHost() {
  const useSandbox = String(process.env.APNS_USE_SANDBOX || "").trim() === "1";
  return useSandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
}

function cleanDeviceToken(token) {
  return String(token || "")
    .trim()
    .replace(/[<>\s]/g, ""); // remove spaces + <> if someone pasted iOS logs
}

/**
 * Send a push to a device token.
 * Returns: { status, body, apnsId }
 */
async function sendApns({
  deviceToken,
  title = "Snurfed",
  body = "Test notification",
  badge = 1,
  data = {},
  topic,
  pushType = "alert",
  priority = "10",
} = {}) {
  const tok = cleanDeviceToken(deviceToken);
  if (!tok) throw new Error("sendApns requires deviceToken");

  const bundleId = topic || must("APNS_BUNDLE_ID");

  const payload = {
    aps: {
      alert: pushType === "alert" ? { title, body } : undefined,
      sound: pushType === "alert" ? "default" : undefined,
      badge: typeof badge === "number" ? badge : 1,
      "content-available": pushType === "background" ? 1 : undefined,
    },
    data: data && typeof data === "object" ? data : {},
  };

  // strip undefined keys
  if (!payload.aps.alert) delete payload.aps.alert;
  if (!payload.aps.sound) delete payload.aps.sound;
  if (!payload.aps["content-available"]) delete payload.aps["content-available"];

  async function sendOnce() {
    const jwt = getJwt();
    const host = apnsHost();

    const client = http2.connect(`https://${host}`);

    return await new Promise((resolve, reject) => {
      client.on("error", reject);

      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${tok}`,
        authorization: `bearer ${jwt}`,
        "apns-topic": bundleId,
        "apns-push-type": pushType,
        "apns-priority": String(priority),
        "content-type": "application/json",
      });

      let resBody = "";
      let apnsId = "";

      req.setEncoding("utf8");

      req.on("response", (headers) => {
        const status = Number(headers[":status"] || 0);
        apnsId = String(headers["apns-id"] || "");
        req.on("data", (chunk) => (resBody += chunk));
        req.on("end", () => {
          try {
            client.close();
          } catch {}
          resolve({ status, body: resBody || "", apnsId });
        });
      });

      req.on("error", (e) => {
        try {
          client.close();
        } catch {}
        reject(e);
      });

      req.end(JSON.stringify(payload));
    });
  }

  // First try
  const first = await sendOnce();

  // If token was invalid due to cached/bad signature, clear cache and retry once
  if (first.status === 403 && first.body && first.body.includes("InvalidProviderToken")) {
    clearJwtCache();
    const second = await sendOnce();
    return second;
  }

  return first;
}

module.exports = { sendApns };
