import type { ChatFolder, ChatKind, ChatPref, ChatPrefs } from "../lib/types";

/** The server's limits (backend/src/people/chat-prefs.service.ts). */
export const MAX_PINNED_CHATS = 15;
export const MAX_FOLDERS = 50;
export const FOLDER_NAME_MAX = 24;

export type ChatRef = { kind: ChatKind; id: string };
/** The folder tab "All" (every chat); any other tab value is a folder id. */
export const ALL = "all";
export const ARCHIVED = "archived";
export const muteChoices = [
  { duration: "8h", label: "8 hours" },
  { duration: "week", label: "1 week" },
  { duration: "always", label: "Always" },
] as const;
export const isMuted = (ix: PrefIndex, r: ChatRef) => (ix.get(r)?.mutedUntil ?? 0) > Date.now();
export const isArchived = (ix: PrefIndex, r: ChatRef) => !!ix.get(r)?.archived;
export const chatTabs = (ix: PrefIndex) => [{ id: ALL, name: "All" }, ...(ix.hasArchive ? [{id: ARCHIVED, name: "Archived"}] : []), ...ix.folders];

const key = (kind: ChatKind, id: string) => `${kind}:${id}`;

/** Your settings, looked up by chat. */
export type PrefIndex = { hasArchive?: boolean; folders: ChatFolder[]; get: (r: ChatRef) => ChatPref | undefined };
export function indexPrefs(p: ChatPrefs | undefined | null): PrefIndex {
  const byKey = new Map((p?.chats ?? []).map((c) => [key(c.kind, c.id), c]));
  return { hasArchive: p?.chats.some(c=>c.archived), folders: p?.folders ?? [], get: (r) => byKey.get(key(r.kind, r.id)) };
}

export const isPinned = (ix: PrefIndex, r: ChatRef) => !!ix.get(r)?.pinnedAt;
export const isMarkedUnread = (ix: PrefIndex, r: ChatRef) => !!ix.get(r)?.unread;
export const inFolder = (ix: PrefIndex, r: ChatRef, folder: string) => isArchived(ix, r) ? folder === ARCHIVED : folder === ALL || !!ix.get(r)?.folders?.includes(folder);

/**
 * The rows of one tab: only the folder's chats (All = every chat), pinned chats on top (latest pin first),
 * the rest newest message first.
 */
export function arrange<T>(rows: T[], ix: PrefIndex, folder: string, ref: (r: T) => ChatRef, at: (r: T) => number): T[] {
  const pin = (r: T) => ix.get(ref(r))?.pinnedAt ?? 0;
  return rows.filter((r) => inFolder(ix, ref(r), folder) && (ix.get(ref(r))?.deletedAt ?? -1) < at(r)).sort((a, b) => {
    const pa = pin(a), pb = pin(b);
    if (pa || pb) return pb - pa; // pinned first; among pinned the latest pin on top
    return at(b) - at(a);
  });
}

/** Unread chats in a tab (a chat marked unread counts too), for the badge on the folder tab. */
export function unreadChats<T>(rows: T[], ix: PrefIndex, folder: string, ref: (r: T) => ChatRef, unread: (r: T) => number) {
  return rows.filter((r) => inFolder(ix, ref(r), folder) && (ix.get(ref(r))?.deletedAt ?? -1) < ((r as { at?: number }).at ?? Infinity) && (unread(r) > 0 || isMarkedUnread(ix, ref(r)))).length;
}

/** The selected tab, or All once that folder is gone (deleted on another device). */
export const liveTab = (ix: PrefIndex, tab: string) => (tab === ALL || (tab === ARCHIVED && ix.hasArchive) || ix.folders.some((f) => f.id === tab) ? tab : ALL);

/** The action that marks a chat read on the server (personal chat, group, inbox conversation). */
export function readAction(r: ChatRef): [string, Record<string, unknown>] {
  return r.kind === "pm" ? ["pm.read", { chatId: r.id }] : r.kind === "group" ? ["group.read", { groupId: r.id }] : ["conv.read", { id: r.id }];
}

type Countable = { lastMessageAt?: number; id: string; unread: number };

/** A manual mark and new messages in the same chat contribute one unread chat. */
export function hasUnread(ix: PrefIndex, kind: ChatKind, row: Countable) {
  if ((ix.get({kind, id: row.id})?.deletedAt ?? -1) >= (row.lastMessageAt ?? Infinity)) return false;
  return row.unread > 0 || isMarkedUnread(ix, { kind, id: row.id });
}

export function countInboxes(ix: PrefIndex, db: {
  contacts: { id: string; type: "customer" | "business"; blockedAt?: number }[];
  conversations: (Countable & { contactId: string })[];
}, personal: (Countable & { messages: unknown[] })[] | null, groups: Countable[]) {
  const totals = { chats: 0, customer: 0, business: 0 };
  const contacts = new Map(db.contacts.map(c => [c.id, c]));
  for (const row of db.conversations) {
    const contact = contacts.get(row.contactId);
    if (!isArchived(ix,{kind:"conv",id:row.id}) && contact && !contact.blockedAt && hasUnread(ix, "conv", row)) totals[contact.type]++;
  }
  for (const row of personal ?? []) if (!isArchived(ix,{kind:"pm",id:row.id}) && row.messages.length && hasUnread(ix, "pm", row)) totals.chats++;
  for (const row of groups) if (!isArchived(ix,{kind:"group",id:row.id}) && hasUnread(ix, "group", row)) totals.chats++;
  return totals;
}

// Keep private text in the running app only. Never persist plaintext chat content.
type Draft = { text: string; modeId: string };
const drafts = new Map<string, Draft>();

export function readDraft(key: string, modes: {id: string}[]) {
  const saved = drafts.get(key);
  return saved && modes.some(m => m.id === saved.modeId) ? saved : undefined;
}

export function saveDraft(key: string, text: string, modeId?: string) {
  if (!key || !modeId) return;
  const previous = drafts.get(key)?.modeId;
  if (text.trim()) drafts.set(key, { text, modeId });
  else drafts.delete(key);
  if (previous !== drafts.get(key)?.modeId) draftListeners.forEach(notify => notify());
}

const draftListeners = new Set<() => void>();
export function watchDrafts(notify: () => void) {
  draftListeners.add(notify);
  return () => { draftListeners.delete(notify); };
}

export function draftLabel(key: string) {
  const draft = drafts.get(key);
  return !draft ? "" : draft.modeId === "internal" ? "Note draft" : "Draft";
}

export function attachmentLabel(files?: {mime: string; name: string}[]) {
  if (!files?.length) return "Attachment";
  if (files.length > 1) return files.length + " attachments";
  const file = files[0];
  if (file.mime.startsWith("audio/")) return file.name.startsWith("voice-") ? "Voice note" : "Audio";
  if (file.mime.startsWith("image/")) return "Photo";
  if (file.mime.startsWith("video/")) return "Video";
  return "Document";
}
