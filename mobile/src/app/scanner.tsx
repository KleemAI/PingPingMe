import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { router, Stack, usePreventRemove } from "expo-router";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File, Paths } from "expo-file-system";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { editedAgo, fileSize, KIND_COLOR, officeCall, openableType, settleSaves, type OfficeDoc, type OfficeDocInfo } from "@/lib/office";
import { PageHost } from "@/components/office/PageHost";
import { confirm, notice } from "@/components/Confirm";
import { Sheet, T } from "@/components/ui";

/** the long side of a scanned photo, in pixels (enough for a sharp A4 page, small enough for the WebView) */
const MAX_SIDE = 2000;
/** how many recent PDFs the scan page's start screen lists */
const RECENT = 8;

/** A picked / taken photo → a JPEG data URL, at most MAX_SIDE px on its long side */
async function toDataUrl(a: { uri: string }): Promise<string | null> {
  const image = await ImageManipulator.manipulate(a.uri).renderAsync();
  const { width, height } = image;
  const scaled = Math.max(width, height) > MAX_SIDE
    ? await ImageManipulator.manipulate(image).resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE }).renderAsync()
    : image;
  const out = await scaled.saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: true });
  return out.base64 ? `data:image/jpeg;base64,${out.base64}` : null;
}

/**
 * Scanner (like CamScanner): the scan page (/office-editor/scan.html) finds the page's edges, straightens it, applies a
 * filter and makes a PDF of all the pages. The phone takes / picks the photos for it. The PDF is saved as an Office file.
 * The page's start screen lists your recent PDFs ({office:"recent"}; tapping one → {type:"open"}) and has a "Sign a PDF"
 * tile ({type:"sign"}): pick one of your PDFs and put your signature on it.
 */
export default function Scanner() {
  const { c, dark } = useTheme();
  const { api, server, toast, upload } = useStore();
  const page = useRef<((m: Record<string, unknown>) => void) | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // pages not saved yet: going back asks first
  // (Leave: `repeat()` lifts the block and goes back — dispatching the action again would only be blocked again)
  usePreventRemove(dirty, ({ repeat }) => {
    void confirm({ title: "Leave without saving?", message: "Your scanned pages will be lost. Tap Save as PDF first to keep them.", ok: "Leave", danger: true, icon: "warning-outline" })
      .then((ok) => { if (ok) { setDirty(false); repeat(); } });
  });

  /** the page asked for photos: the phone's own camera or gallery */
  const pick = async (source: "camera" | "library") => {
    try {
      const perm = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        await notice(source === "camera" ? "Camera not allowed" : "Photos not allowed",
          source === "camera" ? "To scan with the camera, allow camera access for this app in your phone's Settings." : "To scan from your photos, allow photo access for this app in your phone's Settings.",
          "lock-closed-outline");
        return;
      }
      const r = source === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsMultipleSelection: true, selectionLimit: 20 });
      if (r.canceled || !r.assets.length) return;
      // Send each photo on its own: one message with many multi-MB data URLs can be too big for injectJavaScript.
      // The page queues incoming batches, so they still arrive in order.
      let sent = 0;
      for (const a of r.assets) {
        try {
          const d = await toDataUrl(a);
          if (d) { page.current?.({ office: "images", images: [d] }); sent++; }
        } catch { /* skip a photo that can't be read */ }
      }
      if (!sent) { toast("Couldn't read that photo", "error"); return; }
      if (sent < r.assets.length) toast(`${r.assets.length - sent} photo(s) couldn't be read`, "error");
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : source === "camera" ? "Couldn't open the camera" : "Couldn't open your photos", "error");
    }
  };

  /** the finished PDF: saved as an Office file, then opened */
  const saveScan = async (b64: string, title: string, forSigning = false) => {
    setSaving(true);
    try {
      const name = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || `Scan ${new Date().toLocaleDateString()}`}.pdf`;
      let up;
      if (Platform.OS === "web") {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        up = await upload({ uri: "", name, mimeType: "application/pdf", size: bytes.length, file: new Blob([bytes], { type: "application/pdf" }) }, { raw: true });
      } else {
        const f = new File(Paths.cache, `scan-${new Date().getTime()}.pdf`);
        await f.write(b64, { encoding: "base64" }); // (wait: the upload must see the whole file)
        up = await upload({ uri: f.uri, name, mimeType: "application/pdf", size: f.size ?? undefined }, { raw: true });
      }
      const doc = await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } });
      if (forSigning) {
        sign(doc.id, doc.title);
        void sendRecent();
        return;
      }
      page.current?.({ office: "saveResult", ok: true });
      void sendRecent();
      toast("Saved to Office");
      setDirty(false);
      // push (not replace): Back from the new PDF comes back here, to a fresh Scanner (the page clears itself after a save)
      router.push({ pathname: "/office/[id]", params: { id: doc.id, name: doc.title } });
    } catch (e) {
      const message = e instanceof Error && e.message && e.message !== "offline" ? e.message : "Couldn't save the PDF";
      if (forSigning) { setSignError(message); return; }
      page.current?.({ office: "saveResult", ok: false, message });
      toast(message, "error");
    } finally { setSaving(false); if (forSigning) setBusy(false); }
  };

  /** your Office PDFs, newest first */
  const fetchPdfs = useCallback(async () => {
    await settleSaves();
    return (await officeCall<OfficeDocInfo[]>(api, "")).filter((f) => f.kind === "pdf").sort((a, b) => b.updatedAt - a.updatedAt);
  }, [api]);

  const recentNames = useRef(new Map<string, string>()); // id → name, so an opened file shows its name at once
  /** the newest PDFs → the scan page's "Recent" list (quietly: the page simply shows none if this fails) */
  const sendRecent = useCallback(async () => {
    try {
      const list = await fetchPdfs();
      recentNames.current = new Map(list.map((f) => [f.id, f.title]));
      page.current?.({ office: "recent", items: list.slice(0, RECENT).map((f) => ({ id: f.id, title: f.title, updatedAt: f.updatedAt })) });
    } catch { page.current?.({ office: "recent", items: [] }); }
  }, [fetchPdfs]);

  // ── Sign a PDF: your Office PDFs, or one from the phone ──
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState("");
  const supportsImages = useRef(false);
  const [pdfs, setPdfs] = useState<OfficeDocInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const openSign = useCallback(async () => {
    setSignError("");
    setSigning(true);
    setQuery("");
    setPdfs(null);
    try { setPdfs(await fetchPdfs()); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't load your files", "error"); setPdfs([]); }
  }, [fetchPdfs, toast]);
  const q = query.trim().toLowerCase();
  const shown = pdfs && q ? pdfs.filter((f) => f.title.toLowerCase().includes(q)) : pdfs;
  const sign = (id: string, name?: string) => {
    setSigning(false);
    router.push({ pathname: "/office/[id]", params: { id, sign: "1", ...(name ? { name } : {}) } });
  };
  const signLocal = async () => {
    let r: DocumentPicker.DocumentPickerResult;
    setSignError("");
    try { r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], copyToCacheDirectory: true }); }
    catch { setSignError("Couldn't open the file picker"); return; }
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    if (a.mimeType?.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(a.name)) {
      if (!supportsImages.current) { setSignError("This server needs a Scanner update. Scan the photo first, then sign the saved PDF."); return; }
      setBusy(true);
      try {
        const image = await toDataUrl(a);
        if (!image || !page.current) throw new Error("Image unavailable");
        page.current({ office: "signDocument", image, title: a.name.replace(/\.[^.]+$/, "") });
      } catch {
        setSignError("Couldn't open this image. Try a JPEG or PNG.");
        setBusy(false);
      }
      return;
    }
    const t = openableType(a.name ?? "", a.mimeType);
    if ("error" in t || t.mime !== "application/pdf") { setSignError("Choose a PDF or an image."); return; }
    setBusy(true);
    try {
      const up = await upload({ uri: a.uri, name: t.name, mimeType: t.mime, size: a.size, file: (a as { file?: Blob }).file }, { raw: true });
      const doc = await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } });
      sign(doc.id, doc.title);
    } catch (e) { setSignError(e instanceof Error ? e.message : "Couldn't open this PDF"); }
    finally { setBusy(false); }
  };

  const headerRight = () => (saving ? <ActivityIndicator size="small" color={c.accentStrong} /> : null);

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <Stack.Screen options={{ title: "Scanner", headerRight }} />
      <PageHost server={server} page="scan.html" title="Scanner" sendRef={page}
        load={() => {
          // (the page gets this first; the recent PDFs follow once they've loaded)
          void sendRecent();
          return { dark, native: Platform.OS !== "web" };
        }}
        onMessage={(m) => {
          if (m.type === "pick") void pick(m.source === "camera" ? "camera" : "library");
          else if (m.type === "dirty") setDirty(!!m.dirty);
          else if (m.type === "scanned" && typeof m.b64 === "string") void saveScan(m.b64, typeof m.title === "string" ? m.title : "", m.sign === true);
          else if (m.type === "signError") { setSignError(String(m.message ?? "Couldn't open this image")); setBusy(false); }
          else if (m.type === "sign") {
            supportsImages.current = m.supportsImages === true;
            void openSign();
          }
          else if (m.type === "open" && typeof m.id === "string" && m.id) router.push({ pathname: "/office/[id]", params: { id: m.id, ...(recentNames.current.get(m.id) ? { name: recentNames.current.get(m.id) } : {}) } });
          else if (m.type === "error") toast(String(m.message ?? "Something went wrong with the scanner"), "error");
        }} />

      <Sheet open={signing} onClose={() => !busy && setSigning(false)} title="Sign a PDF">
        <T muted size={13.5} style={{ marginTop: -6 }}>Choose a PDF or a document photo. Photos become PDFs for signing.</T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: c.borderStrong, backgroundColor: c.input }}>
          <Ionicons name="search" size={18} color={c.muted} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search your PDFs" placeholderTextColor={c.muted} editable={!busy}
            autoCorrect={false} returnKeyType="search" accessibilityLabel="Search your PDFs"
            style={{ flex: 1, color: c.text, fontSize: 15, paddingVertical: 0 }} />
          {query ? <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={c.muted} /></Pressable> : null}
        </View>
        {shown === null ? (
          <View style={{ alignItems: "center", gap: 10, paddingVertical: 28 }}>
            <ActivityIndicator color={c.accent} />
            <T muted size={13}>Loading your PDFs…</T>
          </View>
        ) : shown.length === 0 ? (
          <View style={{ alignItems: "center", gap: 8, paddingVertical: 26, paddingHorizontal: 20, borderRadius: 16, borderWidth: 1, borderStyle: "dashed", borderColor: c.borderStrong }}>
            <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: `${KIND_COLOR.pdf}1f`, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={q ? "search" : "document-text-outline"} size={24} color={KIND_COLOR.pdf} />
            </View>
            <T weight="600">{q ? "No matching PDFs" : "No PDFs yet"}</T>
            <T muted size={13} style={{ textAlign: "center" }}>{q ? `Nothing called "${query.trim()}". Try another name.` : "Open a PDF or image from your phone."}</T>
          </View>
        ) : (
          <View style={{ borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.card2, overflow: "hidden" }}>
            <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
              {shown.map((f, n) => (
                <Pressable key={f.id} onPress={() => sign(f.id, f.title)} disabled={busy} accessibilityLabel={`Sign ${f.title}`}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: pressed ? c.accentSoft : "transparent", borderTopWidth: n ? 1 : 0, borderColor: c.border })}>
                  <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: `${KIND_COLOR.pdf}1f`, alignItems: "center", justifyContent: "center" }}>
                    <MaterialCommunityIcons name="file-pdf-box" size={24} color={KIND_COLOR.pdf} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <T size={15} weight="600" numberOfLines={1}>{f.title}</T>
                    <T muted size={12.5} numberOfLines={1}>Edited {editedAgo(f.updatedAt)} · {fileSize(f.size)}</T>
                  </View>
                  <MaterialCommunityIcons name="draw-pen" size={19} color={c.accentStrong} />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        {signError ? <T color={c.danger} size={13}>{signError}</T> : null}
        <Pressable onPress={signLocal} disabled={busy} accessibilityLabel="Open a PDF or image from your phone"
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 48, borderRadius: 14, borderWidth: 1, borderColor: c.borderStrong, backgroundColor: pressed ? c.accentSoft : "transparent", opacity: busy ? 0.6 : 1 })}>
          {busy ? <ActivityIndicator color={c.accent} /> : <Ionicons name="phone-portrait-outline" size={19} color={c.accentStrong} />}
          <T weight="600" color={c.accentStrong}>From your phone</T>
        </Pressable>
      </Sheet>
    </View>
  );
}
