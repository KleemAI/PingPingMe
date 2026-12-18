"use client";

import { ask } from "@/components/Confirm";
import { callConfirmation } from "@/mobile/src/shared/calls";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/client/store";
import { CallApiError, callsApi, hangUpOnUnload } from "@/lib/client/calls/api";
import { subscribeCallEvents } from "@/lib/client/calls/events";
import { INSECURE_TEXT, callEndText, mediaSupported } from "@/lib/client/calls/format";
import type { CallJoin, CallMedia, CallTarget, CallView } from "@/lib/types";
import { IncomingCall } from "./IncomingCall";
import { CallScreen } from "./CallScreen";
import { warmCallWorker } from "./callWorker";
import { prepareMicrophone } from "./microphone";
import { myDevice } from "@/lib/client/e2e";

import { prepareCallKeys } from "../../mobile/src/shared/secureCall";

/** The call this tab is in: the room to connect to and what we send (a video call answered as voice sends audio only). */
export type CurrentCall = { initialKeys?: ReturnType<typeof prepareCallKeys>; microphone?: ReturnType<typeof prepareMicrophone>; call: CallView; join: CallJoin; media: CallMedia };
export type CallPhase = "idle" | "outgoing" | "incoming" | "in_call";

type Ctx = {
  /** The backend has calls (false on the built-in demo server, which has no /calls) and this account may call. */
  available: boolean;
  phase: CallPhase;
  meId?: string;
  /** Ringing for me right now (the incoming overlay). */
  incoming: CallView | null;
  current: CurrentCall | null;
  /** The call this tab was in, ended by the other side / a timeout / an admin (the call screen says how for ~1.8 s). */
  ended: CallView | null;
  /** Calls going on in my groups (for the "Join call" bar). */
  groupCalls: CallView[];
  /** The call screen is folded into a small floating bar (the call goes on). */
  minimized: boolean;
  setMinimized: (on: boolean) => void;
  startCall: (target: CallTarget, media: CallMedia, name: string, photo?: string) => Promise<void>;
  accept: (asVoice?: boolean) => Promise<void>;
  decline: () => Promise<void>;
  joinGroup: (callId: string, linkMedia?: CallMedia) => Promise<void>;
  /** Group: leave (the call goes on). Personal: same as end. */
  leave: () => Promise<void>;
  /** Personal: hang up for both. Group: end for everyone (creator / group admin). */
  end: () => Promise<void>;
  /** The room connection dropped for good: get a fresh token for the same call (true = got one). */
  rejoin: () => Promise<boolean>;
  /** Ask the server how the call I'm in stands (the room closed on me): true = it has ended (the ended view shows). */
  settle: () => Promise<boolean>;
  /** Another tab of this browser took the call over (same session, same LiveKit identity): close it here only. */
  movedAway: () => void;
  /** The call another tab of this browser is in (they share one session, so only one tab may be in a call). */
  elsewhere: string | null;
  refreshActive: () => void;
};

const noop = async () => {};
/** Outside a CallProvider everything is off. */
const OFF: Ctx = {
  available: false, phase: "idle", incoming: null, current: null, ended: null, groupCalls: [], minimized: false, setMinimized: () => {},
  startCall: noop, accept: noop, decline: noop, joinGroup: noop, leave: noop, end: noop, rejoin: async () => false, settle: async () => true, movedAway: () => {}, elsewhere: null, refreshActive: () => {},
};

const CallCtx = createContext<Ctx>(OFF);

/** My row in a call. */
export const myPart = (call: CallView, meId?: string) => call.participants.find((p) => p.userId === meId);
/** Roles that can make or receive personal calls. */
export const canUseCalls = (role?: string) => role === "customer" || role === "admin" || role === "agent" || role === "reseller";
/** How long the call screen shows how a call ended before it closes. */
const ENDED_MS = 1800;
/** A call I just declined: a GET /calls/active answered before the decline landed must not ring it again. */
const DECLINED_MS = 15_000;
/** How long a call stays open while CallProvider remounts (e.g. moving between the team and market layouts). */
const HANDOFF_MS = 4000;

/**
 * The call this tab was in when its CallProvider went away (client-side navigation into another layout mounts a new
 * one): the next CallProvider takes it over; if none does within HANDOFF_MS, we hang up.
 */
let handoff: { cur: CurrentCall; minimized: boolean; timer: ReturnType<typeof setTimeout> } | null = null;

/** Tabs of one browser share the session cookie, so they tell each other which call each is in. */
const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
type TabMsg = { t: "in"; tab: string; user: string; callId: string } | { t: "out"; tab: string; user: string } | { t: "who"; tab: string; user: string };

/**
 * Microphone (and camera for a video call) before a call starts or is answered: the browser asks once; LiveKit opens
 * the devices again itself. Camera refused or missing → the call goes on as voice.
 */
async function askMedia(video: boolean): Promise<{ ok: true; video: boolean } | { ok: false; error: string }> {
  if (!mediaSupported()) return { ok: false, error: INSECURE_TEXT };
  // Don't open and immediately release the microphone on every repeat call.
  // LiveKit still checks capture and reports unavailable hardware in the room.
  try {
    const mic = await navigator.permissions.query({ name: "microphone" as PermissionName });
    if (mic.state === "granted") {
      if (!video) return { ok: true, video: false };
      const camera = await navigator.permissions.query({ name: "camera" as PermissionName });
      if (camera.state !== "prompt") return { ok: true, video: camera.state === "granted" };
    }
  } catch { /* Browsers without device permission queries use the prompt below. */ }
  const stop = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());
  if (video) {
    try { stop(await navigator.mediaDevices.getUserMedia({ audio: true, video: true })); return { ok: true, video: true }; }
    catch { /* camera refused / none / busy: try the microphone alone */ }
  }
  try {
    stop(await navigator.mediaDevices.getUserMedia({ audio: true }));
    return { ok: true, video: false };
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") return { ok: false, error: "Microphone blocked — allow it for this site in your browser, then try again" };
    if (name === "NotFoundError" || name === "OverconstrainedError") return { ok: false, error: "No microphone found on this computer" };
    if (name === "NotReadableError") return { ok: false, error: "The microphone is in use by another app" };
    return { ok: false, error: "Couldn't use the microphone" };
  }
}

/**
 * The call manager, mounted once inside StoreProvider: rings for incoming calls (Socket.IO "call:*" events, plus
 * GET /calls/active on load, on reconnect and when the tab comes back), keeps the one call this tab is in and talks to
 * the /calls API. Same behaviour as the phone app's CallProvider, so web and phone users can call each other.
 */
export function CallProvider({ children }: { children: React.ReactNode }) {
  const { state, toast } = useStore();
  const me = (state as { me?: { id: string; role?: string } } | null)?.me;
  const meId = me?.id;
  const allowed = !!meId && canUseCalls(me?.role);
  // null = not known yet; false = this server has no /calls (the built-in demo server)
  const [backend, setBackend] = useState<boolean | null>(null);
  const enabled = allowed && backend !== false;
  const [incoming, setIncoming] = useState<CallView | null>(null);
  const [current, setCurrent] = useState<CurrentCall | null>(null);
  const [groupCalls, setGroupCalls] = useState<CallView[]>([]);
  const [ended, setEnded] = useState<CallView | null>(null);
  const [minimized, setMinimized] = useState(false);
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  // events arrive in listeners set up once, so they read the latest values from refs
  const incomingRef = useRef(incoming);
  // Prepare the worker without opening the microphone, camera or room.
  const incomingId = incoming?.id;
  useEffect(() => {
    if (!enabled || !meId || !incomingId) return;
    warmCallWorker();
    void myDevice(meId).catch(() => {});
  }, [enabled, meId, incomingId]);
  const currentRef = useRef(current);
  const meRef = useRef(meId);
  incomingRef.current = incoming;
  currentRef.current = current;
  meRef.current = meId;
  const busyAction = useRef(false);
  const declined = useRef(new Set<string>());
  // other tabs of this browser: tab id -> the call it is in
  const [otherTabs, setOtherTabs] = useState<Record<string, string>>({});
  const otherTabsRef = useRef(otherTabs);
  otherTabsRef.current = otherTabs;
  const chan = useRef<BroadcastChannel | null>(null);
  const elsewhere = Object.values(otherTabs)[0] ?? null;

  const fail = useCallback((e: unknown) => {
    toast(e instanceof CallApiError ? e.message : "Something went wrong", "error");
  }, [toast]);

  const putIncoming = useCallback((v: CallView | null) => { incomingRef.current = v; setIncoming(v); }, []);
  const putCurrent = useCallback((v: CurrentCall | null) => {
    const previous = currentRef.current;
    if (previous?.initialKeys !== v?.initialKeys) previous?.initialKeys?.cancel();
    if (previous?.microphone !== v?.microphone) previous?.microphone?.cancel();
    currentRef.current = v;
    setCurrent(v);
  }, []);

  // the ended view closes by itself
  useEffect(() => {
    if (!ended) return;
    const t = setTimeout(() => setEnded((e) => (e?.id === ended.id ? null : e)), ENDED_MS);
    return () => clearTimeout(t);
  }, [ended]);

  /** Keep the group bar list in step with what we hear. */
  const upsertGroup = useCallback((call: CallView) => {
    if (call.kind !== "group") return;
    setGroupCalls((list) => {
      const rest = list.filter((x) => x.id !== call.id);
      return call.state === "ended" ? rest : [call, ...rest];
    });
  }, []);

  const ring = useCallback((call: CallView) => {
    const mine = myPart(call, meRef.current);
    if (call.state === "ended" || (call.createdBy.id === meRef.current && !call.ringStartedAt) || mine?.state !== "ringing") return;
    if (declined.current.has(call.id)) return;
    // another tab is in a call: that tab answers "busy"
    if (Object.keys(otherTabsRef.current).length) return;
    const cur = currentRef.current;
    const inc = incomingRef.current;
    if (cur?.call.id === call.id) return; // already answered here
    if (inc?.id === call.id) { putIncoming(call); return; }
    // already ringing or in a call: the second caller hears "busy" instead of waiting
    if (cur || inc) { callsApi.decline(call.id).catch(() => {}); return; }
    putIncoming(call);
  }, [putIncoming]);

  const changed = useCallback((call: CallView) => {
    upsertGroup(call);
    // a call another tab was in is over (that tab may have been closed without saying so)
    if (call.state === "ended") {
      setOtherTabs((m) => {
        const rest = Object.fromEntries(Object.entries(m).filter(([, id]) => id !== call.id));
        return Object.keys(rest).length === Object.keys(m).length ? m : rest;
      });
    }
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
    callsApi.active().then((r) => {
      setBackend(true);
      setGroupCalls(r.groups.filter((g) => g.state !== "ended"));
      for (const c of r.incoming) ring(c);
      // the overlay rings for a call that stopped ringing for me while the socket was down: look it up
      const inc = incomingRef.current;
      if (inc && !r.incoming.some((c) => c.id === inc.id)) {
        callsApi.get(inc.id).then(changed).catch(() => { if (incomingRef.current?.id === inc.id) putIncoming(null); });
      }
      // the call we're in ended while we weren't listening (a personal call isn't in either list)
      const cur = currentRef.current;
      if (cur && (cur.call.kind === "personal" || !r.groups.some((g) => g.id === cur.call.id))) {
        callsApi.get(cur.call.id).then((c) => { if (c.state === "ended") changed(c); }).catch(() => {});
      }
    }).catch((e) => {
      // the built-in demo server (no API_URL) has no /calls: no call buttons anywhere
      if (e instanceof CallApiError && e.status === 404) setBackend(false);
    });
  }, [enabled, ring, changed, putIncoming]);

  useEffect(() => subscribeCallEvents((e) => {
    if (!enabled) return;
    if (e.type === "incoming") { upsertGroup(e.call); ring(e.call); }
    else if (e.type === "update" || e.type === "ended") changed(e.call);
    else if (e.type === "ready") refreshActive();
  }), [enabled, ring, changed, refreshActive, upsertGroup]);

  // on start, and each time the tab comes back to the front
  useEffect(() => {
    if (!enabled) { putIncoming(null); setGroupCalls([]); return; }
    refreshActive();
    const onVisible = () => { if (!document.hidden) refreshActive(); };
    window.addEventListener("focus", refreshActive);
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.removeEventListener("focus", refreshActive); document.removeEventListener("visibilitychange", onVisible); };
  }, [enabled, refreshActive, putIncoming]);

  // closing / reloading the tab hangs up (best effort; the server's reconcile loop is the safety net). Only pagehide:
  // beforeunload also fires for a download or a tel:/mailto: link, where the page (and the call) stays.
  useEffect(() => {
    // the call the previous CallProvider of this tab was in (another layout, or a Strict Mode remount in dev)
    if (handoff) {
      const h = handoff;
      handoff = null;
      clearTimeout(h.timer);
      if (!currentRef.current) { putCurrent(h.cur); setMinimized(h.minimized); }
    }
    let sent = "";
    const bye = () => {
      const cur = currentRef.current;
      if (!cur || sent === cur.call.id) return;
      sent = cur.call.id;
      if (meRef.current) chan.current?.postMessage({ t: "out", tab: TAB_ID, user: meRef.current } satisfies TabMsg);
      hangUpOnUnload(cur.call.id, cur.call.kind === "personal");
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      // this provider goes away (moving to another part of the site): the next one takes the call over, else hang up
      const cur = currentRef.current;
      if (!cur || sent === cur.call.id) return;
      if (handoff) clearTimeout(handoff.timer);
      const timer = setTimeout(() => {
        if (handoff?.cur !== cur) return;
        handoff = null;
        hangUpOnUnload(cur.call.id, cur.call.kind === "personal");
      }, HANDOFF_MS);
      handoff = { cur, minimized: minimizedRef.current, timer };
    };
  }, [putCurrent]);

  // tabs of this browser share a session (one LiveKit identity): each says which call it is in
  useEffect(() => {
    if (!meId || typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel("bm-calls");
    chan.current = c;
    const say = () => {
      const cur = currentRef.current;
      c.postMessage(cur
        ? { t: "in", tab: TAB_ID, user: meId, callId: cur.call.id } satisfies TabMsg
        : { t: "out", tab: TAB_ID, user: meId } satisfies TabMsg);
    };
    c.onmessage = (ev: MessageEvent<TabMsg>) => {
      const m = ev.data;
      if (!m || m.tab === TAB_ID || m.user !== meId) return;
      if (m.t === "who") { if (currentRef.current) say(); return; }
      setOtherTabs((all) => {
        if (m.t === "in") return all[m.tab] === m.callId ? all : { ...all, [m.tab]: m.callId };
        if (!(m.tab in all)) return all;
        const rest = { ...all };
        delete rest[m.tab];
        return rest;
      });
    };
    c.postMessage({ t: "who", tab: TAB_ID, user: meId } satisfies TabMsg);
    say();
    return () => {
      c.postMessage({ t: "out", tab: TAB_ID, user: meId } satisfies TabMsg);
      c.close();
      if (chan.current === c) chan.current = null;
      setOtherTabs({});
    };
  }, [meId]);

  // tell the other tabs each time this tab goes into / out of a call
  const currentId = current?.call.id ?? null;
  useEffect(() => {
    if (!meId) return;
    chan.current?.postMessage(currentId
      ? { t: "in", tab: TAB_ID, user: meId, callId: currentId } satisfies TabMsg
      : { t: "out", tab: TAB_ID, user: meId } satisfies TabMsg);
  }, [currentId, meId]);

  /**
   * Into the call screen with a room token. No token, or the call already over (the person called is busy on another
   * call): no room to open — say how it ended instead, and this tab isn't "in a call".
   */
  const open = (call: CallView, join: CallJoin | undefined, media: CallMedia, microphone: CurrentCall["microphone"]) => {
    upsertGroup(call);
    if (!join || call.state === "ended") {
      microphone?.cancel();
      toast(callEndText(call.endReason, call.createdBy.id === meRef.current), "error");
      return;
    }
    setEnded(null);
    setMinimized(false);
    const initialKeys = meRef.current ? prepareCallKeys(call.id, myDevice(meRef.current), (path, init) => fetch("/api" + path, init), call.createdBy.id === meRef.current) : undefined;
    putCurrent({ call, join, media, initialKeys, microphone });
  };

  /** One call action at a time (a double click must not start two calls). */
  const guard = async (fn: () => Promise<void>) => {
    if (busyAction.current) return;
    busyAction.current = true;
    try { await fn(); } finally { busyAction.current = false; }
  };

  /** Mic (+ camera) for a call; says what's wrong and returns null when the call can't go ahead. */
  const media = async (want: CallMedia) => {
    warmCallWorker();
    void import("./CallRoom").catch(() => {});
    if (meRef.current) void myDevice(meRef.current).catch(() => {});
    const perm = await askMedia(want === "video");
    if (!perm.ok) { toast(perm.error, "error"); return null; }
    if (want === "video" && !perm.video) toast("Camera not available — continuing as a voice call", "error");
    return perm.video ? "video" as const : "audio" as const;
  };

  const startCall = useCallback(async (target: CallTarget, want: CallMedia, name: string, photo?: string) => {
    if (!enabled) return;
    if (currentRef.current) { setMinimized(false); toast("You're already in a call", "error"); return; }
    if (Object.keys(otherTabsRef.current).length) { toast("You're in a call in another tab", "error"); return; }
    const caller = meRef.current;
    if (!caller || incomingRef.current || busyAction.current) return;
    const confirmed = await ask(callConfirmation(want, name, target.type === "group", photo));
    if (!confirmed || caller !== meRef.current || incomingRef.current || currentRef.current || Object.keys(otherTabsRef.current).length) return;
    return guard(async () => {
      const m = await media(want);
      if (!m) return;
      const microphone = prepareMicrophone();
      try {
        const r = await callsApi.start(target, want);
        open(r.call, r.join, m, microphone);
      } catch (e) { microphone.cancel(); fail(e); }
    });
  }, [enabled, fail, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const accept = useCallback((asVoice?: boolean) => guard(async () => {
    const inc = incomingRef.current;
    if (!inc) return;
    const m = await media(inc.media === "video" && !asVoice ? "video" : "audio");
    if (!m) return; // still ringing: the person can allow the microphone and try again, or decline
    if (incomingRef.current?.id !== inc.id) return;
    const microphone = prepareMicrophone();
    try {
      const r = await callsApi.accept(inc.id);
      putIncoming(null);
      open(r.call, r.join, m, microphone);
    } catch (e) {
      microphone.cancel();
      putIncoming(null);
      fail(e);
    }
  }), [fail, toast, putIncoming]); // eslint-disable-line react-hooks/exhaustive-deps

  const decline = useCallback(async () => {
    const inc = incomingRef.current;
    if (!inc) return;
    putIncoming(null);
    declined.current.add(inc.id);
    setTimeout(() => declined.current.delete(inc.id), DECLINED_MS);
    callsApi.decline(inc.id).catch(() => {});
  }, [putIncoming]);

  const joinGroup = useCallback((callId: string, linkMedia?: CallMedia) => guard(async () => {
    if (!enabled) return;
    const cur = currentRef.current;
    if (cur?.call.id === callId) { setMinimized(false); return; }
    if (cur) { toast("You're already in a call", "error"); return; }
    if (Object.keys(otherTabsRef.current).length) { toast("You're in a call in another tab", "error"); return; }
    const known = groupCalls.find((g) => g.id === callId) ?? (incomingRef.current?.id === callId ? incomingRef.current : null);
    const m = await media(linkMedia ?? known?.media ?? "audio");
    if (!m) return;
    const microphone = prepareMicrophone();
    try {
      const r = await (linkMedia ? callsApi.joinMeeting(callId) : callsApi.join(callId));
      if (incomingRef.current?.id === callId) putIncoming(null);
      open(r.call, r.join, r.call.media === "video" ? m : "audio", microphone);
    } catch (e) { microphone.cancel(); fail(e); refreshActive(); }
  }), [enabled, fail, toast, groupCalls, putIncoming, refreshActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const leave = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return;
    putCurrent(null);
    // a personal call is between two people: leaving it hangs up for both
    const r = await (cur.call.kind === "personal" ? callsApi.end(cur.call.id) : callsApi.leave(cur.call.id)).catch(() => null);
    if (r?.call) upsertGroup(r.call);
  }, [putCurrent, upsertGroup]);

  const end = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return;
    putCurrent(null);
    const r = await callsApi.end(cur.call.id).catch((e) => { fail(e); return null; });
    if (r?.call) upsertGroup(r.call);
  }, [putCurrent, upsertGroup, fail]);

  /** Looks the call up and passes it to changed(): true = it is over (current cleared, ended view set). */
  const settleCall = useCallback(async (callId: string) => {
    try {
      const c = await callsApi.get(callId);
      changed(c);
      return c.state === "ended";
    } catch {
      return false;
    }
  }, [changed]);

  const rejoin = useCallback(async () => {
    const cur = currentRef.current;
    if (!cur) return false;
    try {
      const r = await callsApi.join(cur.call.id);
      if (currentRef.current?.call.id !== cur.call.id) return false;
      if (!r.join || r.call.state === "ended") { changed(r.call); return false; }
      putCurrent({ ...cur, call: r.call, join: r.join, initialKeys: undefined, microphone: undefined });
      return true;
    } catch {
      // "This call has ended" and the like: find out how it stands so the screen can say how it ended
      await settleCall(cur.call.id);
      return false;
    }
  }, [putCurrent, changed, settleCall]);

  const movedAway = useCallback(() => {
    if (!currentRef.current) return;
    putCurrent(null);
    setMinimized(false);
    toast("The call moved to another tab");
  }, [putCurrent, toast]);

  const settle = useCallback(async () => {
    const cur = currentRef.current;
    return cur ? settleCall(cur.call.id) : true;
  }, [settleCall]);

  useEffect(() => {
    if (!enabled || !meId) return;
    let live = true;
    const check = async () => {
      const list = await callsApi.meetings().catch(()=>null);
      if (!live || !list) return;
      for (const meeting of list.meetings) {
        const left = meeting.starts - Date.now();
        if (left < -30000 || left > 300000 || currentRef.current) continue;
        const key = "ping-meeting-" + meId + "-" + meeting.code;
        if (sessionStorage.getItem(key)) continue;
        sessionStorage.setItem(key,"1");
        toast(meeting.title+" · "+new Date(meeting.starts).toLocaleTimeString());
        if (document.hidden && typeof Notification!=="undefined" && Notification.permission==="granted") {
          const alert=new Notification("Upcoming pingpingme call",{body:"Your meeting starts soon."});
          alert.onclick=()=>{window.focus();window.location.assign(meeting.url)};
        }
      }
    };
    void check();
    const timer=setInterval(()=>void check(),60000);
    return ()=>{live=false;clearInterval(timer)};
  },[enabled,meId,toast]);

  const phase: CallPhase = current
    ? (current.call.state === "ringing" && current.call.createdBy.id === meId ? "outgoing" : "in_call")
    : incoming ? "incoming" : "idle";

  const starter = useMemo(() => ({ available: enabled, startCall }), [enabled, startCall]);
  const value = useMemo<Ctx>(() => ({
    // shown until the server says it has no /calls (404), so a slow or failed check never hides the buttons
    available: enabled, phase, meId, incoming, current, ended, groupCalls, minimized, setMinimized,
    startCall, accept, decline, joinGroup, leave, end, rejoin, settle, movedAway, elsewhere, refreshActive,
  }), [enabled, phase, meId, incoming, current, ended, groupCalls, minimized, startCall, accept, decline, joinGroup, leave, end, rejoin, settle, movedAway, elsewhere, refreshActive]);

  return (
    <CallCtx.Provider value={value}>
      <StartCtx.Provider value={starter}>{children}</StartCtx.Provider>
      {enabled && <IncomingCall />}
      {enabled && <CallScreen />}
    </CallCtx.Provider>
  );
}

// Chat history only needs the action, not every ringing and participant update.
const StartCtx = createContext<Pick<Ctx, "available" | "startCall">>(OFF);
export function useCallStarter() { return useContext(StartCtx); }

export function useCalls() {
  return useContext(CallCtx);
}
