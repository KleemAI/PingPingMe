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

// Serialize only local queue edits. A slow network request must not delay another sign-out.
let editing: Promise<void> = Promise.resolve();
function updateQueue(change: (pending: Pending[]) => Pending[]) {
  const update = editing.then(async () => {
    const raw = await storage.get(PENDING);
    const parsed = raw ? JSON.parse(raw) : [];
    // Upgrade the previous single-entry format in place.
    const pending: Pending[] = Array.isArray(parsed) ? parsed : [parsed];
    const entries = change(pending);
    if (entries === pending) return;
    if (entries.length) await storage.set(PENDING, JSON.stringify(entries));
    else if (raw) await storage.remove(PENDING);
  });
  editing = update.catch(() => {});
  return update;
}

export async function queueLogout(server: string, token: string) {
  const p: Pending = { server, token, push: registered };
  registered = null;
  await updateQueue(entries => [...entries.filter(e => e.token !== token || e.server !== server), p]).catch(() => {});
}

async function confirmLogout(p: Pending) {
  const base = p.server.replace(/\/$/, "");
  const headers = { Authorization: `Bearer ${p.token}`, "content-type": "application/json" };
  if (p.push && p.push !== registered) {
    await post(`${base}/api/v1/push/unregister`, { headers, body: JSON.stringify({ token: p.push }) }).catch(() => {});
  }
  const res = await post(`${base}/api/v1/auth/logout`, { headers });
  if (!res.ok && res.status !== 401) return;
  await updateQueue(entries => entries.filter(e => e.token !== p.token || e.server !== p.server));
}

let flushing: Promise<void> | null = null;
let requested = false;
export function flushLogout() {
  requested = true;
  flushing ??= (async () => {
    try {
      do {
        requested = false;
        let entries: Pending[] = [];
        await updateQueue(pending => { entries = pending; return pending; });
        for (const item of entries) await confirmLogout(item).catch(() => {});
      } while (requested);
    } catch {
      // Secure storage may be unavailable while locked. Retry on foreground.
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}
