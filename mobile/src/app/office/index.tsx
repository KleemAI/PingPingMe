import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { noteDraft, titleOf } from "@/lib/noteDraft";
import { editedAgo, KIND_LABEL, makeSaver, settleSaves, OFFICE_TITLE_MAX, officeCall, type OfficeDoc, type OfficeDocInfo, type OfficeKind } from "@/lib/office";
import { Button, Card, Empty, Input, Row, Sheet, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";

const ICON: Record<OfficeKind, { name: keyof typeof Ionicons.glyphMap; bg: string }> = {
  doc: { name: "document-text", bg: "#2563eb" },
  sheet: { name: "grid", bg: "#16a34a" },
};

/**
 * Office — your own documents and spreadsheets, made and edited right here in the app (saved on the server, so the web
 * shows them too). A document opens the rich text editor; a spreadsheet opens the spreadsheet editor (Univer).
 */
export default function Office() {
  const { c } = useTheme();
  const { api, toast } = useStore();
  const [files, setFiles] = useState<OfficeDocInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<OfficeDocInfo | null>(null);
  const [name, setName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await settleSaves(); // a document you just closed may still be saving
      setFiles(await officeCall<OfficeDocInfo[]>(api, ""));
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't load your files", "error"); setFiles((f) => f ?? []); }
    finally { setLoading(false); }
  }, [api, toast]);
  // back from an editor: show the new title / time
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const open = async (f: OfficeDocInfo | OfficeDoc) => {
    if (f.kind === "sheet") return router.push({ pathname: "/office/[id]", params: { id: f.id } });
    setBusy(f.id);
    try {
      const doc = "content" in f ? f : await officeCall<OfficeDoc>(api, `/${f.id}`);
      const saver = makeSaver(api, doc.id, (s) => { if (s === "error") toast("Couldn't save — it tries again with your next change", "error"); });
      // a document still called "Untitled document" takes its first line as its name (like a notes app)
      const auto = doc.title === "Untitled document";
      noteDraft.open({
        html: doc.content, readOnly: false, title: doc.title, placeholder: "Start writing…",
        onChange: (html) => saver.change(html, auto ? titleOf(html).slice(0, OFFICE_TITLE_MAX) || "Untitled document" : undefined),
      });
      router.push("/task/note");
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't open it", "error"); }
    finally { setBusy(null); }
  };

  const create = async (kind: OfficeKind) => {
    setBusy(kind);
    try { await open(await officeCall<OfficeDoc>(api, "", { body: { kind } })); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't make it", "error"); }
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
    if (!(await confirm({ title: `Delete “${f.title}”?`, message: "It's gone for good.", ok: "Delete", danger: true, icon: "trash-outline" }))) return;
    setFiles((l) => l?.filter((x) => x.id !== f.id) ?? l);
    try { await officeCall(api, `/${f.id}`, { method: "DELETE" }); toast("Deleted"); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't delete it", "error"); void load(); }
  };

  const badge = (k: OfficeKind) => (
    <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: ICON[k].bg, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name={ICON[k].name} size={20} color="#fff" />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.screen }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={loading && !!files} onRefresh={load} tintColor={c.accent} />}>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="New document" icon="document-text-outline" style={{ flex: 1 }} disabled={!!busy} onPress={() => create("doc")} />
          <Button title="New spreadsheet" icon="grid-outline" style={{ flex: 1 }} disabled={!!busy} onPress={() => create("sheet")} />
        </View>
        {files === null ? <ActivityIndicator color={c.accent} style={{ marginTop: 40 }} /> : files.length === 0 ? (
          <Empty icon="folder-open-outline" title="No files yet" text="Make a document or a spreadsheet. It's saved as you type, and only you can see it." />
        ) : (
          <Card title="My files" icon="folder-outline">
            {files.map((f) => (
              <Row key={f.id} left={badge(f.kind)} title={f.title} subtitle={`${KIND_LABEL[f.kind]} · edited ${editedAgo(f.updatedAt)}`} onPress={() => open(f)}
                right={busy === f.id ? <ActivityIndicator color={c.accent} /> : (
                  <Pressable hitSlop={10} onPress={() => { setName(f.title); setMenu(f); }} accessibilityLabel={`Options for ${f.title}`}>
                    <Ionicons name="ellipsis-vertical" size={18} color={c.muted} />
                  </Pressable>
                )} />
            ))}
          </Card>
        )}
      </ScrollView>

      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.title ?? ""}>
        <Input label="Name" value={name} onChangeText={setName} maxLength={OFFICE_TITLE_MAX} onSubmitEditing={rename} returnKeyType="done" />
        <Button title="Rename" icon="pencil-outline" disabled={!name.trim() || name.trim() === menu?.title} onPress={rename} />
        <Button title="Delete" icon="trash-outline" variant="danger" onPress={() => menu && remove(menu)} />
        <T muted size={12}>{menu ? `${KIND_LABEL[menu.kind]} · made ${editedAgo(menu.createdAt)}` : ""}</T>
      </Sheet>
    </View>
  );
}
