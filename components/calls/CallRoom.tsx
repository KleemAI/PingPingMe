"use client";

/**
 * The LiveKit side of a call in the browser. Loaded only through next/dynamic with ssr:false (CallScreen.tsx), so
 * livekit-client and navigator.mediaDevices are never touched on the server or during next build.
 */
import { webSignal } from "../../mobile/src/shared/localCalls";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, Mic, MicOff, Minimize2, PhoneOff, Settings2, SwitchCamera, Video, VideoOff, Volume2,
} from "lucide-react";
import {
  ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoPresets, supportsAudioOutputSelection,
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
  const [settings, setSettings] = useState(false);
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [firstJoin, setFirstJoin] = useState<number | null>(null);
  const audioHost = useRef<HTMLDivElement>(null);
  const gone = useRef(false);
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
    const tok = current.join.token;
    const r = new Room({
      adaptiveStream: true, dynacast: true,
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
      // CallProvider hangs up on pagehide; a beforeunload that doesn't unload (a download, a tel:/mailto: link) must not drop the room
      disconnectOnPageLeave: false,
    });
    let disposed = false;
    const bump = () => { if (!disposed) setTick((t) => t + 1); };
    const host = audioHost.current;

    r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      // remote voices must be attached to an <audio> element to be heard
      if (track.kind === Track.Kind.Audio && host) host.appendChild(track.attach());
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

    (async () => {
      try {
        await r.connect(webSignal(current.join.url, window.location.origin, process.env.NODE_ENV === "development"), tok);
      } catch {
        if (!disposed) void dropped(tok);
        return;
      }
      if (disposed) return;
      retries.current = 0; // each drop gets its own two tries, not two per call
      setCanPlay(r.canPlaybackAudio);
      try {
        await r.localParticipant.setMicrophoneEnabled(wantMic.current);
        if (!disposed) setMicError(null);
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (!disposed) setMicError(name === "NotAllowedError" ? "Microphone blocked — allow it for this site in your browser" : "Couldn't turn on the microphone");
      }
      if (wantCam.current) {
        // camera refused / busy: the call goes on as voice
        await r.localParticipant.setCameraEnabled(true).catch(() => { wantCam.current = false; });
      }
      Room.getLocalDevices("videoinput", false).then((d) => { if (!disposed) setCams(d); }).catch(() => {});
      bump();
    })();

    return () => {
      disposed = true;
      r.removeAllListeners();
      r.remoteParticipants.forEach((p) => p.audioTrackPublications.forEach((pub) => pub.track?.detach().forEach((el) => el.remove())));
      void r.disconnect();
    };
  }, [current.join.token]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const remotes = room ? Array.from(room.remoteParticipants.values()) : [];
  const local = room?.localParticipant;
  const alone = remotes.length === 0;
  const connected = conn === ConnectionState.Connected;
  const video = call.media === "video";
  const group = call.kind === "group";
  const mine = call.createdBy.id === meId;
  // I started it and nobody else is in yet: "Ringing…" with ringback
  const ringing = mine && alone && call.state === "ringing";

  useEffect(() => { if (!alone && firstJoin === null) setFirstJoin(Date.now()); }, [alone, firstJoin]);

  useEffect(() => {
    if (!(ringing && connected)) return;
    const a = new Audio(RINGBACK_URL);
    a.loop = true;
    a.play().catch(() => {});
    return () => { a.pause(); a.src = ""; };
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
  const flip = () => {
    if (!room || cams.length < 2) return;
    const active = room.getActiveDevice("videoinput");
    const i = cams.findIndex((d) => d.deviceId === active);
    const next = cams[(i + 1) % cams.length];
    room.switchActiveDevice("videoinput", next.deviceId).catch(() => {});
  };
  const hangUp = () => { gone.current = true; latest.current.onHangUp(); };
  const endForAll = () => { gone.current = true; latest.current.onEndForAll(); };

  const started = call.answeredAt ?? firstJoin;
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
  const anyVideo = video && !hidden && (remoteCams.length > 0 || (!!local && camLive(local)));

  let body: React.ReactNode;
  if (anyVideo && remotes.length <= 1) {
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
          <div className="mt-2 flex items-center justify-center gap-4 text-[13px]">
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
      <div className="scroll-thin absolute inset-0 overflow-y-auto px-4 pt-32 pb-40">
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

  const btn = (icon: React.ReactNode, label: string, onClick: () => void, on = false) => (
    <button onClick={onClick} aria-label={label} title={label}
      className={`flex h-14 w-14 items-center justify-center rounded-full transition active:scale-95 ${on ? "bg-[#F1F5F9] text-[#0E1621]" : "bg-white/15 text-white hover:bg-white/25"}`}>{icon}</button>
  );

  return (
    <div className="relative h-full w-full overflow-hidden select-none">
      <div ref={audioHost} className="hidden" aria-hidden />
      {body}

      {/* name + status */}
      <div className="pointer-events-none absolute top-0 right-0 left-0 z-20 bg-gradient-to-b from-black/60 to-transparent px-16 pt-5 pb-8 text-center">
        <div className="truncate text-[20px] font-bold [text-shadow:0_1px_4px_#000]">{title}</div>
        <div className="mt-0.5 text-[14px] text-white/80 [text-shadow:0_1px_4px_#000]">
          {status}{group && !alone ? ` · ${remotes.length + 1} in call` : ""}
        </div>
      </div>
      <button onClick={latest.current.onMinimize} aria-label="Minimize call" title="Minimize (Esc) — the call goes on"
        className="absolute top-4 left-4 z-30 rounded-full bg-white/10 p-2.5 text-white hover:bg-white/20"><Minimize2 size={18} /></button>

      {(!canPlay || micError) && (
        <div className="absolute top-24 left-1/2 z-30 flex w-[min(92vw,420px)] -translate-x-1/2 flex-col items-center gap-2">
          {!canPlay && room && (
            <button onClick={() => { room.startAudio().then(() => setCanPlay(room.canPlaybackAudio)).catch(() => {}); }}
              className="flex items-center gap-2 rounded-full bg-[#1769D2] px-4 py-2 text-[14px] font-semibold text-white shadow-lg hover:brightness-110">
              <Volume2 size={17} /> Click to enable audio
            </button>
          )}
          {micError && <div className="rounded-[14px] bg-[#e5484d]/90 px-3 py-2 text-center text-[13px] text-white shadow-lg">{micError}</div>}
        </div>
      )}

      {/* controls */}
      <div className="absolute right-0 bottom-0 left-0 z-20 flex flex-col items-center gap-2 px-3 pt-4 pb-6">
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-[36px] bg-[#17212B]/95 p-3 shadow-xl sm:gap-4">
          {btn(micOn ? <Mic size={24} /> : <MicOff size={24} />, micOn ? "Mute" : "Unmute", toggleMic, !micOn)}
          {video && btn(camOn ? <Video size={24} /> : <VideoOff size={24} />, camOn ? "Turn camera off" : "Turn camera on", toggleCam, !camOn)}
          {video && camOn && cams.length > 1 && btn(<SwitchCamera size={24} />, "Switch camera", flip)}
          <div className="relative">
            {btn(<Settings2 size={22} />, "Microphone and speaker", () => setSettings((s) => !s), settings)}
            {settings && room && <DevicePicker room={room} onClose={() => setSettings(false)} />}
          </div>
          <button onClick={hangUp} aria-label={group ? "Leave call" : "End call"} title={group ? "Leave call" : "End call"}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[#e5484d] text-white transition hover:brightness-110 active:scale-95"><PhoneOff size={24} /></button>
        </div>
        {group && canEndForAll && (
          <button onClick={endForAll} className="rounded-full px-3 py-1 text-[14px] font-semibold text-[#ff9a9e] hover:bg-white/10">End call for everyone</button>
        )}
      </div>
    </div>
  );
}

/** 1:1 voice (or video with the other camera off): a big avatar with a speaking ring. */
function VoiceOne({ name, talking, muted }: { name: string; talking: boolean; muted: boolean }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
      <div className={`rounded-full p-1.5 ring-4 transition ${talking ? "ring-[#22c55e]" : "ring-transparent"}`}><Avatar name={name} size={136} /></div>
      {muted && <div className="flex items-center gap-1 text-[13px] text-white/70"><MicOff size={14} /> Muted</div>}
    </div>
  );
}

/** One person: their camera when it's on, otherwise their avatar; name, mic-off and a ring while they talk. */
function Tile({ p, name, className = "", small, fit = "cover" }: { p: Participant; name: string; className?: string; small?: boolean; fit?: "cover" | "contain" }) {
  const ref = useRef<HTMLVideoElement>(null);
  const pub = p.getTrackPublication(Track.Source.Camera);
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
