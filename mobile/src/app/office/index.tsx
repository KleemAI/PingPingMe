import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { firstLineOf, noteDraft } from "@/lib/noteDraft";
import {
  EXPORT_AS, fileDate, fileSize, KIND_COLOR, KIND_LABEL, makeSaver, OFFICE_TITLE_MAX, OPENABLE, officeCall, openableType, openFile, pdfFileId, settleSaves, UNTITLED,
  type OfficeDoc, type OfficeDocInfo, type OfficeKind,
} from "@/lib/office";
import { OPEN_LABEL, TEMPLATES, type Template } from "@/lib/officeTemplates";
import { shareAsFile } from "@/lib/officeExport";
import { Button, Card, Empty, Input, Sheet, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";

type Mci = keyof typeof MaterialCommunityIcons.glyphMap;
/** the big round buttons and the file icons */
const KIND_ICON: Record<OfficeKind, { tile: Mci; file: Mci }> = {
  doc: { tile: "text-box-outline", file: "file-document" },
  sheet: { tile: "table-large", file: "file-table" },
  slides: { tile: "presentation", file: "file-powerpoint-box" },
  pdf: { tile: "file-pdf-box", file: "file-pdf-box" },
};
const TILES: OfficeKind[] = ["doc", "sheet", "slides", "pdf"];
const TILE_HINT: Record<OfficeKind, string> = { doc: "Blank, letter, quotation…", sheet: "Blank, price list, budget…", slides: "Blank, pitch, product…", pdf: "Open a PDF file" };

/**
 * Office home: big round buttons to make a Document, Spreadsheet or Presentation, or open a PDF from the phone; your
 * files below (newest change first) with their date and size. Saved on the server, so the web shows the same files.
 */
export default function Office() {
  const { c } = useTheme();
  const { api, toast, upload, server, token } = useStore();
  const [files, setFiles] = useState<OfficeDocInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** the "New document / spreadsheet / presentation" chooser */
  const [chooser, setChooser] = useState<Exclude<OfficeKind, "pdf"> | null>(null);
  const [menu, setMenu] = useState<OfficeDocInfo | null>(null);
  const [name, setName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await settleSaves(); // a file you just closed may still be saving
      setFiles(await officeCall<OfficeDocInfo[]>(api, ""));
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't load your files", "error"); setFiles((f) => f ?? []); }
    finally { setLoading(false); }
  }, [api, toast]);
  // back from an editor: show the new name / time
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const open = async (f: OfficeDocInfo | OfficeDoc) => {
    if (f.kind !== "doc") return router.push({ pathname: "/office/[id]", params: { id: f.id, name: f.title } });
    setBusy(f.id);
    try {
      const doc = "content" in f ? f : await openFile(api, f.id);
      const saver = makeSaver(api, doc.id, (s) => {
        noteDraft.setStatus(s);
        if (s === "error") toast("Couldn't save — it tries again with your next change", "error");
        if (s === "conflict") toast("This document was changed on another device — open it again to get the latest copy", "error");
      }, 600, doc.updatedAt);
      // a document still called "Untitled document" takes its first line as its name (like a notes app)
      const auto = doc.title === UNTITLED.doc;
      noteDraft.open({
        html: doc.content, readOnly: false, title: doc.title, placeholder: "Start writing…",
        onChange: (html) => saver.change(html, auto ? firstLineOf(html).slice(0, OFFICE_TITLE_MAX) || UNTITLED.doc : undefined),
        onShare: async () => {
          await saver.flush();
          if (!saver.ok()) toast("Your latest changes aren't saved — this file has the last saved copy", "error");
          await shareAsFile(server, token, { id: doc.id, kind: "doc", title: doc.title });
        },
      });
      router.push("/task/note");
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't open it", "error"); }
    finally { setBusy(null); }
  };

  // a round button: PDF opens a file; the others ask first — blank, a template, or a file of that kind (like Word)
  const create = (kind: OfficeKind) => {
    if (kind === "pdf") return void openLocal("pdf");
    setChooser(kind);
  };

  /** a new file from the chooser: blank or a template */
  const startFrom = async (kind: Exclude<OfficeKind, "pdf">, t: Template) => {
    setBusy(`${kind}:${t.id}`);
    try {
      const content = t.content();
      const doc = await officeCall<OfficeDoc>(api, "", { body: { kind, ...(t.title ? { title: t.title } : {}), ...(content ? { content } : {}) } });
      setChooser(null);
      await open(doc);
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't make it", "error"); }
    finally { setBusy(null); }
  };

  /**
   * A file from the phone (Word, Excel, CSV, PowerPoint, PDF, text): uploaded, turned into an Office file on the server,
   * then opened. `only` = the PDF button (PDFs only).
   */
  const openLocal = async (only?: OfficeKind) => {
    const types = only && only !== "pdf" ? OPEN_LABEL[only].accept.split(",").map((x) => OPENABLE[x.slice(1)]) : null;
    let r: DocumentPicker.DocumentPickerResult;
    try {
      r = await DocumentPicker.getDocumentAsync({ type: only === "pdf" ? ["application/pdf", "*/*"] : types ? [...types, "*/*"] : [...Object.values(OPENABLE), "*/*"], copyToCacheDirectory: true });
    } catch (e) { toast(`Couldn't open the file picker${e instanceof Error && e.message ? ` (${e.message})` : ""}`, "error"); return; }
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    // (the name may come without its ending — the type the phone reports fills it in)
    const t = openableType(a.name ?? "", a.mimeType);
    if ("error" in t) { toast(t.error, "error"); return; }
    if (only === "pdf" && t.mime !== "application/pdf") { toast("That isn't a PDF", "error"); return; }
    if (only && only !== "pdf" && !OPEN_LABEL[only].accept.split(",").some((x) => t.name.toLowerCase().endsWith(x))) {
      toast(`Pick a ${OPEN_LABEL[only].accept.replace(/,/g, " or ")} file`, "error"); return;
    }
    setChooser(null);
    setBusy(only ?? "open");
    try {
      const up = await upload({ uri: a.uri, name: t.name, mimeType: t.mime, size: a.size, file: (a as { file?: Blob }).file }, { raw: true });
      await open(await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } }));
    } catch (e) { if (e instanceof Error && e.message && e.message !== "offline") toast(e.message, "error"); }
    finally { setBusy(null); }
  };

  const rename = async () => {
    if (!menu) return;
    const title = name.trim();
    setMenu(null);
    if (!title || title === menu.title) return;
    setFiles((l) => l?.map((f) => (f.id === menu.id ? { ...f, title } : f)) ?? l);
    try { await officeCall(api, `/${menu.id}`, { method: "PUT", body: { title } }); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't rename it", "error"); }
    void load();
  };

  const remove = async (f: OfficeDocInfo) => {
    setMenu(null);
    if (!(await confirm({ title: `Delete “${f.title}”?`, message: "It's gone for good, on the web too.", ok: "Delete", danger: true, icon: "trash-outline" }))) return;
    setFiles((l) => l?.filter((x) => x.id !== f.id) ?? l);
    try { await officeCall(api, `/${f.id}`, { method: "DELETE" }); toast("Deleted"); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't delete it", "error"); void load(); }
  };

  /** Save as a real Word / Excel / PowerPoint / PDF file and share it (WhatsApp, Drive, email…) */
  const saveAs = async (f: OfficeDocInfo) => {
    setMenu(null);
    setBusy(f.id);
    try { await settleSaves(); await shareAsFile(server, token, f); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't save it", "error"); }
    finally { setBusy(null); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.screen }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={loading && !!files} onRefresh={load} tintColor={c.accent} />}>
        <View style={{ gap: 10 }}>
          <T muted size={12} weight="600" style={{ letterSpacing: 0.6 }}>CREATE OR OPEN</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {TILES.map((k) => (
              <Pressable key={k} onPress={() => create(k)} disabled={!!busy} accessibilityLabel={k === "pdf" ? "Open a PDF" : `New ${KIND_LABEL[k].toLowerCase()}`}
                style={({ pressed }) => ({ width: "48%", flexGrow: 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
                <Card style={{ padding: 14, gap: 10 }}>
                  <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: KIND_COLOR[k], alignItems: "center", justifyContent: "center", boxShadow: `0px 4px 12px ${KIND_COLOR[k]}55` }}>
                    {busy === k ? <ActivityIndicator color="#fff" /> : <MaterialCommunityIcons name={KIND_ICON[k].tile} size={25} color="#fff" />}
                  </View>
                  <View>
                    <T weight="700" size={15}>{KIND_LABEL[k]}</T>
                    <T muted size={12} numberOfLines={1}>{TILE_HINT[k]}</T>
                  </View>
                </Card>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={{ gap: 10 }}>
          <T muted size={12} weight="600" style={{ letterSpacing: 0.6 }}>MY FILES{files?.length ? ` · ${files.length}` : ""}</T>
          {files === null ? <ActivityIndicator color={c.accent} style={{ marginTop: 30 }} /> : files.length === 0 ? (
            <Card><Empty icon="folder-open-outline" title="No files yet" text="Tap a card above to make a new file, or to open a Word, Excel, PowerPoint or PDF file from your phone. Only you can see your files." /></Card>
          ) : (
            <Card>
              {files.map((f, n) => (
                <Pressable key={f.id} onPress={() => open(f)}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, paddingRight: 6, paddingVertical: 10, backgroundColor: pressed ? c.border : "transparent", borderTopWidth: n ? 1 : 0, borderColor: c.border })}>
                  <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: `${KIND_COLOR[f.kind]}22`, alignItems: "center", justifyContent: "center" }}>
                    <MaterialCommunityIcons name={KIND_ICON[f.kind].file} size={23} color={KIND_COLOR[f.kind]} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T size={15} weight="500" numberOfLines={1}>{f.title}</T>
                    <T muted size={12.5} numberOfLines={1}>{KIND_LABEL[f.kind]} · {fileDate(f.updatedAt)} · {fileSize(f.size)}</T>
                  </View>
                  {busy === f.id ? <ActivityIndicator color={c.accent} style={{ padding: 8 }} /> : (
                    <Pressable hitSlop={8} onPress={() => { setName(f.title); setMenu(f); }} accessibilityLabel={`Options for ${f.title}`} style={{ padding: 8 }}>
                      <Ionicons name="ellipsis-vertical" size={19} color={c.muted} />
                    </Pressable>
                  )}
                </Pressable>
              ))}
            </Card>
          )}
        </View>
      </ScrollView>

      <Sheet open={!!chooser} onClose={() => !busy && setChooser(null)} title={chooser ? `New ${KIND_LABEL[chooser].toLowerCase()}` : ""}>
        {chooser && TEMPLATES[chooser].map((t) => (
          <Pressable key={t.id} onPress={() => startFrom(chooser, t)} disabled={!!busy}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.border : c.card })}>
            <View style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: t.id === "blank" ? c.card2 : KIND_COLOR[chooser], alignItems: "center", justifyContent: "center", borderWidth: t.id === "blank" ? 1 : 0, borderColor: c.border }}>
              {busy === `${chooser}:${t.id}` ? <ActivityIndicator color={t.id === "blank" ? c.accent : "#fff"} />
                : <MaterialCommunityIcons name={t.id === "blank" ? "plus" : KIND_ICON[chooser].tile} size={24} color={t.id === "blank" ? c.text : "#fff"} />}
            </View>
            <View style={{ flex: 1 }}>
              <T weight="600">{t.name}</T>
              <T muted size={12.5}>{t.hint}</T>
            </View>
          </Pressable>
        ))}
        {chooser && (
          <Pressable onPress={() => openLocal(chooser)} disabled={!!busy}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, padding: 12, borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: c.muted, backgroundColor: pressed ? c.border : "transparent" })}>
            <MaterialCommunityIcons name="folder-open-outline" size={26} color={c.accentStrong} style={{ width: 46, textAlign: "center" }} />
            <View style={{ flex: 1 }}>
              <T weight="600">{OPEN_LABEL[chooser].label}</T>
              <T muted size={12.5}>from your phone ({OPEN_LABEL[chooser].accept.replace(/,/g, ", ")})</T>
            </View>
          </Pressable>
        )}
      </Sheet>

      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.title ?? ""}>
        <Input label="Name" value={name} onChangeText={setName} maxLength={OFFICE_TITLE_MAX} onSubmitEditing={rename} returnKeyType="done" />
        <Button title="Rename" icon="pencil-outline" disabled={!name.trim() || name.trim() === menu?.title} onPress={rename} />
        {menu && <Button title={`Save as ${EXPORT_AS[menu.kind].app} (.${EXPORT_AS[menu.kind].ext}) / share`} icon="share-outline" variant="outline" onPress={() => saveAs(menu)} />}
        <Button title="Delete" icon="trash-outline" variant="danger" onPress={() => menu && remove(menu)} />
        <T muted size={12}>{menu ? `${KIND_LABEL[menu.kind]} · made ${fileDate(menu.createdAt)}` : ""}</T>
      </Sheet>
    </View>
  );
}
