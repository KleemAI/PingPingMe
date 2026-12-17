// A temporary loss of remote tracks must never restart the outgoing tone.
export function shouldRingBack(mine: boolean, alone: boolean, state: string, answeredAt: unknown, firstJoin: number | null) {
  return mine && alone && state === "ringing" && answeredAt == null && firstJoin === null;
}

// Share the server's ring window across the web overlay and Android notification.
// A later group invitation starts its own window, independent of the room age.
export function remainingRingMs(call: { createdAt: number; ringStartedAt?: number; ringSeconds?: number }, now = Date.now()) {
  const duration = (call.ringSeconds ?? 40) * 1000;
  const elapsed = Math.max(0, now - (call.ringStartedAt ?? call.createdAt));
  return Math.max(0, duration - elapsed);
}
