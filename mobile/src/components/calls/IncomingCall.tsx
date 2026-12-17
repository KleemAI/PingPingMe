import { startCallTone } from "@/lib/callTone";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, AppState, Easing, Modal, Platform, Pressable, Text, Vibration, View } from "react-native";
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
  const { incoming, accept, decline } = useCalls();
  const { c } = useTheme();
  const g = useGlass();
  const [pulse] = useState(() => new Animated.Value(0));
  // rings only on screen: in the background the phone-style call notification rings instead (modules/call-notify)
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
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

  if (!incoming) return null;
  const video = incoming.media === "video";
  const group = incoming.kind === "group";
  const who = incoming.createdBy.name;
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  const ring = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.6] });


  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <ModalSafeArea style={{ backgroundColor: g.screen, alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingTop: 42, paddingBottom: 24 }}>
        <Glows />
        <View style={{ alignItems: "center", gap: 8 }}>
          <Text style={{ color: g.muted, fontSize: 15, fontWeight: "600", letterSpacing: 0.3 }}>{video ? "Incoming video call" : "Incoming voice call"}</Text>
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
              <RoundButton bg="#16a34a" icon={video ? "videocam" : "call"} label="Accept" onPress={() => { void answer(incoming.id); }} answering={answering} />
            </View>
            {video && (
              <Pressable onPress={() => { void answer(incoming.id, true); }} disabled={answering} accessibilityRole="button"
                accessibilityState={{ disabled: answering }} hitSlop={10} style={({ pressed }) => ({ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 10, paddingHorizontal: 18, opacity: pressed ? 0.6 : 1 })}>
                <Ionicons name="call-outline" size={17} color={g.text} />
                <Text style={{ color: g.text, fontSize: 15, fontWeight: "600" }}>Accept as voice</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View style={{ alignSelf: "stretch", alignItems: "center", gap: 18 }}>
            <Text style={{ color: g.text, fontSize: 15, textAlign: "center" }}>Update the app to answer calls</Text>
            <RoundButton bg={c.danger} icon="call" label="Decline" onPress={decline} rotate answering={answering} />
          </View>
        )}
      </ModalSafeArea>
    </Modal>
  );
}

function RoundButton({ bg, icon, label, onPress, rotate, answering }: {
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
      <Text style={{ color: g.text, fontSize: 14, fontWeight: "600" }}>{pending ? "Answering…" : label}</Text>
    </Pressable>
  );
}
