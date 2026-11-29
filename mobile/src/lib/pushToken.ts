import { storage } from "./storage";

/**
 * The Expo push token this phone last registered (push.ts sets it), and a sign-out the server hasn't heard of yet.
 * Kept apart from push.ts so the store can use it without an import cycle.
 */
let registered: string | null = null;
export const lastPushToken = () => registered;
export const setLastPushToken = (t: string | null) => { registered = t; };

const PENDING = "bm_logout";
type Pending = { server: string; token: string; push: string | null };
/** fetch that gives up after ms (an address that can't be reached otherwise hangs for minutes on Android) */
function post(url: string, init: RequestInit, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { ...init, method: "POST", signal: ctl.signal }).finally(() => clearTimeout(timer));
}

/** Remember a sign-out until the server confirmed it (until then the server still sends this phone that account's pushes). */
export async function queueLogout(server: string, token: string) {
  const p: Pending = { server, token, push: registered };
  registered = null;
  await storage.set(PENDING, JSON.stringify(p)).catch(() => {});
}

/** Tell the server about a queued sign-out: drop this phone's push token, end the session. Retried until it gets through. */
let flushing: Promise<void> | null = null;
export function flushLogout() {
  flushing ??= (async () => {
    try {
      const raw = await storage.get(PENDING).catch(() => null);
      if (!raw) return;
      const p = JSON.parse(raw) as Pending;
      const base = p.server.replace(/\/$/, "");
      const headers = { Authorization: `Bearer ${p.token}`, "content-type": "application/json" };
      // (not when this phone already registered the same token again for a new sign-in)
      if (p.push && p.push !== registered) {
        await post(`${base}/api/v1/push/unregister`, { headers, body: JSON.stringify({ token: p.push }) }).catch(() => {});
      }
      // any answer (200, or 401 = that session is already gone) means the server knows; no answer → try again later
      await post(`${base}/api/v1/auth/logout`, { headers });
      await storage.remove(PENDING).catch(() => {});
    } catch {
      // server unreachable: kept, tried again on the next launch / return to the app
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}
