export const API_BASE =
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_API_BASE ||
  "http://localhost:3001";

export const ACCENT = "#00B4D8";

export const DEFAULTS = {
  privacy: {
    isPrivate: false,
    showActivity: true,
    allowMessageRequests: "everyone",
  },
  notifications: {
    emailMessages: true,
    emailFollows: true,
    pushMessages: true,
    pushMentions: true,
  },
  security: {
    twoFactorEnabled: false,
  },
  payments: {
    plan: "Free",
    status: "inactive",
  },
};
