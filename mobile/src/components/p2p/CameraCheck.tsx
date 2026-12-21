import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, View } from "react-native";
import { WebView as NativeWebView } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";
import { Button, Card, T } from "@/components/ui";
import { DEFAULT_SERVER } from "@/lib/startup";
import { useStore } from "@/lib/store";
import { useP2P } from "@/lib/p2p";
import { useTheme } from "@/lib/theme";
import { cameraSourceMatches, cameraURL, problem, readCameraMessage, cameraCard, type CameraStatus } from "@/shared/faceCamera";

const WebView = NativeWebView as unknown as React.ComponentType<{
  source: { uri: string }; style: object; allowsInlineMediaPlayback: boolean;
  mediaPlaybackRequiresUserAction: boolean; setSupportMultipleWindows: boolean;
  onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
  onMessage: (event: { nativeEvent: { url: string; data: string } }) => void;
  onError: () => void; onHttpError: () => void;
}>;

export function CameraCheck({ status }: { status: CameraStatus }) {
  const { server } = useStore();
  const { run, reload } = useP2P();
  const { c } = useTheme();
  const [attempt, setAttempt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const active = useRef("");
  const card = cameraCard(status);
  const passed = status === "passed";
  const endpoint = server || (Platform.OS === "web" ? window.location.origin : "");
  const url = cameraURL(endpoint, attempt, DEFAULT_SERVER);
  const close = useCallback(() => { active.current = ""; setAttempt(""); }, []);

  const submit = useCallback(async (payload: Record<string, string>) => {
    setBusy(true);
    setError("");
    try {
      const id = await run("p2p.face.camera", payload);
      if (payload.step === "begin") {
        if (typeof id !== "string" || !cameraURL(endpoint, id, DEFAULT_SERVER)) setError(problem.failed);
        else { active.current = id; setAttempt(id); }
      }
    } catch {
      await reload();
    } finally { setBusy(false); }
  }, [run, endpoint, reload]);

  const receive = useCallback((raw: unknown) => {
    if (!attempt || active.current !== attempt) return;
    const msg = readCameraMessage(raw, attempt);
    if (!msg) return;
    close();
    if (msg.error) setError(msg.error);
    if (msg.result) void submit({ step: "finish", attempt, result: msg.result });
  }, [attempt, close, submit]);

  const loadFailed = () => {
    if (active.current !== attempt) return;
    close();
    setError(problem.failed);
  };

  useEffect(() => {
    if (!url) return;
    const timeout = setTimeout(() => { close(); setError(problem.failed); }, 80000);
    return () => clearTimeout(timeout);
  }, [url, close]);
  useEffect(() => {
    if (Platform.OS !== "web" || !url) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin === new URL(url).origin && e.source === frame.current?.contentWindow) receive(e.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [url, receive]);

  return (
    <Card>
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: c.accentSoft, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={passed ? "checkmark-circle-outline" : "scan-outline"} color={c.accentStrong} size={26} />
          </View>
          <View accessibilityLiveRegion="polite" style={{ flex: 1, gap: 2 }}>
            <T muted size={12}>{card.label}</T>
            <T size={18} weight="600">{card.title}</T>
          </View>
        </View>
        <T muted size={14}>{card.detail}</T>
        {!!error && <T size={14} weight="600">{error}</T>}
        <Button title={busy ? "Please wait…" : card.action}
          disabled={busy || !!attempt} onPress={() => void submit({ step: card.step })} />
      </View>
      {!!url && !passed && (
        <Modal transparent animationType="fade" onRequestClose={close}>
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.62)", alignItems: "center", justifyContent: "center", padding: 14 }}>
            <View style={{ width: "100%", maxWidth: 440, height: "88%", maxHeight: 640, borderRadius: 24, overflow: "hidden", backgroundColor: c.card }}>
              <View style={{ padding: 16 }}><T size={18} weight="600">Live face check</T></View>
              {Platform.OS === "web" ? <iframe ref={frame} src={url} title="Local camera" allow="camera; microphone 'none'"
                referrerPolicy="origin" style={{ flex: 1, border: 0 }} /> : <WebView source={{ uri: url }} style={{ flex: 1, backgroundColor: c.card }}
                allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false} setSupportMultipleWindows={false}
                onShouldStartLoadWithRequest={r => r.url.split("#")[0] === url.split("#")[0]}
                onMessage={({ nativeEvent }) => {
                  if (cameraSourceMatches(nativeEvent.url, url)) receive(nativeEvent.data);
                }}
                onError={loadFailed} onHttpError={loadFailed} />}
              <View style={{ padding: 12 }}><Button title="Cancel" variant="outline" onPress={close} /></View>
            </View>
          </View>
        </Modal>
      )}
    </Card>
  );
}
