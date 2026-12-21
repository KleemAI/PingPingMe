import { useEffect, useRef, useState } from "react";
import { noteEditorHtml, type EditorTheme } from "../lib/noteEditorHtml";

export type NoteFormattingChange = { note: string; noteHtml?: string };

export function readNoteFormattingChange(data: string): NoteFormattingChange | undefined {
  try {
    const change = JSON.parse(data);
    if (change?.type === "change" && typeof change.html === "string" && typeof change.text === "string") {
      return { note: change.text, noteHtml: change.html };
    }
  } catch { /* Only editor change messages update the draft. */ }
}

export function formattingHtml(theme: EditorTheme, html: string, desktopToolbar = false, nativeToolbar = false, fontOrigin?: string) {
  return noteEditorHtml(theme, { editable: true, placeholder: "Write your note…", html, fileBase: "", formatOnly: true, desktopToolbar, nativeToolbar, fontOrigin });
}

export function NoteFormattingFrame({ html, theme, onChange, fill, desktopToolbar }: {
  html: string; theme?: EditorTheme; onChange: (change: NoteFormattingChange) => void; fill?: boolean; desktopToolbar?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [initial] = useState({ html, theme, desktopToolbar });
  useEffect(() => {
    const editor = frame.current;
    if (!editor) return;
    const css = getComputedStyle(editor);
    const read = (name: string) => css.getPropertyValue(name).trim();
    editor.srcdoc = formattingHtml(initial.theme ?? {
      bg: read("--panel-solid"), text: read("--text"), muted: read("--muted"), accent: read("--accent"),
      accentSoft: read("--accent-soft"), accentStrong: read("--accent-strong"), border: read("--border"), card2: read("--input"),
    }, initial.html, initial.desktopToolbar, false, window.location.origin);
  }, [initial]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data !== "string") return;
      const change = readNoteFormattingChange(event.data);
      if (change) onChange(change);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [onChange]);

  return <iframe ref={frame} title="Note formatting editor" sandbox="allow-scripts"
    style={{ display: "block", width: "100%", height: fill ? "100%" : "clamp(230px, 46dvh, 480px)", border: 0 }} />;
}
