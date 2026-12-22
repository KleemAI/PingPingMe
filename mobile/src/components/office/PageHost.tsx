import { useCallback, useLayoutEffect, createElement, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { WebView as RNWebView } from "react-native-webview";
import { useTheme } from "@/lib/theme";
import { Empty } from "@/components/ui";

// react-native-webview's iOS & Android prop types intersect to `never` with this React Native version — use what we need
type WebViewMessageEvent = { nativeEvent: { data: string; url: string } };
type WebViewHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as React.ComponentType<{
  ref?: React.Ref<WebViewHandle>; source: { uri: string }; onMessage?: (e: WebViewMessageEvent) => void; style?: object;
  onError?: () => void; onHttpError?: () => void; setSupportMultipleWindows?: boolean; javaScriptEnabled?: boolean; domStorageEnabled?: boolean;
  onShouldStartLoadWithRequest?: (r: { url: string }) => boolean;
}>;

export type PageMsg = { type: string; [k: string]: unknown };

/**
 * Shows one of the editor pages the backend serves at /office-editor/… (spreadsheet, PDF viewer) and talks to it with
 * messages: the page says "ready", this hands it `load` (window.officeLoad), and every other message goes to onMessage.
 * Phone: a WebView · the /m web preview: an iframe.
 */
export function PageHost({ server, page, title, load, onMessage, sendRef }: {
  server: string; page: string; title: string;
  /** filled with a function that sends the page a message ({ office: …, … }) */
  sendRef?: React.MutableRefObject<((m: Record<string, unknown>) => void) | null>;
  /** what the page gets once it's ready */
  load: () => Record<string, unknown>;
  onMessage: (m: PageMsg) => void;
}) {
  const { c, dark } = useTheme();
  const base = server.replace(/\/$/, "");
  const url = `${base}/office-editor/${page}`;
  const origin = Platform.OS === "web" && typeof window !== "undefined" ? new URL(url, window.location.href).origin : "";
  const web = useRef<WebViewHandle>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [failed, setFailed] = useState(false);
  // the page stays hidden (a loader in the app's own colours instead) until it is ready and has its theme — no white flash
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShown(true), 10000); return () => clearTimeout(t); }, []); // never hide it for good
  const latest = useRef({ load, onMessage });
  useLayoutEffect(() => { latest.current = { load, onMessage }; });

  const handle = useCallback((raw: string) => {
    let m: PageMsg;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.type !== "string") return;
    if (m.type === "ready") {
      const msg = latest.current.load();
      if (Platform.OS === "web") frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "load", ...msg }), origin);
      else web.current?.injectJavaScript(`if (location.href === ${JSON.stringify(url)}) window.officeLoad(${JSON.stringify(msg)}); true;`);
      setTimeout(() => setShown(true), 120); // after the page has applied its theme
      return;
    }
    latest.current.onMessage(m);
  }, [origin, url]);

  useLayoutEffect(() => {
    if (!sendRef) return;
    sendRef.current = (m) => {
      if (Platform.OS === "web") frame.current?.contentWindow?.postMessage(JSON.stringify(m), origin);
      else web.current?.injectJavaScript(`window.dispatchEvent(new MessageEvent("message", { data: ${JSON.stringify(JSON.stringify(m))} })); true;`);
    };
    return () => { sendRef.current = null; };
  }, [sendRef, origin]);

  // the app's light / dark switch, while the page is open
  const firstTheme = useRef(true);
  useEffect(() => {
    if (firstTheme.current) { firstTheme.current = false; return; }
    if (Platform.OS === "web") frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "theme", dark }), origin);
    else web.current?.injectJavaScript(`window.officeTheme && window.officeTheme(${JSON.stringify({ dark })}); true;`);
  }, [dark, origin]);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const on = (ev: MessageEvent) => { if (ev.origin === origin && ev.source === frame.current?.contentWindow && typeof ev.data === "string") handle(ev.data); };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [handle, origin]);

  if (failed) return <Empty icon="cloud-offline-outline" title="It didn't load" text={`Check that the phone can reach ${base || "the server"} and try again.`} />;
  const loader = !shown && (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: c.bg }}>
      <ActivityIndicator color={c.accent} />
    </View>
  );
  if (Platform.OS === "web") {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        {createElement("iframe", { ref: frame, src: url, title, style: { flex: 1, border: 0, width: "100%", height: "100%", opacity: shown ? 1 : 0, transition: "opacity .15s" } })}
        {loader}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <WebView
        ref={web}
        source={{ uri: url }}
        onMessage={(e) => {
          // Android may send just the origin. The injection above still checks the full page URL.
          const source = e.nativeEvent.url;
          if (source && (source === url || source === base || source === base + "/")) handle(e.nativeEvent.data);
        }}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onError={() => setFailed(true)}
        onHttpError={() => setFailed(true)}
        // the page itself never navigates; links (in a cell, in a PDF) stay out
        onShouldStartLoadWithRequest={(r) => r.url === url || r.url === "about:blank"}
        style={{ flex: 1, backgroundColor: c.bg, opacity: shown ? 1 : 0 }}
      />
      {loader}
    </View>
  );
}
