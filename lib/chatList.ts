// Pinned chats and chat folders (Telegram style) — the same file is in mobile/src/lib/chatList.ts.
import type { ChatFolder, ChatKind, ChatPref, ChatPrefs } from "./types";

/** The server's limits (backend/src/people/chat-prefs.service.ts). */
export const MAX_PINNED_CHATS = 50;
export const MAX_FOLDERS = 10;
export const FOLDER_NAME_MAX = 24;

export type ChatRef = { kind: ChatKind; id: string };
/** The folder tab "All" (every chat); any other tab value is a folder id. */
export const ALL = "all";

const key = (kind: ChatKind, id: string) => `${kind}:${id}`;

/** Your settings, looked up by chat. */
export type PrefIndex = { folders: ChatFolder[]; get: (r: ChatRef) => ChatPref | undefined };
export function indexPrefs(p: ChatPrefs | undefined | null): PrefIndex {
  const byKey = new Map((p?.chats ?? []).map((c) => [key(c.kind, c.id), c]));
  return { folders: p?.folders ?? [], get: (r) => byKey.get(key(r.kind, r.id)) };
}

export const isPinned = (ix: PrefIndex, r: ChatRef) => !!ix.get(r)?.pinnedAt;
export const isMarkedUnread = (ix: PrefIndex, r: ChatRef) => !!ix.get(r)?.unread;
export const inFolder = (ix: PrefIndex, r: ChatRef, folder: string) => folder === ALL || !!ix.get(r)?.folders?.includes(folder);

/**
 * The rows of one tab: only the folder's chats (All = every chat), pinned chats on top (latest pin first),
 * the rest newest message first.
 */
export function arrange<T>(rows: T[], ix: PrefIndex, folder: string, ref: (r: T) => ChatRef, at: (r: T) => number): T[] {
  const pin = (r: T) => ix.get(ref(r))?.pinnedAt ?? 0;
  return rows.filter((r) => inFolder(ix, ref(r), folder)).sort((a, b) => {
    const pa = pin(a), pb = pin(b);
    if (pa || pb) return pb - pa; // pinned first; among pinned the latest pin on top
    return at(b) - at(a);
  });
}

/** Unread chats in a tab (a chat marked unread counts too), for the badge on the folder tab. */
export function unreadChats<T>(rows: T[], ix: PrefIndex, folder: string, ref: (r: T) => ChatRef, unread: (r: T) => number) {
  return rows.filter((r) => inFolder(ix, ref(r), folder) && (unread(r) > 0 || isMarkedUnread(ix, ref(r)))).length;
}

/** The selected tab, or All once that folder is gone (deleted on another device). */
export const liveTab = (ix: PrefIndex, tab: string) => (tab === ALL || ix.folders.some((f) => f.id === tab) ? tab : ALL);

/** The action that marks a chat read on the server (personal chat, group, inbox conversation). */
export function readAction(r: ChatRef): [string, Record<string, unknown>] {
  return r.kind === "pm" ? ["pm.read", { chatId: r.id }] : r.kind === "group" ? ["group.read", { groupId: r.id }] : ["conv.read", { id: r.id }];
}
