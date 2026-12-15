// A temporary loss of remote tracks must never restart the outgoing tone.
export function shouldRingBack(mine: boolean, alone: boolean, state: string, answeredAt: unknown, firstJoin: number | null) {
  return mine && alone && state === "ringing" && answeredAt == null && firstJoin === null;
}
