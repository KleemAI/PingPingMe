import type { CallEndReason, CallLog, CallMedia } from "@/lib/types";

/** 4:12, or 1:02:03 for long calls. */
export function callDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const kindWord = (media: CallMedia) => (media === "video" ? "video" : "voice");
const Kind = (media: CallMedia) => (media === "video" ? "Video call" : "Voice call");

/** Missed, declined or unanswered calls show in red. */
export const callMissed = (outcome: CallEndReason) => outcome === "missed" || outcome === "declined" || outcome === "no_answer";

/**
 * The call row in a chat and the chat list preview (no emoji): "Missed voice call", "Voice call · 4:12",
 * "Video call · 3 people · 25:03". `mine` = I started the call (personal chats), `group` = a group thread.
 * Same words as mobile/src/lib/calls/format.ts.
 */
export function callLogText(log: CallLog, mine: boolean, group: boolean) {
  if (log.outcome === "completed") {
    const people = group && log.participants > 1 ? ` · ${log.participants} people` : "";
    return `${Kind(log.media)}${people}${log.durationMs > 0 ? ` · ${callDuration(log.durationMs)}` : ""}`;
  }
  if (!mine || group) return `Missed ${kindWord(log.media)} call`;
  // calls I made that didn't connect
  if (log.outcome === "cancelled") return `Cancelled ${kindWord(log.media)} call`;
  const why = log.outcome === "declined" ? "Declined" : log.outcome === "busy" ? "Busy" : log.outcome === "failed" ? "Failed" : "No answer";
  return `${Kind(log.media)} · ${why}`;
}

/** How the call screen says a call ended, from my side. */
export function callEndText(reason: CallEndReason | undefined, mine: boolean) {
  switch (reason) {
    case "declined": return mine ? "Declined" : "Call ended";
    case "busy": return mine ? "Busy" : "Call ended";
    case "missed":
    case "no_answer": return mine ? "No answer" : "Missed call";
    case "failed": return "Call failed";
    default: return "Call ended";
  }
}

/** Browsers give the microphone and camera only to secure pages (https, or http://localhost). */
export const INSECURE_TEXT = "Calls in the browser need https or http://localhost";

/** Whether this page can use the microphone at all (false during SSR). */
export function mediaSupported() {
  if (typeof window === "undefined") return false;
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}
