"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { createTypingChannel, type TypingChat, type TypingSocket } from "@/mobile/src/shared/typingSender";
export type { TypingChat };

/**
 * "typing…" like WhatsApp. Ephemeral: it only goes over the live socket (never saved).
 *   – the Composer says "typing" at most once every 3 s while you type, and "stopped" 5 s after your last
 *     keystroke, when you send, or when you empty the box;
 *   – the others see it until "stopped" arrives, or 7 s after the last "typing" (a lost "stopped" can't stick).
 */
const channel = createTypingChannel();
export function setTypingSocket(socket: TypingSocket | null) {
  channel.connect(socket);
  if (!socket) clearAll();
}

const SHOW_FOR = 7000;

// ── who is typing where (chat key → user id → { name, timer }) ──
const typing = new Map<string, Map<string, { name: string; timer: ReturnType<typeof setTimeout> }>>();
let snapshot: Record<string, string[]> = {};
const listeners = new Set<() => void>();
const publish = () => {
  const next: Record<string, string[]> = {};
  for (const [k, who] of typing) if (who.size) next[k] = [...who.values()].map((w) => w.name);
  snapshot = next;
  for (const l of listeners) l();
};
const keyOf = (kind: string, id: string) => `${kind}:${id}`;
function clearAll() {
  for (const who of typing.values()) for (const w of who.values()) clearTimeout(w.timer);
  typing.clear();
  publish();
}
function stop(key: string, userId: string) {
  const who = typing.get(key);
  const w = who?.get(userId);
  if (!who || !w) return;
  clearTimeout(w.timer);
  who.delete(userId);
  if (!who.size) typing.delete(key);
  publish();
}

/** socket "typing" from the server */
export function onTypingEvent(p: { kind?: string; id?: string; userId?: string; name?: string; on?: boolean }) {
  if (!p?.kind || !p.id || !p.userId) return;
  const key = keyOf(p.kind, p.id);
  if (!p.on) { stop(key, p.userId); return; }
  const who = typing.get(key) ?? new Map();
  typing.set(key, who);
  const old = who.get(p.userId);
  if (old) clearTimeout(old.timer);
  who.set(p.userId, { name: p.name || "Someone", timer: setTimeout(() => stop(key, p.userId!), SHOW_FOR) });
  publish();
}

/** a message from `userId` just arrived in the chat: they're done typing it */
export function clearTyping(kind: "pm" | "group", id: string, userId: string) { stop(keyOf(kind, id), userId); }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const empty: Record<string, string[]> = {};
/** everything at once (for the chat list): "pm:<chatId>" / "group:<groupId>" → names of who's typing */
export function useTypingAll() { return useSyncExternalStore(subscribe, () => snapshot, () => empty); }
/** names typing in one chat */
export function useTyping(chat: TypingChat | null | undefined): string[] {
  const all = useTypingAll();
  return (chat && all[keyOf(chat.kind, chat.id)]) || NONE;
}
const NONE: string[] = [];

/** "typing…" (personal chat) or "Arjun is typing…" / "Arjun and Meera are typing…" (group) */
export function typingText(names: string[], group: boolean): string | null {
  if (!names.length) return null;
  if (!group) return "typing…";
  const first = names.map((n) => n.split(" ")[0]);
  if (first.length === 1) return `${first[0]} is typing…`;
  if (first.length === 2) return `${first[0]} and ${first[1]} are typing…`;
  return `${first[0]} and ${first.length - 1} others are typing…`;
}

/**
 * The Composer side: call with the chat and what's in the box. Sends "typing" (throttled) while the text changes,
 * and "stopped" 5 s after the last change, when the box empties (sent / cleared), or when you leave the chat.
 */
export function useTypingSender(chat: TypingChat | null | undefined, text: string, active: boolean) {
  const sender = useMemo(() => channel.createSender(), []);
  const kind = chat?.kind, id = chat?.id;
  const prevText = useRef(text);

  useEffect(() => sender.stop, [sender, kind, id]);
  useEffect(() => {
    const changed = text !== prevText.current;
    prevText.current = text;
    if (!active || !kind || !id || !text.trim()) sender.stop();
    else if (changed) sender.edit({ kind, id });
  }, [sender, kind, id, active, text]);
}
