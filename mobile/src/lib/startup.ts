import { Platform } from "react-native";
import { storage } from "./storage";
import { readInbox } from "./inboxCache";
import { createPeopleFeed } from "./peopleFeed";

export function normalizeServer(input: string) {
  let s = input.trim().replace(/\/+$/, "").replace(/\/api(\/v1)?$/, "");
  if (s && !/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}
export const DEFAULT_SERVER = normalizeServer(process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === "web" ? "" : Platform.OS === "android" ? "http://10.0.2.2:4000" : "http://127.0.0.1:4000"));

async function prepare() {
  const [saved, token] = await Promise.all([storage.get("bm_server"), storage.get("bm_token")]);
  if (process.env.EXPO_PUBLIC_APP_ENV === "production" && saved !== DEFAULT_SERVER) return;
  const server = saved ?? DEFAULT_SERVER;
  if (!token) return { server, token: null };
  const feed = createPeopleFeed(server, token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const response = fetch(`${server}/api/v1/state?v=0`, {
    signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
  }).catch(() => null).finally(() => clearTimeout(timer));
  const cache = readInbox(server, token);
  // On cache miss, start the inbox alongside account validation. A valid
  // hit is revalidated in the background by the normal socket and list hooks.
  void cache.then(hit => { if (!hit) void feed.load(0); });
  return { server, token, feed, response, cache };
}

// Start secure storage I/O before Expo Router loads the screen modules. Don't
// make authenticated requests when Android runs a headless notification task.
let first: ReturnType<typeof prepare> | undefined;
export function warmSession() {
  if (first || Platform.OS === "web") return;
  const pending = prepare().catch(() => undefined);
  first = pending;
  // Android can stay on the system permission screen for a long time.
  setTimeout(() => { if (first === pending) first = undefined; }, 10000);
}
export function takeSession() {
  const result = first ?? prepare().catch(() => undefined);
  first = undefined;
  return result;
}
