import { syncRingClock } from "@/mobile/src/shared/callTones";
import type { Meeting, Details } from "@/mobile/src/shared/meetings";
import type { CallJoin, CallMedia, CallTarget, CallView } from "@/lib/types";

/** A refused call request: `message` is the server's own words ("Call is full", "Unblock to call"…), ready for a toast. */
export class CallApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** The browser calls the backend through Next's /api rewrite, signed in with the session cookie. */
const BASE = "/api/calls";

async function send<R>(path: string, method: "GET" | "POST", body?: object): Promise<R> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, method === "POST"
      ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}), cache: "no-store" }
      : { method, cache: "no-store" });
  } catch {
    throw new CallApiError("No connection to the server", 0);
  }
  if (res.ok) syncRingClock(res.headers.get("date"));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CallApiError((data as { error?: string }).error ?? (res.status === 404 ? "Calls aren't available here" : "Something went wrong"), res.status);
  return data as R;
}

export type CallWithJoin = { call: CallView; join: CallJoin };
/** POST /calls: no `join` when the call ended at once (the person called is busy on another call). */
export type CallStart = { call: CallView; join?: CallJoin };
export type ActiveCalls = { incoming: CallView[]; groups: CallView[] };

const id = (callId: string) => `/${encodeURIComponent(callId)}`;

/** Typed client for the backend's /calls routes (same contract as the phone app). */
export const callsApi = {
  /** Start a call; the caller joins the room at once and hears ringback until someone answers. */
  start: (target: CallTarget, media: CallMedia) => send<CallStart>("", "POST", { target, media }),
  meetings: () => send<{meetings:Meeting[]}>("/meetings","GET"),
  createMeeting: (data:{title?:string; media?:string; starts?:number; callId?:string}) => send<Meeting>("/meetings","POST",data),
  details: (code:string) => send<Details>("/meetings/"+encodeURIComponent(code),"GET"),
  remind: (code:string) => send<{subscribed:boolean}>("/meetings/"+encodeURIComponent(code)+"/remind","POST"),
    revoke: (code:string) => send<unknown>("/meetings/"+encodeURIComponent(code)+"/revoke","POST"),
  joinMeeting: (code:string) => send<CallWithJoin>("/meetings/"+encodeURIComponent(code)+"/join","POST"),
  moderate: (callId:string,userId:string,action:"mute"|"remove") => send<unknown>(id(callId)+"/moderate","POST",{userId,action}),
  invitees: (callId: string, query: string) => send<{ canInvite: boolean; people: { id: string; name: string; username?: string }[] }>(id(callId) + "/invitees?q=" + encodeURIComponent(query), "GET"),
  invite: (callId: string, userId: string) => send<{ invited: true }>(id(callId) + "/invite", "POST", { userId }),
  accept: (callId: string) => send<CallWithJoin>(`${id(callId)}/accept`, "POST"),
  decline: (callId: string) => send<{ call: CallView }>(`${id(callId)}/decline`, "POST"),
  /** Join a group call (or get a fresh token to rejoin a call you're in). */
  join: (callId: string) => send<CallWithJoin>(`${id(callId)}/join`, "POST"),
  leave: (callId: string) => send<{ call: CallView }>(`${id(callId)}/leave`, "POST"),
  /** Personal: hang up for both. Group: the creator or a group admin ends it for everyone. */
  end: (callId: string) => send<{ call: CallView }>(`${id(callId)}/end`, "POST"),
  /** Calls still ringing for me, and calls going on in my groups. */
  active: () => send<ActiveCalls>("/active", "GET"),
  get: (callId: string) => send<CallView>(id(callId), "GET"),
};

/**
 * Hang up while the page is closing (pagehide): a keepalive request outlives the page. Best effort —
 * if it never arrives, the server's reconcile loop notices the empty room within ~40 s.
 */
export function hangUpOnUnload(callId: string, personal: boolean) {
  try {
    void fetch(`${BASE}${id(callId)}/${personal ? "end" : "leave"}`, {
      method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: "{}",
    }).catch(() => {});
  } catch { /* the page is going away anyway */ }
}
