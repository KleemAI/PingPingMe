import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { requireLiveKit } from "@/lib/calls/globals.native";
import { useTheme } from "@/lib/theme";
import { availableOutputs, defaultOutput, type CallOutput } from "@/shared/callOutputs";

export function useCallOutput(connected: boolean, video: boolean) {
  const { AudioSession } = requireLiveKit();
  const [selected, setSelected] = useState<CallOutput>(video ? "speaker" : "earpiece");
  const [open, setOpen] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (!connected || initialized.current) return;
    let cancelled = false;
    const start = async () => {
      const ios = Platform.OS === "ios";
      const fallback = video ? "speaker" : "earpiece";
      const initial = ios ? fallback : defaultOutput(await AudioSession.getAudioOutputs(), video) ?? fallback;
      if (cancelled || initialized.current) return;
      await AudioSession.selectAudioOutput(ios ? (video ? "force_speaker" : "default") : initial);
      if (!cancelled && !initialized.current) {
        initialized.current = true;
        setSelected(initial);
      }
    };
    void start().catch(() => {}); // Keep the session's configured routing on startup failure.
    return () => { cancelled = true; };
  }, [AudioSession, connected, video]);

  // Android falls back to its preferred route when the selected headset disconnects.
  useEffect(() => {
    if (!connected || Platform.OS !== "android" || (selected !== "headset" && selected !== "bluetooth")) return;
    let active = true;
    const timer = setInterval(async () => {
      const devices = await AudioSession.getAudioOutputs().catch(() => null);
      if (!devices) return;
      if (!active || devices.includes(selected)) return;
      const fallback = defaultOutput(devices, video);
      if (fallback) setSelected(current => current === selected ? fallback : current);
    }, 1500);
    return () => { active = false; clearInterval(timer); };
  }, [AudioSession, connected, selected, video]);

  const choose = async (id: CallOutput) => {
    await AudioSession.selectAudioOutput(Platform.OS === "ios" ? (id === "speaker" ? "force_speaker" : "default") : id);
    initialized.current = true;
    setSelected(id);
    setOpen(false);
  };
  const press = async (videoMode: boolean) => {
    try {
      if (videoMode) {
        if (Platform.OS === "ios") await AudioSession.showAudioRoutePicker();
        else setOpen(true);
        return;
      }
      if (selected !== "speaker") return await choose("speaker");
      const next = Platform.OS === "ios" ? "earpiece" : defaultOutput(await AudioSession.getAudioOutputs(), false);
      if (!next) throw new Error("No audio output");
      await choose(next);
    } catch {
      Alert.alert("Audio unavailable", "Check your audio device and try again.");
    }
  };
  return { selected, press, picker: open ? <OutputSheet selected={selected} choose={choose} close={() => setOpen(false)} /> : null };
}

function OutputSheet({ selected, choose, close }: {
  selected: CallOutput; choose: (id: CallOutput) => Promise<void>; close: () => void;
}) {
  const { AudioSession } = requireLiveKit();
  const insets = useSafeAreaInsets();
  const { c } = useTheme();
  const [devices, setDevices] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<CallOutput | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const list = await AudioSession.getAudioOutputs().catch(() => []);
      if (active) setDevices(previous => previous?.join() === list.join() ? previous : list);
    };
    void refresh();
    const timer = setInterval(refresh, 1200);
    return () => { active = false; clearInterval(timer); };
  }, [AudioSession]);
  const pick = async (id: CallOutput) => {
    setError("");
    setPending(id);
    try {
      const latest = await AudioSession.getAudioOutputs();
      setDevices(latest);
      if (!latest.includes(id)) throw new Error("Disconnected");
      await choose(id);
    } catch {
      setError("Couldn't switch audio. Reconnect the device or choose another one.");
      setPending(null);
    }
  };
  const options = availableOutputs(devices ?? []);
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 12, paddingHorizontal: Math.max(12, insets.left, insets.right) }}>
        <Pressable accessible={false} onPress={close} style={{ backgroundColor: "#0009", position: "absolute", inset: 0 }} />
        <View accessibilityViewIsModal style={{ width: "100%", maxWidth: 440, maxHeight: "100%", backgroundColor: c.card,
          borderRadius: 28, borderColor: c.border, borderWidth: 1, padding: 16, elevation: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 12, paddingLeft: 8 }}>
            <Text accessibilityRole="header" style={{ flex: 1, color: c.text, fontSize: 21, fontWeight: "700" }}>Call audio</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close}
              style={({pressed}) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: pressed ? c.accentSoft : c.card2 })}>
              <Ionicons name="close" size={21} color={c.text} />
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 4 }}>
            {options.map(({ id, label, icon }) => {
              const checked = selected === id;
              return <Pressable key={id} disabled={!!pending} accessibilityRole="radio" accessibilityLabel={label}
                accessibilityState={{ checked, disabled: !!pending, busy: pending === id }} onPress={() => void pick(id)}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 68, padding: 12,
                  borderRadius: 18, backgroundColor: checked ? c.accentSoft : pressed ? c.card2 : "transparent" })}>
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: checked ? c.primary : c.card2,
                  alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name={icon} size={22} color={checked ? c.onPrimary : c.text} />
                </View>
                <Text style={{ color: checked ? c.accentStrong : c.text, flex: 1, fontSize: 16, fontWeight: checked ? "700" : "500" }}>{label}</Text>
                {pending === id ? <ActivityIndicator color={c.accentStrong} /> : checked && <Ionicons name="checkmark-circle" size={24} color={c.accentStrong} />}
              </Pressable>;
            })}
            {!options.length && <Text style={{ color: c.muted, padding: 12 }}>{devices ? "No audio devices available" : "Finding audio devices…"}</Text>}
            {!!options.length && !error && !devices?.includes("bluetooth") && !devices?.includes("headset") &&
              <Text style={{ color: c.muted, fontSize: 13, padding: 12 }}>Connect wired or Bluetooth earphones to see them here.</Text>}
            {!!error && <Text accessibilityLiveRegion="polite" style={{ color: c.danger, padding: 12 }}>{error}</Text>}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
