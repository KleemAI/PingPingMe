import { usbConnectOptions } from "@/shared/localCalls";
import { useEffect, useState } from "react";
import { PermissionsAndroid, Platform, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { requireLiveKit } from "@/lib/calls/globals.native";
import { Track } from "livekit-client";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { Button, Card, T } from "@/components/ui";
import { ScrollPad } from "@/components/ScrollPad";
import { setCallScreenOpen } from "@/lib/calls/events";
import { MIC, startCallAudio } from "./CallRoom.native";

type Join = { url: string; token: string; room: string; identity: string };

/**
 * Calls P0 test (open-source LiveKit): two phones open this screen, tap Join, and should hear and see each other.
 * Proves LiveKit works on this app build before the real calls (ringing, chat buttons…) are built.
 */
export function CallTestRoom() {
  const { AudioSession, LiveKitRoom } = requireLiveKit();
  const { c } = useTheme();
  const { server, token } = useStore();
  const [join, setJoin] = useState<Join | null>(null);
  const [err, setErr] = useState("");
  const [video, setVideo] = useState(true);

  const start = async (withVideo: boolean) => {
    setErr("");
    try {
      if (Platform.OS === "android") {
        const want = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, ...(withVideo ? [PermissionsAndroid.PERMISSIONS.CAMERA] : [])];
        const got = await PermissionsAndroid.requestMultiple(want);
        if (got[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] !== "granted") return setErr("Allow the microphone to test calls.");
        if (withVideo && got[PermissionsAndroid.PERMISSIONS.CAMERA] !== "granted") return setErr("Allow the camera to test video, or choose the voice test.");
      }
      const r = await fetch(`${server.replace(/\/$/, "")}/api/v1/calls/test-token`, {
        method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` }, body: "{}",
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) return setErr(body.error ?? `Server answered ${r.status}`);
      // call audio mode (echo cancelling) first, the same as a real call
      await startCallAudio(withVideo);
      setVideo(withVideo);
      setJoin(body as Join);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  };

  const leave = () => {
    setJoin(null);
    AudioSession.stopAudioSession().catch(() => {});
  };
  useEffect(() => () => { AudioSession.stopAudioSession().catch(() => {}); }, [AudioSession]);

  if (!join) {
    return (
      <ScrollPad>
        <Card title="Call test (P0)" icon="call-outline">
          <View style={{ padding: 14, gap: 10 }}>
            <T size={13.5}>Sign in as different people on two phones and join the same voice or video test.</T>
            <T muted size={12.5}>USB development uses the local backend and LiveKit. Keep the USB cable connected.</T>
            {!!err && <T size={13.5} color={c.danger}>{err}</T>}
            <Button icon="videocam" title="Join video test" onPress={() => start(true)} />
            <Button icon="call" title="Join voice test" variant="outline" onPress={() => start(false)} />
          </View>
        </Card>
      </ScrollPad>
    );
  }

  return (
    <LiveKitRoom serverUrl={join.url} connectOptions={usbConnectOptions(join.url, __DEV__)} token={join.token} connect audio={MIC} video={video}
      options={{ adaptiveStream: true, dynacast: true }}
      onError={(e) => setErr(e.message)} onDisconnected={leave}>
      <InCall onLeave={leave} err={err} url={join.url} loud={video} />
    </LiveKitRoom>
  );
}

function InCall({ onLeave, err, url, loud }: { onLeave: () => void; err: string; url: string; loud: boolean }) {
  const { AudioSession, VideoTrack, isTrackReference, useConnectionState, useLocalParticipant, useParticipants, useTracks } = requireLiveKit();
  const { c } = useTheme();
  const state = useConnectionState();
  const people = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const tracks = useTracks([Track.Source.Camera]);
  // Android (startCallAudio): video on the speaker, voice at the ear; iOS starts on the speaker
  const [speaker, setSpeaker] = useState(loud || Platform.OS === "ios");
  // counts as a call while its room is up, so other sounds (order alert) don't reset the audio mode or ring into the mic
  useEffect(() => {
    setCallScreenOpen("call-test", true);
    return () => setCallScreenOpen("call-test", false);
  }, []);

  const toggleSpeaker = async () => {
    const next = !speaker;
    setSpeaker(next);
    await AudioSession.selectAudioOutput(Platform.OS === "ios" ? (next ? "force_speaker" : "default") : (next ? "speaker" : "earpiece")).catch(() => {});
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 12, gap: 10 }}>
      <T weight="600">{state} · {people.length} in the call</T>
      <T muted size={12}>{url}</T>
      {!!err && <T size={13} color={c.danger}>{err}</T>}
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {tracks.filter(isTrackReference).map((t) => (
          <View key={`${t.participant.identity}-${t.source}`} style={{ width: tracks.length > 1 ? "48%" : "100%", aspectRatio: 3 / 4, borderRadius: 12, overflow: "hidden", backgroundColor: "#000" }}>
            <VideoTrack trackRef={t} style={{ flex: 1 }} objectFit="cover" mirror={t.participant.isLocal} />
            <T size={12} color="#fff" style={{ position: "absolute", left: 8, bottom: 6 }}>{t.participant.isLocal ? "You" : t.participant.name || t.participant.identity}</T>
          </View>
        ))}
        {!tracks.length && (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Ionicons name="call" size={40} color={c.muted} />
            <T muted>{people.map((p) => (p.isLocal ? "You" : p.name || p.identity)).join(", ")}</T>
          </View>
        )}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        <Button small icon={isMicrophoneEnabled ? "mic" : "mic-off"} title={isMicrophoneEnabled ? "Mute" : "Unmute"} variant="outline"
          onPress={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} />
        <Button small icon={isCameraEnabled ? "videocam" : "videocam-off"} title={isCameraEnabled ? "Camera off" : "Camera on"} variant="outline"
          onPress={() => localParticipant.setCameraEnabled(!isCameraEnabled)} />
        <Button small icon="volume-high" title={speaker ? "Use earpiece" : "Use speaker"} variant="outline" onPress={toggleSpeaker} />
        <Button small icon="call" title="Leave" variant="danger" onPress={onLeave} />
      </View>
    </View>
  );
}
