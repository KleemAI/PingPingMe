import test from "node:test";
import assert from "node:assert/strict";
import configFor from "../mobile/app.config.js";
import manifest from "../mobile/app.json" with { type: "json" };
import profiles from "../mobile/eas.json" with { type: "json" };

function config(profile, address) {
  const prior = process.env;
  try {
    process.env = { ...prior, EAS_BUILD_PROFILE: profile, ...profiles.build[profile].env, EXPO_PUBLIC_API_URL: address };
    return configFor({ config: manifest.expo });
  } finally {
    process.env = prior;
  }
}

const cleartext = app => app.plugins.find(p => p[0] === "expo-build-properties")[1].android.usesCleartextTraffic;

test("local emulator preview stays independent of production", () => {
  assert.equal(cleartext(config("preview", "http://10.0.2.2:4000")), true);
  assert.equal(profiles.build.production.env.EXPO_PUBLIC_APP_ENV, "production");
  assert.equal(profiles.build.production.env.EXPO_PUBLIC_API_URL, undefined);
});

test("production rejects missing, example and local API settings", () => {
  for (const origin of ["", "https://your-server.example.com", "http://api.test", "https://localhost", "https://127.0.0.1", "https://10.0.2.2", "https://192.168.1.4", "https://[::1]"]) {
    assert.throws(() => config("production", origin), /EXPO_PUBLIC_API_URL/);
  }
});

test("production blocks cleartext without changing the preview", () => {
  assert.equal(cleartext(config("production", "https://api.business.test")), false);
  assert.equal(cleartext(manifest.expo), true);
});
