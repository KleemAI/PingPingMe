/**
 * "Something is loading": counts the requests the user is waiting for, so <BusyBar /> can show a loader whenever the
 * server takes a while (the database is far away — reads and actions can take seconds).
 *
 * Counted on their own (window.fetch is wrapped once, in the browser):
 * - every action / upload / search / sign-in to our own /api, and Next's page navigations;
 * - not the background reloads that follow live updates (/state, /p2p, /people…) — those keep the screen fresh while
 *   the user does something else, and a bar every few seconds would just be noise;
 * - not link prefetches.
 * `quietly(fn)` leaves out requests that happen by themselves (marking an open chat read).
 * `track(promise)` counts a longer piece of work as one (an action plus the reload of the app state after it).
 */

type Listener = (busy: boolean) => void;

// kept on the global object, so a hot reload of this file in development keeps one count (the fetch wrapper below
// is installed only once)
type Shared = { count: number; listeners: Set<Listener>; quiet: number };
const G = globalThis as unknown as { __bmBusyShared?: Shared; __bmBusy?: boolean; fetch: typeof fetch };
const shared: Shared = (G.__bmBusyShared ??= { count: 0, listeners: new Set(), quiet: 0 });

function set(delta: number) {
  const was = shared.count > 0;
  shared.count = Math.max(0, shared.count + delta);
  const is = shared.count > 0;
  if (was !== is) shared.listeners.forEach((fn) => fn(is));
}

export function isBusy() {
  return shared.count > 0;
}

/** Called with true when the first request starts and false when the last one ends. Returns an unsubscribe function. */
export function subscribeBusy(fn: Listener) {
  shared.listeners.add(fn);
  return () => { shared.listeners.delete(fn); };
}

/** Counts the whole of `work` as one wait (the requests inside it are counted too; the loader shows while any runs). */
export async function track<T>(work: Promise<T> | (() => Promise<T>)): Promise<T> {
  set(1);
  try {
    return await (typeof work === "function" ? work() : work);
  } finally {
    set(-1);
  }
}

/**
 * Runs `start` without the loader: requests it starts right away (before its first await) are not counted. For things
 * that happen by themselves, like marking a chat read while it is open.
 */
export function quietly<T>(start: () => T): T {
  shared.quiet++;
  try {
    return start();
  } finally {
    shared.quiet--;
  }
}

// requests that happen by themselves (live updates, timers, autosave, files shown in a chat): no loader for these
const BACKGROUND_GET = /^\/api\/(v1\/)?(state|p2p|people|scheduled|files\/usage|files\/[^/]+|calls(\/active)?|auth\/devices|e2e\/me|e2e\/keys)\/?$/;
const HOUSEKEEPING = /^\/api\/(v1\/)?(push\/|e2e\/device|tts\/)/;
const AUTOSAVE = /^\/api\/(v1\/)?office\/[^/]+$/; // PUT while typing: the editor shows "Saving…" itself

function counts(input: RequestInfo | URL, init?: RequestInit) {
  let url: URL;
  try {
    url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  // Next.js page navigation (RSC payload); a link prefetch is not something anyone waits for
  if (headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return !headers.get("next-router-prefetch");
  const path = url.pathname;
  if (!path.startsWith("/api/") || HOUSEKEEPING.test(path)) return false;
  if (method === "GET" && BACKGROUND_GET.test(path)) return false;
  if (method === "PUT" && AUTOSAVE.test(path)) return false;
  return true;
}

if (typeof window !== "undefined" && !G.__bmBusy) {
  G.__bmBusy = true;
  const original = G.fetch.bind(globalThis);
  G.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    let counted = false;
    try { counted = shared.quiet === 0 && counts(input, init); } catch { /* never break a request over the loader */ }
    if (!counted) return original(input, init);
    set(1);
    try {
      return original(input, init).finally(() => set(-1));
    } catch (e) {
      set(-1);
      throw e;
    }
  }) as typeof fetch;
}
