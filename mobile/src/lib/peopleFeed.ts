import type { Community, GroupChat, Person, PersonalChat } from "./types";

export type PeopleSnapshot = {
  shopChats?: import("../shared/chatShop").ShopThread[];
  chats: PersonalChat[];
  groups: GroupChat[];
  communities: Community[];
  blocked: Person[];
  starred: Set<string>;
};

type CallThread = { messages: { id: string }[] };

// Both clients read the same feed for Chats, the open thread and Calls.
// Keep pending hides separate from server data so rollback preserves new arrivals.
export function callHistoryView<S extends { chats: CallThread[]; groups: CallThread[] }>(
  source: () => S | null, notify: () => void,
) {
  const pending = new Set<string>();
  const confirmed = new Set<string>();
  let last: S | null = null;
  let visible: S | null = null;
  function snapshot() {
    const data = source();
    if (!data || (!pending.size && !confirmed.size)) return data;
    if (last === data) return visible;
    const remaining = new Set<string>();
    function filter(thread: CallThread) {
      const messages = thread.messages.filter(({ id }) => {
        if (confirmed.has(id)) remaining.add(id);
        return !pending.has(id) && !confirmed.has(id);
      });
      return messages.length === thread.messages.length ? thread : { ...thread, messages };
    }
    const chats = data.chats.map(filter);
    const groups = data.groups.map(filter);
    for (const id of confirmed) if (!remaining.has(id)) confirmed.delete(id);
    last = data;
    visible = pending.size || confirmed.size ? { ...data, chats, groups } : data;
    return visible;
  }
  async function hideCalls(ids: string[], save: () => Promise<unknown>) {
    ids.forEach(id => pending.add(id));
    last = null;
    notify();
    try {
      await save();
      ids.forEach(id => confirmed.add(id));
    } finally {
      ids.forEach(id => pending.delete(id));
      last = null;
      notify();
    }
  }
  return { snapshot, hideCalls };
}

/** Share one snapshot and one request queue across all chat screens for this session. */
export function createPeopleFeed(server: string, token: string | null) {
  let snapshot: PeopleSnapshot | null = null;
  let pending: Promise<void> | undefined;
  let requestedVersion = -1;
  let loadedVersion = -1;
  let dirty = false;
  let manual = false;
  let revision = -1;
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
        const response = await fetch(`${server.replace(/\/$/, "")}/api/v1/people`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        if (!response.ok) continue;
        const data = await response.json();
        snapshot = {
          shopChats: data.shopChats ?? [], chats: data.chats ?? [], groups: data.groups ?? [], communities: data.communities ?? [], blocked: data.blocked ?? [],
          starred: new Set((data.starred ?? []).map((item: { messageId: string }) => item.messageId)),
        };
        revision = Number.isSafeInteger(data.version) ? data.version : -1;
        loadedVersion = revision >= 0 ? revision : version;
        dirty = manual || (dirty && requestedVersion > loadedVersion);
        listeners.forEach((listener) => listener());
      } catch { /* Keep the last available chat data. */ }
      finally { clearTimeout(timeout); }
    }
    pending = undefined;
  }

  function load(version?: number) {
    if (!token) return Promise.resolve();
    if (version !== undefined) {
      if (version <= loadedVersion || (pending && version <= requestedVersion)) return pending ?? Promise.resolve();
      requestedVersion = Math.max(requestedVersion, version);
    }
    if (version === undefined) manual = true;
    dirty = true;
    // A newer event or an explicit reload during a fetch must run again after it finishes.
    pending ??= Promise.resolve().then(drain);
    return pending;
  }

  return {
    load,
    revision: () => revision,
    // A cache hit never supersedes live data or marks a network request complete.
    seed(value: PeopleSnapshot) {
      if (snapshot || !token) return;
      snapshot = value;
      listeners.forEach(listener => listener());
    },
    ...history,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
