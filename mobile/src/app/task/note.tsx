import { openExternalLink } from "@/lib/openExternalLink";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { router, Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { WebView as RNWebView } from "react-native-webview";
import * as ImagePicker from "expo-image-picker";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { shrinkPhoto } from "@/lib/media";
import { noteDraft, type DraftStatus } from "@/lib/noteDraft";
import { noteEditorHtml } from "@/lib/noteEditorHtml";
import { Button, Input, T } from "@/components/ui";
import { FindPanel } from "@/components/office/FindPanel";
import { OfficeTip } from "@/components/office/Tip";

type Icon = keyof typeof MaterialCommunityIcons.glyphMap;
// react-native-webview's iOS & Android prop types intersect to `never` with this React Native version — use what we need
type WebViewMessageEvent = { nativeEvent: { data: string } };
type WebViewHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as React.ComponentType<{
  ref?: React.Ref<WebViewHandle>; source: { html: string; baseUrl?: string }; originWhitelist?: string[]; onMessage?: (e: WebViewMessageEvent) => void;
  hideKeyboardAccessoryView?: boolean; keyboardDisplayRequiresUserAction?: boolean; style?: object; onShouldStartLoadWithRequest?: (r: { url: string }) => boolean;
}>;
type Sheet = "link" | "photo" | null;
const STATUS: Record<DraftStatus, string> = { saved: "Saved", saving: "Saving…", error: "Not saved", conflict: "Changed elsewhere" };


/**
 * Full-screen note editor for a to-do, like a notes app. The note, its toolbar (photo, checklist, Aa, bold, italic,
 * underline, lists, colour, highlight, link, undo / redo) and the Formatting / colour panels all live in the WebView page
 * (lib/noteEditorHtml.ts), so the cursor never leaves the note. Photo and link open small sheets here in the app.
 * Changes go back to the task as you type; ✓ closes.
 */
export default function NoteEditor() {
  const { c, dark } = useTheme();
  const { server, token, upload, toast } = useStore();
  const headerHeight = useHeaderHeight();
  const d = noteDraft.get();
  const editable = !d.readOnly;
  const web = useRef<WebViewHandle>(null);
  const htmlRef = useRef(d.html);
  const [html, setHtml] = useState(d.html);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState({ url: "", text: "" });
  // Find & replace (the search button in the header)
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState({ count: 0, at: -1 });
  const [lastReplaced, setLastReplaced] = useState<number | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  // an Office document: how saving goes (null = a to-do note, which saves when you go back)
  const [status, setStatus] = useState<DraftStatus | null>(noteDraft.getStatus());
  useEffect(() => noteDraft.onStatus(setStatus), []);
  const office = !!d.onChange;
  const [sharing, setSharing] = useState(false);

  // built once: the note's text is inside the page, so nothing has to be sent before you can type
  const source = useMemo(() => ({
    html: noteEditorHtml(
      { bg: c.card, text: c.text, muted: c.muted, accent: c.accent, accentSoft: c.accentSoft, accentStrong: c.accentStrong, border: c.border, card2: c.card2 },
      {
        editable, placeholder: editable ? d.placeholder ?? "Write your note…" : "No note", html,
        fileBase: `${server.replace(/\/$/, "")}/api/v1/files/{id}?access_token=${encodeURIComponent(token ?? "")}`,
      },
    ),
    baseUrl: server || "about:blank",
  }), [dark, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  // the /m web preview shows the same editor page in an iframe (same origin: its window.cmd can be called directly)
  const frame = useRef<HTMLIFrameElement | null>(null);
  const send = (m: Record<string, unknown>) => {
    if (Platform.OS === "web") (frame.current?.contentWindow as (Window & { cmd?: (x: unknown) => void }) | null)?.cmd?.(m);
    else web.current?.injectJavaScript(`window.cmd && window.cmd(${JSON.stringify(m)}); true;`);
  };
  useEffect(() => () => { if (editable) noteDraft.finish(htmlRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onMessage = (e: WebViewMessageEvent) => {
    let m: { type: string; html?: string; count?: number; at?: number };
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === "change" && editable) { htmlRef.current = m.html ?? ""; setHtml(m.html ?? ""); noteDraft.finish(m.html ?? ""); }
    else if (m.type === "found") setFound({ count: m.count ?? 0, at: m.at ?? -1 });
    else if (m.type === "replaced") { setLastReplaced(m.count ?? 0); setCanUndo((m.count ?? 0) > 0); }
    else if (m.type === "findKey" && editable) setFinding(true);
    else if (m.type === "photo") setSheet("photo");
    else if (m.type === "link") { setLink({ url: "", text: "" }); setSheet("link"); }
  };
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const on = (ev: MessageEvent) => { if (ev.source === frame.current?.contentWindow && typeof ev.data === "string") onMessage({ nativeEvent: { data: ev.data } }); };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const addPhoto = async (camera: boolean) => {
    setSheet(null);
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return toast(camera ? "Allow the camera to take a photo" : "Allow photos to add one", "error");
    const r = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    setBusy("photo");
    try {
      const small = await shrinkPhoto({ uri: a.uri, name: a.fileName ?? `photo-${Date.now()}.jpg`, mimeType: a.mimeType ?? "image/jpeg", size: a.fileSize ?? undefined });
      const up = await upload(small);
      send({ type: "image", id: up.id });
    } catch { toast("Couldn't add the photo", "error"); } finally { setBusy(null); }
  };




  return (
    <View style={{ flex: 1, ...screenSurface(c, c.card) }}>
      <Stack.Screen options={{
        title: d.title || "Note",
        headerRight: () => (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {office && status && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4 }} accessibilityLabel={STATUS[status]}>
                {status === "saving" ? <ActivityIndicator size="small" color={c.muted} />
                  : <MaterialCommunityIcons name={status === "saved" ? "cloud-check-outline" : "cloud-alert-outline"} size={19} color={status === "saved" ? c.muted : "#e11d48"} />}
                <T muted size={12}>{STATUS[status]}</T>
              </View>
            )}
            {d.onShare && (
              <Pressable disabled={sharing} hitSlop={8} accessibilityLabel="Save as a Word file or share" style={{ paddingHorizontal: 6 }}
                onPress={async () => { setSharing(true); try { await d.onShare?.(); } catch (e) { toast(e instanceof Error ? e.message : "Couldn't save it", "error"); } finally { setSharing(false); } }}>
                {sharing ? <ActivityIndicator size="small" color={c.accentStrong} /> : <MaterialCommunityIcons name="share-variant-outline" size={23} color={c.text} />}
              </Pressable>
            )}
            {editable && (
              <Pressable onPress={() => setFinding((f) => !f)} hitSlop={8} accessibilityLabel="Find and replace" style={{ paddingHorizontal: 8 }}>
                <MaterialCommunityIcons name="text-search" size={25} color={finding ? c.accentStrong : c.text} />
              </Pressable>
            )}
            <Pressable onPress={() => { if (editable) noteDraft.finish(htmlRef.current); router.back(); }} hitSlop={8} accessibilityLabel="Done" style={{ paddingHorizontal: 8 }}>
              <MaterialCommunityIcons name="check" size={28} color={c.accentStrong} />
            </Pressable>
          </View>
        ),
      }} />
      <ScreenKeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
        {office && editable && <OfficeTip kind="doc" />}
        {finding && (
          <FindPanel count={found.count} at={found.at} lastReplaced={lastReplaced} canUndo={canUndo}
            onFind={(o) => { setLastReplaced(null); send({ type: "find", ...o }); }}
            onStep={(dir) => send({ type: "findStep", dir })}
            onReplace={(w) => send({ type: "replaceOne", with: w })}
            onReplaceAll={(w) => send({ type: "replaceAll", with: w })}
            onUndo={() => { send({ type: "replaceUndo" }); setCanUndo(false); setLastReplaced(null); }}
            onClose={() => { setFinding(false); setLastReplaced(null); }} />
        )}
        {Platform.OS === "web" ? (
          <iframe ref={frame} srcDoc={source.html} title="Note" style={{ flex: 1, border: 0, width: "100%", height: "100%", background: c.card }} />
        ) : (
          <WebView
            ref={web}
            originWhitelist={["*"]}
            source={source}
            onMessage={onMessage}
            {...(Platform.OS === "ios" ? { hideKeyboardAccessoryView: true, keyboardDisplayRequiresUserAction: false } : {})}
            style={{ flex: 1, backgroundColor: c.card }}
            // links open in the browser; the editor itself never navigates
            onShouldStartLoadWithRequest={(r) => {
              if (r.url.startsWith("about:") || r.url.startsWith("data:") || r.url === server || r.url === `${server}/`) return true;
              if (/^(https?:|mailto:|tel:)/i.test(r.url)) openExternalLink(r.url).catch(() => {});
              return false;
            }}
          />
        )}

        {busy === "photo" && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, backgroundColor: c.card2 }}><ActivityIndicator color={c.accentStrong} /><T muted>Adding photo…</T></View>}

        {sheet && (
          <View style={{ padding: 14, paddingBottom: 22, gap: 10, backgroundColor: c.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderTopWidth: 1, borderColor: c.border }}>
            {sheet === "photo" && (
              <>
                <Head onClose={() => { setSheet(null); send({ type: "focus" }); }} title="ADD PHOTO" />
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Cell icon="camera-outline" label="Camera" onPress={() => addPhoto(true)} />
                  <Cell icon="image-outline" label="Gallery" onPress={() => addPhoto(false)} />
                </View>
              </>
            )}
            {sheet === "link" && (
              <>
                <Head onClose={() => { setSheet(null); send({ type: "focus" }); }} title="LINK" />
                <Input label="Link" value={link.url} onChangeText={(url) => setLink({ ...link, url })} placeholder="example.com" autoCapitalize="none" keyboardType="url" autoFocus />
                <Input label="Text to show (optional)" value={link.text} onChangeText={(text) => setLink({ ...link, text })} />
                <Button title="Add link" icon="link" disabled={!link.url.trim()} onPress={() => {
                  const u = link.url.trim();
                  send({ type: "link", value: /^(https?:\/\/|mailto:|tel:)/i.test(u) ? u : `https://${u}`, text: link.text.trim() || undefined });
                  setSheet(null);
                }} />
              </>
            )}
          </View>
        )}
      </ScreenKeyboardAvoidingView>
    </View>
  );
}

const Head = ({ title, onClose }: { onClose: () => void; title: string }) => {
  const { c } = useTheme();
  return (
  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 10 }}>
    <T size={15} weight="600" style={{ letterSpacing: 0.5 }}>{title}</T>
    <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><MaterialCommunityIcons name="close" size={24} color={c.text} /></Pressable>
  </View>
  );
};
const Cell = ({ icon, label, onPress }: { icon: Icon; label: string; onPress: () => void }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onPress} style={({ pressed }) => ({ flex: 1, minHeight: 56, borderRadius: 14, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.border : c.card2 })}>
    <MaterialCommunityIcons name={icon} size={24} color={c.text} /><T>{label}</T>
  </Pressable>
  );
};
