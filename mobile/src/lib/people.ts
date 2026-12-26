import { loadDirectory } from "@/shared/contactPicker";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "./store";
import type { GroupChat, GroupMember, GroupMembersPage, Person } from "./types";

/** Debounced username lookup shared by the chat list, forward sheet and member picker. */
export function usePeopleSearch(q: string, directory = false, includeShops = false) {
  const { api, server, token } = useStore();
  const query = directory ? "" : q.trim();
  const key = (directory || query) && token ? JSON.stringify([server, token, query, directory, includeShops]) : "";
  const [result, setResult] = useState<{ key: string; people: Person[]; failed: boolean } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let people: Person[] = [];
      let failed = false;
      try {
        if (directory) {
          people = await loadDirectory(offset => api(`/api/v1/people/directory?offset=${offset}`, { signal: controller.signal }), controller.signal);
        } else {
          const response = await api(`/api/v1/people/search?q=${encodeURIComponent(query)}${includeShops ? "&shops=1" : ""}`, { signal: controller.signal });
          if (response.ok) people = (await response.json()).people ?? [];
        }
      } catch { failed = true; }
      if (!controller.signal.aborted) setResult({ key, people, failed });
    }, directory ? 0 : 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, key, query, directory, includeShops]);

  const found = key && result?.key === key ? result.people : null;
  return { found, searching: !!key && found === null, failed: !!result?.failed && found !== null };
}

const versionOf = (s: unknown) => (s as { db?: { version?: number }; version?: number } | null)?.db?.version ?? (s as { version?: number } | null)?.version ?? 0;
const EMPTY_STARRED = new Set<string>();

/** Personal chats and groups are for customers and our team (resellers don't take part). */
export const canUsePeople = (role?: string) => role === "customer" || role === "admin" || role === "agent" || role === "reseller";
/** Like Telegram: groups of up to 200,000. Above E2E_GROUP_LIMIT a group is "large" and not end-to-end encrypted. */
export const MAX_GROUP = 200_000;
export const E2E_GROUP_LIMIT = 1_000;
/** People added per request (the server's cap). */
export const ADD_BATCH = 1_000;
export const LARGE_GROUP_TEXT = "Large group · messages are not end-to-end encrypted";
/** Member count with digit grouping, e.g. "200,000 members". */
export const membersLabel = (g: Pick<GroupChat, "memberCount" | "members">) => `${(g.memberCount ?? g.members.length).toLocaleString("en-US")} members`;

/** Share chat data across screens, with the state version also covering the offline polling fallback. */
export function usePersonalChats() {
  const { peopleFeed, state, token } = useStore();
  const enabled = canUsePeople(state?.me.role);
  const snapshot = useSyncExternalStore(peopleFeed.subscribe, peopleFeed.snapshot, peopleFeed.snapshot);
  const version = versionOf(state);
  useEffect(() => { if (enabled) void peopleFeed.load(version); }, [peopleFeed, enabled, version]);
  const reload = useCallback(() => peopleFeed.load(), [peopleFeed]);
  const chats = snapshot?.chats ?? (token ? null : []);
  const groups = snapshot?.groups ?? [];
  const unread = (chats ?? []).reduce((n, c) => n + c.unread, 0) + groups.reduce((n, g) => n + g.unread, 0);
  return { chats, shopChats: snapshot?.shopChats ?? [], groups, communities: snapshot?.communities ?? [], blocked: snapshot?.blocked ?? [], starred: snapshot?.starred ?? EMPTY_STARRED, reload, unread, enabled };
}

/** Search / page a group's members on the server (large groups list only a page). q = name or phone; "" = everyone. */
export function useGroupMembers(groupId: string | undefined, q: string, on: boolean) {
  const { api } = useStore();
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [next, setNext] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const fetchPage = useCallback(async (offset: number) => {
    const r = await api(`/api/v1/people/groups/${encodeURIComponent(groupId ?? "")}/members?q=${encodeURIComponent(q.trim())}&offset=${offset}`);
    if (!r.ok) throw new Error("members");
    return (await r.json()) as GroupMembersPage;
  }, [api, groupId, q]);
  const query = on && groupId ? JSON.stringify([groupId, q]) : null;
  const [previousQuery, setPreviousQuery] = useState<string | null>(null);
  if (previousQuery !== query) {
    setPreviousQuery(query);
    setMembers(null);
    setNext(undefined);
    setBusy(query !== null);
  }
  useEffect(() => {
    if (!on || !groupId) return;
    let live = true;
    const t = setTimeout(() => {
      fetchPage(0).then((p) => { if (live) { setMembers(p.members); setNext(p.next); } })
        .catch(() => { if (live) setMembers([]); }).finally(() => { if (live) setBusy(false); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [fetchPage, on, groupId]);
  const more = useCallback(async () => {
    if (next === undefined || busy) return;
    setBusy(true);
    try { const p = await fetchPage(next); setMembers((m) => [...(m ?? []), ...p.members]); setNext(p.next); } catch { /* keep what we have */ } finally { setBusy(false); }
  }, [fetchPage, next, busy]);
  /** re-read the first page (after remove / make admin) */
  const refresh = useCallback(() => { fetchPage(0).then((p) => { setMembers(p.members); setNext(p.next); }).catch(() => {}); }, [fetchPage]);
  return { members, more, hasMore: next !== undefined, busy, refresh };
}
