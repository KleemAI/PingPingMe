import type { PeoplePayload } from "../types";
import { callHistoryView } from "../../mobile/src/lib/peopleFeed";

type PeopleSnapshot = Omit<PeoplePayload, "starred"> & { starred: Set<string> };

/** One chat snapshot and one request queue for this browser store. */
export function createPeopleFeed() {
  let snapshot: PeopleSnapshot | null = null;
  let pending: Promise<void> | undefined;
  let requestedVersion = -1;
  let loadedVersion = -1;
  let dirty = false;
  let manual = false;
  const listeners = new Set<() => void>();
  const history = callHistoryView(() => snapshot, () => listeners.forEach(listener => listener()));

  async function drain() {
    while (dirty) {
      dirty = false;
      manual = false;
      const version = requestedVersion;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch("/api/people", { cache: "no-store", signal: controller.signal });
        if (!response.ok && response.status !== 404) continue;
        // The built-in demo backend has no personal chat endpoint.
        const data: Partial<PeoplePayload> & { version?: number } = response.ok ? await response.json() : {};
        snapshot = {
          shopChats: data.shopChats ?? [], chats: data.chats ?? [], groups: data.groups ?? [], communities: data.communities ?? [], blocked: data.blocked ?? [],
          starred: new Set((data.starred ?? []).map((item) => item.messageId)),
        };
        // GET /people samples its version before reading. A newer response can already cover a queued event.
        loadedVersion = typeof data.version === "number" && Number.isSafeInteger(data.version) ? data.version : version;
        dirty = manual || (dirty && requestedVersion > loadedVersion);
        listeners.forEach((listener) => listener());
      } catch { /* Offline: keep the last available chat data. */ }
      finally { clearTimeout(timeout); }
    }
    pending = undefined;
  }

  function load(version?: number) {
    if (version !== undefined) {
      if (version <= loadedVersion || (pending && version <= requestedVersion)) return pending ?? Promise.resolve();
      requestedVersion = Math.max(requestedVersion, version);
    }
    if (version === undefined) manual = true;
    dirty = true;
    pending ??= Promise.resolve().then(drain);
    return pending;
  }

  return {
    load,
    ...history,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
