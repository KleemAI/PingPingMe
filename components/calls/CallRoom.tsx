"use client";

/**
 * The LiveKit side of a call in the browser. Loaded only on the client (CallScreen.tsx), so
 * livekit-client and navigator.mediaDevices are never touched on the server or during next build.
 */
import { myDevice } from "@/lib/client/e2e";
import { takeCallWorker } from "./callWorker";
import { microphoneOptions } from "./microphone";
import { subscribeCallEvents } from "@/lib/client/calls/events";
import { secureCall, reactions, reactionTopic } from "../../mobile/src/shared/secureCall";
import { Meetings } from "./Meetings";
import { callsApi } from "@/lib/client/calls/api";
import { InvitePeople } from "./InvitePeople";
import { callAudioPublishing, webConnectOptions, webSignal } from "../../mobile/src/shared/localCalls";
import { createVideoControls } from "../../mobile/src/shared/videoControls";
import { localCallStart, shouldRingBack } from "../../mobile/src/shared/callTones";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ChevronLeft, ChevronRight, Mic, MicOff, Minimize2, PhoneOff, UserPlus, X, Ellipsis, ScreenShare, SwitchCamera, Video, VideoOff, Volume2,
} from "lucide-react";
import {
  ConnectionState, DisconnectReason, ExternalE2EEKeyProvider, LocalAudioTrack, Room, RoomEvent, Track, VideoPresets, supportsAudioOutputSelection,
  type Participant, type RemoteTrack,
} from "livekit-client";
import { Avatar } from "@/components/ui";
import { callDuration } from "@/lib/client/calls/format";
import type { CurrentCall } from "./CallProvider";

export type CallRoomProps = {
  current: CurrentCall;
  meId?: string;
  /** the other person's name (personal) or the group's name */
  title: string;
  /** group creator / group admin: may end the call for everyone */
  canEndForAll: boolean;
  /** the call screen is folded away (the call goes on; video tiles aren't drawn) */
  hidden?: boolean;
  onHangUp: () => void;
  onEndForAll: () => void;
  /** the room connection was lost: ask the server for a fresh token (true = got one) */
  onRejoin: () => Promise<boolean>;
  /** the server closed the room on us: ask how the call stands (true = it ended, the screen says how) */
  onRoomClosed: () => Promise<boolean>;
  /** this session joined the same call from another tab (LiveKit DUPLICATE_IDENTITY): close here, the call goes on there */
  onMovedAway: () => void;
  onMinimize: () => void;
};

/**
 * Disconnects that a fresh token can't fix: the call was ended (room deleted), we were put out of it (taken out of the
 * group), this device joined again elsewhere, or we hung up ourselves.
 */
const FINAL = new Set<DisconnectReason | undefined>([
  DisconnectReason.ROOM_DELETED, DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.DUPLICATE_IDENTITY, DisconnectReason.CLIENT_INITIATED,
]);
/** Tiles per page in a group video grid. */
const PAGE = 9;
const RINGBACK_URL = "/sounds/ringback.wav";

const userOf = (p: Participant) => p.identity.split(":")[0];

export default function CallRoom(props: CallRoomProps) {
  const { current, meId, title, canEndForAll, hidden } = props;
  const call = current.call;
  const [room, setRoom] = useState<Room | null>(null);
  const [, setTick] = useState(0);
  const [conn, setConn] = useState<ConnectionState>(ConnectionState.Connecting);
  const [canPlay, setCanPlay] = useState(true);
  const [micError, setMicError] = useState<string | null>(null);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [verification, setVerification] = useState("");
  const [reaction, setReaction] = useState("");
  const shareDialog = useRef<HTMLDialogElement>(null);
  const [shareSound, setShareSound] = useState(false);
  const [settings, setSettings] = useState(false);
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [firstJoin, setFirstJoin] = useState<number | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const audioHost = useRef<HTMLDivElement>(null);
  const gone = useRef(false);
  const closeRoom = useRef<(() => void) | undefined>(undefined);
  const retries = useRef(0);
  const droppedFor = useRef<string | null>(null);
  const token = useRef(current.join.token);
  token.current = current.join.token;
  const latest = useRef(props);
  latest.current = props;
  // what I send: kept across a rejoin (a fresh room starts the way the old one was)
  const wantMic = useRef(true);
  const wantCam = useRef(current.media === "video");

  // dropped for good (network change, the 2-minute token ran out during a long reconnect…) → try a fresh token twice
  const dropped = useCallback(async (from: string, reason?: DisconnectReason) => {
    // the room we just replaced with a fresh token also says "disconnected": that one doesn't count
    if (gone.current || from !== token.current || droppedFor.current === from) return;
    droppedFor.current = from;
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
      // another tab of this browser (same session = same identity) took the call over: never leave / end it from here
      gone.current = true;
      latest.current.onMovedAway();
      return;
    }
    if (FINAL.has(reason)) {
      // the other side hung up / an admin ended it for everyone: no rejoin, show how it ended
      gone.current = true;
      if (!(await latest.current.onRoomClosed())) latest.current.onHangUp();
      return;
    }
    if (retries.current < 2) {
      retries.current++;
      if (await latest.current.onRejoin()) return;
    }
    if (!gone.current) { gone.current = true; latest.current.onHangUp(); }
  }, []);

  // one Room per token: a rejoin (fresh token) connects a new one
  useEffect(() => {
    // Strict Mode immediately disposes its probe mount. Don't allocate a second
    // room or consume the warmed worker until the mount survives that probe.
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    queueMicrotask(() => {
      if (cancelled) return;
      try { cleanup = openRoom(); }
      catch { setMicError("Couldn't start the secure call. End the call and try again."); }
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [current.join.token]); // eslint-disable-line react-hooks/exhaustive-deps

  function openRoom() {
    const tok = current.join.token;
    const provider = new ExternalE2EEKeyProvider();
    const worker = takeCallWorker();
    const r = new Room({
      encryption: { keyProvider: provider, worker },
      adaptiveStream: true, dynacast: true, publishDefaults: callAudioPublishing,
      audioCaptureDefaults: microphoneOptions,
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
      // CallProvider hangs up on pagehide; a beforeunload that doesn't unload (a download, a tel:/mailto: link) must not drop the room
      disconnectOnPageLeave: false,
    });
    let disposed = false;
    let preparedTrack: MediaStreamTrack | undefined;
    let reactionTimer: ReturnType<typeof setTimeout>;
    const flash = (text: string) => {
      clearTimeout(reactionTimer);
      setReaction(text);
      reactionTimer = setTimeout(() => setReaction(""), 3000);
    };
    r.on(RoomEvent.DataReceived, (bytes, sender, _, topic) => {
      if (topic === reactionTopic && sender && bytes.length === 1 && reactions[bytes[0]]) flash((sender.name || "Participant") + " " + reactions[bytes[0]]);
    });
    r.on(RoomEvent.ParticipantConnected, p => flash((p.name || "Participant") + " joined"));
    let signaling = false;
    r.on(RoomEvent.SignalConnected, () => { signaling = true; });
    const bump = () => { if (!disposed) setTick((t) => t + 1); };
    const host = audioHost.current;

    r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      // remote voices must be attached to an <audio> element to be heard
      if (disposed) return;
      if (track.kind === Track.Kind.Audio && host && track.attachedElements.length === 0) {
        const audio = track.attach();
        host.appendChild(audio);
        void audio.play().catch(() => {
          if (!disposed && audio.isConnected && audio.paused) setCanPlay(false);
        });
      }
      bump();
    });
    r.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => { track.detach().forEach((el) => el.remove()); bump(); });
    for (const ev of [
      RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
      RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged, RoomEvent.ParticipantNameChanged, RoomEvent.ActiveDeviceChanged,
    ] as const) r.on(ev, bump);
    r.on(RoomEvent.ConnectionStateChanged, (s: ConnectionState) => { if (!disposed) setConn(s); });
    r.on(RoomEvent.AudioPlaybackStatusChanged, () => { if (!disposed) setCanPlay(r.canPlaybackAudio); });
    r.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => { if (!disposed) void dropped(tok, reason); });
    setRoom(r);
    setConn(ConnectionState.Connecting);

    setVerification("");
    const failure = () => {
      if (disposed) return;
      current.microphone?.cancel();
      setMicError("Secure connection failed. End the call and try again.");
      void r.disconnect();
    };
    // Start signaling and ICE while the authenticated device exchange runs.
    // No media subscriptions, publication or controls until both have finished.
    async function connectTransport() {
      await r.setE2EEEnabled(true);
      if (disposed) return false;
      const origin = window.location.origin;
      const dev = process.env.NODE_ENV === "development";
      try {
        await r.connect(webSignal(current.join.url, origin, dev), tok, {
          ...webConnectOptions(current.join.url, origin, dev), autoSubscribe: false,
        });
      } catch {
        if (!disposed) void dropped(tok);
        return false;
      }
      if (disposed) { void r.disconnect(); return false; }
      return true;
    }
    const transport = connectTransport().catch(() => { failure(); return false; });
    const stopKeys = secureCall(call.id, myDevice(meId!), (path, init) => fetch("/api" + path, init), async (key, code) => {
      await provider.setKey(key);
      if (!(await transport) || disposed) return;
      r.on(RoomEvent.TrackPublished, pub => { if (!disposed) pub.setSubscribed(true); });
      r.remoteParticipants.forEach(p => p.trackPublications.forEach(pub => pub.setSubscribed(true)));
      setVerification(code);
      void publishMedia().catch(() => { if (!disposed) failure(); });
    }, failure, current.initialKeys);

    const unsubscribeKeys = subscribeCallEvents(event => {
      if (event.type === "ended" && event.call.id === call.id) {
        gone.current = true;
        dispose();
      }
      if (event.type === "update" && event.call.id === current.call.id && event.call.state === "active") stopKeys.refresh();
    });
    async function publishMedia() {
      retries.current = 0; // each drop gets its own two tries, not two per call
      setCanPlay(r.canPlaybackAudio);
      try {
        preparedTrack = await current.microphone?.take();
        if (disposed) { preparedTrack?.stop(); return; }
        if (!wantMic.current) {
          preparedTrack?.stop();
        } else if (preparedTrack && !r.localParticipant.getTrackPublication(Track.Source.Microphone)) {
          const audio = new LocalAudioTrack(preparedTrack, microphoneOptions, false);
          audio.source = Track.Source.Microphone;
          try {
            await r.localParticipant.publishTrack(audio, { source: Track.Source.Microphone });
          } catch {
            audio.stop();
            if (!disposed && wantMic.current) await r.localParticipant.setMicrophoneEnabled(true);
          }
        } else {
          preparedTrack?.stop();
          await r.localParticipant.setMicrophoneEnabled(true);
        }
        if (disposed) return;
        if (!wantMic.current) await r.localParticipant.setMicrophoneEnabled(false);
        if (!disposed) setMicError(null);
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (!disposed) setMicError(name === "NotAllowedError" ? "Microphone blocked — allow it for this site in your browser" : "Couldn't turn on the microphone");
      }
      if (!disposed && wantCam.current) {
        // camera refused / busy: the call goes on as voice
        await r.localParticipant.setCameraEnabled(true).catch(() => { wantCam.current = false; });
      }
      Room.getLocalDevices("videoinput", false).then((d) => { if (!disposed) setCams(d); }).catch(() => {});
      bump();
    }

    // End locally on the socket event or button press, before React unmounts
    // the screen and before the server closes the publisher's data channels.
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (closeRoom.current === dispose) closeRoom.current = undefined;
      current.microphone?.cancel();
      preparedTrack?.stop();
      clearTimeout(reactionTimer);
      unsubscribeKeys();
      stopKeys();
      worker.terminate();
      r.removeAllListeners();
      r.remoteParticipants.forEach((p) => p.audioTrackPublications.forEach((pub) => pub.track?.detach().forEach((el) => el.remove())));
      if (!signaling && r.state === ConnectionState.Connecting) {
        r.once(RoomEvent.SignalConnected, () => { void r.disconnect(); });
      } else {
        void r.disconnect();
      }
    }
    closeRoom.current = dispose;
    return dispose;
  }

  // leaving the screen for good (hang up, call ended): never treat the closing room as a drop
  // (reset on mount: React Strict Mode in dev runs this cleanup once right after the first mount)
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const remotes = room ? Array.from(room.remoteParticipants.values()).sort((a,b)=>Number(b.isSpeaking)-Number(a.isSpeaking)) : [];
  const local = room?.localParticipant;
  const alone = remotes.length === 0;
  const connected = conn === ConnectionState.Connected;

  const group = call.kind === "group";
  const mine = call.createdBy.id === meId;
  // I started it and nobody else is in yet: "Ringing…" with ringback
  const ringing = shouldRingBack(mine, alone, call.state, call.answeredAt, firstJoin);

  useEffect(() => { if (!alone && firstJoin === null) setFirstJoin(Date.now()); }, [alone, firstJoin]);

  useEffect(() => {
    if (!(ringing && connected)) return;
    const a = new Audio(RINGBACK_URL);
    a.loop = false;
    a.play().catch(() => {});
    return () => { a.muted = true; a.pause(); a.removeAttribute("src"); a.load(); };
  }, [ringing, connected]);

  const micOn = local?.isMicrophoneEnabled ?? false;
  const camOn = local?.isCameraEnabled ?? false;
  const toggleMic = () => {
    if (!local) return;
    const next = !micOn;
    wantMic.current = next;
    local.setMicrophoneEnabled(next).then(() => setMicError(null)).catch(() => setMicError("Couldn't turn on the microphone — check the browser's permission"));
  };
  const toggleCam = () => {
    if (!local) return;
    const next = !camOn;
    wantCam.current = next;
    local.setCameraEnabled(next).then(() => Room.getLocalDevices("videoinput", false).then(setCams)).catch(() => { wantCam.current = false; setMicError("Couldn't turn on the camera"); });
  };
  const canSwitchCamera = camOn && cams.length > 1;
  const flip = () => {
    if (!room || cams.length < 2) return;
    const active = room.getActiveDevice("videoinput");
    const i = cams.findIndex((d) => d.deviceId === active);
    const next = cams[(i + 1) % cams.length];
    room.switchActiveDevice("videoinput", next.deviceId).catch(() => {});
  };
  const hangUp = () => { gone.current = true; closeRoom.current?.(); latest.current.onHangUp(); };
  const endForAll = () => { gone.current = true; closeRoom.current?.(); latest.current.onEndForAll(); };

  const started = localCallStart(call.answeredAt, firstJoin);
  const status = conn === ConnectionState.Reconnecting || conn === ConnectionState.SignalReconnecting ? "Reconnecting…"
    : !connected ? "Connecting…"
    : ringing ? "Ringing…"
    : alone ? (group ? "Waiting for others…" : "Connecting…")
    : started ? callDuration(now - started) : "";
  const nameOf = (p: Participant) => (p.isLocal ? "You" : p.name || call.participants.find((x) => x.userId === userOf(p))?.name || "Someone");
  const camLive = (p: Participant) => {
    const pub = p.getTrackPublication(Track.Source.Camera);
    return !!pub?.track && !pub.isMuted;
  };
  const remoteCams = remotes.filter(camLive);
  const shared = remotes.find(p=>p.getTrackPublication(Track.Source.ScreenShare)?.track);
  const anyVideo = !hidden && (!!shared || remoteCams.length > 0 || (!!local && camLive(local)));

  const [participants,setParticipants]=useState(false);
  const [more,setMore]=useState(false);
  const [sharePrompt, setSharePrompt] = useState(false);
  const [controls] = useState(createVideoControls);
  const visible = useSyncExternalStore(controls.subscribe, controls.snapshot, controls.snapshot);
  const autoHide = anyVideo && !shared && connected && !alone && !ringing && !!verification &&
    !participants && !more && !settings && !sharePrompt && !micError && canPlay;
  useEffect(() => controls.run(autoHide), [controls, autoHide]);
  const showControls = !autoHide || visible;

  let body: React.ReactNode;
  if (shared && !hidden) { body=<Tile p={shared} name={nameOf(shared)} screen className="absolute inset-x-0 top-20 bottom-[255px]" fit="contain"/>; } else if (anyVideo && remotes.length <= 1) {
    // 1:1 video: the other person big, me small in the corner
    const other = remotes[0];
    body = (
      <div className="absolute inset-0">
        {other && camLive(other)
          ? <Tile p={other} name={nameOf(other)} className="absolute inset-0" fit="contain" />
          : <VoiceOne name={title} talking={!!other?.isSpeaking} muted={other ? !other.isMicrophoneEnabled : false} />}
        {local && camLive(local) && (
          <Tile p={local} name="You" small className="absolute top-20 right-4 z-10 h-[150px] w-[110px] rounded-[16px] shadow-2xl sm:h-[180px] sm:w-[240px]" />
        )}
      </div>
    );
  } else if (anyVideo) {
    // group video: a grid, a page at a time (tiles off the page aren't drawn, so their video pauses)
    const all: Participant[] = [...remotes, ...(local ? [local] : [])];
    const pages = Math.ceil(all.length / PAGE);
    const p = Math.min(page, pages - 1);
    const shown = all.slice(p * PAGE, p * PAGE + PAGE);
    const cols = shown.length <= 1 ? 1 : shown.length <= 4 ? 2 : 3;
    body = (
      <div className="absolute inset-0 flex flex-col px-3 pt-20 pb-36">
        <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}>
          {shown.map((x) => <Tile key={x.identity} p={x} name={nameOf(x)} className="rounded-[16px]" />)}
        </div>
        {pages > 1 && (
          <div className="relative z-20 mt-2 flex items-center justify-center gap-4 text-[13px]">
            <button onClick={() => setPage(Math.max(0, p - 1))} disabled={p === 0} aria-label="Previous page" className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30"><ChevronLeft size={20} /></button>
            <span>{p + 1} / {pages}</span>
            <button onClick={() => setPage(Math.min(pages - 1, p + 1))} disabled={p >= pages - 1} aria-label="Next page" className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30"><ChevronRight size={20} /></button>
          </div>
        )}
      </div>
    );
  } else if (!group) {
    const other = remotes[0];
    body = <VoiceOne name={title} talking={!!other?.isSpeaking} muted={other ? !other.isMicrophoneEnabled : false} />;
  } else {
    // group voice: everyone's avatar, a green ring while they talk
    const people: Participant[] = [...remotes, ...(local ? [local] : [])];
    body = (
      <div className="scroll-thin absolute inset-0 overflow-y-auto px-4 pt-28 pb-72">
        <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-5">
          {people.map((x) => (
            <div key={x.identity} className="flex w-[96px] flex-col items-center gap-1.5">
              <div className={`rounded-full p-[3px] ring-[3px] transition ${x.isSpeaking ? "ring-[#22c55e]" : "ring-transparent"}`}><Avatar name={nameOf(x)} size={68} /></div>
              <div className="flex max-w-full items-center gap-1 text-[12.5px]">
                {!x.isMicrophoneEnabled && <MicOff size={12} className="shrink-0 text-white/60" />}
                <span className="truncate">{nameOf(x)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const sharing=!!local?.isScreenShareEnabled;
  const toggleShare=async()=>{
    try {
      await local?.setScreenShareEnabled(!sharing,{audio:shareSound});
      if(!sharing && shareSound && !local?.getTrackPublication(Track.Source.ScreenShareAudio)) setMicError("Screen only. Select a tab and allow tab audio to include sound.");
      else setMicError(null);
    } catch (e) {
      if((e as Error).name!=="NotAllowedError") setMicError("Screen sharing is unavailable in this browser.");
    }
  };
  const control=(icon:React.ReactNode,label:string,click:()=>void,active=false,end=false)=>(
    <button type="button" disabled={!verification && !end} onClick={click} aria-label={label} className="flex min-w-0 flex-col items-center gap-2 text-[13px] font-medium text-white">
      <span className={"grid size-[clamp(44px,7vh,60px)] place-items-center rounded-full transition hover:brightness-125 active:scale-95 "+(end?"bg-[#ed003b]":active?"bg-white text-[#12191d]":"bg-[#273136]")}>{icon}</span>
      {label}
    </button>
  );
  return (
    <div ref={stage} onClickCapture={e => { if ((e.target as Element).closest("button:not([data-video-toggle])")) controls.reset(); }} onKeyDownCapture={e => { if (e.key === "Tab") controls.reset(); }} className="relative h-full w-full overflow-hidden bg-[#0c141e] text-white select-none">
      <dialog ref={shareDialog} onClose={() => setSharePrompt(false)} aria-labelledby="screen-share-title" className="m-auto w-[min(92vw,400px)] rounded-3xl border border-white/10 bg-[#142029] p-6 text-center text-white shadow-2xl backdrop:bg-black/65">
        <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#203d58] text-[#9ed3ff]"><ScreenShare size={28}/></div>
        <h2 id="screen-share-title" className="mt-4 text-xl font-semibold">Share your screen?</h2>
        <p className="mt-2 text-sm leading-5 text-slate-300">Choose a tab, window or screen next. Everyone on this call can see anything visible in the area you share.</p>
        <label className="my-5 flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[#20303d] p-4 text-left">
          <span><strong className="font-medium">Share tab audio</strong><span className="mt-1 block text-sm text-slate-300">{shareSound?"Select a browser tab and allow its audio.":"Your microphone stays as it is."}</span></span>
          <input type="checkbox" role="switch" aria-label="Share tab audio" checked={shareSound} onChange={e=>setShareSound(e.target.checked)} className="h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-500 p-1 after:block after:size-4 after:rounded-full after:bg-white checked:bg-blue-500 checked:after:translate-x-5"/>
        </label>
        <div className="flex gap-3 text-sm font-semibold">
          <button type="button" className="min-h-12 flex-1 rounded-2xl bg-white/10" onClick={()=>shareDialog.current?.close()}>Cancel</button>
          <button type="button" disabled={!!sharing || !verification} className="min-h-12 flex-[2] rounded-2xl bg-[#8ccaff] text-[#08223d]" onClick={()=>{shareDialog.current?.close(); void toggleShare()}}>Choose what to share</button>
        </div>
      </dialog>
      <div ref={audioHost} className="hidden" aria-hidden />
      {!anyVideo && <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.065]" style={{backgroundImage:"url(/call-pattern.svg)"}}/>}
      {body}
      {autoHide && <button type="button" data-video-toggle aria-label={visible ? "Hide call controls" : "Show call controls"}
        onClick={controls.toggle} className="absolute inset-0 z-[11] cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-white" />}
      {hidden && (shared || remoteCams[0]) && <Tile p={shared || remoteCams[0]} screen={!!shared} name={nameOf(shared || remoteCams[0])} className="absolute inset-0 z-40 bg-black" fit="contain"/>}
      {reaction && <div role="status" className="absolute top-24 inset-x-0 z-30 mx-auto w-fit rounded-full bg-black/80 px-5 py-3">{reaction}</div>}
      {showControls && <>
      <div className={`pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/50 to-transparent pt-5 pb-6 text-center ${canSwitchCamera ? "pl-16 pr-28 sm:pl-28" : "px-16"}`}>
        <div className="truncate text-xl font-semibold">{title}</div>
        <div className="mt-1 text-sm text-white/75">{verification ? "🔒 " + status : "Connecting…"}{group&&!alone?" · "+(remotes.length+1)+" in call":""}{sharing?" · Sharing screen":""}</div>
      </div>
      <button onClick={latest.current.onMinimize} aria-label="Minimize call" className="absolute left-4 top-4 z-30 rounded-full bg-[#202b30] p-3 text-white hover:bg-[#344148]"><Minimize2 size={20}/></button>
      {canSwitchCamera && (
        <button onClick={flip} aria-label="Switch camera" title="Switch camera" className="absolute right-17 top-4 z-30 rounded-full bg-[#202b30] p-3 text-white hover:bg-[#344148]">
          <SwitchCamera size={20}/>
        </button>
      )}
      <button onClick={()=>{setParticipants(!participants);setMore(false);setSettings(false)}} aria-label="Participants and add people" title="Participants and add people" className="absolute right-4 top-4 z-30 rounded-full bg-[#202b30] p-3 text-white hover:bg-[#344148]"><UserPlus size={20}/></button>
      {(participants||more) && <div className={participants ? "absolute inset-y-3 right-3 z-40 flex w-[min(390px,94%)] flex-col rounded-3xl border border-white/10 bg-[#172329] p-4 text-sm shadow-xl sm:top-16 sm:max-h-[min(78%,680px)]" : "absolute right-4 top-16 z-40 max-h-[56%] w-[min(300px,90%)] overflow-auto rounded-3xl border border-white/10 bg-[#1b272d] p-4 text-sm shadow-xl"}>
        <button className={participants?"absolute right-3 top-3 p-3":"float-right p-2"} aria-label="Close options" onClick={()=>{setParticipants(false);setMore(false)}}><X size={18}/></button>
        <h3 className="pb-4 pt-2 text-lg font-semibold">{participants?"Add participants":"Call options"}</h3>
        {participants ? <InvitePeople key={call.id} call={call}>{[...remotes,...(local?[local]:[])].map(p=><div key={p.identity} className="flex flex-wrap items-center gap-2 py-2"><Avatar name={nameOf(p)} size={34}/>{nameOf(p)}{!p.isMicrophoneEnabled&&<MicOff size={15}/>}{!p.isLocal && <ListenButton person={p}/>}{canEndForAll && !p.isLocal && userOf(p)!==call.createdBy.id && <div className="flex w-full gap-3 text-xs">
          <button className="py-3" onClick={()=>void callsApi.moderate(call.id,userOf(p),"mute").catch(e=>setMicError(e.message))}>Mute mic</button>
          <button className="py-3 text-rose-300" onClick={()=>{if(window.confirm("Remove "+nameOf(p)+" from this call?")) void callsApi.moderate(call.id,userOf(p),"remove").catch(e=>setMicError(e.message))}}>Remove</button>
        </div>}</div>)}</InvitePeople> : <>
          <p className="my-2 text-xs text-blue-200">Compare this code with everyone · {verification}</p>
          <div className="flex justify-between">{reactions.map((emoji,index)=><button key={emoji} aria-label={"React "+emoji} className="py-3 text-xl" onClick={()=>{setMore(false);void local?.publishData(Uint8Array.of(index),{reliable:true,topic:reactionTopic}).then(()=>{setReaction("You "+emoji);setTimeout(()=>setReaction(""),3000)}).catch(()=>setMicError("Reaction unavailable"))}}>{emoji}</button>)}</div>
          {mine && call.state==="active" && <Meetings callId={call.id}/>}
          <button className="block py-3" onClick={()=>{setParticipants(true);setMore(false)}}>Participants ({remotes.length+1})</button>
          {anyVideo && document.pictureInPictureEnabled && <button className="block py-3" onClick={()=>{
            const video=stage.current?.querySelector("video");
            if (!video) return;
            setMore(false);
            void video.requestPictureInPicture().catch(()=>setMicError("Picture-in-picture unavailable"));
          }}>Picture-in-picture</button>}
          {group&&canEndForAll&&<button className="block py-3 text-rose-300" onClick={endForAll}>End call for everyone</button>}
        </>}
      </div>}
      {(!canPlay||micError)&&<div className="absolute top-24 inset-x-4 z-30 flex flex-col items-center gap-2">
        {!canPlay&&room&&<button onClick={()=>{void room.startAudio().then(()=>setCanPlay(room.canPlaybackAudio)).catch(()=>setCanPlay(false))}} className="flex items-center gap-2 rounded-full bg-[#1769D2] px-5 py-3 text-sm"><Volume2 size={18}/>Enable audio</button>}
        {micError&&<div role="alert" className="rounded-xl bg-red-800 px-3 py-2 text-sm">{micError}</div>}
      </div>}
      <div className="absolute bottom-4 left-1/2 z-20 grid w-[min(92%,410px)] -translate-x-1/2 grid-cols-3 gap-y-5 rounded-[40px] border border-white/10 bg-[#11191d] px-3 py-5 shadow-xl [@media(max-height:560px)]:w-[min(98%,640px)] [@media(max-height:560px)]:grid-cols-6">
        {control(<Volume2 size={24}/>,"Speaker",()=>{setSettings(!settings);setParticipants(false);setMore(false)},settings)}
        {control(camOn ? <Video size={24}/> : <VideoOff size={24}/>, camOn ? "Stop video" : "Start video", toggleCam, !camOn)}
        {control(micOn?<Mic size={24}/>:<MicOff size={24}/>,micOn?"Mute":"Unmute",toggleMic,!micOn)}
        {control(<Ellipsis size={24}/>,"More",()=>{setMore(!more);setSettings(false);setParticipants(false)},more)}
        {control(<ScreenShare size={24}/>,sharing?"Stop share":"Share",()=>{if(sharing) void toggleShare(); else {setShareSound(false); setSharePrompt(true); shareDialog.current?.showModal()}},sharing)}
        {control(<PhoneOff size={24}/>,group?"Leave":"End",hangUp,false,true)}
        {settings&&room&&<div className="absolute bottom-full left-1/2"><DevicePicker room={room} onClose={()=>setSettings(false)}/></div>}
      </div>
      </>}
    </div>
  );
}

/** 1:1 voice (or video with the other camera off): a big avatar with a speaking ring. */
function VoiceOne({ name, talking, muted }: { name: string; talking: boolean; muted: boolean }) {
  return (
    <div className="absolute inset-x-0 top-20 bottom-[250px] flex flex-col items-center justify-center gap-3 [@media(max-height:560px)]:bottom-[130px]">
      <div className={`rounded-full p-1.5 ring-4 transition ${talking ? "ring-[#22c55e]" : "ring-transparent"}`}><Avatar name={name} size={172} /></div>
      {muted && <div className="flex items-center gap-1 text-[13px] text-white/70"><MicOff size={14} /> Muted</div>}
    </div>
  );
}

/** One person: their camera when it's on, otherwise their avatar; name, mic-off and a ring while they talk. */
function Tile({ p, name, className = "", small, screen, fit = "cover" }: { screen?:boolean; p: Participant; name: string; className?: string; small?: boolean; fit?: "cover" | "contain" }) {
  const ref = useRef<HTMLVideoElement>(null);
  const pub = p.getTrackPublication(screen?Track.Source.ScreenShare:Track.Source.Camera);
  const track = pub && !pub.isMuted ? pub.track : undefined;
  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [track]);
  return (
    <div className={`${className.includes("absolute") ? "" : "relative"} overflow-hidden bg-[#202E3C] ring-2 transition ${p.isSpeaking && !small ? "ring-[#22c55e]" : "ring-transparent"} ${className}`}>
      {track
        ? <video ref={ref} autoPlay playsInline muted className={`h-full w-full ${fit === "contain" ? "object-contain" : "object-cover"} ${p.isLocal ? "-scale-x-100" : ""}`} />
        : <div className="flex h-full w-full items-center justify-center"><Avatar name={name} size={small ? 44 : 72} /></div>}
      {!small && (
        <div className="absolute bottom-2 left-2.5 flex max-w-[85%] items-center gap-1 text-[12.5px] font-semibold [text-shadow:0_1px_3px_#000]">
          {!p.isMicrophoneEnabled && <MicOff size={13} className="shrink-0" />}
          <span className="truncate">{name}</span>
        </div>
      )}
    </div>
  );
}

/** Pick the microphone, and the speaker where the browser can switch it (Chrome, Edge). */
function DevicePicker({ room, onClose }: { room: Room; onClose: () => void }) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [outs, setOuts] = useState<MediaDeviceInfo[]>([]);
  const [, setTick] = useState(0);
  const canOut = supportsAudioOutputSelection();
  useEffect(() => {
    Room.getLocalDevices("audioinput", false).then(setMics).catch(() => {});
    if (canOut) Room.getLocalDevices("audiooutput", false).then(setOuts).catch(() => {});
  }, [canOut]);
  const pick = (kind: MediaDeviceKind, id: string) => { room.switchActiveDevice(kind, id).then(() => setTick((t) => t + 1)).catch(() => {}); };
  const select = (label: string, kind: MediaDeviceKind, list: MediaDeviceInfo[]) => (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-semibold uppercase tracking-wide text-white/60">{label}</span>
      <select value={room.getActiveDevice(kind) ?? "default"} onChange={(e) => pick(kind, e.target.value)}
        className="w-full rounded-[10px] border border-white/15 bg-[#202E3C] px-2 py-1.5 text-[13px] text-white outline-none">
        {list.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div className="animate-pop absolute bottom-[calc(100%+10px)] left-1/2 z-40 w-[260px] -translate-x-1/2 space-y-3 rounded-[16px] border border-white/10 bg-[#121418] p-3 text-left shadow-2xl">
        {mics.length > 0 ? select("Microphone", "audioinput", mics) : <p className="text-[13px] text-white/70">No microphone found</p>}
        {canOut ? (outs.length > 0 && select("Speaker", "audiooutput", outs)) : <p className="text-[12px] text-white/60">This browser plays calls on the system speaker.</p>}
      </div>
    </>
  );
}

function ListenButton({person}:{person:Participant}) {
  const [silent,setSilent] = useState(false);
  return <button className="ml-auto py-3 text-xs text-blue-200" onClick={()=>{
    const pub = person.getTrackPublication(Track.Source.Microphone);
    if (pub && "setSubscribed" in pub) {
      (pub as import("livekit-client").RemoteTrackPublication).setSubscribed(silent);
      setSilent(!silent);
    }
  }}>{silent?"Listen":"Mute for me"}</button>;
}
