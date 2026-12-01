import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { WebView as RNWebView } from "react-native-webview";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { makeSaver, officeCall, type OfficeDoc, type SaveState } from "@/lib/office";
import { Empty, T } from "@/components/ui";

// react-native-webview's iOS & Android prop types intersect to `never` with this React Native version — use what we need
type WebViewMessageEvent = { nativeEvent: { data: string } };
type WebViewHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as React.ComponentType<{
  ref?: React.Ref<WebViewHandle>; source: { uri: string }; onMessage?: (e: WebViewMessageEvent) => void; style?: object;
  onError?: () => void; onHttpError?: () => void; setSupportMultipleWindows?: boolean; javaScriptEnabled?: boolean; domStorageEnabled?: boolean;
  onShouldStartLoadWithRequest?: (r: { url: string }) => boolean;
}>;
type PageMsg = { type: "ready" } | { type: "change"; snapshot: unknown } | { type: "error"; message: string };

const STATUS: Record<SaveState, string> = { saved: "Saved", saving: "Saving…", error: "Not saved" };

/**
 * A spreadsheet from Office, in the spreadsheet editor (Univer — the open-source engine GenOffice uses too). The editor is
 * a page the backend serves (/office/sheet.html); this screen hands it the workbook and saves every change it sends back.
 * The page never gets the sign-in token: it only talks to this screen.
 */
export default function OfficeSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, dark } = useTheme();
  const { api, server, toast } = useStore();
  const [doc, setDoc] = useState<OfficeDoc | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [pageError, setPageError] = useState(false);
  const web = useRef<WebViewHandle>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const saver = useMemo(() => makeSaver(api, id, setSave, 300), [api, id]);
  const base = server.replace(/\/$/, "");
  const page = `${base}/office/sheet.html`;

  useEffect(() => {
    officeCall<OfficeDoc>(api, `/${id}`).then(setDoc).catch((e) => setFailed(e instanceof Error ? e.message : "Couldn't open it"));
  }, [api, id]);

  // the page sends each change 0.3 s after it's made (a cell is done when you leave it); leaving the screen saves at once
  useEffect(() => () => { void saver.flush(); }, [saver]);

  const loadMsg = () => {
    let snapshot: unknown = null;
    try { snapshot = doc?.content ? JSON.parse(doc.content) : null; } catch { /* a broken copy opens empty */ }
    return { snapshot: snapshot ?? { name: doc?.title ?? "Sheet" }, editable: true, dark };
  };

  const onPage = (raw: string) => {
    let m: PageMsg;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.type === "ready") {
      if (Platform.OS === "web") frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "load", ...loadMsg() }), "*");
      else web.current?.injectJavaScript(`window.officeLoad(${JSON.stringify(loadMsg())}); true;`);
    } else if (m.type === "change") saver.change(JSON.stringify(m.snapshot));
    else if (m.type === "error") { setPageError(true); toast(`The spreadsheet editor hit a problem: ${m.message}`, "error"); }
  };

  // web (the /m preview): the editor runs in an iframe and talks with postMessage
  useEffect(() => {
    if (Platform.OS !== "web" || !doc) return;
    const on = (ev: MessageEvent) => { if (ev.source === frame.current?.contentWindow && typeof ev.data === "string") onPage(ev.data); };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8 }}>
      {save === "saving" ? <ActivityIndicator size="small" color={c.muted} /> : <Ionicons name={save === "saved" ? "cloud-done-outline" : "cloud-offline-outline"} size={18} color={save === "error" ? "#e11d48" : c.muted} />}
      <T muted size={12.5}>{STATUS[save]}</T>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.card }}>
      <Stack.Screen options={{ title: doc?.title ?? "Spreadsheet", headerRight: () => status }} />
      {failed ? <Empty icon="alert-circle-outline" title="Couldn't open it" text={failed} /> : !doc ? (
        <ActivityIndicator color={c.accent} style={{ marginTop: 60 }} />
      ) : pageError ? (
        <Empty icon="cloud-offline-outline" title="The editor didn't load" text={`Check that the phone can reach ${base || "the server"} and try again.`} />
      ) : Platform.OS === "web" ? (
        createElement("iframe", { ref: frame, src: page, title: "Spreadsheet", style: { flex: 1, border: 0, width: "100%", height: "100%" } })
      ) : (
        <WebView
          ref={web}
          source={{ uri: page }}
          onMessage={(e) => onPage(e.nativeEvent.data)}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          onError={() => setPageError(true)}
          onHttpError={() => setPageError(true)}
          // the editor itself never navigates; anything else (a link in a cell) stays out
          onShouldStartLoadWithRequest={(r) => r.url.startsWith(page) || r.url.startsWith("about:")}
          style={{ flex: 1, backgroundColor: c.card }}
        />
      )}
    </View>
  );
}
