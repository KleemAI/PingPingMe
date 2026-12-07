"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * "typing…" like WhatsApp. Ephemeral: it only goes over the live socket (never saved).
 *   – the Composer says "typing" at most once every 3 s while you type, and "stopped" 5 s after your last
 *     keystroke, when you send, or when you empty the box;
 *   – the others see it until "stopped" arrives, or 7 s after the last "typing" (a lost "stopped" can't stick).
 */
export type TypingChat = { kind: "pm" | "group"; id: string };
type Socketish = { connected: boolean; emit: (event: string, body: unknown) => unknown };

let socket: Socketish | null = null;
/** store.tsx hands over its socket (or null when it closes) */
export function setTypingSocket(s: Socketish | null) { socket = s; if (!s) clearAll(); }

const SEND_EVERY = 3000, IDLE_STOP = 5000, SHOW_FOR = 7000;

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
  const st = useRef<{ key: string; lastSent: number; on: boolean; idle?: ReturnType<typeof setTimeout>; chat?: TypingChat }>({ key: "", lastSent: 0, on: false });
  const key = chat ? keyOf(chat.kind, chat.id) : "";
  const first = useRef(true);
  const prevText = useRef(text);

  const sendStop = () => {
    const s = st.current;
    if (s.idle) { clearTimeout(s.idle); s.idle = undefined; }
    if (s.on && s.chat && socket?.connected) socket.emit("typing", { ...s.chat, on: false });
    s.on = false;
    s.lastSent = 0;
  };

  // leaving the chat (or the page): say "stopped" there
  useEffect(() => () => sendStop(), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const changed = text !== prevText.current;
    prevText.current = text;
    if (first.current) { first.current = false; return; }
    if (!chat || !changed) return;
    const s = st.current;
    if (s.key !== key) { s.key = key; s.on = false; s.lastSent = 0; }
    s.chat = chat;
    if (!active || !text.trim()) { sendStop(); return; }
    const now = Date.now();
    if (now - s.lastSent >= SEND_EVERY && socket?.connected) {
      socket.emit("typing", { ...chat, on: true });
      s.lastSent = now;
      s.on = true;
    }
    if (s.idle) clearTimeout(s.idle);
    s.idle = setTimeout(sendStop, IDLE_STOP);
  }, [text, key, active]); // eslint-disable-line react-hooks/exhaustive-deps
}
