import type { Meeting, Details } from "@/shared/meetings";
import { syncRingClock } from "@/shared/callTones";
import type { CallJoin, CallMedia, CallTarget, CallView } from "../types";

/** The store's signed fetch (useStore().api). */
type Fetch = (path: string, init?: RequestInit) => Promise<Response>;

/** A refused call request: `message` is the server's own words ("Call is full", "Unblock to call"…), ready for a toast. */
export class CallApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const BASE = "/api/v1/calls";

async function send<R>(api: Fetch, path: string, method: "GET" | "POST", body?: object): Promise<R> {
  let res: Response;
  try {
    res = await api(`${BASE}${path}`, method === "POST"
      ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }
      : { method });
  } catch {
    throw new CallApiError("No connection to the server", 0);
  }
  if (res.ok) syncRingClock(res.headers.get("date"));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new CallApiError((data as { error?: string }).error ?? "Something went wrong", res.status);
  return data as R;
}

export type CallWithJoin = { call: CallView; join: CallJoin };
/** POST /calls: no `join` when the call ended at once (the person called is busy on another call). */
export type CallStart = { call: CallView; join?: CallJoin };

/** Typed client for the backend's /calls routes. */
export function callsApi(api: Fetch) {
  const id = (callId: string) => `/${encodeURIComponent(callId)}`;
  return {
    /** Start a call; the caller joins the room at once and hears ringback until someone answers. */
    start: (target: CallTarget, media: CallMedia) => send<CallStart>(api, "", "POST", { target, media }),
    meetings: () => send<{meetings:Meeting[]}>(api, "/meetings","GET"),
    createMeeting: (data:{title?:string; media?:string; starts?:number; callId?:string}) => send<Meeting>(api, "/meetings","POST",data),
    details: (code:string) => send<Details>(api, "/meetings/"+encodeURIComponent(code),"GET"),
    testReminder: (code:string) => send<{scheduled:boolean}>(api, "/meetings/"+encodeURIComponent(code)+"/test-reminder","POST"),
    remind: (code:string) => send<{subscribed:boolean}>(api, "/meetings/"+encodeURIComponent(code)+"/remind","POST"),
    revoke: (code:string) => send<unknown>(api, "/meetings/"+encodeURIComponent(code)+"/revoke","POST"),
    joinMeeting: (code:string) => send<CallWithJoin>(api, "/meetings/"+encodeURIComponent(code)+"/join","POST"),
    moderate: (callId:string,userId:string,action:"mute"|"remove") => send<unknown>(api, id(callId)+"/moderate","POST",{userId,action}),
    invitees: (callId: string, query: string) => send<{ canInvite: boolean; people: { id: string; name: string; username?: string }[] }>(api, id(callId) + "/invitees?q=" + encodeURIComponent(query), "GET"),
    invite: (callId: string, userId: string) => send<{ invited: true }>(api, id(callId) + "/invite", "POST", { userId }),
    accept: (callId: string) => send<CallWithJoin>(api, `${id(callId)}/accept`, "POST"),
    decline: (callId: string) => send<{ call: CallView }>(api, `${id(callId)}/decline`, "POST"),
    /** Join a group call (or get a fresh token to rejoin a call you're in). */
    join: (callId: string) => send<CallWithJoin>(api, `${id(callId)}/join`, "POST"),
    leave: (callId: string) => send<{ call: CallView }>(api, `${id(callId)}/leave`, "POST"),
    /** Personal: hang up for both. Group: the creator or a group admin ends it for everyone. */
    end: (callId: string) => send<{ call: CallView }>(api, `${id(callId)}/end`, "POST"),
    /** Calls still ringing for me, and calls going on in my groups. */
    active: () => send<{ incoming: CallView[]; groups: CallView[] }>(api, "/active", "GET"),
    get: (callId: string) => send<CallView>(api, id(callId), "GET"),
  };
}
