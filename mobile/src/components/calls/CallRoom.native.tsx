import { useCallOutput } from "./CallOutput.native";
import { createVideoControls } from "@/shared/videoControls";
import { outputOptions } from "@/shared/callOutputs";
import { callsApi } from "@/lib/calls/api";
import { Meetings } from "./Meetings";
import { InvitePeople } from "./InvitePeople";
import { CallNotify } from "../../../modules/call-notify";
import { useStore } from "@/lib/store";
import { myDevice } from "@/lib/e2e";
import { secureCall, reactions, reactionTopic } from "@/shared/secureCall";
import { useCalls } from "./CallProvider";
import { callAudioPublishing, usbConnectOptions } from "@/shared/localCalls";
import { startCallTone } from "@/lib/callTone";
import { localCallStart, shouldRingBack } from "@/shared/callTones";
import { memo, useLayoutEffect, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCallWindow } from "./useCallWindow";
import { Animated, AccessibilityInfo, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Switch, useWindowDimensions, View } from "react-native";
import { Text } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { TrackReferenceOrPlaceholder } from "@livekit/react-native";
import { requireLiveKit } from "@/lib/calls/globals.native";
import { Room, RoomEvent, ConnectionState, DisconnectReason, Track, type AudioCaptureOptions, type LocalVideoTrack, type Participant } from "livekit-client";
import { callDuration } from "@/lib/calls/format";
import { setCallScreenOpen, subscribeCallEvents } from "@/lib/calls/events";
import type { CallView } from "@/lib/types";
import { Avatar } from "@/components/ui";
import type { CurrentCall } from "./CallProvider";

type Props = {
  current: CurrentCall;
  meId?: string;
  /** group creator / group admin: may end the call for everyone */
  canEndForAll: boolean;
  onHangUp: () => void;
  onEndForAll: () => void;
  /** the room connection was lost: ask the server for a fresh token (true = got one) */
  onRejoin: () => Promise<boolean>;
  /** the server closed the room on us: ask how the call stands (true = it ended, the screen says how) */
  onRoomClosed: () => Promise<boolean>;
};

/**
 * Disconnects that a fresh token can't fix: the call was ended (room deleted), we were put out of it (taken out of the
 * group), this device joined again elsewhere, or we hung up ourselves.
 */
const FINAL = new Set<DisconnectReason | undefined>([
  DisconnectReason.ROOM_DELETED, DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.DUPLICATE_IDENTITY, DisconnectReason.CLIENT_INITIATED,
]);

/** Tiles per page in a group video grid (2 columns). */
const PAGE = 6;
const BG = "#0E1621";

/**
 * The microphone with the phone's echo cancelling, noise suppression and auto gain on (one object, so LiveKitRoom's
 * effects don't see a "new" option every render). These are WebRTC's defaults too; spelled out so nothing turns them off.
 */
export const MIC: AudioCaptureOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 };

/**
 * Puts the phone in call audio mode before the room connects. On Android: MODE_IN_COMMUNICATION, voice-call audio
 * focus and stream, so the phone's own echo canceller works on the call — whatever an earlier sound (ring, order alert)
 * set with expo-audio, which switches the phone to MODE_NORMAL + loudspeaker. The output order also makes a voice
 * call start at the ear and a video call on the speaker right away (LiveKit's default order puts the speaker before
 * the earpiece). iOS keeps LiveKit's automatic audio session (set up by registerGlobals), so nothing to set there.
 */
export async function startCallAudio(loud: boolean) {
  const { AndroidAudioTypePresets, AudioSession } = requireLiveKit();
  if (Platform.OS === "android") {
    await AudioSession.configureAudio({
      android: {
        preferredOutputList: loud ? ["speaker", "bluetooth", "headset", "earpiece"] : ["bluetooth", "headset", "earpiece", "speaker"],
        audioTypeOptions: AndroidAudioTypePresets.communication,
      },
    }).catch(() => {});
  }
  await AudioSession.startAudioSession();
}

/**
 * The LiveKit side of a call (phone builds with call support only; loaded with require() by app/call/[id].native.tsx).
 * Starts the phone's call audio mode, connects to the call's room and shows voice or video layouts with the controls.
 */
export function CallRoom({ current, meId, canEndForAll, onHangUp, onEndForAll, onRejoin, onRoomClosed }: Props) {
  const { AudioSession, LiveKitRoom } = requireLiveKit();
  const { api, token: session } = useStore();
  const [secured, setSecured] = useState<{room:Room; code:string; token:string}>();
  const [audioReady, setAudioReady] = useState(false);
  const gone = useRef(false);
  const retries = useRef(0);
  const token = useRef(current.join.token);
  useLayoutEffect(() => { token.current = current.join.token; });

  // call audio mode (echo cancelling, earpiece / speaker routing) for as long as this screen is up
  useEffect(() => {
    let live = true;
    startCallAudio(current.call.media === "video").catch(() => { if (live) Alert.alert("Audio unavailable","Check your audio device and rejoin the call."); }).finally(() => { if (live) setAudioReady(true); });
    return () => {
      live = false;
      gone.current = true;
      AudioSession.stopAudioSession().catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // this call's room is up: opening the call again (a group's "Join") goes back to this screen, not a second room
  const callId = current.call.id;
  useEffect(() => {
    setCallScreenOpen(callId, true);
    return () => setCallScreenOpen(callId, false);
  }, [callId]);

  // dropped for good (network change, the 2-minute token ran out during a long reconnect…) → try a fresh token twice
  const dropped = async (from: string, reason?: DisconnectReason) => {
    // the room we just replaced with a fresh token also says "disconnected": that one doesn't count
    if (gone.current || from !== token.current) return;
    if (FINAL.has(reason)) {
      // the other side hung up / an admin ended it for everyone: no rejoin, show how it ended (the screen closes itself)
      gone.current = true;
      if (!(await onRoomClosed())) onHangUp();
      return;
    }
    if (retries.current < 2) {
      retries.current++;
      if (await onRejoin()) return;
    }
    if (!gone.current) onHangUp();
  };

  useLayoutEffect(() => {
    if (!meId) return;
    let disposed = false;
    // Prepare the native room during the key exchange. Only mount LiveKitRoom
    // (and therefore connect or publish media) after both steps succeed.
    const failed = () => {
      if (!disposed) { Alert.alert("Secure connection failed", "Please try calling again."); onHangUp(); }
    };
    let room: Room;
    let installKey: (key: string) => Promise<void>;
    try {
      const { RNKeyProvider, RNE2EEManager } = requireLiveKit();
      const provider = new RNKeyProvider({ sharedKey:true });
      room = new Room({ adaptiveStream: true, dynacast: true, publishDefaults: callAudioPublishing, audioCaptureDefaults: MIC,
        encryption: { e2eeManager: new RNE2EEManager(provider, true) } });
      const encryption = room.setE2EEEnabled(true).then(() => true, () => false);
      installKey = async key => {
        await provider.setSharedKey(key);
        if (!(await encryption)) throw new Error("Encryption unavailable");
      };
    } catch {
      failed();
      return;
    }
    const stop = secureCall(callId, myDevice(meId, api, session ?? ""), (path, init) => api("/api/v1" + path, init),
      async (key, code) => {
        await installKey(key);
        if (!disposed) setSecured({ room, code, token: current.join.token });
      }, failed, current.initialKeys);
    const unsubscribeKeys = subscribeCallEvents(event => {
      if (event.type === "ended" && event.call.id === callId) stop();
      if (event.type === "update" && event.call.id === current.call.id && event.call.state === "active") stop.refresh();
    });
    return () => { disposed = true; unsubscribeKeys(); stop(); void room.disconnect(); };
  }, [meId, callId, current.join.token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!audioReady || !secured || secured.token !== current.join.token) {
    return <CallSetup call={current.call} meId={meId} onHangUp={onHangUp}
      status={secured?.token === current.join.token ? "Preparing audio…" : "Securing call…"} />;
  }
  return (
    // a new token (rejoin) remounts the room so it connects again with it (the old room disconnects as it unmounts,
    // before the new one connects, so the other person is never heard twice)
    <LiveKitRoom key={current.join.token} serverUrl={current.join.url} connectOptions={usbConnectOptions(current.join.url, __DEV__)} token={current.join.token} connect
      audio={MIC} video={current.media === "video"} room={secured.room}
      onDisconnected={(reason?: DisconnectReason) => { dropped(current.join.token, reason); }}>
      <InCall code={secured.code} call={current.call} media={current.call.media} meId={meId} canEndForAll={canEndForAll} onHangUp={() => { gone.current = true; onHangUp(); }}
        onEndForAll={() => { gone.current = true; onEndForAll(); }} />
    </LiveKitRoom>
  );
}

function CallSetup({ call, meId, onHangUp, status }: {
  call: CallView; meId?: string; onHangUp: () => void; status: string;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const title = call.kind === "group" ? call.groupName ?? "Group call" : call.peer?.name ?? call.participants.find(p => p.userId !== meId)?.name ?? "Call";
  return <View style={{flex:1,backgroundColor:"#0c141e",alignItems:"center",paddingTop:insets.top+16,paddingBottom:insets.bottom+24}}>
    <CallPattern/>
    <Text numberOfLines={1} style={{fontSize:20,fontWeight:"600",color:"white",maxWidth:"80%"}}>{title}</Text>
    <Text style={{fontSize:14,color:"#c9d4df",marginTop:3}}>{status}</Text>
    <View style={{flex:1,justifyContent:"center"}}>
      <Avatar name={title} icon="person" size={Math.max(76,Math.min(228,width*0.5,height*0.29))}/>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="End call" onPress={onHangUp}
      style={{backgroundColor:"#e80043",borderRadius:32,padding:18}}>
      <Ionicons name="call" size={26} color="white" style={{transform:[{rotate:"135deg"}]}}/>
    </Pressable>
  </View>;
}

const userOf = (p: Participant) => p.identity.split(":")[0];

function InCall({ code, call, media, meId, canEndForAll, onHangUp, onEndForAll }: {
  code:string; call: CallView; media: CurrentCall["media"]; meId?: string; canEndForAll: boolean; onHangUp: () => void; onEndForAll: () => void;
}) {
  const { VideoTrack, isTrackReference, useConnectionState, useLocalParticipant, useRemoteParticipants, useSpeakingParticipants, useTracks } = requireLiveKit();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const conn = useConnectionState();
  const calls = callsApi(useStore().api);
  const { minimized, setMinimized } = useCalls();
  const room = requireLiveKit().useRoomContext();
  const [reaction, setReaction] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const reactionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function show(text: string) {
    clearTimeout(reactionTimer.current);
    setReaction(text);
    reactionTimer.current = setTimeout(() => setReaction(""), 3000);
  }
  useEffect(() => {
    const timer = reactionTimer;

    const receive = (data:Uint8Array, from?:Participant, _kind?:unknown, topic?:string) => {
      if (from && topic===reactionTopic && data.length===1 && reactions[data[0]]) show((from.name||"Participant")+" "+reactions[data[0]]);
    };
    const joined = (p:Participant) => show((p.name || "Participant")+" joined");
    room.on(RoomEvent.DataReceived,receive).on(RoomEvent.ParticipantConnected,joined);
    return ()=>{clearTimeout(timer.current);room.off(RoomEvent.DataReceived,receive).off(RoomEvent.ParticipantConnected,joined);};
  },[room]);
  const remotes = [...useRemoteParticipants()].sort((a,b)=>Number(b.isSpeaking)-Number(a.isSpeaking));
  const speakingList = useSpeakingParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const shares = useTracks([Track.Source.ScreenShare], { onlySubscribed: true });
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [firstJoin, setFirstJoin] = useState<number | null>(null);


  const group = call.kind === "group";
  const mine = call.createdBy.id === meId;
  const connected = conn === ConnectionState.Connected;
  const alone = remotes.length === 0;
  // I started it and nobody else is in yet: "Ringing…" with ringback
  const ringing = shouldRingBack(mine, alone, call.state, call.answeredAt, firstJoin);
  const speaking = useMemo(() => new Set(speakingList.map((p) => p.identity)), [speakingList]);
  const nameOf = (p: Participant) => (p.isLocal ? "You" : p.name || call.participants.find((x) => x.userId === userOf(p))?.name || "Someone");

  if (connected && !alone && firstJoin === null) setFirstJoin(now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // stops the moment anyone else is in the room (before their audio plays); pause also gives back expo-audio's audio
  // focus. It only plays a sound: it never calls setAudioModeAsync, so the call's audio mode stays as set above.
  useEffect(() => {
    if (!(ringing && connected)) return;
    return startCallTone(require("../../../assets/sounds/ringback.wav"), false);
  }, [ringing, connected]);


  const output = useCallOutput(connected, media === "video");
  const flip = async () => {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!track) return;
    const next = facing === "user" ? "environment" : "user";
    try { await track.restartTrack({ facingMode: next }); setFacing(next); } catch {}
  };

  const started = localCallStart(call.answeredAt, firstJoin);
  const status = conn === ConnectionState.Reconnecting || conn === ConnectionState.SignalReconnecting ? "Reconnecting…"
    : !connected ? "Connecting…"
    : ringing ? "Ringing…"
    : alone ? (group ? "Waiting for others…" : "Waiting for the other person…")
    : started ? callDuration(now - started) : "";
  const title = group ? call.groupName ?? "Group call" : call.peer?.name ?? call.participants.find((p) => p.userId !== meId)?.name ?? "Call";

  const live = (t: TrackReferenceOrPlaceholder) => isTrackReference(t) && !t.publication.isMuted && !!t.publication.track;
  const remoteCams = cams.filter((t) => !t.participant.isLocal).sort((a,b)=>Number(b.participant.isSpeaking)-Number(a.participant.isSpeaking));
  const localCam = cams.find((t) => t.participant.isLocal);
  const shared = shares.find(t=>!t.participant.isLocal && live(t));
  const cameraLive = cams.some(live);
  const anyVideo = !!shared || cameraLive;
  const videoAudio = media === "video" || isCameraEnabled || cameraLive;
  const audioDevice = videoAudio && Platform.OS === "android"
    ? outputOptions.find(device => device.id === output.selected) : undefined;

  const tile = (t: TrackReferenceOrPlaceholder, style: object, small?: boolean) => {
    const p = t.participant;
    const talking = speaking.has(p.identity);
    return (
      <View key={`${p.identity}-${t.source}`} style={[{ overflow: "hidden", backgroundColor: "#202E3C", borderWidth: 2, borderColor: talking ? "#22c55e" : "transparent" }, style]}>
        {live(t) && isTrackReference(t)
          ? <VideoTrack trackRef={t} style={{ flex: 1 }} objectFit={t.source===Track.Source.ScreenShare?"contain":"cover"} mirror={p.isLocal && facing === "user"} zOrder={small ? 1 : 0} />
          : <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Avatar name={nameOf(p)} size={small ? 44 : 72} /></View>}
        {!small && (shared || remoteCams.length > 1) && (
          <View style={{ position: "absolute", left: 8, bottom: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
            {p.isMicrophoneEnabled === false && <Ionicons name="mic-off" size={13} color="#fff" />}
            <Text style={{ color: "#fff", fontSize: 12.5, fontWeight: "600", textShadowColor: "#000", textShadowRadius: 3 }} numberOfLines={1}>{nameOf(p)}</Text>
          </View>
        )}
      </View>
    );
  };

  const [selfLarge, setSelfLarge] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [controls] = useState(createVideoControls);
  const videoStage = cameraLive && !shared;
  const bottomSpace = 106;
  const tileWidth = Math.min(expanded ? 164 : 110, width * 0.46,
    Math.max(68, (height - insets.top - insets.bottom - bottomSpace - 76) * 0.7));
  const inset = useCallWindow(tileWidth, Math.round(tileWidth / 0.7), 70, bottomSpace);
  const canSwap = !shared && !!localCam && remoteCams.length === 1 && anyVideo;
  const swap = () => { controls.reset(); setSelfLarge(value => !value); };
  const resize = () => { controls.reset(); setExpanded(value => !value); };

  let body: React.ReactNode;
  if (shared) { body=tile(shared,{flex:1,marginTop:insets.top+64}); } else if (anyVideo && remoteCams.length <= 1) {
    const main = canSwap && selfLarge ? localCam : remoteCams[0];
    const small = canSwap && selfLarge ? remoteCams[0] : localCam;
    body = (
      <View style={{ flex: 1 }}>
        {main ? tile(main, { flex: 1, borderWidth: 0 }) : voice()}
        {small && <Animated.View {...inset.handlers} style={inset.style}>
          <Pressable style={{ flex: 1 }} onPress={canSwap ? swap : resize} onLongPress={resize}
            accessibilityRole="button" accessibilityLabel={canSwap ? "Swap videos" : "Resize video"}
            accessibilityHint="Drag to move. Hold to change size.">
            <View pointerEvents="none" style={{ flex: 1 }}>
              {tile(small, { flex: 1, borderRadius: 16 }, true)}
            </View>
          </Pressable>
        </Animated.View>}
      </View>
    );
  } else if (anyVideo) {
    // group video: a 2-column grid, a page at a time (tiles off the page aren't drawn, so their video pauses)
    const all = [...remoteCams, ...(localCam ? [localCam] : [])];
    const pages = Math.ceil(all.length / PAGE);
    const p = Math.min(page, pages - 1);
    const shown = all.slice(p * PAGE, p * PAGE + PAGE);
    const w = (width - 24 - 8) / 2;
    body = (
      <View style={{ flex: 1, paddingTop: insets.top + 64, paddingHorizontal: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {shown.map((t) => tile(t, { width: w, height: w * 1.25, borderRadius: 14 }))}
        </View>
        {pages > 1 && (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18, marginTop: 12 }}>
            <Pressable onPress={() => setPage(Math.max(0, p - 1))} disabled={p === 0} hitSlop={10} accessibilityLabel="Previous page"><Ionicons name="chevron-back" size={24} color={p === 0 ? "#555" : "#fff"} /></Pressable>
            <Text style={{ color: "#fff", fontSize: 13 }}>{p + 1} / {pages}</Text>
            <Pressable onPress={() => setPage(Math.min(pages - 1, p + 1))} disabled={p >= pages - 1} hitSlop={10} accessibilityLabel="Next page"><Ionicons name="chevron-forward" size={24} color={p >= pages - 1 ? "#555" : "#fff"} /></Pressable>
          </View>
        )}
      </View>
    );
  } else {
    body = voice();
  }

  // voice layout: big avatar for 1:1, a list of names with a speaking ring for groups
  function voice() {
    if (!group) {
      const other = remotes[0];
      const talking = !!other && speaking.has(other.identity);
      return (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <View style={{ padding: 6, borderRadius: 200, borderWidth: 3, borderColor: talking ? "#22c55e" : "transparent" }}>
            <Avatar name={title} icon="person" size={Math.max(76,Math.min(228,width*0.5,height*0.29))} />
          </View>
        </View>
      );
    }
    const people = [...remotes, localParticipant];
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 18, paddingHorizontal: 18, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 18 }}>
        {people.map((p) => (
          <View key={p.identity} style={{ width: 88, alignItems: "center", gap: 6 }}>
            <View style={{ padding: 3, borderRadius: 40, borderWidth: 2.5, borderColor: speaking.has(p.identity) ? "#22c55e" : "transparent" }}>
              <Avatar name={nameOf(p)} size={62} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
              {p.isMicrophoneEnabled === false && <Ionicons name="mic-off" size={12} color="#aaa" />}
              <Text style={{ color: "#fff", fontSize: 12.5 }} numberOfLines={1}>{nameOf(p)}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
    );
  }

  const [shareOpen, setShareOpen] = useState(false);
  const [includeAudio, setIncludeAudio] = useState(false);
  const supportsAudio = !!CallNotify?.startPlaybackMix && Number(Platform.Version) >= 29;
  const [more,setMore] = useState(false);
  const [peopleOpen,setPeopleOpen] = useState(false);
  const sharing = localParticipant.isScreenShareEnabled;
  const short = height < 620;
  const singleRow = videoStage || width >= 600 || short;
  const iconOnly = videoStage || (short && width < 600);
  const size = videoStage ? Math.min(52, Math.floor((width - 34) / 5)) : singleRow || anyVideo ? 44 : 54;
  const perform = (action:Promise<unknown>) => {
    void action.catch(()=>Alert.alert("Call control unavailable","Check permissions and the connection, then try again."));
  };
  function reactionButtons() {
    return reactions.map((emoji, i) => (
      <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={"React " + emoji}
        onPress={() => {
          setMore(false);
          setEmojiOpen(false);
          controls.reset();
          perform(localParticipant.publishData(Uint8Array.of(i), { reliable: true, topic: reactionTopic }));
          show("You " + emoji);
        }}
        style={({ pressed }) => ({ minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center",
          borderRadius: 22, backgroundColor: pressed ? "#ffffff25" : "transparent" })}>
        <Text style={{ fontSize: 24 }}>{emoji}</Text>
      </Pressable>
    ));
  }
  const control = (icon: React.ComponentProps<typeof Ionicons>["name"], label:string, press:()=>void, active=false, end=false, menu=false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={menu ? "Choose where to hear the call" : undefined} onPress={() => { controls.reset(); press(); }}
      style={({pressed})=>({width:videoStage?"20%":singleRow?"16.66%":"33.33%",alignItems:"center",gap:4,opacity:pressed?0.65:1})}>
      <View style={{width:size,height:size,borderRadius:size/2,justifyContent:"center",alignItems:"center",backgroundColor:end?"#ed3546":active?"#f4f8fb":videoStage?"#ffffff26":"#26353f"}}>
        <Ionicons name={icon} size={short?21:25} color={active?"#101719":"#fff"} style={end?{transform:[{rotate:"135deg"}]}:undefined}/>
        {menu && <View style={{ position:"absolute", right:-3, bottom:-1, width:19, height:19, borderRadius:10,
          borderWidth:2, borderColor:"#142029", backgroundColor:"#cde7ff", alignItems:"center", justifyContent:"center" }}>
          <Ionicons name="chevron-up" size={12} color="#101719"/>
        </View>}
      </View>
      {!iconOnly && <Text style={{fontSize:13,fontWeight:"500",textAlign:"center",color:active?"#a8d8ff":"#f7fafc"}}>{label}</Text>}
    </Pressable>
  );

  const [mixing,setMixing] = useState(false);
  useEffect(()=>{
    if(!sharing) CallNotify?.stopPlaybackMix?.();
  },[sharing]);
  useEffect(()=>()=>{CallNotify?.stopPlaybackMix?.()},[]);
  const beginShare = async (sound:boolean) => {
    setMixing(false);
    await localParticipant.setScreenShareEnabled(true,{audio:false});
    if(!sound) return;
    const id=localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track?.mediaStreamTrack.id;
    if (id && await CallNotify?.startPlaybackMix?.(id)) {
      if (localParticipant.isScreenShareEnabled) setMixing(true);
      else CallNotify?.stopPlaybackMix?.();
    }
    else Alert.alert("Screen only","This device could not share playback audio.");
  };
  const share = () => {
    if(Platform.OS!=="android") return Alert.alert("Screen sharing","Start sharing from Android or the web app.");
    if (sharing) {
      CallNotify?.stopPlaybackMix?.();
      setMixing(false);
      return perform(localParticipant.setScreenShareEnabled(false));
    }
    setIncludeAudio(false);
    setShareOpen(true);
  };
  const headerButton = (icon:React.ComponentProps<typeof Ionicons>["name"],label:string,press:()=>void) => (
    <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={label}
      style={{width:46,height:46,borderRadius:23,backgroundColor:"#202b30",alignItems:"center",justifyContent:"center"}}>
      <Ionicons name={icon} size={23} color="#fff"/>
    </Pressable>
  );
  const [floating,setFloating] = useState(false);
  const enterPip = async () => {
    controls.reset();
    try {
      if (await CallNotify?.enterFloatingVideo?.()) {
        setFloating(true);
        return;
      }
    } catch { /* The OS can reject PiP when its permission is disabled. */ }
    Alert.alert("Picture-in-picture unavailable", "Check the app’s picture-in-picture permission.");
  };
  useEffect(()=>{
    if (!floating) return;
    const check = setInterval(()=>{if(!CallNotify?.isFloatingVideo?.()) setFloating(false)},400);
    return ()=>clearInterval(check);
  },[floating]);
  const visible = useSyncExternalStore(controls.subscribe, controls.snapshot, controls.snapshot);
  const [reader, setReader] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled().then(value => { if (live) setReader(value); });
    const listener = AccessibilityInfo.addEventListener("screenReaderChanged", setReader);
    return () => { live = false; listener.remove(); };
  }, []);
  // Arm Android Home only for a connected call with visible video.
  const autoPip = !!(connected && !alone && anyVideo && !ringing && !sharing);
  useEffect(() => {
    const native = CallNotify;
    if (!autoPip || !native?.setAutoFloatingVideo) return;
    const events = native.addListener("onFloatingVideo", ({ active }) => {
      if (active) setMinimized(false);
      setFloating(active);
    });
    void native.setAutoFloatingVideo(true).catch(() => {});
    return () => {
      events.remove();
      void native.setAutoFloatingVideo?.(false).catch(() => {});
    };
  }, [autoPip, setMinimized]);

  const canReact = connected && !alone && (media === "video" || anyVideo);
  if (emojiOpen && (!canReact || floating || minimized)) setEmojiOpen(false);
  const autoHide = videoStage && connected && !alone && !ringing && !reader && !floating && !minimized &&
    !emojiOpen && !more && !peopleOpen && !shareOpen && !output.picker;
  useEffect(() => controls.run(autoHide), [controls, autoHide]);
  const showControls = !autoHide || visible;
  const preview = shared ?? (canSwap && selfLarge && localCam && live(localCam) ? localCam : remoteCams.find(live) ?? localCam);
  if (floating) {
    return <View style={{flex:1,backgroundColor:BG,justifyContent:"center"}}>
      {preview && live(preview) ? tile(preview,{flex:1},true) : <Text style={{color:"white",textAlign:"center"}}>{title}</Text>}
    </View>;
  }
  if (minimized) {
    return <Pressable accessibilityLabel="Return to call" onPress={()=>setMinimized(false)} style={{flex:1,backgroundColor:"#182931",justifyContent:"center"}}>
      {preview && live(preview) && tile(preview,{flex:1},true)}
      <Text numberOfLines={1} style={{color:"white",padding:10,textAlign:"center"}}>{title} · {status}</Text>
    </Pressable>;
  }
  if (!connected && firstJoin === null && !anyVideo) {
    return <CallSetup call={call} meId={meId} onHangUp={onHangUp} status={status} />;
  }
  return (
    <View style={{flex:1,backgroundColor:"#0c141e"}}>
      {!!reaction && <Text style={{position:"absolute",top:insets.top+90,zIndex:9,alignSelf:"center",color:"white",backgroundColor:"#000b",padding:12,borderRadius:20,fontSize:18}}>{reaction}</Text>}
      {!anyVideo && <CallPattern/>}
      <Pressable accessible={false} onPress={autoHide ? controls.toggle : undefined} style={{flex:1,marginTop:anyVideo?0:insets.top+70}}>{body}</Pressable>
      {showControls && <>
      {videoStage && <View pointerEvents="none" style={{position:"absolute",top:0,left:0,right:0,height:insets.top+94,backgroundImage:"linear-gradient(180deg, rgba(0,0,0,0.70), rgba(0,0,0,0))"}}/>}
      <View style={{position:"absolute",top:insets.top+12,left:12,right:12,flexDirection:"row",alignItems:"center",gap:6}}>
        {headerButton("chevron-down","Minimize call",()=>setMinimized(true))}
        <View style={{flex:1,alignItems:"center"}}>
          <Text numberOfLines={1} style={{fontSize:20,fontWeight:"600",color:"#fff",textShadowColor:"#000",textShadowRadius:5}}>{title}</Text>
          <Text style={{fontSize:14,color:"#c9d4df",marginTop:3,textShadowColor:"#000",textShadowRadius:5}}>🔒 {status}{sharing?(mixing?" · Screen + audio":" · Sharing screen"):""}</Text>
        </View>
        {anyVideo && width >= 380 && CallNotify?.enterFloatingVideo && headerButton("browsers-outline", "Picture-in-picture", () => void enterPip())}
        {isCameraEnabled && headerButton("camera-reverse-outline", "Switch camera", () => { controls.reset(); void flip(); })}
        {canReact && headerButton("happy-outline", "React with emoji", () => setEmojiOpen(true))}
        {(!videoStage || width >= 430) && headerButton("person-add-outline","Participants and add people",()=>setPeopleOpen(true))}
      </View>
      <View style={{...(videoStage ? {position:"absolute" as const,left:0,right:0,bottom:0}:{}),marginBottom:insets.bottom+10,marginTop:8,marginHorizontal:width<340?4:12,borderRadius:videoStage?40:28,borderColor:videoStage?"#ffffff24":"#2b3a45",borderWidth:1,backgroundColor:videoStage?"#10161ee8":"#142029",paddingVertical:short?8:12,flexDirection:"row",flexWrap:"wrap",rowGap:14}}>
        {control(audioDevice?.icon ?? "volume-high", audioDevice?.shortLabel ?? "Speaker",
          ()=>void output.press(videoAudio), output.selected === "speaker", false, videoAudio)}
        {control(isCameraEnabled ? "videocam" : "videocam-off", isCameraEnabled ? "Stop video" : "Start video", () => perform(localParticipant.setCameraEnabled(!isCameraEnabled)), !isCameraEnabled)}
        {control(isMicrophoneEnabled?"mic":"mic-off",isMicrophoneEnabled?"Mute":"Unmute",()=>perform(localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)),!isMicrophoneEnabled)}
        {control("ellipsis-horizontal","More",()=>setMore(true))}
        {!videoStage && control(sharing?"stop-circle":"share-outline",sharing?"Stop share":"Share",share,sharing)}
        {control("call",group?"Leave":"End",onHangUp,false,true)}
      </View>
      </>}
      {emojiOpen && canReact && (
        <View accessibilityViewIsModal style={{ position: "absolute", inset: 0, zIndex: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close reactions"
            onPress={() => setEmojiOpen(false)} style={{ position: "absolute", inset: 0 }} />
          <View style={{ marginTop: insets.top + 68, marginHorizontal: 10, alignSelf: "center",
            flexDirection: "row", flexWrap: "wrap", justifyContent: "center", padding: 5,
            borderRadius: 28, borderWidth: 1, borderColor: "#ffffff36", backgroundColor: "#142029", elevation: 6 }}>
            {reactionButtons()}
          </View>
        </View>
      )}
      {output.picker}
      <Modal visible={shareOpen} transparent animationType="fade" onRequestClose={()=>setShareOpen(false)}>
        <Pressable accessibilityLabel="Cancel screen sharing" style={{flex:1,backgroundColor:"#0009"}} onPress={()=>setShareOpen(false)}/>
        <ScrollView style={{flexGrow:0,maxHeight:"92%",backgroundColor:"#142029",borderTopLeftRadius:28,borderTopRightRadius:28}}
          contentContainerStyle={{paddingHorizontal:20,paddingBottom:insets.bottom+16,gap:12}}>
          <View style={{alignSelf:"center",width:40,height:4,borderRadius:2,backgroundColor:"#526471",marginTop:10}}/>
          <View style={{alignItems:"center",gap:10,paddingHorizontal:10,paddingTop:6}}>
            <View style={{backgroundColor:"#203d58",width:60,height:60,borderRadius:20,alignItems:"center",justifyContent:"center"}}>
              <Ionicons name="desktop-outline" size={30} color="#96ceff"/>
            </View>
            <Text accessibilityRole="header" style={{fontSize:22,fontWeight:"700",color:"white",textAlign:"center"}}>Share your screen?</Text>
            <Text style={{color:"#bfceda",textAlign:"center",fontSize:15}}>Everyone on this call can see what you share, including visible notifications.</Text>
          </View>
          {supportsAudio && <View style={{marginTop:6,flexDirection:"row",alignItems:"center",gap:12,padding:16,borderRadius:18,backgroundColor:"#20303d"}}>
            <Ionicons name={includeAudio?"volume-high-outline":"volume-mute-outline"} size={23} color="#9ed3ff"/>
            <View style={{flex:1,gap:4}}>
              <Text style={{color:"white",fontSize:16,fontWeight:"600"}}>Share device audio</Text>
              <Text style={{color:"#bfceda",fontSize:13}}>{includeAudio?"Only supported apps. Muting your mic also mutes shared audio.":"Only your screen is shared. Your mic stays as it is."}</Text>
            </View>
            <Switch accessibilityLabel="Share device audio" value={includeAudio} onValueChange={setIncludeAudio}
              trackColor={{false:"#536776",true:"#84c4ff"}} thumbColor={includeAudio?"#103657":"#f3f7ff"}/>
          </View>}
          <View style={{flexDirection:"row",gap:12,marginTop:4}}>
            <Pressable accessibilityRole="button" onPress={()=>setShareOpen(false)} style={{flex:1,paddingVertical:14,borderRadius:16,backgroundColor:"#283943"}}>
              <Text style={{textAlign:"center",fontWeight:"600",color:"white"}}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={()=>{setShareOpen(false);perform(beginShare(includeAudio && supportsAudio))}} style={{flex:2,paddingVertical:14,borderRadius:16,backgroundColor:"#8ccaff"}}>
              <Text style={{textAlign:"center",fontWeight:"700",color:"#08223d"}}>{includeAudio && supportsAudio?"Share with audio":"Share screen only"}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </Modal>
      <Modal visible={more||peopleOpen} transparent animationType="fade" onRequestClose={()=>{setMore(false);setPeopleOpen(false)}}>
        <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==="ios"?"padding":undefined}>
        <Pressable accessibilityLabel="Close menu" style={{flex:1,backgroundColor:"#0007"}} onPress={()=>{setMore(false);setPeopleOpen(false)}}/>
        <View style={{backgroundColor:"#172329",padding:22,paddingBottom:insets.bottom+20,borderTopLeftRadius:26,borderTopRightRadius:26,maxHeight:peopleOpen?"92%":"65%",height:peopleOpen?"86%":undefined}}>
          <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
            <Text style={{fontWeight:"600",fontSize:19,color:"#fff"}}>{peopleOpen?"Add participants":"Call options"}</Text>
            {headerButton("close","Close",()=>{setPeopleOpen(false);setMore(false)})}
          </View>
          {peopleOpen ? <InvitePeople key={call.id} call={call}>{[localParticipant,...remotes].map(p=><View key={p.identity} style={{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:10}}>
            <Avatar name={nameOf(p)} size={38}/><Text style={{color:"#fff",flex:1}}>{nameOf(p)}</Text><Ionicons name={p.isMicrophoneEnabled?"mic":"mic-off"} color="#cedbe1" size={18}/>
            {!p.isLocal && <ListenButton person={p}/>}
            {canEndForAll && !p.isLocal && userOf(p)!==call.createdBy.id && <Pressable accessibilityLabel={"Manage "+nameOf(p)} onPress={()=>Alert.alert(nameOf(p),"Manage participant",[{text:"Mute mic",onPress:()=>perform(calls.moderate(call.id,userOf(p),"mute"))},{text:"Remove from call",style:"destructive",onPress:()=>perform(calls.moderate(call.id,userOf(p),"remove"))},{text:"Cancel",style:"cancel"}])}><Ionicons name="ellipsis-horizontal" size={24} color="white"/></Pressable>}
          </View>)}</InvitePeople> : <ScrollView>
            <Text style={{color:"#afe0ff",paddingVertical:10}}>Compare this code · {code}</Text>
            <View style={{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-evenly"}}>{reactionButtons()}</View>
            {mine && call.state==="active" && <Meetings callId={call.id}/>}
            <Pressable onPress={()=>{setMore(false);setPeopleOpen(true)}}><Text style={{color:"#fff",paddingVertical:16}}>Participants ({remotes.length+1})</Text></Pressable>
            {videoStage && <Pressable onPress={() => { setMore(false); share(); }}><Text style={{color:"#fff",paddingVertical:16}}>{sharing ? "Stop sharing" : "Share screen"}</Text></Pressable>}
            {canSwap && <>
              <Pressable onPress={() => { setMore(false); swap(); }}><Text style={{color:"#fff",paddingVertical:16}}>Swap videos</Text></Pressable>
              <Pressable onPress={() => { setMore(false); resize(); }}><Text style={{color:"#fff",paddingVertical:16}}>{expanded ? "Shrink video window" : "Enlarge video window"}</Text></Pressable>
            </>}
            {anyVideo && CallNotify?.enterFloatingVideo && <Pressable onPress={()=>{
              setMore(false);
              setTimeout(() => void enterPip(), 250);
            }}><Text style={{color:"#fff",paddingVertical:16}}>Picture-in-picture</Text></Pressable>}
            {group && canEndForAll && <Pressable onPress={()=>{setMore(false);onEndForAll()}}><Text style={{color:"#ff8995",paddingVertical:16}}>End call for everyone</Text></Pressable>}
          </ScrollView>}
        </View>
      </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const shapes = ["planet-outline","chatbubble-outline","musical-notes-outline","sparkles-outline","camera-outline","paper-plane-outline","happy-outline","heart-outline","headset-outline","moon-outline"] as const;
const CallPattern = memo(function CallPattern() {
  const {width,height}=useWindowDimensions();
  const cols=Math.ceil(width/60)+1;
  return <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={{position:"absolute",inset:0,overflow:"hidden"}}>
    {Array.from({length:cols*Math.ceil(height/60)},(_,i)=><Ionicons key={i} name={shapes[(i*3+Math.floor(i/cols))%shapes.length]} size={22+(i*7)%18} color="#19232e" style={{position:"absolute",left:(i%cols)*60-14+(Math.floor(i/cols)%2)*24,top:Math.floor(i/cols)*60,transform:[{rotate:((i*31)%80-40)+"deg"}]}}/>)}
  </View>;
});

function ListenButton({person}:{person:Participant}) {
  const [silent,setSilent] = useState(false);
  return <Pressable onPress={()=>{
    const pub = person.getTrackPublication(Track.Source.Microphone);
    if(pub && "setSubscribed" in pub) {
      (pub as import("livekit-client").RemoteTrackPublication).setSubscribed(silent);
      setSilent(!silent);
    }
  }}><Text style={{color:"#9acbff",paddingVertical:12}}>{silent?"Listen":"Mute for me"}</Text></Pressable>;
}
