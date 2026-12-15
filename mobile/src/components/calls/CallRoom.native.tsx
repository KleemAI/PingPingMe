import { usbConnectOptions } from "@/shared/localCalls";
import { playLoop } from "@/lib/playLoop";
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAudioPlayer } from "expo-audio";
import type { TrackReferenceOrPlaceholder } from "@livekit/react-native";
import { requireLiveKit } from "@/lib/calls/globals.native";
import { ConnectionState, DisconnectReason, Track, type AudioCaptureOptions, type LocalVideoTrack, type Participant } from "livekit-client";
import { callDuration } from "@/lib/calls/format";
import { setCallScreenOpen } from "@/lib/calls/events";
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
export const MIC: AudioCaptureOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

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
        preferredOutputList: loud ? ["bluetooth", "headset", "speaker", "earpiece"] : ["bluetooth", "headset", "earpiece", "speaker"],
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
  const [audioReady, setAudioReady] = useState(false);
  const gone = useRef(false);
  const retries = useRef(0);
  const token = useRef(current.join.token);
  useLayoutEffect(() => { token.current = current.join.token; });

  // call audio mode (echo cancelling, earpiece / speaker routing) for as long as this screen is up
  useEffect(() => {
    let live = true;
    startCallAudio(current.media === "video").catch(() => {}).finally(() => { if (live) setAudioReady(true); });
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

  if (!audioReady) return <View style={{ flex: 1, backgroundColor: BG }} />;
  return (
    // a new token (rejoin) remounts the room so it connects again with it (the old room disconnects as it unmounts,
    // before the new one connects, so the other person is never heard twice)
    <LiveKitRoom key={current.join.token} serverUrl={current.join.url} connectOptions={usbConnectOptions(current.join.url, __DEV__)} token={current.join.token} connect
      audio={MIC} video={current.media === "video"} options={{ adaptiveStream: true, dynacast: true, audioCaptureDefaults: MIC }}
      onDisconnected={(reason?: DisconnectReason) => { dropped(current.join.token, reason); }}>
      <InCall call={current.call} media={current.media} meId={meId} canEndForAll={canEndForAll} onHangUp={() => { gone.current = true; onHangUp(); }}
        onEndForAll={() => { gone.current = true; onEndForAll(); }} />
    </LiveKitRoom>
  );
}

const userOf = (p: Participant) => p.identity.split(":")[0];

function InCall({ call, media, meId, canEndForAll, onHangUp, onEndForAll }: {
  call: CallView; media: CurrentCall["media"]; meId?: string; canEndForAll: boolean; onHangUp: () => void; onEndForAll: () => void;
}) {
  const { AudioSession, VideoTrack, isTrackReference, useConnectionState, useLocalParticipant, useRemoteParticipants, useSpeakingParticipants, useTracks } = requireLiveKit();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const conn = useConnectionState();
  const remotes = useRemoteParticipants();
  const speakingList = useSpeakingParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const [speaker, setSpeaker] = useState(media === "video");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [firstJoin, setFirstJoin] = useState<number | null>(null);
  const ringback = useAudioPlayer(require("../../../assets/sounds/ringback.wav"));

  const video = call.media === "video";
  const group = call.kind === "group";
  const mine = call.createdBy.id === meId;
  const connected = conn === ConnectionState.Connected;
  const alone = remotes.length === 0;
  // I started it and nobody else is in yet: "Ringing…" with ringback
  const ringing = mine && alone && call.state === "ringing";
  const speaking = useMemo(() => new Set(speakingList.map((p) => p.identity)), [speakingList]);
  const nameOf = (p: Participant) => (p.isLocal ? "You" : p.name || call.participants.find((x) => x.userId === userOf(p))?.name || "Someone");

  if (!alone && firstJoin === null) setFirstJoin(now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // stops the moment anyone else is in the room (before their audio plays); pause also gives back expo-audio's audio
  // focus. It only plays a sound: it never calls setAudioModeAsync, so the call's audio mode stays as set above.
  useEffect(() => {
    if (!(ringing && connected)) return;
    try { playLoop(ringback); } catch {}
    return () => { try { ringback.pause(); } catch {} };
  }, [ringing, connected, ringback]);


  /** Android: the headset (Bluetooth first) when one is connected, null otherwise. */
  const headset = async () => {
    const outs = await AudioSession.getAudioOutputs();
    return outs.includes("bluetooth") ? "bluetooth" : outs.includes("headset") ? "headset" : null;
  };
  const headsetOn = async () => !!(await headset());
  const selectOutput = (loud: boolean) => {
    if (Platform.OS === "ios") { AudioSession.selectAudioOutput(loud ? "force_speaker" : "default").catch(() => {}); return; }
    if (loud) { AudioSession.selectAudioOutput("speaker").catch(() => {}); return; }
    // "not the speaker" = the headset when there is one, else the earpiece
    headset().then((h) => AudioSession.selectAudioOutput(h ?? "earpiece")).catch(() => {});
  };

  const route = (loud: boolean) => { setSpeaker(loud); selectOutput(loud); };
  // video calls start on the speaker, voice calls at the ear (like a phone call) — once, so a reconnect doesn't undo
  // the person's own pick. On Android picking "earpiece"/"speaker" overrides a headset, so with Bluetooth or a wired
  // headset connected the call goes there instead.
  const routed = useRef(false);
  useEffect(() => {
    if (!connected || routed.current) return;
    routed.current = true;
    if (Platform.OS !== "android") { selectOutput(media === "video"); return; }
    headsetOn().then((on) => route(!on && media === "video")).catch(() => route(media === "video"));
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const flip = async () => {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!track) return;
    const next = facing === "user" ? "environment" : "user";
    try { await track.restartTrack({ facingMode: next }); setFacing(next); } catch {}
  };

  const started = call.answeredAt ?? firstJoin;
  const status = conn === ConnectionState.Reconnecting || conn === ConnectionState.SignalReconnecting ? "Reconnecting…"
    : !connected ? "Connecting…"
    : ringing ? "Ringing…"
    : alone ? (group ? "Waiting for others…" : "Connecting…")
    : started ? callDuration(now - started) : "";
  const title = group ? call.groupName ?? "Group call" : call.peer?.name ?? call.participants.find((p) => p.userId !== meId)?.name ?? "Call";

  const live = (t: TrackReferenceOrPlaceholder) => isTrackReference(t) && !t.publication.isMuted && !!t.publication.track;
  const remoteCams = cams.filter((t) => !t.participant.isLocal);
  const localCam = cams.find((t) => t.participant.isLocal);
  const anyVideo = video && cams.some(live);

  const tile = (t: TrackReferenceOrPlaceholder, style: object, small?: boolean) => {
    const p = t.participant;
    const talking = speaking.has(p.identity);
    return (
      <View key={`${p.identity}-${t.source}`} style={[{ overflow: "hidden", backgroundColor: "#202E3C", borderWidth: 2, borderColor: talking ? "#22c55e" : "transparent" }, style]}>
        {live(t) && isTrackReference(t)
          ? <VideoTrack trackRef={t} style={{ flex: 1 }} objectFit="cover" mirror={p.isLocal && facing === "user"} zOrder={small ? 1 : 0} />
          : <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Avatar name={nameOf(p)} size={small ? 44 : 72} /></View>}
        {!small && (
          <View style={{ position: "absolute", left: 8, bottom: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
            {p.isMicrophoneEnabled === false && <Ionicons name="mic-off" size={13} color="#fff" />}
            <Text style={{ color: "#fff", fontSize: 12.5, fontWeight: "600", textShadowColor: "#000", textShadowRadius: 3 }} numberOfLines={1}>{nameOf(p)}</Text>
          </View>
        )}
      </View>
    );
  };

  let body: React.ReactNode;
  if (anyVideo && remoteCams.length <= 1) {
    // 1:1 video: the other person full screen, me small in the corner
    body = (
      <View style={{ flex: 1 }}>
        {remoteCams[0] ? tile(remoteCams[0], { flex: 1, borderWidth: 0 }) : voice()}
        {localCam && tile(localCam, { position: "absolute", top: insets.top + 70, right: 14, width: 110, height: 160, borderRadius: 14 }, true)}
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
          <View style={{ padding: 6, borderRadius: 80, borderWidth: 3, borderColor: talking ? "#22c55e" : "transparent" }}>
            <Avatar name={title} size={130} />
          </View>
        </View>
      );
    }
    const people = [...remotes, localParticipant];
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: insets.top + 150, paddingHorizontal: 18, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 18 }}>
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

  const btn = (icon: React.ComponentProps<typeof Ionicons>["name"], label: string, onPress: () => void, on = false) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: on ? "#F1F5F9" : "rgba(255,255,255,0.16)", opacity: pressed ? 0.7 : 1 })}>
      <Ionicons name={icon} size={26} color={on ? BG : "#fff"} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>
      {body}
      {/* name + status on top of everything */}
      <View pointerEvents="none" style={{ position: "absolute", top: insets.top + 14, left: 16, right: 16, alignItems: "center" }}>
        <Text style={{ color: "#fff", fontSize: 21, fontWeight: "700", textShadowColor: "#000", textShadowRadius: 4 }} numberOfLines={1}>{title}</Text>
        <Text style={{ color: "rgba(255,255,255,0.8)", fontSize: 14, marginTop: 2, textShadowColor: "#000", textShadowRadius: 4 }}>
          {status}{group && !alone ? ` · ${remotes.length + 1} in call` : ""}
        </Text>
      </View>
      <View style={{ position: "absolute", left: 10, right: 10, bottom: insets.bottom + 16, padding: 12, alignItems: "center", gap: 12, borderRadius: 32, backgroundColor: "rgba(23,33,43,0.96)" }}>
        <View style={{ flexDirection: "row", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          {btn(isMicrophoneEnabled ? "mic" : "mic-off", isMicrophoneEnabled ? "Mute" : "Unmute", () => { localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled).catch(() => {}); }, !isMicrophoneEnabled)}
          {video && btn(isCameraEnabled ? "videocam" : "videocam-off", isCameraEnabled ? "Turn camera off" : "Turn camera on", () => { localParticipant.setCameraEnabled(!isCameraEnabled).catch(() => {}); }, !isCameraEnabled)}
          {video && isCameraEnabled && btn("camera-reverse", "Flip camera", flip)}
          {btn(speaker ? "volume-high" : "ear", speaker ? "Use earpiece" : "Use speaker", () => route(!speaker), speaker)}
          <Pressable onPress={onHangUp} accessibilityRole="button" accessibilityLabel={group ? "Leave call" : "End call"}
            style={({ pressed }) => ({ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: "#e5484d", opacity: pressed ? 0.7 : 1 })}>
            <Ionicons name="call" size={26} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
          </Pressable>
        </View>
        {group && canEndForAll && (
          <Pressable onPress={onEndForAll} hitSlop={8} accessibilityRole="button" style={({ pressed }) => ({ paddingVertical: 4, paddingHorizontal: 12, opacity: pressed ? 0.6 : 1 })}>
            <Text style={{ color: "#ff9a9e", fontSize: 14, fontWeight: "600" }}>End call for everyone</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
