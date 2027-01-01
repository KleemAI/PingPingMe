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
  const [hiddenPreviewId, setHiddenPreviewId] = useState<string | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      setActive(s === "active");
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
    return () => {
      stopTone?.();
      if (Platform.OS !== "web") Vibration.cancel();
    };
  }, [showing, answering]);

  useEffect(() => {
    if (!showing || answering) return;
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
      Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
    ]));
    anim.start();
    return () => anim.stop();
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
    const canPreview = callsAvailable && active && !answering && !cameraOff;
    const preview = canPreview && hiddenPreviewId !== incoming.id;
    const name = group ? incoming.groupName ?? "Group call" : who;
    const unavailable = failedId === incoming.id;
    return (
      <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => setHiddenPreviewId(incoming.id)}>
        <View style={{ flex: 1, backgroundColor: "#10232d" }}>
          {preview && <RingingPreview key={incoming.id} onFailure={previewFailed} />}
          <View pointerEvents="none" style={{ position: "absolute", inset: 0, backgroundImage: preview
            ? "linear-gradient(180deg, rgba(0,0,0,0.75), rgba(0,0,0,0.04) 42%, rgba(0,0,0,0.85))"
            : "linear-gradient(155deg, #133c43, #142634 48%, #081219)" }} />
          <ModalSafeArea>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingTop: 40, paddingBottom: 32, gap: 24 }}>
              <View style={{ alignItems: "center", gap: 12 }}>
                <View style={{ flexDirection: "row", gap: 9, alignItems: "center", backgroundColor: "#063e36", paddingHorizontal: 16, paddingVertical: 9, borderRadius: 24 }}>
                  <Ionicons name="videocam" size={24} color="#69f4be" />
                  <Text style={{ color: "#a0ffda", fontSize: 18, fontWeight: "700", flexShrink: 1 }}>Incoming video call</Text>
                </View>
                <Avatar name={name} size={64} icon={group ? "people" : undefined} />
                <Text accessibilityRole="header" numberOfLines={2} style={{ fontSize: 30, color: "white", textAlign: "center", fontWeight: "600" }}>{name}</Text>
                {group && <Text style={{ color: "#fff" }}>{who} is calling</Text>}
              </View>
              {canPreview && !preview && (
                <Pressable accessibilityRole="button"
                  accessibilityLabel="Preview camera" onPress={() => setHiddenPreviewId(null)}
                  style={({ pressed }) => ({ width: "90%", maxWidth: 340, minHeight: 164, paddingVertical: 20, borderRadius: 24, overflow: "hidden",
                    backgroundColor: "#081b24", borderWidth: 1, borderColor: "#ffffff30", opacity: pressed ? 0.8 : 1,
                    alignItems: "center", justifyContent: "center", gap: 14 })}>
                  <View style={{ width: 86, height: 86, justifyContent: "center", alignItems: "center" }}>
                    <Animated.View style={{ position: "absolute", inset: 0, borderRadius: 43, backgroundColor: "#137b66", opacity: ring, transform: [{ scale }] }} />
                    <Ionicons name="videocam" size={46} color="#73f5c7" />
                  </View>
                  <Text style={{ color: "white", fontSize: 16, fontWeight: "600" }}>Preview camera</Text>
                </Pressable>
              )}
              <View style={{ width: "100%", maxWidth: 440, gap: 24 }}>
                {callsAvailable ? <View style={{ alignItems: "center", gap: 12 }}>
                  <Text accessibilityLiveRegion="polite" style={{ color: "#f1f5f9", textAlign: "center", fontSize: 14 }}>
                    {cameraOff ? (unavailable ? "Camera unavailable. You’ll answer with video off." : "You’ll answer with your camera off") : preview ? "Only you can see this preview" : "Video starts when you answer"}
                  </Text>
                  <Pressable disabled={answering} accessibilityRole="button" onPress={() => {
                    setHiddenPreviewId(null);
                    setFailedId(null);
                    setCameraOffFor(cameraOff ? null : incoming.id);
                  }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 22, paddingVertical: 14, borderRadius: 28,
                    backgroundColor: cameraOff ? "#24343deb" : "white", borderWidth: 1, borderColor: "#ffffff40", opacity: pressed ? 0.7 : 1 })}>
                    <Ionicons name={cameraOff ? "videocam" : "videocam-off"} size={22} color={cameraOff ? "white" : "#101d24"} />
                    <Text style={{ flexShrink: 1, color: cameraOff ? "white" : "#101d24", fontSize: 16, fontWeight: "600" }}>{cameraOff ? "Turn on your video" : "Turn off your video"}</Text>
                  </Pressable>
                </View> : <Text style={{ color: "white", textAlign: "center" }}>Update the app to answer calls</Text>}
              </View>
            </ScrollView>
            <View style={{ alignSelf: "center", width: "100%", maxWidth: 480, paddingHorizontal: 20, paddingBottom: 24, flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end" }}>
              {callsAvailable ? <SwipeAction key={incoming.id + "-decline"} decline pulse={pulse} light icon="call" onSwipe={() => { decline(); }} answering={answering} /> : <RoundButton light bg="#e93648" icon="call" label="Decline" onPress={() => { decline(); }} rotate answering={answering} />}
              {callsAvailable && <SwipeAction key={incoming.id} pulse={pulse} light icon={cameraOff ? "call" : "videocam"} onSwipe={() => { void answer(incoming.id, cameraOff); }} answering={answering} />}
            </View>
          </ModalSafeArea>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <ModalSafeArea style={{ backgroundColor: g.screen }}>
        <Glows />
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "space-between", gap: 24, paddingHorizontal: 24, paddingTop: 42, paddingBottom: 24 }}>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Text style={{ color: g.muted, fontSize: 15, fontWeight: "600" }}>Incoming voice call</Text>
          <View style={{ width: 140, height: 140, alignItems: "center", justifyContent: "center", marginVertical: 18 }}>
            <Animated.View style={{ position: "absolute", width: 140, height: 140, borderRadius: 70, backgroundColor: g.accentSoft, borderWidth: 2, borderColor: g.accent, opacity: ring, transform: [{ scale }] }} />
            <Avatar name={group ? incoming.groupName ?? who : who} size={100} icon={group ? "people" : undefined} />
          </View>
          <Text style={{ color: g.text, fontSize: 26, fontWeight: "600", textAlign: "center" }} numberOfLines={2}>{group ? incoming.groupName ?? "Group call" : who}</Text>
          {group && <Text style={{ color: g.muted, fontSize: 15, textAlign: "center" }} numberOfLines={1}>{who} is calling</Text>}
        </View>

        </ScrollView>
        <View style={{ paddingHorizontal: 24, paddingBottom: 24 }}>
        {callsAvailable ? (
          <View style={{ alignSelf: "stretch", gap: 22 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end" }}>
              <SwipeAction key={incoming.id + "-decline"} decline pulse={pulse} icon="call" onSwipe={decline} answering={answering} />
              <SwipeAction key={incoming.id} pulse={pulse} icon="call" onSwipe={() => { void answer(incoming.id, cameraOff); }} answering={answering} />
            </View>
          </View>
        ) : (
          <View style={{ alignSelf: "stretch", alignItems: "center", gap: 18 }}>
            <Text style={{ color: g.text, fontSize: 15, textAlign: "center" }}>Update the app to answer calls</Text>
            <RoundButton bg={c.danger} icon="call" label="Decline" onPress={decline} rotate answering={answering} />
          </View>
        )}
        </View>
      </ModalSafeArea>
    </Modal>
  );
}

function SwipeAction({ decline, icon, onSwipe, answering, light, pulse }: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  decline?: boolean;
  onSwipe: () => void;
  answering: boolean;
  light?: boolean;
  pulse: Animated.Value;
}) {
  const g = useGlass();
  const [offset] = useState(() => new Animated.Value(0));
  const start = useRef<{ x: number; y: number } | null>(null);

  const reset = () => {
    start.current = null;
    Animated.spring(offset, { toValue: 0, overshootClamping: true, useNativeDriver: false }).start();
  };

  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 4, width: "50%", flexShrink: 1 }}>
      <View
        accessible accessibilityRole="button" accessibilityLabel={decline ? "Decline call" : icon === "videocam" ? "Answer with video" : "Answer with audio"}
        accessibilityState={{ disabled: answering, busy: answering }}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (!answering && nativeEvent.actionName === "activate") onSwipe();
        }}
        style={{ width: "100%", minWidth: 112, height: 144, alignItems: "center", justifyContent: "flex-end" }}
        onStartShouldSetResponder={() => !answering}
        onResponderGrant={({ nativeEvent: e }) => {
          start.current = { x: e.pageX, y: e.pageY };
          offset.setValue(0);
        }}
        onResponderMove={({ nativeEvent: e }) => {
          if (start.current) offset.setValue(Math.max(-72, Math.min(0, e.pageY - start.current.y)));
        }}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={reset}
        onResponderRelease={({ nativeEvent: e }) => {
          const origin = start.current;
          reset();
          if (!origin || answering) return;
          const up = origin.y - e.pageY;
          if (up >= 40 && up > Math.abs(e.pageX - origin.x)) onSwipe();
        }}
      >
        {!answering && <Animated.View style={{ position: "absolute", top: 22, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }), transform: [{ translateY: Animated.multiply(pulse, -10) }] }}>
          <Ionicons name="chevron-up" size={24} color={light ? "white" : g.text} />
          <Ionicons name="chevron-up" size={24} color={light ? "white" : g.text} style={{ marginTop: -13 }} />
        </Animated.View>}
        <Animated.View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: decline ? "#e93648" : "#0cab65", alignItems: "center", justifyContent: "center", transform: [{ translateY: offset }] }}>
          {answering && !decline ? <ActivityIndicator color="white" /> : <Ionicons name={icon} size={32} color="white" style={decline ? { transform: [{ rotate: "135deg" }] } : undefined} />}
        </Animated.View>
      </View>
      <Text style={{ color: light ? "white" : g.text, textAlign: "center", fontSize: 14, fontWeight: "600" }}>{decline ? "Swipe up to decline" : answering ? "Answering…" : icon === "videocam" ? "Swipe up for video" : light ? "Swipe up for audio" : "Swipe up to answer"}</Text>
    </View>
  );
}

function RoundButton({ bg, icon, label, onPress, rotate, answering, light }: {
  light?: boolean;
  bg: string; icon: React.ComponentProps<typeof Ionicons>["name"]; label: string;
  onPress: () => void; rotate?: boolean; answering: boolean;
}) {
  const g = useGlass();
  return (
    <Pressable onPress={onPress} disabled={answering} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: answering }} hitSlop={8}
      style={({ pressed }) => ({ alignItems: "center", gap: 8, minWidth: 94, paddingVertical: 4, opacity: pressed ? 0.8 : 1 })}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={32} color="#fff" style={rotate ? { transform: [{ rotate: "135deg" }] } : undefined} />
      </View>
      <Text style={{ color: light ? "white" : g.text, fontSize: 14, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}
