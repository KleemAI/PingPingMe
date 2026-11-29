import type { CallView } from "@/lib/types";

/**
 * Call signals for the call manager: the socket in store.tsx hands them over here, so it doesn't need to know about
 * the call UI. A tiny listener set, like orderAlerts.ts.
 */
export type CallEvent =
  | { type: "incoming" | "update" | "ended"; call: CallView }
  | { type: "ready" }; // the socket (re)connected: calls may have rung while it was down

const listeners = new Set<(e: CallEvent) => void>();

export function subscribeCallEvents(fn: (e: CallEvent) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emitCallEvent(e: CallEvent) {
  if ((e.type === "incoming" || e.type === "update" || e.type === "ended") && !e.call?.id) return;
  listeners.forEach((fn) => fn(e));
}
