import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { WebView } from "react-native-webview";
import { T } from "@/components/ui";
import { useTheme } from "@/lib/theme";
import { fromB64 } from "@/lib/e2eCore";
import { previewTodoRingtone, stopTodoRingtonePreview } from "@/lib/reminderVoice";
import { CUSTOM_RINGTONE_SECONDS, CUSTOM_SAMPLE_RATE, getCustomRingtone, type RingtoneDraft, type TodoRingtone } from "@/lib/todoRingtone";

const MAX_MB = 10;
const invalid = "Couldn’t read this audio. Try another MP3 or WAV file.";

// A local, network-disabled WebView gives Expo Go and installed apps the same
// decoder. Feed only base64 audio, never the file name or a user-provided URL.
const decoder = { html: `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
<script>
const parts = [];
async function receive(chunk, last) {
  parts.push(chunk);
  if (!last) return;
  const send = data => window.ReactNativeWebView.postMessage(data);
  try {
    const rate = ${CUSTOM_SAMPLE_RATE};
    const context = new OfflineAudioContext(1, 1, rate);
    const raw = atob(parts.join(''));
    parts.length = 0;
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
    const sound = await context.decodeAudioData(bytes.buffer);
    const frames = Math.min(sound.length, rate * ${CUSTOM_RINGTONE_SECONDS});
    if (frames < rate / 4) return send('short');
    const left = sound.getChannelData(0);
    const right = sound.numberOfChannels > 1 ? sound.getChannelData(1) : left;
    const pcm = new Uint8Array(frames * 2);
    const view = new DataView(pcm.buffer);
    let peak = 0;
    for (let i = 0; i < frames; i++) {
      const fade = Math.min(1, i / (rate * 0.004), (frames - i - 1) / (rate * 0.12));
      const sample = Math.max(-1, Math.min(1, (left[i] + right[i]) * 0.5)) * fade;
      peak = Math.max(peak, Math.abs(sample));
      view.setInt16(2 * i, Math.round(sample * 32767), true);
    }
    if (peak < 0.001) return send('silent');
    let result = '';
    for (let i = 0; i < pcm.length; i += 8192) result += String.fromCharCode(...pcm.subarray(i, i + 8192));
    send(btoa(result));
  } catch { send('error'); }
}
</script>` };

type PickedAudio = { name: string; data: string };

function DecodeAudio({ audio, onDone }: { audio: PickedAudio; onDone: (data: string) => void }) {
  const web = useRef<WebView<unknown>>(null);
  const sent = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => onDone("error"), 25_000);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <View pointerEvents="none" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}>
      <WebView ref={web} source={decoder} originWhitelist={["*"]} allowFileAccess={false} allowUniversalAccessFromFileURLs={false}
        onLoad={() => {
          if (sent.current) return;
          sent.current = true;
          const chunk = 128 * 1024;
          for (let i = 0; i < audio.data.length; i += chunk) {
            const part = audio.data.slice(i, i + chunk);
            web.current?.injectJavaScript(`receive(${JSON.stringify(part)},${i + chunk >= audio.data.length});true;`);
          }
        }}
        onMessage={event => onDone(event.nativeEvent.data)}
        onError={() => onDone("error")} onRenderProcessGone={() => onDone("error")}
        onContentProcessDidTerminate={() => onDone("error")} />
    </View>
  );
}

export type RingtoneSelection = {
  value: TodoRingtone;
  onChange: (value: TodoRingtone | RingtoneDraft) => void;
};

export function CustomRingtoneRow({ selection }: { selection?: RingtoneSelection }) {
  const { c } = useTheme();
  const [saved] = useState(() => selection && getCustomRingtone());
  const [draft, setDraft] = useState<RingtoneDraft>();
  const [picking, setPicking] = useState(false);
  const [audio, setAudio] = useState<PickedAudio>();
  const [error, setError] = useState("");
  const busy = picking || !!audio;
  const current = draft ?? saved;
  const selected = !!current && current.id === selection?.value;
  const choose = async () => {
    if (busy) return;
    stopTodoRingtonePreview();
    setError("");
    setPicking(true);
    try {
      const result = await getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true, multiple: false });
      if (result.canceled) return;
      const asset = result.assets[0];
      const file = new File(asset.uri);
      try {
        if (file.size > MAX_MB * 1024 * 1024) {
          setError(`Choose an audio file up to ${MAX_MB} MB.`);
          return;
        }
        if (!file.size) throw new Error("Empty file");
        setAudio({ name: asset.name, data: await file.base64() });
      } finally {
        // Only the document picker's temporary copy belongs to us.
        if (file.uri.startsWith(Paths.cache.uri + "DocumentPicker/")) {
          try { file.delete(); } catch { /* The OS can evict this cache entry. */ }
        }
      }
    } catch { setError(invalid); }
    finally { setPicking(false); }
  };
  const finish = (data: string) => {
    if (!audio) return;
    setAudio(undefined);
    if (data === "short") return setError("Choose at least a quarter second of audio.");
    if (data === "silent") return setError("The beginning is silent. Choose a clip with sound at the start.");
    if (data === "error" || data.length > CUSTOM_SAMPLE_RATE * CUSTOM_RINGTONE_SECONDS * 8 / 3) return setError(invalid);
    setDraft({ id: `custom-${randomUUID()}`, name: audio.name, samples: fromB64(data) });
  };
  const preview = async () => {
    if (!current) return;
    setError("");
    if (!await previewTodoRingtone(draft ?? current.id)) setError("Couldn’t play this ringtone.");
  };
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.accentSoft : c.card }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Choose custom ringtone" disabled={busy} onPress={choose}
        style={{ minHeight: 60, flexDirection: "row", alignItems: "center", padding: 12, gap: 10 }}>
        <Ionicons name="folder-open-outline" size={20} color={c.accentStrong} />
        <View style={{ flex: 1, gap: 3 }}>
          <T weight="600">Custom ringtone</T>
          <T muted size={12}>{busy ? "Opening audio…" : `Choose audio · First ${CUSTOM_RINGTONE_SECONDS}s · Up to ${MAX_MB} MB`}</T>
        </View>
        {busy ? <ActivityIndicator color={c.accentStrong} /> : <Ionicons name="chevron-forward" size={18} color={c.muted} />}
      </Pressable>
      {current && (
        <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 12, borderTopColor: c.border, borderTopWidth: 1 }}>
          <Pressable accessibilityRole={selection ? "radio" : "button"} accessibilityState={{ checked: selected, disabled: busy }}
            accessibilityLabel={`${selection ? "Use" : "Preview"} ${current.name}`} disabled={busy}
            onPress={selection ? () => selection.onChange(draft ?? current.id) : preview}
            style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 }}>
            {selection && <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? c.accentStrong : c.muted} />}
            <View style={{ flex: 1 }}>
              <T weight="600" numberOfLines={1}>{current.name}</T>
              {!!draft && !!selection && <T size={12} color={c.accentStrong}>Tap to use this ringtone</T>}
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Preview custom ringtone" disabled={busy} onPress={preview}
            style={{ minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="play-outline" size={20} color={c.accentStrong} />
          </Pressable>
        </View>
      )}
      {!!error && <T size={13} color={c.danger} style={{ paddingHorizontal: 12, paddingBottom: 10 }}>{error}</T>}
      {audio && <DecodeAudio audio={audio} onDone={finish} />}
    </View>
  );
}
