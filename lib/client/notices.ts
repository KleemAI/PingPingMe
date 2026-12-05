/**
 * "notice" from the socket: the same notification the backend sends to your phone (PushService.notify), for your open
 * web app — a personal message, being added to a group, a step of one of your P2P orders.
 */
export type Notice = {
  title: string;
  body: string;
  data?: { type?: string; id?: string; kind?: string; [k: string]: string | undefined };
};

type Listener = (n: Notice) => void;
const listeners = new Set<Listener>();

/** The store's socket emits here; LiveNotices and NewOrderAlert listen. Returns an unsubscribe function. */
export function subscribeNotices(fn: Listener) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emitNotice(n: Notice) {
  if (!n || typeof n.title !== "string") return;
  listeners.forEach((fn) => fn(n));
}
