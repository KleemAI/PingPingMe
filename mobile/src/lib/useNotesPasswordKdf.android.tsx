import { useCallback, useEffect, useRef } from "react";
import { View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { fromB64, toB64 } from "./e2eCore";
import type { NotesPasswordDeriver } from "./todoLock";

const ORIGIN = "https://notes-kdf.invalid";
const DOCUMENT_URL = ORIGIN + "/";
const TIMEOUT_MS = 1500;

// This document never loads web content or receives note data. Its secure origin enables
// Android WebView's PBKDF2 implementation, which Expo Go doesn't expose to Hermes directly.
const DOCUMENT = {
  baseUrl: DOCUMENT_URL,
  html: `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-notes-kdf'; base-uri 'none'; form-action 'none'">
</head><body><script nonce="notes-kdf">
(() => {
  const post = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) { post({ type: "unavailable" }); return; }
  const decode = (value) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  window.deriveNotesKey = async ({ id, password, salt, iterations }) => {
    const bytes = decode(password);
    let keyBytes;
    try {
      const key = await subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveBits"]);
      keyBytes = new Uint8Array(await subtle.deriveBits({
        name: "PBKDF2", hash: "SHA-256", salt: decode(salt), iterations,
      }, key, 256));
      post({ type: "result", id, key: btoa(String.fromCharCode(...keyBytes)) });
    } catch {
      post({ type: "result", id });
    } finally {
      bytes.fill(0);
      keyBytes?.fill(0);
    }
  };
  post({ type: "ready" });
})();
</script></body></html>`,
};

type Request = {
  id: number;
  command: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (key: Uint8Array | null) => void;
  reject: (error: Error) => void;
};

export function useNotesPasswordKdf(enabled: boolean) {
  const web = useRef<WebView<object>>(null);
  const state = useRef<"loading" | "ready" | "unavailable">("loading");
  const sequence = useRef(0);
  const pending = useRef<Request | null>(null);

  const takeRequest = useCallback(() => {
    const request = pending.current;
    pending.current = null;
    if (request) {
      clearTimeout(request.timer);
      request.command = "";
    }
    return request;
  }, []);

  useEffect(() => () => {
    state.current = "loading";
    takeRequest()?.reject(new Error("The password prompt closed"));
  }, [enabled, takeRequest]);

  const send = useCallback(() => {
    const request = pending.current;
    if (!web.current || state.current !== "ready" || !request?.command) return;
    web.current.injectJavaScript(request.command);
    request.command = "";
  }, []);

  const unavailable = useCallback(() => {
    state.current = "unavailable";
    takeRequest()?.resolve(null);
  }, [takeRequest]);

  const onMessage = useCallback(({ nativeEvent }: WebViewMessageEvent) => {
    // Android may report the source origin rather than the document URL.
    if (nativeEvent.url !== ORIGIN && nativeEvent.url !== DOCUMENT_URL) return;
    let message: { type?: string; id?: number; key?: string } | null;
    try { message = JSON.parse(nativeEvent.data); } catch { return; }
    if (!message) return;
    if (message.type === "ready") {
      state.current = "ready";
      send();
    } else if (message.type === "unavailable") {
      unavailable();
    } else if (message.type === "result" && pending.current?.id === message.id) {
      const key = typeof message.key === "string" && /^[A-Za-z0-9+/]{43}=$/.test(message.key) ? fromB64(message.key) : null;
      takeRequest()?.resolve(key);
    }
  }, [send, takeRequest, unavailable]);

  const deriveKey: NotesPasswordDeriver = useCallback((password, salt, iterations) => {
    if (!enabled || state.current === "unavailable") return Promise.resolve(null);
    if (pending.current) return Promise.reject(new Error("Notes password verification is already running"));
    return new Promise((resolve, reject) => {
      const id = ++sequence.current;
      const payload = JSON.stringify({ id, password: toB64(password), salt: toB64(salt), iterations });
      pending.current = {
        id, resolve, reject,
        command: `if (location.origin === "${ORIGIN}" && window.deriveNotesKey) window.deriveNotesKey(${payload}); true;`,
        timer: setTimeout(unavailable, TIMEOUT_MS),
      };
      send();
    });
  }, [enabled, send, unavailable]);

  const worker = enabled ? (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}>
      <WebView<object> ref={web} source={DOCUMENT} originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) => request.url === DOCUMENT_URL}
        onMessage={onMessage} onError={unavailable} onRenderProcessGone={unavailable}
        allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
        domStorageEnabled={false} cacheEnabled={false} thirdPartyCookiesEnabled={false}
        mixedContentMode="never" javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows={false}
        style={{ width: 1, height: 1 }} />
    </View>
  ) : null;

  return { worker, deriveKey };
}
