import { RingingPreview } from "./RingingPreview";
import { startCallTone } from "@/lib/callTone";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, AppState, Easing, Modal, Platform, Pressable, ScrollView, Vibration, View } from "react-native";
import { Text } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { setAudioModeAsync } from "expo-audio";
import { useTheme } from "@/lib/theme";
import { callsAvailable } from "@/lib/calls/globals";
import { inCallRoom } from "@/lib/calls/events";
import { CallNotify } from "../../../modules/call-notify";
import { Avatar } from "@/components/ui";
import { ModalSafeArea } from "@/components/ModalSafeArea";
import { Glows, useGlass } from "@/components/p2p/glass";
import { useCalls } from "./CallProvider";

import { remainingRingMs } from "@/shared/callTones";

/**
 * Full-screen "Incoming call" (modelled on NewOrderAlert): rings and vibrates until Accept / Decline, or until the
 * call is answered elsewhere, cancelled or times out. On an app build without call support it can only decline.
 */
export function IncomingCall() {
  const { incoming, accept, decline, cameraOffFor, setCameraOffFor } = useCalls();
  const { c } = useTheme();
  const g = useGlass();
  const [pulse] = useState(() => new Animated.Value(0));
  // rings only on screen: in the background the phone-style call notification rings instead (modules/call-notify)
  const [active, setActive] = useState(AppState.currentState === "active");
  const [previewId, setPreviewId] = useState<string | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      setActive(s === "active");
      if (s !== "active") setPreviewId(null);
    });
    return () => sub.remove();
  }, []);
  const showing = !!incoming && (active || !CallNotify);
  const id = incoming?.id;
  const ringDuration = incoming?.ringSeconds;
  const ringStart = incoming?.ringStartedAt ?? incoming?.createdAt;
  const pendingAnswer = useRef<string | null>(null);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const answering = !!id && answeringId === id;

  const answer = useCallback(async (callId: string, asVoice = false) => {
    if (pendingAnswer.current === callId) return;
    pendingAnswer.current = callId;
    setAnsweringId(callId);
    try { await accept(asVoice); } finally {
      if (pendingAnswer.current === callId) {
        pendingAnswer.current = null;
        setAnsweringId(null);
      }
    }
  }, [accept]);

  // ring + vibrate while it's up; any change (answered, declined, ended) takes it down and stops both
  useEffect(() => {
    if (!showing || answering) return;
    let stopTone: (() => void) | undefined;
    // never while a call's room is up (a second call is normally declined as busy before it gets here):
    // setAudioModeAsync puts Android in MODE_NORMAL on the loudspeaker, which turns the call's echo cancelling off.
    // Accepting takes this down (pause also gives up expo-audio's audio focus) before the call screen starts its audio.
    if (!inCallRoom()) {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      stopTone = startCallTone(require("../../../assets/sounds/new_order.wav"));
    }
    if (Platform.OS !== "web") Vibration.vibrate([0, 1000, 800], true);
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
      Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
    ]));
    anim.start();
    return () => {
      anim.stop();
      stopTone?.();
      if (Platform.OS !== "web") Vibration.cancel();
    };
  }, [showing, answering, pulse]);

  useEffect(() => {
    if (!id || ringStart == null) return;
    // Give the server time to deliver the missed-call event before local cleanup.
    const left = remainingRingMs({ createdAt: ringStart, ringSeconds: ringDuration });
    const t = setTimeout(() => { decline(); }, left + 5000);
    return () => clearTimeout(t);
  }, [id, decline, ringStart, ringDuration]);

  const [failedId, setFailedId] = useState<string | null>(null);
  const previewFailed = useCallback(() => {
    setPreviewId(null);
    if (id) { setFailedId(id); setCameraOffFor(id); }
  }, [id, setCameraOffFor]);

  if (!incoming) return null;
  const video = incoming.media === "video";
  const cameraOff = video && cameraOffFor === incoming.id;
  const group = incoming.kind === "group";
  const who = incoming.createdBy.name;
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const ring = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.6] });


  if (video) {
    const preview = previewId === incoming.id && active && !answering && !cameraOff;
    const name = group ? incoming.groupName ?? "Group call" : who;
    const unavailable = failedId === incoming.id;
    return (
      <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => setPreviewId(null)}>
        <View style={{ flex: 1, backgroundColor: "#10232d" }}>
          {preview && <RingingPreview onFailure={previewFailed} />}
          <View pointerEvents="none" style={{ position: "absolute", inset: 0, backgroundImage: preview
            ? "linear-gradient(180deg, rgba(0,0,0,0.75), rgba(0,0,0,0.04) 42%, rgba(0,0,0,0.85))"
            : "linear-gradient(155deg, #133c43, #142634 48%, #081219)" }} />
          <ModalSafeArea>
            <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingTop: 40, paddingBottom: 32, gap: 24 }}>
              <View style={{ alignItems: "center", gap: 10 }}>
                <Text accessibilityRole="header" numberOfLines={2} style={{ fontSize: 32, color: "white", textAlign: "center", fontWeight: "600" }}>{name}</Text>
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Ionicons name="videocam" size={20} color="#fff" />
                  <Text style={{ color: "white", fontSize: 17 }}>Incoming video call</Text>
                </View>
                {group && <Text style={{ color: "#fff" }}>{who} is calling</Text>}
              </View>
              {!preview && <View style={{ alignItems: "center", gap: 24 }}>
                <View style={{ padding: 10 }}>
                  <Animated.View style={{ position: "absolute", inset: 0, borderRadius: 88, backgroundColor: "#49968d", opacity: ring, transform: [{ scale }] }} />
                  <Avatar name={name} size={144} icon={group ? "people" : undefined} />
                </View>
                {callsAvailable && !cameraOff && <Pressable accessibilityRole="button" disabled={answering} onPress={() => setPreviewId(incoming.id)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 14 }}>
                  <Ionicons name="camera-outline" size={20} color="white" />
                  <Text style={{ fontSize: 16, color: "white" }}>Preview</Text>
                </Pressable>}
              </View>}
              <View style={{ width: "100%", maxWidth: 440, gap: 24 }}>
                {callsAvailable ? <View style={{ alignItems: "center", gap: 12 }}>
                  <Text accessibilityLiveRegion="polite" style={{ color: "#f1f5f9", textAlign: "center", fontSize: 14 }}>
                    {cameraOff ? (unavailable ? "Camera unavailable. You’ll answer with video off." : "You’ll answer with your camera off") : preview ? "Only you can see this preview" : "Video starts when you answer"}
                  </Text>
                  <Pressable disabled={answering} accessibilityRole="button" onPress={() => {
                    setPreviewId(null);
                    setFailedId(null);
                    setCameraOffFor(cameraOff ? null : incoming.id);
                  }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 22, paddingVertical: 14, borderRadius: 28,
                    backgroundColor: cameraOff ? "white" : "#24343deb", borderWidth: 1, borderColor: "#ffffff40", opacity: pressed ? 0.7 : 1 })}>
                    <Ionicons name={cameraOff ? "videocam" : "videocam-off"} size={22} color={cameraOff ? "#101d24" : "white"} />
                    <Text style={{ flexShrink: 1, color: cameraOff ? "#101d24" : "white", fontSize: 16, fontWeight: "600" }}>{cameraOff ? "Turn on your video" : "Turn off your video"}</Text>
                  </Pressable>
                </View> : <Text style={{ color: "white", textAlign: "center" }}>Update the app to answer calls</Text>}
                <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
                  <RoundButton light bg="#e93648" icon="call" label="Decline" onPress={() => { setPreviewId(null); decline(); }} rotate answering={answering} />
                  {callsAvailable && <RoundButton light bg="#0cab65" icon={cameraOff ? "videocam-off" : "videocam"} label="Accept" onPress={() => { setPreviewId(null); void answer(incoming.id, cameraOff); }} answering={answering} />}
                </View>
              </View>
            </ScrollView>
          </ModalSafeArea>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <ModalSafeArea style={{ backgroundColor: g.screen }}>
        <Glows />
        <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "space-between", gap: 24, paddingHorizontal: 24, paddingTop: 42, paddingBottom: 24 }}>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Text style={{ color: g.muted, fontSize: 15, fontWeight: "600" }}>Incoming voice call</Text>
          <View style={{ width: 140, height: 140, alignItems: "center", justifyContent: "center", marginVertical: 18 }}>
            <Animated.View style={{ position: "absolute", width: 140, height: 140, borderRadius: 70, backgroundColor: g.accentSoft, borderWidth: 2, borderColor: g.accent, opacity: ring, transform: [{ scale }] }} />
            <Avatar name={group ? incoming.groupName ?? who : who} size={100} icon={group ? "people" : undefined} />
          </View>
          <Text style={{ color: g.text, fontSize: 26, fontWeight: "600", textAlign: "center" }} numberOfLines={2}>{group ? incoming.groupName ?? "Group call" : who}</Text>
          {group && <Text style={{ color: g.muted, fontSize: 15, textAlign: "center" }} numberOfLines={1}>{who} is calling</Text>}
        </View>

        {callsAvailable ? (
          <View style={{ alignSelf: "stretch", gap: 22 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
              <RoundButton bg={c.danger} icon="call" label="Decline" onPress={decline} rotate answering={answering} />
              <RoundButton bg="#16a34a" icon="call" label="Accept" onPress={() => { void answer(incoming.id, cameraOff); }} answering={answering} />
            </View>
          </View>
        ) : (
          <View style={{ alignSelf: "stretch", alignItems: "center", gap: 18 }}>
            <Text style={{ color: g.text, fontSize: 15, textAlign: "center" }}>Update the app to answer calls</Text>
            <RoundButton bg={c.danger} icon="call" label="Decline" onPress={decline} rotate answering={answering} />
          </View>
        )}
        </ScrollView>
      </ModalSafeArea>
    </Modal>
  );
}

function RoundButton({ bg, icon, label, onPress, rotate, answering, light }: {
  light?: boolean;
  bg: string; icon: React.ComponentProps<typeof Ionicons>["name"]; label: string;
  onPress: () => void; rotate?: boolean; answering: boolean;
}) {
  const g = useGlass();
  const pending = answering && label === "Accept";
  return (
    <Pressable onPress={onPress} disabled={answering} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: answering, busy: pending }} hitSlop={8}
      style={({ pressed }) => ({ alignItems: "center", gap: 8, minWidth: 94, paddingVertical: 4, opacity: pressed ? 0.8 : 1 })}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
        {pending ? <ActivityIndicator color="#fff" /> :
          <Ionicons name={icon} size={32} color="#fff" style={rotate ? { transform: [{ rotate: "135deg" }] } : undefined} />}
      </View>
      <Text style={{ color: light ? "white" : g.text, fontSize: 14, fontWeight: "600" }}>{pending ? "Answering…" : label}</Text>
    </Pressable>
  );
}
