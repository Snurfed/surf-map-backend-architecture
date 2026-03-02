// src/utils/constants.js

export const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export const ACCENT = "#00B4D8";

/**
 * App-wide defaults used by SettingsProvider and other consumers.
 * - interactions.default: ON (likes & comments allowed)
 * - notifications: simple master toggle; the provider guarantees `.enabled`
 */
export const DEFAULTS = {
  privacy: {
    isPrivate: false,
    showActivity: true,
    allowMessageRequests: "everyone",
  },

  // ✅ NEW: interactions block that the UI toggles against
  interactions: {
    allowLikes: true,
    allowComments: true,
  },

  // Keep notifications simple; SettingsProvider ensures `.enabled` exists.
  notifications: {
    enabled: false,
  },

  security: {
    twoFactorEnabled: false,
  },

  payments: {
    plan: "Free",
    status: "inactive",
  },
};
