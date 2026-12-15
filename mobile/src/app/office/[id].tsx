import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, View } from "react-native";
import { Stack, useLocalSearchParams, usePreventRemove } from "expo-router";
import { confirm } from "@/components/Confirm";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { shrinkPhoto } from "@/lib/media";
import { makeSaver, OFFICE_TITLE_MAX, officeCall, OfficeError, openFile, pdfFileId, UNTITLED, type OfficeDoc, type OfficeDocInfo, type SaveState } from "@/lib/office";
import { File, Paths } from "expo-file-system";
import { deckJson, findInDeck, findRegex, parseDeck, replaceInDeck, type Deck } from "@/lib/slides";
import { FindPanel, type FindOptions } from "@/components/office/FindPanel";
import { shareAsFile } from "@/lib/officeExport";
import { PageHost } from "@/components/office/PageHost";
import { OfficeTip } from "@/components/office/Tip";
import { SlidesEditor, SlidesPlayer } from "@/components/office/Slides";
import { Empty, T } from "@/components/ui";

const STATUS: Record<SaveState, string> = { saved: "Saved", saving: "Saving…", error: "Not saved", conflict: "Changed elsewhere" };

/**
 * A spreadsheet, presentation or PDF from Office (documents open in the note editor instead).
 * Spreadsheet: the Univer editor page (/office-editor/sheet.html) · PDF: the pdf.js viewer page (/office-editor/pdf.html) ·
 * presentation: the app's own slide editor. Every change is saved on the server.
 */
export default function OfficeFile() {
  // `name`: the file's name from the list, so the header shows it while the file is still loading (not "Office")
  const { id, sign, name } = useLocalSearchParams<{ id: string; sign?: string; name?: string }>();
  // ?sign=1 (Scanner → Sign a PDF): the PDF opens in edit mode with the signature sheet open — the first time only
  const signFirst = useRef(sign === "1");
  const { c, dark } = useTheme();
  const { api, server, token, toast, upload } = useStore();
  const [doc, setDoc] = useState<OfficeDoc | null>(null);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [playing, setPlaying] = useState(false);
  // Find & replace in a presentation (the search button in the header)
  const [finding, setFinding] = useState(false);
  const [search, setSearch] = useState<FindOptions>({ query: "", matchCase: false, wholeWord: false });
  const [hitAt, setHitAt] = useState(0);
  const [lastReplaced, setLastReplaced] = useState<number | null>(null);
  const [undoDeck, setUndoDeck] = useState<Deck | null>(null);
  const [jump, setJump] = useState<{ slide: number; n: number } | undefined>(undefined);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const versionRef = useRef<number | undefined>(undefined);
  const [title, setTitle] = useState<string | null>(null);
  const autoTitle = useRef(false);
  const saver = useMemo(() => makeSaver(api, id, setSave, 500, doc?.updatedAt), [api, id, doc?.updatedAt]);
  const base = server.replace(/\/$/, "");
  const fileUrl = (fileId: string) => `${base}/api/v1/files/${fileId}?access_token=${encodeURIComponent(token ?? "")}`;

  useEffect(() => {
    openFile(api, id).then((d) => {
      versionRef.current = d.updatedAt;
      if (d.kind === "slides") setDeck(parseDeck(d.content));
      autoTitle.current = d.kind === "slides" && d.title === UNTITLED.slides;
      setTitle(d.title);
      setDoc(d);
    }).catch((e) => setFailed(e instanceof Error ? e.message : "Couldn't open it"));
  }, [api, id]);
  // leaving the screen saves the last change at once
  useEffect(() => () => { void saver.flush(); }, [saver]);
  useEffect(() => { if (save === "conflict") toast("This file was changed on another device — go back and open it again", "error"); }, [save, toast]);

  const changeDeck = (d: Deck) => {
    setDeck(d);
    // a presentation still called "Untitled presentation" takes the first slide's title as its name
    const name = autoTitle.current ? d.slides[0]?.title.trim().slice(0, OFFICE_TITLE_MAX) || UNTITLED.slides : undefined;
    if (name) setTitle(name);
    saver.change(deckJson(d), name);
  };

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast("Allow photos to add one", "error"); return null; }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (r.canceled || !r.assets[0]) return null;
    const a = r.assets[0];
    setBusyPhoto(true);
    try {
      const small = await shrinkPhoto({ uri: a.uri, name: a.fileName ?? `photo-${Date.now()}.jpg`, mimeType: a.mimeType ?? "image/jpeg", size: a.fileSize ?? undefined, file: (a as { file?: Blob }).file });
      return (await upload(small)).id;
    } catch { return null; } finally { setBusyPhoto(false); }
  };

  // a PDF with edits not saved yet: going back asks first
  const [pdfDirty, setPdfDirty] = useState(false);
  const pdfPage = useRef<((m: Record<string, unknown>) => void) | null>(null);
  // (Leave: `repeat()` lifts the block and goes back — dispatching the action again would only be blocked again)
  usePreventRemove(pdfDirty, ({ repeat }) => {
    void confirm({ title: "Leave without saving?", message: "Your changes to this PDF will be lost. Tap Save in the PDF first to keep them.", ok: "Leave", danger: true, icon: "warning-outline" })
      .then((ok) => { if (ok) { setPdfDirty(false); repeat(); } });
  });

  // Sign → Photo in the PDF page: a photo of a signature on paper (camera or library), made small (1600 px at most)
  // and handed back as a JPEG data URL — the page takes the paper away itself. Cancel → nothing is sent.
  const signPicking = useRef(false); // a second tap while the camera / photos are opening does nothing
  const signPhoto = async (source: "camera" | "library") => {
    if (signPicking.current) return;
    signPicking.current = true;
    try {
      const camera = source === "camera";
      const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(camera ? "Camera not allowed" : "Photos not allowed",
          camera ? "To take a photo of your signature, allow the camera for this app in your phone's settings." : "To use a photo of your signature, allow photos for this app in your phone's settings.");
        return;
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.9, allowsMultipleSelection: false };
      const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (r.canceled || !r.assets[0]) return;
      const a = r.assets[0];
      const MAX = 1600;
      const ctx = ImageManipulator.manipulate(a.uri);
      const long = Math.max(a.width || 0, a.height || 0);
      if (long > MAX) ctx.resize(a.width >= a.height ? { width: MAX } : { height: MAX });
      const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.9, format: SaveFormat.JPEG, base64: true });
      if (!out.base64) throw new Error("no picture");
      pdfPage.current?.({ office: "signImage", image: `data:image/jpeg;base64,${out.base64}` });
    } catch {
      toast("Couldn't use that photo — try another one", "error");
    } finally {
      signPicking.current = false;
    }
  };

  // an edited PDF (Save in the PDF page): uploaded as a new file that takes the old one's place
  const savePdf = async (b64: string) => {
    if (!doc) return;
    setSave("saving");
    try {
      const name = `${(title ?? doc.title).replace(/[\\/:*?"<>|]+/g, " ").trim() || "file"}.pdf`;
      let up;
      if (Platform.OS === "web") {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        up = await upload({ uri: "", name, mimeType: "application/pdf", size: bytes.length, file: new Blob([bytes], { type: "application/pdf" }) }, { raw: true });
      } else {
        const f = new File(Paths.cache, `edited-${Date.now()}.pdf`);
        await f.write(b64, { encoding: "base64" }); // (wait: the upload must see the whole file)
        up = await upload({ uri: f.uri, name, mimeType: "application/pdf", size: f.size ?? undefined }, { raw: true });
      }
      const r = await officeCall<OfficeDocInfo>(api, `/${doc.id}/pdf`, { body: { fileId: up.id, base: versionRef.current } });
      versionRef.current = r.updatedAt;
      setDoc({ ...doc, content: JSON.stringify({ fileId: up.id, size: r.size }), updatedAt: r.updatedAt, size: r.size });
      setSave("saved");
      setPdfDirty(false);
      pdfPage.current?.({ office: "saveResult", ok: true });
      toast("PDF saved");
    } catch (e) {
      const conflict = e instanceof OfficeError && e.status === 409;
      setSave(conflict ? "conflict" : "error");
      pdfPage.current?.({ office: "saveResult", ok: false });
      toast(e instanceof Error ? e.message : "Couldn't save the PDF", "error");
    }
  };

  const editable = true;
  const status = editable && (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 4 }}>
      {save === "saving" ? <ActivityIndicator size="small" color={c.muted} /> : <Ionicons name={save === "saved" ? "cloud-done-outline" : "cloud-offline-outline"} size={18} color={save === "saved" ? c.muted : "#e11d48"} />}
      <T muted size={12.5}>{STATUS[save]}</T>
    </View>
  );
  const hits = useMemo(() => (deck ? findInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord)) : []), [deck, search]);
  const at = hits.length ? Math.min(hitAt, hits.length - 1) : -1;
  const goTo = (i: number) => { setHitAt(i); if (hits[i]) setJump((j) => ({ slide: hits[i].slide, n: (j?.n ?? 0) + 1 })); };

  const [sharing, setSharing] = useState(false);
  const share = async () => {
    if (!doc) return;
    setSharing(true);
    try {
      await saver.flush();
      if (!saver.ok()) toast("Your latest changes aren't saved — this file has the last saved copy", "error");
      await shareAsFile(server, token, { id: doc.id, kind: doc.kind, title: title ?? doc.title });
    }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't save it", "error"); }
    finally { setSharing(false); }
  };
  const headerRight = () => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      {status}
      {doc && (
        <Pressable onPress={share} disabled={sharing} hitSlop={8} accessibilityLabel="Save as a file or share" style={{ paddingHorizontal: 4 }}>
          {sharing ? <ActivityIndicator size="small" color={c.accentStrong} /> : <Ionicons name="share-outline" size={23} color={c.text} />}
        </Pressable>
      )}
      {doc?.kind === "slides" && (
        <Pressable onPress={() => setFinding((f) => !f)} hitSlop={8} accessibilityLabel="Find and replace" style={{ paddingHorizontal: 4 }}>
          <Ionicons name="search" size={23} color={finding ? c.accentStrong : c.text} />
        </Pressable>
      )}
      {doc?.kind === "slides" && (
        <Pressable onPress={() => setPlaying(true)} hitSlop={8} accessibilityLabel="Play the slides" style={{ paddingHorizontal: 6 }}>
          <Ionicons name="play-circle" size={28} color={c.accentStrong} />
        </Pressable>
      )}
    </View>
  );

  let body: React.ReactNode;
  if (failed) body = <Empty icon="alert-circle-outline" title="Couldn't open it" text={failed} />;
  else if (!doc) body = <ActivityIndicator color={c.accent} style={{ marginTop: 60 }} />;
  else if (doc.kind === "sheet") {
    body = (
      <PageHost server={server} page="sheet.html" title="Spreadsheet"
        load={() => {
          let snapshot: unknown = null;
          try { snapshot = doc.content ? JSON.parse(doc.content) : null; } catch { /* a broken copy opens empty */ }
          return { snapshot: snapshot ?? { name: doc.title }, editable: save !== "conflict", dark };
        }}
        onMessage={(m) => {
          if (m.type === "change") saver.change(JSON.stringify(m.snapshot));
          else if (m.type === "error") toast(`The spreadsheet editor hit a problem: ${String(m.message ?? "")}`, "error");
        }} />
    );
  } else if (doc.kind === "pdf") {
    const fid = pdfFileId(doc.content);
    body = !fid ? <Empty icon="alert-circle-outline" title="This PDF is missing" /> : (
      // key: a saved (edited) PDF is a new file — the page starts again with it
      <PageHost key={fid} server={server} page="pdf.html" title="PDF" load={() => {
          const tool = signFirst.current && save !== "conflict" ? "sign" : undefined;
          signFirst.current = false;
          return { url: fileUrl(fid), dark, editable: save !== "conflict", ...(tool ? { tool } : {}) };
        }} sendRef={pdfPage}
        onMessage={(m) => {
          if (m.type === "saved" && typeof m.b64 === "string") void savePdf(m.b64);
          else if (m.type === "dirty") setPdfDirty(!!m.dirty);
          else if (m.type === "signPhoto") void signPhoto(m.source === "camera" ? "camera" : "library");
          else if (m.type === "error") toast(String(m.message ?? "Something went wrong with this PDF"), "error");
        }} />
    );
  } else if (doc.kind === "slides" && deck) {
    body = (
      <>
        {finding && (
          <FindPanel count={hits.length} at={at} lastReplaced={lastReplaced} canUndo={!!undoDeck}
            onFind={(o) => {
              setSearch(o); setHitAt(0); setLastReplaced(null);
              const first = findInDeck(deck, findRegex(o.query, o.matchCase, o.wholeWord))[0];
              if (first) setJump((j) => ({ slide: first.slide, n: (j?.n ?? 0) + 1 }));
            }}
            onStep={(dir) => { if (hits.length) goTo((at + dir + hits.length) % hits.length); }}
            onReplace={(w) => {
              if (at < 0) return;
              const r = replaceInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord), w, hits[at]);
              setUndoDeck(deck); changeDeck(r.deck); setLastReplaced(r.count);
            }}
            onReplaceAll={(w) => {
              const r = replaceInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord), w);
              if (r.count) { setUndoDeck(deck); changeDeck(r.deck); }
              setLastReplaced(r.count);
            }}
            onUndo={() => { if (undoDeck) { changeDeck(undoDeck); setUndoDeck(null); setLastReplaced(null); } }}
            onClose={() => { setFinding(false); setLastReplaced(null); }} />
        )}
        <SlidesEditor deck={deck} onChange={changeDeck} imageUrl={fileUrl} pickPhoto={pickPhoto} busyPhoto={busyPhoto} jump={jump} />
        <SlidesPlayer deck={deck} open={playing} onClose={() => setPlaying(false)} imageUrl={fileUrl} />
      </>
    );
  } else body = <Empty icon="document-outline" title="This file opens from the Office list" />;

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <Stack.Screen options={{ title: title ?? doc?.title ?? (name || "Opening…"), headerRight }} />
      {doc && <OfficeTip kind={doc.kind} />}
      {body}
    </View>
  );
}
