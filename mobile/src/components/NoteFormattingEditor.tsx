import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Keyboard, Platform, View } from "react-native";
import { WebView } from "react-native-webview";
import { useTheme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { formattingHtml, NoteFormattingFrame, readNoteFormattingChange, type NoteFormattingChange } from "./NoteFormattingFrame";

export type NoteEditorHistory = { canUndo: boolean; canRedo: boolean };
export type NoteEditorControls = { history: (command: "undo" | "redo") => void; closeMore: () => boolean };

export function NoteFormattingEditor({ html, onChange, controls, onHistory }: {
  html: string;
  onChange: (change: NoteFormattingChange) => void;
  controls: Ref<NoteEditorControls>;
  onHistory: (history: NoteEditorHistory) => void;
}) {
  const { c } = useTheme();
  const theme = { ...c, bg: c.card };
  const { server } = useStore();
  const [source] = useState(() => ({ html: formattingHtml(theme, html, false, true, server) }));
  const webView = useRef<WebView<unknown>>(null);
  const moreOpen = useRef(false);
  const history = useRef<NoteEditorHistory>({ canUndo: false, canRedo: false });
  const command = (message: { type: "exec"; cmd: "undo" | "redo" } | { type: "closeMore" }) =>
    webView.current?.injectJavaScript( `window.cmd?.(${JSON.stringify(message)}); true;`);
  useImperativeHandle(controls, () => ({
    history: (cmd) => command({ type: "exec", cmd }),
    closeMore: () => {
      if (!moreOpen.current) return false;
      moreOpen.current = false;
      command({ type: "closeMore" });
      return true;
    },
  }), []);

  const receive = (data: string) => {
    const change = readNoteFormattingChange(data);
    if (change) {
      onChange(change);
      return;
    }
    try {
      const message = JSON.parse(data);
      if (message?.type === "dismissKeyboard") Keyboard.dismiss();
      if (message?.type === "more") {
        moreOpen.current = message.open === true;
        if (moreOpen.current) Keyboard.dismiss();
      }
      if (message?.type === "state") {
        const next = { canUndo: message.canUndo === true, canRedo: message.canRedo === true };
        if (next.canUndo !== history.current.canUndo || next.canRedo !== history.current.canRedo) {
          history.current = next;
          onHistory(next);
        }
      }
    } catch { /* Ignore invalid editor messages. */ }
  };

  return (
    <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
      {Platform.OS === "web" ? <NoteFormattingFrame html={html} theme={theme} onChange={onChange} fill /> : (
        <WebView<unknown> ref={webView} source={source} originWhitelist={["*"]} style={{ flex: 1, backgroundColor: c.card }}
          onShouldStartLoadWithRequest={(request) => request.url.startsWith("about:blank") || request.url.startsWith("data:text/html")}
          onMessage={(event) => receive(event.nativeEvent.data)} />
      )}
    </View>
  );
}
