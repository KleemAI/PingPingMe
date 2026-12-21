import { useLayoutEffect, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, PermissionsAndroid, Platform } from "react-native";
import { router } from "expo-router";
import { useStore } from "@/lib/store";
import { canUsePeople } from "@/lib/people";
import { callsAvailable } from "@/lib/calls/globals";
import { myDevice } from "@/lib/e2e";
import { CallApiError, callsApi } from "@/lib/calls/api";
import { setCallBusy, subscribeCallEvents } from "@/lib/calls/events";
import { callEndText } from "@/lib/calls/format";
import { dismissCallNotices } from "@/lib/push";
import { CallNotify } from "../../../modules/call-notify";
import type { CallJoin, CallMedia, CallTarget, CallView } from "@/lib/types";
import { remainingRingMs } from "@/shared/callTones";
import { callConfirmation } from "@/shared/calls";
import { confirm, notice } from "@/components/Confirm";

import { prepareCallKeys } from "@/shared/secureCall";

/** The call this phone is in: the room to connect to and what we send (a video call answered as voice sends audio only). */
export type CurrentCall = { initialKeys?: ReturnType<typeof prepareCallKeys>; call: CallView; join: CallJoin; media: CallMedia };
export type CallPhase = "idle" | "outgoing" | "incoming" | "in_call";

type Ctx = {
  minimized: boolean; setMinimized: (v:boolean) => void;
  phase: CallPhase;
  meId?: string;
  /** Ringing for me right now (the full-screen incoming overlay). */
  incoming: CallView | null;
  cameraOffFor: string | null;
  setCameraOffFor: (id: string | null) => void;
  current: CurrentCall | null;
  /** The call this phone was in, once it ended (the call screen shows how it ended before closing). */
  ended: CallView | null;
  /** Calls going on in my groups (for the "Join call" banner). */
  groupCalls: CallView[];
  startCall: (target: CallTarget, media: CallMedia, name: string, photo?: string) => Promise<void>;
  accept: (asVoice?: boolean) => Promise<void>;
  decline: () => Promise<void>;
  joinGroup: (callId: string, linkMedia?: CallMedia) => Promise<void>;
  /** Group: leave (the call goes on). Personal: same as end. */
  leave: () => Promise<void>;
  /** Personal: hang up for both. Group: end for everyone (creator / group admin). */
  end: () => Promise<void>;
  /** The room connection dropped for good: get a fresh token for the same call. */
  rejoin: () => Promise<boolean>;
  /** Ask the server how the call I'm in stands (the room closed on me): true = it has ended (the ended view shows). */
  settle: () => Promise<boolean>;
  refreshActive: () => void;
};

const CallCtx = createContext<Ctx | null>(null);

export const NO_CALLS_TEXT = "Install the latest app version to make calls";
/** My row in a call. */
export const myPart = (call: CallView, meId?: string) => call.participants.find((p) => p.userId === meId);

/**
 * Microphone (and camera for video) before a call starts or is answered; Bluetooth so headsets work on Android 12+.
 * iOS asks by itself the first time the call uses them.
 */
async function askPermissions(video: boolean): Promise<{ ok: boolean; video: boolean }> {
  if (Platform.OS !== "android") return { ok: true, video };
  const P = PermissionsAndroid.PERMISSIONS;
  const want = [P.RECORD_AUDIO, ...(video ? [P.CAMERA] : []), ...(Number(Platform.Version) >= 31 ? [P.BLUETOOTH_CONNECT] : [])];
  try {
    const got = await PermissionsAndroid.requestMultiple(want);
    if (got[P.RECORD_AUDIO] !== "granted") return { ok: false, video };
    return { ok: true, video: video && got[P.CAMERA] === "granted" };
  } catch {
    return { ok: false, video };
  }
}

/**
 * The call manager, mounted once at the root: rings for incoming calls (socket while the app is open, push taps
 * otherwise), keeps the one call this phone is in and talks to the /calls API. Works on every build: LiveKit itself
 * is only loaded by the call screen, and only where the app has its native code (callsAvailable).
 */
/** The phone-style "Incoming call" notification (Android app build; nothing in Expo Go), for the ring time left. */
function showCallNotice(c: CallView) {
  const left = remainingRingMs(c);
  if (left < 3_000) return;
  try { CallNotify?.show?.(c.id, c.media, c.kind === "group" ? `${c.createdBy.name} · ${c.groupName ?? "Group"}` : c.createdBy.name, left); } catch { /* older build */ }
}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { api, token, state, toast } = useStore();
  const me = (state as { me?: { id: string; role?: string } } | null)?.me;
  const meId = me?.id;
  const enabled = !!token && Platform.OS !== "web" && canUsePeople(me?.role);
  const calls = useMemo(() => callsApi(api), [api]);
  const [incoming, setIncoming] = useState<CallView | null>(null);
  const [cameraOffFor, setCameraOffFor] = useState<string | null>(null);
  const [current, setCurrent] = useState<CurrentCall | null>(null);
  const [minimized,setMinimized] = useState(false);
  const [groupCalls, setGroupCalls] = useState<CallView[]>([]);
  const [ended, setEnded] = useState<CallView | null>(null);
  // events arrive in listeners set up once, so they read the latest values from refs
  const incomingRef = useRef(incoming);
  const incomingId = incoming?.id;
  useEffect(() => {
    if (incomingId && meId && enabled) void myDevice(meId, api, token ?? "").catch(() => {});
  }, [incomingId, meId, enabled, api, token]);
  const currentRef = useRef(current);
  // Responses from an old login or an earlier reconnect must never replace newer call state.
  const session = useRef(0);
  const refresh = useRef(0);
  useLayoutEffect(() => () => { session.current++; refresh.current++; }, [token, meId, enabled]);
  const meRef = useRef(meId);
  useLayoutEffect(() => { meRef.current = meId; });
  const busyAction = useRef(false);

  const fail = useCallback((e: unknown) => {
    toast(e instanceof CallApiError ? e.message : "Something went wrong", "error");
  }, [toast]);

  const putIncoming = useCallback((v: CallView | null) => { incomingRef.current = v; setIncoming(v); }, []);
  const putCurrent = useCallback((v: CurrentCall | null) => {
    const previous = currentRef.current;
    if (previous?.initialKeys !== v?.initialKeys) previous?.initialKeys?.cancel();
    currentRef.current = v;
    setCurrent(v);
  }, []);

  /** Keep the group banner list in step with what we hear. */
  const upsertGroup = useCallback((call: CallView) => {
    if (call.kind !== "group") return;
    setGroupCalls((list) => {
      const rest = list.filter((x) => x.id !== call.id);
      return call.state === "ended" ? rest : [call, ...rest];
    });
  }, []);

  const ring = useCallback((call: CallView) => {
    const mine = myPart(call, meRef.current);
    if (call.state === "ended" || remainingRingMs(call) <= 0 || (call.createdBy.id === meRef.current && !call.ringStartedAt) || mine?.state !== "ringing") return;
    const cur = currentRef.current;
    const inc = incomingRef.current;
    if (cur?.call.id === call.id) return; // already answered here
    if (inc?.id === call.id) { putIncoming(call); return; }
    // already ringing or in a call: the second caller hears "busy" instead of waiting
    if (cur || inc) { calls.decline(call.id).catch(() => {}); return; }
    putIncoming(call);
    // heard on the socket with the app in the background (e.g. the phone was just locked): the overlay isn't seen, so
    // ring with the phone-style notification too (also when the push is late or never comes)
    if (AppState.currentState !== "active") showCallNotice(call);
  }, [calls, putIncoming]);

  const changed = useCallback((call: CallView) => {
    upsertGroup(call);
    const inc = incomingRef.current;
    // answered on another device, declined, timed out or cancelled → stop ringing
    if (inc?.id === call.id && (call.state === "ended" || myPart(call, meRef.current)?.state !== "ringing")) putIncoming(null);
    else if (inc?.id === call.id) putIncoming(call);
    const cur = currentRef.current;
    if (cur?.call.id === call.id) {
      if (call.state === "active") cur.initialKeys?.refresh();
      if (call.state === "ended") setEnded(call);
      putCurrent(call.state === "ended" || myPart(call, meRef.current)?.state === "left" ? null : { ...cur, call });
    }
  }, [upsertGroup, putIncoming, putCurrent]);

  const refreshActive = useCallback(() => {
    if (!enabled) return;
    const request = ++refresh.current;
    calls.active().then((r) => {
      if (request !== refresh.current) return;
      setGroupCalls(r.groups.filter((g) => g.state !== "ended"));
      for (const c of r.incoming) ring(c);
      // the overlay rings for a call that stopped ringing for me while the app wasn't listening (no socket replay):
      // look it up and let changed() clear it; can't look it up → clear it anyway
      const inc = incomingRef.current;
      if (inc && !r.incoming.some((c) => c.id === inc.id)) {
        calls.get(inc.id).then(c => {
          if (request === refresh.current && incomingRef.current === inc) changed(c);
        }).catch(() => {
          if (request === refresh.current && incomingRef.current === inc) putIncoming(null);
        });
      }
      // the call we're in ended while the app wasn't listening (a personal call isn't in either list)
      const cur = currentRef.current;
      if (cur && (cur.call.kind === "personal" || !r.groups.some((g) => g.id === cur.call.id))) {
        calls.get(cur.call.id).then((c) => { if (request === refresh.current && c.state === "ended") changed(c); }).catch(() => {});
      }
    }).catch(() => {});
  }, [enabled, calls, ring, changed, putIncoming]);

  // a push for a call: still ringing → show it; over → say so (taps only)
  const acceptRef = useRef<(asVoice?: boolean) => Promise<void>>(async () => {});
  const fromPush = useCallback(async (callId: string, missed: boolean, quiet: boolean, answer = false) => {
    const login = session.current;
    try {
      const call = await calls.get(callId);
      if (login !== session.current) return;
      if (!missed && remainingRingMs(call) > 0 && call.state !== "ended" && myPart(call, meRef.current)?.state === "ringing") {
        // "Answer" on the call notification: answer this call straight away. Not through ring(), which would decline it
        // as "busy" if an older overlay (unseen while the app was in the background) were still up.
        if (answer && !currentRef.current) {
          putIncoming(call);
          await acceptRef.current();
          return;
        }
        ring(call);
        return;
      }
      CallNotify?.cancel(callId);
      if (!incomingRef.current && !currentRef.current) CallNotify?.clearLockScreen();
      if (quiet) return;
      if (missed || call.state === "ended") {
        if (call.kind === "personal" && call.personalChatId) router.push({ pathname: "/people/[id]", params: { id: call.personalChatId } });
        else if (call.kind === "group" && call.groupId) router.push({ pathname: "/people/group/[id]", params: { id: call.groupId } });
        // an old "Incoming call" notice for a call I answered or declined just opens the chat; "Missed" only if I missed it
        const st = myPart(call, meRef.current)?.state;
        if (!missed && (st === "missed" || st === "ringing")) toast("Missed call");
      }
    } catch {
      if (login !== session.current) return;
      // couldn't look it up (no connection…): the ring stops and the app doesn't stay over the lock screen
      CallNotify?.cancel(callId);
      if (!incomingRef.current && !currentRef.current) CallNotify?.clearLockScreen();
      if (!quiet) toast(answer ? "Couldn't answer: no connection to the server" : "Missed call", answer ? "error" : "ok");
    }
  }, [calls, ring, toast, putIncoming]);

  useEffect(() => subscribeCallEvents((e) => {
    if (!enabled) return;
    if (e.type === "incoming") { upsertGroup(e.call); ring(e.call); }
    else if (e.type === "update" || e.type === "ended") changed(e.call);
    else if (e.type === "push") fromPush(e.callId, !!e.missed, !!e.quiet, !!e.answer);
  }), [enabled, ring, changed, fromPush, upsertGroup]);

  // on start, and each time the app comes back to the front
  useEffect(() => {
    if (!enabled) return;
    // Normally the socket becomes ready just after sign-in. Let that event
    // perform the initial lookup, with a bounded fallback if it is late or
    // was already delivered. Subsequent reconnects always reconcile calls.
    const fallback = setTimeout(refreshActive, 750);
    const reconcile = () => { clearTimeout(fallback); refreshActive(); };
    const unsubscribe = subscribeCallEvents(e => {
      if (e.type === "ready") reconcile();
    });
    const sub = AppState.addEventListener("change", (s) => {
      // left the app while its incoming screen rang: the phone-style notification rings on in the background
      const inc = incomingRef.current;
      if (s === "background" && inc && !currentRef.current) showCallNotice(inc);
      if (s !== "active") return;
      reconcile();
      if (incomingRef.current) CallNotify?.cancel(incomingRef.current.id); // the overlay is on screen now
    });
    return () => { clearTimeout(fallback); unsubscribe(); sub.remove(); };
  }, [enabled, refreshActive]);

  useEffect(() => {
    if (!enabled) return;
    return () => { putIncoming(null); putCurrent(null); setGroupCalls([]); setEnded(null); };
  }, [enabled, meId, putIncoming, putCurrent]);

  // the overlay stopped ringing (answered, declined, over): its "Incoming call" notice leaves the tray too
  const lastIncoming = useRef<string | null>(null);
  useEffect(() => {
    const was = lastIncoming.current;
    lastIncoming.current = incoming?.id ?? null;
    if (was && was !== incoming?.id) void dismissCallNotices(was);
  }, [incoming]);

  // the phone-style call notification (Android, app closed): the overlay rings now, so its ringtone stops; once
  // nothing rings and no call is on, the app stops showing over the lock screen
  const hadCall = useRef(false);
  useEffect(() => {
    // (in the background the socket may ring the overlay too, but nobody sees it: the notification keeps ringing)
    if (incoming && AppState.currentState === "active") CallNotify?.cancel(incoming.id);
    // only after a call (at start the app may have just been put over the lock screen for one)
    if (incoming || current) hadCall.current = true;
    else if (hadCall.current) { hadCall.current = false; CallNotify?.clearLockScreen(); }
  }, [incoming, current]);

  // the app was opened from that notification (tap, full screen, or "Answer"), also when that started the app
  useEffect(() => {
    if (!enabled || !CallNotify) return;
    const take = () => {
      const a = CallNotify?.takePendingAction();
      if (!a) return;
      // the ring stops once the call is looked up (the overlay rings instead, or it's over); "Answer" stopped it already
      fromPush(a.callId, false, false, a.action === "answer");
    };
    take();
    const sub = CallNotify.addListener("onCallAction", take);
    return () => sub.remove();
  }, [enabled, fromPush]);

  // spoken reminders stay quiet while a call rings or is on
  useEffect(() => { setCallBusy(!!incoming || !!current); }, [incoming, current]);
  useEffect(() => () => setCallBusy(false), []);

  /**
   * Into the call screen with a room token. No token, or the call already over (the person called is busy on another
   * call): no room to open — say how it ended instead, and this phone isn't "in a call".
   */
  const open = (call: CallView, join: CallJoin | undefined, media: CallMedia) => {
    if (!join || call.state === "ended") {
      setEnded(call);
      upsertGroup(call);
      toast(callEndText(call.endReason, call.createdBy.id === meRef.current), "error");
      return;
    }
    setEnded(null);
    const initialKeys = meRef.current ? prepareCallKeys(call.id, myDevice(meRef.current, api, token ?? ""), (path, init) => api("/api/v1" + path, init), call.createdBy.id === meRef.current) : undefined;
    putCurrent({ call, join, media, initialKeys });
    setMinimized(false);
  };

  /** One call action at a time (a double tap must not start two calls). */
  const guard = async (fn: () => Promise<void>) => {
    if (busyAction.current) return;
    busyAction.current = true;
    try { await fn(); } finally { busyAction.current = false; }
  };

  const startCall = useCallback(async (target: CallTarget, media: CallMedia, name: string, photo?: string) => {
    if (Platform.OS === "web") return;
    if (!callsAvailable) { await notice("Calls need the new app", NO_CALLS_TEXT, "call-outline"); return; }
    if (currentRef.current) { toast("You're already in a call", "error"); return; }
    const caller = meRef.current;
    if (!caller || incomingRef.current || busyAction.current) return;
    const confirmed = await confirm(callConfirmation(media, name, target.type === "group", photo));
    if (!confirmed || caller !== meRef.current || incomingRef.current || currentRef.current) return;
    return guard(async () => {
      if (meRef.current) void myDevice(meRef.current, api, token ?? "").catch(() => {});
      const perm = await askPermissions(media === "video");
      if (!perm.ok) { toast("Allow the microphone to make calls", "error"); return; }
      try {
        const r = await calls.start(target, media);
        open(r.call, r.join, perm.video ? media : "audio");
      } catch (e) { fail(e); }
    });
  }, [calls, fail, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const accept = useCallback((asVoice?: boolean) => guard(async () => {
    const inc = incomingRef.current;
    if (!inc) return;
    if (!callsAvailable) return;
    const perm = await askPermissions(inc.media === "video" && !asVoice && cameraOffFor !== inc.id);
    if (incomingRef.current?.id !== inc.id) return;
    if (!perm.ok) { toast("Allow the microphone to answer calls", "error"); return; }
    try {
      const r = await calls.accept(inc.id);
      putIncoming(null);
      open(r.call, r.join, perm.video ? inc.media : "audio");
    } catch (e) {
      putIncoming(null);
      fail(e);
    }
  }), [calls, fail, toast, putIncoming, cameraOffFor]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => { acceptRef.current = accept; });

  const decline = useCallback(async () => {
    const inc = incomingRef.current;
    if (!inc) return;
    putIncoming(null);
    calls.decline(inc.id).catch(() => {});
  }, [calls, putIncoming]);

  const joinGroup = useCallback((callId: string, linkMedia?: CallMedia) => guard(async () => {
    if (Platform.OS === "web") return;
    if (!callsAvailable) { await notice("Calls need the new app", NO_CALLS_TEXT, "call-outline"); return; }
    const cur = currentRef.current;
    if (cur?.call.id === callId) {
      setMinimized(false);
      return;
    }
    if (cur) { toast("You're already in a call", "error"); return; }
    const known = groupCalls.find((g) => g.id === callId) ?? incomingRef.current;
    const media = linkMedia ?? known?.media ?? "audio";
    const perm = await askPermissions(media === "video");
    if (!perm.ok) { toast("Allow the microphone to join calls", "error"); return; }
    try {
      const r = await (linkMedia ? calls.joinMeeting(callId) : calls.join(callId));
      if (incomingRef.current?.id === callId) putIncoming(null);
      open(r.call, r.join, perm.video ? r.call.media : "audio");
    } catch (e) { fail(e); refreshActive(); }
  }), [calls, fail, toast, groupCalls, putIncoming, refreshActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const leave = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return;
    putCurrent(null);
    // a personal call is between two people: leaving it hangs up for both
    const r = await (cur.call.kind === "personal" ? calls.end(cur.call.id) : calls.leave(cur.call.id)).catch(() => null);
    if (r?.call) upsertGroup(r.call);
  }, [calls, putCurrent, upsertGroup]);

  const end = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return;
    putCurrent(null);
    const r = await calls.end(cur.call.id).catch((e) => { fail(e); return null; });
    if (r?.call) upsertGroup(r.call);
  }, [calls, putCurrent, upsertGroup, fail]);

  /** Looks the call up and passes it to changed(): true = it is over (current cleared, ended view set). */
  const settleCall = async (callId: string) => {
    try {
      const c = await calls.get(callId);
      changed(c);
      return c.state === "ended";
    } catch {
      return false;
    }
  };
  const rejoin = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return false;
    try {
      const r = await calls.join(cur.call.id);
      if (currentRef.current?.call.id !== cur.call.id) return false;
      if (!r.join || r.call.state === "ended") { changed(r.call); return false; }
      putCurrent({ ...cur, call: r.call, join: r.join, initialKeys: undefined });
      return true;
    } catch {
      // "This call has ended" and the like: find out how it stands so the screen can say how it ended
      await settleCall(cur.call.id);
      return false;
    }
  }, [calls, putCurrent, changed]); // eslint-disable-line react-hooks/exhaustive-deps

  const settle = useCallback(async () => {
    const cur = currentRef.current;
    return cur ? settleCall(cur.call.id) : true;
  }, [calls, changed]); // eslint-disable-line react-hooks/exhaustive-deps

  const phase: CallPhase = current
    ? (current.call.state === "ringing" && current.call.createdBy.id === meId ? "outgoing" : "in_call")
    : incoming ? "incoming" : "idle";

  return (
    <CallCtx.Provider value={{ minimized, setMinimized, phase, meId, incoming, cameraOffFor, setCameraOffFor, current, ended, groupCalls, startCall, accept, decline, joinGroup, leave, end, rejoin, settle, refreshActive }}>
      <StartCtx.Provider value={startCall}>{children}</StartCtx.Provider>
    </CallCtx.Provider>
  );
}

// Chat history only needs the action, not every ringing and participant update.
const StartCtx = createContext<Ctx["startCall"] | null>(null);
export function useStartCall() {
  const startCall = useContext(StartCtx);
  if (!startCall) throw new Error("CallProvider missing");
  return startCall;
}

export function useCalls() {
  const c = useContext(CallCtx);
  if (!c) throw new Error("CallProvider missing");
  return c;
}
