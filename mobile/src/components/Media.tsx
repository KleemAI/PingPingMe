import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Image, Platform, Pressable, View, type DimensionValue, type ImageSourcePropType } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder, useAudioRecorderState,
} from "expo-audio";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import type { Attachment } from "@/lib/types";
import { T, Sheet } from "./ui";
import { notice } from "./Confirm";
import { usePdf } from "./PdfOpen";
import { isPdf } from "@/shared/pdf";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system";
import { looks, useDecryptedUri } from "@/lib/e2e";
import { useReduceMotion } from "./Skeleton";

const MAX_MS = 5 * 60_000;
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** Authenticated URL + headers for a file (the API checks who may see it). */
export function useFileSource(a: Attachment) {
  const { server, token } = useStore();
  return { uri: `${server.replace(/\/$/, "")}/api/v1/files/${a.id}`, headers: { Authorization: `Bearer ${token ?? ""}` } };
}

function VoicePlayer({ a, src: given, onLongPress, onPressInstead }: { a: Attachment; src?: { uri: string } } & MediaPress) {
  const own = useFileSource(a);
  return <VoiceClip src={given ?? own} onLongPress={onLongPress} onPressInstead={onPressInstead}/>;
}

function VoiceClip({ src, onLongPress, onPressInstead }: { src: { uri:string; headers?: Record<string,string> } } & MediaPress) {
  const { c } = useTheme();
  const [speed,setSpeed] = useState(1);
  const player = useAudioPlayer(src);
  const st = useAudioPlayerStatus(player);
  const toggle = () => {
    if (st.playing) return player.pause();
    if (st.duration && st.currentTime >= st.duration - 0.2) player.seekTo(0);
    player.play();
  };
  const duration = Number.isFinite(st.duration) ? st.duration : 0;
  const progress = duration > 0 ? Math.min(100, 100 * st.currentTime / duration) : 0;
  const seekWidth = useRef(0);
  function seek(position: number) {
    if (onPressInstead) return onPressInstead();
    if (duration > 0) void player.seekTo(Math.max(0, Math.min(position, duration)));
  }
  return (
    <View style={{flexDirection:"row",alignItems:"center",gap:8,minWidth:190,maxWidth:"100%",paddingVertical:4}}>
      <Pressable accessibilityRole="button" onPress={onPressInstead ?? toggle} onLongPress={onLongPress} delayLongPress={350}
        accessibilityLabel={st.playing ? "Pause voice message" : "Play voice message"}
        style={{width:44,height:44,borderRadius:22,alignItems:"center",justifyContent:"center",backgroundColor:c.primary}}>
        <Ionicons name={st.playing?"pause":"play"} size={20} color={c.onPrimary}/>
      </Pressable>
      <Pressable style={{flex:1,minHeight:44}} onLayout={e=>{seekWidth.current=e.nativeEvent.layout.width}}
        accessibilityRole="adjustable" accessibilityLabel="Seek voice message"
        accessibilityValue={{text:clock(st.currentTime)+" of "+clock(duration)}}
        accessibilityActions={[{name:"increment"},{name:"decrement"}]}
        onAccessibilityAction={e=>seek(st.currentTime+(e.nativeEvent.actionName==="increment"?5:-5))}
        onLongPress={onLongPress} delayLongPress={350}
        onPress={e=>seek(duration*e.nativeEvent.locationX/Math.max(1,seekWidth.current))}>
        <View pointerEvents="none" style={{height:28,justifyContent:"center"}}>
          <View style={{height:4,borderRadius:2,backgroundColor:c.borderStrong}}>
            <View style={{width:(progress+"%") as DimensionValue,height:4,borderRadius:2,backgroundColor:c.accentStrong}}>
              <View style={{position:"absolute",right:-5,top:-3,width:10,height:10,borderRadius:5,backgroundColor:c.accentStrong}}/>
            </View>
          </View>
        </View>
        <View pointerEvents="none" style={{flexDirection:"row",justifyContent:"space-between"}}>
          <T size={12} muted>{clock(st.currentTime)}</T>
          <T size={12} muted>{clock(duration)}</T>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={"Playback speed "+speed+"x"} onPress={onPressInstead ?? (() => {
        const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
        player.setPlaybackRate(next);
        setSpeed(next);
      })} style={{minWidth:44,minHeight:44,justifyContent:"center",alignItems:"center"}}>
        <View style={{borderRadius:18,backgroundColor:c.accentSoft,paddingHorizontal:9,paddingVertical:5}}>
          <T color={c.accentStrong} weight="700" size={13}>{speed}×</T>
        </View>
      </Pressable>
    </View>
  );
}

/** Photo box size: 220 wide, as tall as the photo's shape allows (120–300) when its size is known. */
const PHOTO_W = 220;
const photoH = (a: Attachment) => (a.w && a.h ? Math.min(300, Math.max(120, Math.round((PHOTO_W * a.h) / a.w))) : 165);

/** Two clipped half-rings show byte progress without adding a native dependency. */
function DownloadBadge({ progress = 0, photo = false }: { progress?: number; photo?: boolean }) {
  const { c } = useTheme();
  const color = photo ? "#fff" : c.accentStrong;
  const size = photo ? 34 : 22;
  const ring = size - 4;
  const half = ring / 2;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Downloading"
      accessibilityValue={progress > 0 ? { min: 0, max: 100, now: progress } : undefined}
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center",
        backgroundColor: photo ? "rgba(12,20,32,0.72)" : "transparent" }}>
      {progress <= 0 ? <ActivityIndicator size="small" color={color} /> : (
        <View style={{ width: ring, height: ring, alignItems: "center", justifyContent: "center" }}>
          <View style={{ position: "absolute", width: ring, height: ring, borderRadius: half, borderWidth: 2, borderColor: color, opacity: 0.25 }} />
          {[0, 1].map(side => (
            <View key={side} style={{ position: "absolute", left: side ? 0 : half, width: half, height: ring, overflow: "hidden" }}>
              <View style={{ left: side ? 0 : -half, width: ring, height: ring,
                transform: [{ rotate: Math.max(0, Math.min(180, progress * 3.6 - side * 180)) + "deg" }] }}>
                <View style={{ left: side ? half : 0, width: half, height: ring, overflow: "hidden" }}>
                  <View style={{ left: side ? -half : 0, width: ring, height: ring, borderRadius: half, borderWidth: 2, borderColor: color }} />
                </View>
              </View>
            </View>
          ))}
          <Ionicons name="arrow-down" size={photo ? 16 : 11} color={color} />
        </View>
      )}
    </View>
  );
}

function FileRow({ a, progress, onPress, onLongPress }: {
  a: Attachment; progress?: number; onPress?: () => void; onLongPress?: () => void;
}) {
  const { c } = useTheme();
  const icon = a.mime.startsWith("video/") ? (a.e2e ? "videocam" : "download-outline") : a.mime === "application/pdf" ? "document-text" : "attach";
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={350}
      accessibilityLabel={progress === undefined ? a.name : `Downloading ${a.name}${progress ? ", " + progress + "%" : ""}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(0,0,0,0.06)", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, marginTop: 4 }}>
      <View style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center" }}>
        {progress === undefined ? <Ionicons name={icon} size={18} color={c.muted} /> : <DownloadBadge progress={progress} />}
      </View>
      <T size={12.5} numberOfLines={1} style={{ flexShrink: 1 }}>{a.name}</T>
      <T size={11.5} muted>{(a.size / 1024 / 1024).toFixed(1)} MB</T>
    </Pressable>
  );
}

function PhotoBox({ a, source, downloading, progress }: { a: Attachment; source?: ImageSourcePropType; downloading?: boolean; progress?: number }) {
  const reduce = useReduceMotion();
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const { preview } = looks(a); // only a data:image/jpeg stand-in, whoever sent it
  const [fade] = useState(() => new Animated.Value(preview ? 0 : 1));
  const shown = () => {
    setStatus("ready");
    if (reduce) fade.setValue(1);
    else Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  };
  return (
    <View style={{ width: PHOTO_W, height: photoH(a), borderRadius: 8, overflow: "hidden", backgroundColor: "rgba(0,0,0,0.08)" }}>
      {preview ? <Image source={{ uri: preview }} blurRadius={2} resizeMode="cover" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} /> : null}
      {source ? <Animated.Image source={source} onLoadStart={() => setStatus("loading")} onLoad={shown} onError={() => setStatus("failed")} resizeMode="cover" style={{ width: "100%", height: "100%", opacity: fade }} /> : null}
      {downloading || status !== "ready" ? (
        <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
          {status === "failed" && !downloading ? <T size={12}>Preview unavailable</T> : <DownloadBadge photo progress={progress} />}
        </View>
      ) : null}
    </View>
  );
}

/** A file in a chat: pictures inline, voice notes with a player, anything else (video, PDF…) opens with the phone's apps. */
/** In a chat with message tools: a long press selects the message, and while selecting a tap toggles it (instead of opening the file). */
export type MediaPress = { onLongPress?: () => void; onPressInstead?: () => void };

export function MediaAttachment({ a, onLongPress, onPressInstead }: { a: Attachment } & MediaPress) {
  const showPdf = usePdf();
  if (isPdf(a)) return <FileRow a={a} onPress={onPressInstead ?? (() => showPdf({ file: a }))} onLongPress={onLongPress} />;
  return a.e2e ? <EncryptedAttachment key={a.id} a={a} onLongPress={onLongPress} onPressInstead={onPressInstead} /> : <PlainAttachment key={a.id} a={a} onLongPress={onLongPress} onPressInstead={onPressInstead} />;
}

/** A file of an end-to-end encrypted chat: downloaded and decrypted on the phone, then shown like any other. */
function EncryptedAttachment({ a, onLongPress, onPressInstead }: { a: Attachment } & MediaPress) {
  const { c } = useTheme();
  const { toast } = useStore();
  const [progress, setProgress] = useState(0);
  const uri = useDecryptedUri(a, setProgress);
  const share = async () => {
    if (!uri) return;
    if (Platform.OS === "web") { globalThis.open?.(uri, "_blank"); return; }
    try { if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: a.mime }); } catch { toast("Couldn't open this file", "error"); }
  };
  if (uri === undefined && a.mime.startsWith("image/")) {
    // still decrypting: the photo's shape with its blurred preview
    return (
      <Pressable onPress={onPressInstead} onLongPress={onLongPress} delayLongPress={350} style={{ marginTop: 4 }} accessibilityLabel={`Opening photo ${a.name}`}>
        <PhotoBox a={a} progress={progress} />
      </Pressable>
    );
  }
  if (uri === undefined) {
    return <FileRow a={a} progress={progress} onPress={onPressInstead} onLongPress={onLongPress} />;
  }
  if (!uri) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(0,0,0,0.06)", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, marginTop: 4 }}>
        <Ionicons name="lock-closed" size={14} color={c.muted} />
        <T size={12.5} muted numberOfLines={1} style={{ flexShrink: 1 }}>{`Couldn't open ${a.name}`}</T>
      </View>
    );
  }
  if (a.mime.startsWith("image/")) {
    return (
      <Pressable onPress={onPressInstead ?? share} onLongPress={onLongPress} delayLongPress={350} style={{ marginTop: 4 }} accessibilityLabel={`Photo ${a.name}`}>
        <PhotoBox a={a} source={{ uri }} />
      </Pressable>
    );
  }
  if (a.mime.startsWith("audio/") && Platform.OS !== "web") return <VoicePlayer a={a} src={{ uri }} onLongPress={onLongPress} onPressInstead={onPressInstead} />;
  return <FileRow a={a} onPress={onPressInstead ?? share} onLongPress={onLongPress} />;
}

const photoDownloads = new Map<string, Promise<string>>();
// Reuse only within this login. Android may evict cache files at any time.
const photoCache = new Map<string, string>();

function NativePhoto({ a, onLongPress, onPressInstead }: { a: Attachment } & MediaPress) {
  const { uri, headers } = useFileSource(a);
  const { toast } = useStore();
  const [photo, setPhoto] = useState<{ key: string; retry: number; path: string | null }>();
  const [progress, setProgress] = useState(0);
  const [retry, setRetry] = useState(0);
  const authorization = headers.Authorization;
  const key = authorization + uri;
  const local = photo?.key === key && photo.retry === retry ? photo.path : undefined;
  useEffect(() => {
    let live = true;
    const setLocal = (path: string | null) => setPhoto({ key, retry, path });
    const cached = photoCache.get(key);
    if (cached && new File(cached).exists) {
      void Promise.resolve(cached).then(path => { if (live) setLocal(path); });
      return () => { live = false; };
    }
    let request = photoDownloads.get(key);
    if (!request) {
      const file = new File(Paths.cache, `chat-${Date.now()}-${Math.random().toString(36).slice(2)}-${a.name.replace(/[^\w.-]/g, "_").slice(-80)}`);
      request = File.createDownloadTask(uri, file, {
        headers: { Authorization: authorization },
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (live && totalBytes > 0) setProgress(Math.min(99, Math.floor(bytesWritten * 100 / totalBytes)));
        },
      }).downloadAsync()
        .then(result => {
          if (!result) throw new Error("Download cancelled");
          if (photoCache.size >= 150) photoCache.delete(photoCache.keys().next().value!);
          photoCache.set(key, result.uri);
          return result.uri;
        })
        .finally(() => photoDownloads.delete(key));
      photoDownloads.set(key, request);
    }
    request.then(path => { if (live) setLocal(path); }, () => { if (live) setLocal(null); });
    return () => { live = false; };
  }, [key, uri, authorization, a.name, retry]);
  const open = async () => {
    if (local === undefined) return;
    if (!local || !new File(local).exists) { setProgress(0); setRetry(n => n + 1); return; }
    try { await Sharing.shareAsync(local, { mimeType: a.mime }); }
    catch { toast("Couldn't open this photo", "error"); }
  };
  return (
    <Pressable onPress={onPressInstead ?? open} onLongPress={onLongPress} delayLongPress={350} style={{ marginTop: 4 }} accessibilityLabel={local === null ? "Retry download" : `Photo ${a.name}`}>
      {local === null ? <T size={13}>Download failed · Tap to retry</T> : <PhotoBox a={a} progress={progress} source={local ? { uri: local } : undefined} />}
    </Pressable>
  );
}

function PlainAttachment({ a, onLongPress, onPressInstead }: { a: Attachment } & MediaPress) {
  const { openFile } = useStore();
  const src = useFileSource(a);
  const [progress, setProgress] = useState<number | null>(null);
  const downloading = progress !== null && progress < 100;
  const download = async () => {
    if (progress !== null) return;
    setProgress(0);
    try {
      await openFile(a, setProgress);
    } finally {
      setProgress(null);
    }
  };
  if (a.mime.startsWith("image/")) {
    if (Platform.OS !== "web") return <NativePhoto a={a} onLongPress={onLongPress} onPressInstead={onPressInstead} />;
    return (
      <Pressable onPress={onPressInstead ?? download} onLongPress={onLongPress} delayLongPress={350} style={{ marginTop: 4 }} accessibilityLabel={`Photo ${a.name}`}>
        <PhotoBox a={a} source={src} downloading={downloading} progress={progress ?? 0} />
      </Pressable>
    );
  }
  if (a.mime.startsWith("audio/") && Platform.OS !== "web") return <VoicePlayer a={a} onLongPress={onLongPress} onPressInstead={onPressInstead} />;
  return <FileRow a={a} progress={downloading ? progress : undefined} onPress={onPressInstead ?? download} onLongPress={onLongPress} />;
}

export type PickedFile = { uri: string; name: string; mimeType?: string; file?: Blob };

/** Mic button: tap to record, tap again to review (m4a, up to 5 minutes). Hidden in the web preview. */
export function VoiceRecordButton({ onRecorded, disabled, hideIdle, shop }: { shop?: boolean; hideIdle?: boolean; onRecorded: (f: PickedFile) => Promise<boolean>; disabled?: boolean }) {
  const { c } = useTheme();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const st = useAudioRecorderState(recorder, 250);
  const [starting, setStarting] = useState(false);

  const [preview,setPreview] = useState<PickedFile | null>(null);
  const [sending,setSending] = useState(false);
  const stopping = useRef(false);
  const active = useRef(false);
  const mounted = useRef(false);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      if(active.current) void setAudioModeAsync({allowsRecording:false,playsInSilentMode:true}).catch(()=>{});
    };
  },[]);
  const stop = async (discard = false) => {
    if (stopping.current || !active.current) return;
    stopping.current = true;
    try {
      await recorder.stop();
      active.current=false;
      const uri=recorder.uri;
      if (uri && !discard && mounted.current) setPreview({uri,name:"voice-"+Date.now()+".m4a",mimeType:"audio/mp4"});
      else if (uri) new File(uri).delete();
    } catch {
      notice("Voice note","Could not finish this recording.","mic-off-outline");
    } finally {
      await setAudioModeAsync({allowsRecording:false,playsInSilentMode:true}).catch(()=>{});
      stopping.current=false;
    }
  };
  useEffect(() => {
    if (!st.isRecording) return;
    const timeout = setTimeout(() => void stop(), Math.max(0, MAX_MS - st.durationMillis));
    return () => clearTimeout(timeout);
  }, [st.isRecording]); // eslint-disable-line react-hooks/exhaustive-deps -- schedule once per recording

  if (Platform.OS === "web") return null;
  const start = async () => {
    setStarting(true);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) { notice("Microphone", "Allow microphone access in your phone settings to send voice notes.", "mic-off-outline"); return; }
      if (!mounted.current) return;
      active.current=true;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (mounted.current) recorder.record();
    } catch {
      active.current=false;
      await setAudioModeAsync({allowsRecording:false,playsInSilentMode:true}).catch(()=>{});
      notice("Voice note", "Couldn't start recording on this phone.", "mic-off-outline");
    } finally {
      setStarting(false);
    }
  };
  if (preview) {
    const discard = () => {
      if (sending) return;
      setPreview(null);
      try { new File(preview.uri).delete(); } catch { /* already evicted from cache */ }
    };
    return <Sheet open title="Review voice note" onClose={discard}>
      <View style={{backgroundColor:c.card2,borderRadius:22,padding:14}}><VoiceClip src={{uri:preview.uri}}/></View>
      <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10}}>
        <Pressable accessibilityRole="button" disabled={sending} onPress={discard} style={{minHeight:48,flexDirection:"row",gap:6,alignItems:"center",backgroundColor:c.card2,borderRadius:24,paddingHorizontal:12}}>
          <Ionicons name="trash-outline" size={19} color={c.danger}/><T color={c.danger}>Discard</T>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={disabled || sending} onPress={async()=>{
          setSending(true);
          try { if(await onRecorded(preview)) setPreview(null); }
          finally {setSending(false);}
        }} style={{minHeight:48,borderRadius:24,flexDirection:"row",alignItems:"center",justifyContent:"center",paddingHorizontal:16,gap:8,backgroundColor:c.primary}}>
          <Ionicons name="send" size={17} color={c.onPrimary}/><T weight="600" color={c.onPrimary}>{sending?"Sending…":"Send voice note"}</T>
        </Pressable>
      </View>
    </Sheet>;
  }
  if (st.isRecording) {
    return (
      <View style={{flexDirection:"row",alignItems:"center"}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Discard recording" onPress={()=>void stop(true)} style={{padding:10}}><Ionicons name="trash-outline" size={20} color={c.danger}/></Pressable>
      <Pressable accessibilityRole="button" onPress={()=>void stop()} hitSlop={4} accessibilityLabel="Stop and review voice note" style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 9 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.danger }} />
        <T size={13} color={c.danger} weight="600">{clock(st.durationMillis / 1000)}</T>
        <Ionicons name="stop-circle" size={22} color={c.danger} />
      </Pressable>
      </View>
    );
  }
  if (hideIdle) return null;
  return (
    <Pressable accessibilityRole="button" onPress={start} disabled={disabled || starting} hitSlop={6} style={{ width: 46, height: 46, alignItems: "center", justifyContent: "center", borderRadius: 23, backgroundColor: shop ? "#1671dc" : c.primary, opacity: disabled ? 0.4 : 1 }} accessibilityLabel="Record a voice note">
      <Ionicons name="mic-outline" size={22} color={shop ? "#fff" : c.onPrimary} />
    </Pressable>
  );
}
