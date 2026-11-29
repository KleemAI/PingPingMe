import type { CallMedia, CallView } from "../types";

/**
 * Call signals for the call manager: the socket (store.tsx) and push taps (push.ts) hand them over here,
 * so neither needs to know about the call UI. A tiny listener set, like orderAlerts.ts.
 */
export type CallEvent =
  | { type: "incoming" | "update" | "ended"; call: CallView }
  | { type: "ready" } // the socket (re)connected: calls may have rung while it was down
  // a call notification was tapped (or arrived while the app is open: quiet = only ring if it still rings, say nothing otherwise)
  // answer: "Answer" was pressed on the phone-style call notification (modules/call-notify)
  | { type: "push"; callId: string; media?: CallMedia; missed?: boolean; quiet?: boolean; answer?: boolean };

const listeners = new Set<(e: CallEvent) => void>();

export function subscribeCallEvents(fn: (e: CallEvent) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emitCallEvent(e: CallEvent) {
  if ((e.type === "incoming" || e.type === "update" || e.type === "ended") && !e.call?.id) return;
  listeners.forEach((fn) => fn(e));
}

// Ringing or in a call: other sounds (spoken reminder clips) stay quiet so they don't talk over the call.
let busy = false;
export const setCallBusy = (on: boolean) => { busy = on; };
export const callBusy = () => busy;

// On a call (its room is up), not just ringing: sounds that reset the phone's audio mode (expo-audio's setAudioModeAsync
// puts Android in MODE_NORMAL with the loudspeaker on) must wait, or the call loses its echo cancelling.
let onCall = false;
// The calls whose screen (room) is open: opening one again goes back to that screen instead of connecting a second room.
const screens = new Set<string>();
const roomListeners = new Set<() => void>();
export const setCallScreenOpen = (callId: string, open: boolean) => {
  if (open) screens.add(callId); else screens.delete(callId);
  const was = onCall;
  onCall = screens.size > 0;
  if (was !== onCall) roomListeners.forEach((fn) => fn());
};
export const callScreenOpen = (callId: string) => screens.has(callId);
export const inCallRoom = () => onCall;
// for useSyncExternalStore: a sound that is already playing when a call's room opens has to stop
export const subscribeCallRoom = (fn: () => void) => {
  roomListeners.add(fn);
  return () => { roomListeners.delete(fn); };
};
