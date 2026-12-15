// The web preview is served by the Next.js server under /m (see ../scripts/export-mobile-web.mjs).
// That base path is applied only for that web export, never for the phone app.
const fs = require("fs");
const path = require("path");
const { URL } = require("node:url");

// Push notifications on Android need Firebase: put google-services.json next to this file (see PUSH-SETUP.md).
const googleServices = path.join(process.cwd(), "google-services.json");

function validateRelease(env) {
  if (env.EAS_BUILD_PROFILE !== "production" && env.EXPO_PUBLIC_APP_ENV !== "production") return;
  const url = new URL(env.EXPO_PUBLIC_API_URL || "http://localhost");
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      /(^|\.)(localhost|local|example\.(com|org|net))$/.test(host) ||
      /^(127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(host)) {
    throw new Error("Set EXPO_PUBLIC_API_URL to the approved HTTPS service in the EAS production environment.");
  }
}

module.exports = ({ config }) => {
  validateRelease(process.env);
  const release = process.env.EXPO_PUBLIC_APP_ENV === "production" || process.env.EAS_BUILD_PROFILE === "production";
  return {
    ...config,
    plugins: config.plugins?.map(plugin => {
      if (!release || !Array.isArray(plugin) || plugin[0] !== "expo-build-properties") return plugin;
      const [name, options] = plugin;
      return [name, { ...options, android: { ...options.android, usesCleartextTraffic: false } }];
    }),
    android: {
      ...(config.android ?? {}),
      ...(fs.existsSync(googleServices) ? { googleServicesFile: "./google-services.json" } : {}),
    },
    experiments: {
      ...(config.experiments ?? {}),
      ...(process.env.EXPO_WEB_BASE_URL ? { baseUrl: process.env.EXPO_WEB_BASE_URL } : {}),
    },
  };
};
