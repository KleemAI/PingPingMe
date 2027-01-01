// A temporary loss of remote tracks must never restart the outgoing tone.
export function shouldRingBack(mine: boolean, alone: boolean, state: string, answeredAt: unknown, firstJoin: number | null) {
  return mine && alone && state === "ringing" && answeredAt == null && firstJoin === null;
}

// Estimate server time from fresh API responses without changing the device clock.
let ringClockOffset = 0;
export function syncRingClock(date: string | null, receivedAt = Date.now()) {
  if (!date) return;
  const serverTime = Date.parse(date);
  if (!Number.isFinite(serverTime)) return;
  const difference = serverTime - receivedAt;
  // HTTP dates have second precision. Leave synchronized clocks alone.
  ringClockOffset = Math.abs(difference) < 2000 ? 0 : difference;
}

// Convert the server's answer timestamp to the same clock as the local timer.
export function localCallStart(answeredAt: number | null | undefined, firstJoin: number | null) {
  return answeredAt == null ? firstJoin : answeredAt - ringClockOffset;
}

// Share the server's ring window across the web overlay and Android notification.
// A later group invitation starts its own window, independent of the room age.
export function remainingRingMs(call: { createdAt: number; ringStartedAt?: number; ringSeconds?: number }, now = Date.now() + ringClockOffset) {
  const duration = (call.ringSeconds ?? 40) * 1000;
  const elapsed = Math.max(0, now - (call.ringStartedAt ?? call.createdAt));
  return Math.max(0, duration - elapsed);
}
