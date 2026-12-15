/**
 * Instant send (optimistic UI): a message shows in the chat the moment you press Send — with a clock — while the
 * server takes its time in the background (the database is far away: a send takes seconds). When the server's own copy
 * of the message arrives, it takes the bubble's place; if sending fails, the bubble says "Not sent" with Retry.
 *
 * - Kept per thread key ("conv:<id>", "pm:<personId>", "group:<id>", "p2p:<orderId>"…), outside React, so a message
 *   still sending survives switching chats or leaving the screen, and two screens of one thread show the same bubble.
 * - Messages of one thread go to the server one after another, in the order they were typed.
 * - The server never echoes a temporary id, so its copy is recognised as: a message of mine that wasn't in the thread
 *   when I pressed Send, with the same words and files.
 * Same file in the mobile app (mobile/src/lib/outbox.ts): keep them alike.
 */
import { useSyncExternalStore } from "react";
import type { Attachment, Message } from "../types";

export type OutState = "sending" | "sent" | "failed";

export type OutItem = {
  tmpId: string;
  key: string;
  text: string;
  attachments: Attachment[];
  viewOnce?: boolean;
  replyTo?: string;
  /** who sees it (an internal note, a reply to the customer, the reseller thread) */
  audience?: Message["audience"];
  createdAt: number;
  state: OutState;
  error?: string;
  /** ids of the thread's messages when Send was pressed: the server's copy is a new one */
  baseline: Set<string>;
  job: () => Promise<unknown>;
};

export type OutDraft = Pick<OutItem, "text" | "attachments" | "viewOnce" | "replyTo" | "audience">;

/** How long a sent bubble may wait for the server's copy to show up before it just goes (the copy comes on the next reload). */
const SENT_GRACE_MS = 20_000;

const items = new Map<string, OutItem[]>();
const listeners = new Map<string, Set<() => void>>();
const chains = new Map<string, Promise<unknown>>();
const EMPTY: OutItem[] = [];
let seq = 0;

function emit(key: string) {
  listeners.get(key)?.forEach((fn) => fn());
}
function update(key: string, fn: (list: OutItem[]) => OutItem[]) {
  const next = fn(items.get(key) ?? EMPTY);
  if (next.length) items.set(key, next);
  else items.delete(key);
  emit(key);
}
function patch(key: string, tmpId: string, change: Partial<OutItem>) {
  update(key, (l) => l.map((x) => (x.tmpId === tmpId ? { ...x, ...change } : x)));
}

/** Messages of one thread are sent one after another; a failed one doesn't hold up the next. */
function enqueue(item: OutItem) {
  const { key, tmpId } = item;
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    // let the bubble reach the screen first: the job can start with heavy work (sealing for every device) that would
    // otherwise hold up that render
    await new Promise((r) => setTimeout(r, 16));
    const now = (items.get(key) ?? EMPTY).find((x) => x.tmpId === tmpId);
    if (!now || now.state !== "sending") return; // discarded meanwhile
    try {
      await now.job();
      patch(key, tmpId, { state: "sent" });
      // normally the server's copy is already here (the job waits for the reload); if not, it comes with the next one
      setTimeout(() => discardItem(key, tmpId), SENT_GRACE_MS);
    } catch (e) {
      patch(key, tmpId, { state: "failed", error: e instanceof Error && e.message ? e.message : "Couldn't send" });
    }
  });
  chains.set(key, run);
}

/**
 * Show `draft` in the thread at once and run `job` (the real send) in the background.
 * `existingIds`: the ids of the thread's messages right now.
 */
export function sendNow(key: string, draft: OutDraft, existingIds: Iterable<string>, job: () => Promise<unknown>) {
  const item: OutItem = {
    ...draft,
    tmpId: `tmp:${Date.now().toString(36)}:${++seq}`,
    key,
    createdAt: Date.now(),
    state: "sending",
    baseline: new Set(existingIds),
    job,
  };
  update(key, (l) => [...l, item]);
  enqueue(item);
  return item.tmpId;
}

export function retryItem(key: string, tmpId: string) {
  const it = (items.get(key) ?? EMPTY).find((x) => x.tmpId === tmpId);
  if (!it || it.state !== "failed") return;
  // goes to the end of the line, like a new send
  update(key, (l) => [...l.filter((x) => x.tmpId !== tmpId), { ...it, state: "sending", error: undefined, createdAt: Date.now() }]);
  enqueue({ ...it, state: "sending" });
}

export function discardItem(key: string, tmpId: string) {
  update(key, (l) => l.filter((x) => x.tmpId !== tmpId));
}

/**
 * Forget everything not yet sent (sign-out): the next account on this device must not see — or retry as itself —
 * the last one's messages. Sends already on their way finish quietly.
 */
export function failedChatKeys() {
  return new Set([...items].filter(([,list])=>list.some(item=>item.state==="failed")).map(([key])=>key));
}

export function clearOutbox() {
  const keys = [...items.keys()];
  items.clear();
  keys.forEach(emit);
}

/** The messages of `key` still waiting for the server (or that failed). Re-renders when they change. */
export function useOutbox(key: string | null | undefined): OutItem[] {
  return useSyncExternalStore(
    (fn) => {
      if (!key) return () => {};
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(fn);
      return () => { set!.delete(fn); };
    },
    () => (key ? items.get(key) ?? EMPTY : EMPTY),
    () => EMPTY,
  );
}

export type Mine = { id: string; mine: boolean; text: string; files: string[]; viewOnce?: boolean };
const sameFiles = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * The outbox items still to show next to the server's messages: the ones whose server copy has arrived are left out
 * (and a sent one is let go). `info` tells for a server message whether it is mine, its words and its file ids.
 */
export function stillPending<M>(list: OutItem[], server: M[], info: (m: M) => Mine): OutItem[] {
  if (!list.length) return EMPTY;
  const claimed = new Set<string>();
  const left: OutItem[] = [];
  const gone: (OutItem & { claimed?: string })[] = [];
  const mine = server.map(info).filter((m) => m.mine);
  for (const it of list) {
    if (it.state === "failed") { left.push(it); continue; }
    const text = it.text.trim();
    const files = it.attachments.map((a) => a.id);
    const hit = mine.find((m) => !claimed.has(m.id) && !it.baseline.has(m.id) && m.text.trim() === text
      && (it.viewOnce
        // the server never gives the sender back the files of a view-once message: the words must do
        ? !!m.viewOnce && (m.files.length === 0 || sameFiles(m.files, files))
        : sameFiles(m.files, files) || (m.files.length === files.length && !!text)));
    if (hit) { claimed.add(hit.id); if (it.state === "sent") gone.push({ ...it, claimed: hit.id }); continue; }
    left.push(it);
  }
  // let go of the sent ones whose copy is on screen (after this render). The copy they took stays theirs: a later
  // message with the same words ("ok", "ok") must wait for its own copy, not take this one when it's let go.
  if (gone.length) queueMicrotask(() => gone.forEach((g) => {
    for (const x of items.get(g.key) ?? EMPTY) if (x.tmpId !== g.tmpId) x.baseline.add(g.claimed!);
    discardItem(g.key, g.tmpId);
  }));
  return left;
}

/** An outbox item drawn as a chat bubble (MessageList): mine, with a clock or "Not sent · Retry". */
export function outboxMessage(it: OutItem, base: Pick<Message, "direction" | "authorName" | "audience"> & { authorId?: string }): Message {
  return {
    id: it.tmpId,
    audience: it.audience ?? base.audience,
    direction: base.direction,
    authorId: base.authorId,
    authorName: base.authorName,
    text: it.text,
    attachments: it.attachments,
    createdAt: it.createdAt,
    viewOnce: it.viewOnce || undefined,
    replyTo: it.replyTo,
    local: {
      state: it.state,
      error: it.error,
      retry: () => retryItem(it.key, it.tmpId),
      discard: () => discardItem(it.key, it.tmpId),
    },
  };
}

/**
 * The usual case for a screen with a MessageList: its server messages plus the bubbles still sending.
 * `base`: how my own messages look in this list (direction "out" for the team, "in" for a customer or a reseller).
 */
export function withOutbox(key: string | null | undefined, list: OutItem[], server: Message[], base: Parameters<typeof outboxMessage>[1]): Message[] {
  if (!key || !list.length) return server;
  const left = stillPending(list, server, (m) => ({
    id: m.id,
    mine: m.direction === base.direction && (!base.authorId || !m.authorId || m.authorId === base.authorId),
    text: m.text,
    files: m.attachments.map((a) => a.id),
    viewOnce: m.viewOnce,
  }));
  return left.length ? [...server, ...left.map((it) => outboxMessage(it, base))] : server;
}
