import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { requireOptionalNativeModule } from "expo";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync, type AudioStream } from "expo-audio";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Button, Sheet, T } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { callBusy } from "@/lib/calls/events";
import { previewTodoRingtone, stopReminderPlayback } from "@/lib/reminderVoice";
import { getRecordedRingtone, onRecordedRingtone, saveRecordedRingtone, TODO_RINGTONE_CATEGORIES, TODO_RINGTONES, type TodoRingtone } from "@/lib/todoRingtone";
import { ReminderVoice } from "../../modules/reminder-voice";

const StreamRecorder = Platform.OS === "android" && ReminderVoice
  ? requireOptionalNativeModule<{ AudioStream?: typeof AudioStream }>("ExpoAudio")?.AudioStream
  : undefined;

type RecordingAttempt = { id: string; started: boolean; stopStream?: () => void };

export function TodoRingtonePicker({ open, onClose, value, onChange, defaultRingtone }: {
  open: boolean;
  onClose: () => void;
  value: TodoRingtone | null;
  onChange: (value: TodoRingtone | null) => void;
  defaultRingtone?: TodoRingtone;
}) {
  const { c } = useTheme();
  const { toast } = useStore();
  const [recorded, setRecorded] = useState(() => !!getRecordedRingtone());
  const [phase, setPhase] = useState<"idle" | "permission" | "recording" | "saving">("idle");
  const recording = phase !== "idle";
  const nativeCanStop = !!ReminderVoice?.recordFullTodoRingtone && !!ReminderVoice.finishTodoRingtoneRecording;
  const canStop = nativeCanStop || !!StreamRecorder;
  const attempt = useRef<RecordingAttempt | null>(null);
  const cancel = useCallback(() => {
    const active = attempt.current;
    attempt.current = null;
    if (active?.stopStream) active.stopStream();
    else if (active?.started && (nativeCanStop || !StreamRecorder)) ReminderVoice?.cancelTodoRingtoneRecording?.(active.id);
  }, [nativeCanStop]);
  useEffect(() => onRecordedRingtone(() => setRecorded(!!getRecordedRingtone())), []);
  useEffect(() => {
    if (!open) return;
    const subscription = AppState.addEventListener("change", (state) => {
      // Android can temporarily background the app while showing the microphone prompt.
      if (state === "background" && attempt.current?.started) { cancel(); setPhase("idle"); }
    });
    return () => { subscription.remove(); cancel(); };
  }, [open, cancel]);

  const record = async () => {
    if (attempt.current) return;
    if (!ReminderVoice?.recordTodoRingtone && !canStop) {
      toast("Voice recording for ringtones needs the updated Android app.", "error");
      return;
    }
    if (callBusy()) { toast("Finish the call before recording a ringtone.", "error"); return; }
    const active: RecordingAttempt = { id: randomUUID(), started: false };
    attempt.current = active;
    setPhase("permission");
    let uri: string | null = null;
    let stream: AudioStream | undefined;
    try {
      const currentPermission = await getRecordingPermissionsAsync();
      if (attempt.current !== active) return;
      const permission = currentPermission.granted ? currentPermission : await requestRecordingPermissionsAsync();
      if (attempt.current !== active) return;
      if (!permission.granted) { toast("Allow microphone access to record a ringtone.", "error"); return; }
      stopReminderPlayback();
      active.started = true;
      if (!nativeCanStop && StreamRecorder) {
        stream = new StreamRecorder({ sampleRate: 24_000, channels: 1, encoding: "int16" });
        await stream.start();
        if (attempt.current !== active) return;
        uri = new File(Paths.cache, `todo-recorded-tone-${active.id}.wav`).uri;
        await stream.startFileRecordingAsync({ uri, format: "wav" });
        if (attempt.current !== active) return;
        setPhase("recording");
        await new Promise<void>((resolve) => { active.stopStream = resolve; });
        if (attempt.current !== active) return;
        await stream.stopFileRecordingAsync();
      } else {
        setPhase("recording");
        uri = nativeCanStop ? await ReminderVoice!.recordFullTodoRingtone!(active.id) : await ReminderVoice!.recordTodoRingtone!(active.id);
      }
      if (!uri || attempt.current !== active) return;
      saveRecordedRingtone(uri);
      toast("Recording ready to preview and select.");
    } catch {
      if (attempt.current === active) toast("Couldn’t save the recording. Try again.", "error");
    } finally {
      if (stream) {
        try { stream.stop(); } catch { /* The stream may not have started. */ }
        try { stream.release(); } catch { /* The native object may already be released. */ }
      }
      if (uri) {
        try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* The cache can clear it later. */ }
      }
      if (attempt.current === active) { attempt.current = null; setPhase("idle"); }
    }
  };

  const toggleRecording = () => {
    if (phase === "idle") { void record(); return; }
    if (!attempt.current) return;
    if (attempt.current.stopStream) {
      setPhase("saving");
      attempt.current.stopStream();
    } else if (canStop) {
      if (ReminderVoice?.finishTodoRingtoneRecording?.(attempt.current.id)) setPhase("saving");
    } else {
      cancel();
      setPhase("idle");
    }
  };

  const recordingTitle = phase === "permission" ? "Opening microphone…" : phase === "saving" ? "Saving recording…"
    : phase === "recording" ? (canStop ? "Stop and save recording" : "Cancel recording")
      : `${recorded ? "Replace recording" : "Record your voice"}${canStop ? "" : " (3 seconds)"}`;
  const options = (Object.keys(TODO_RINGTONES) as TodoRingtone[]).filter((id) => id !== "recorded");
  const renderOption = (id: TodoRingtone | null) => {
    const label = id ? TODO_RINGTONES[id].label : "Use To-Do default";
    const selected = value === id;
    const preview = id ?? defaultRingtone;
    return (
      <View key={id ?? "default"} style={{ flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: selected ? c.accentSoft : c.card }}>
        <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: recording }} disabled={recording} onPress={() => onChange(id)}
          style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 }}>
          <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? c.accentStrong : c.muted} />
          <T weight="600">{label}</T>
        </Pressable>
        {preview && <Pressable accessibilityRole="button" disabled={recording} accessibilityLabel={`Preview ${id ? label : "default ringtone"}`} onPress={() => {
          if (!previewTodoRingtone(preview)) toast("Couldn’t play the ringtone preview.", "error");
        }} style={{ minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="play-outline" size={20} color={c.accentStrong} />
        </Pressable>}
      </View>
    );
  };
  return (
    <Sheet open={open} onClose={() => { cancel(); setPhase("idle"); onClose(); }} title={defaultRingtone ? "Task ringtone" : "To-Do ringtone"}
      headerContent={Platform.OS === "android" ? (
        <Button variant={recording || recorded ? "outline" : "primary"} icon={recording ? "stop-circle-outline" : "mic-outline"}
          title={recordingTitle} disabled={phase === "permission" || phase === "saving"} onPress={toggleRecording} />
      ) : undefined}>
      {recorded && renderOption("recorded")}
      {defaultRingtone && renderOption(null)}
      {TODO_RINGTONE_CATEGORIES.map((category) => (
        <View key={category} style={{ gap: 8 }}>
          <View accessibilityRole="header"><T muted weight="700" size={13}>{category}</T></View>
          {options.filter((id) => {
            const tone = TODO_RINGTONES[id];
            return ("category" in tone ? tone.category : "Classic") === category;
          }).map(renderOption)}
        </View>
      ))}
    </Sheet>
  );
}
