import { openExternalLink } from "@/lib/openExternalLink";
import { useMemo, useState } from "react";
import { FlatList, Image, Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFileSource } from "@/components/Media";
import { usePdf } from "@/components/PdfOpen";
import { isPdf } from "@/shared/pdf";
import { ListSkeleton } from "@/components/Skeleton";
import { ModalSafeArea } from "@/components/ModalSafeArea";
import { Empty, T } from "@/components/ui";
import { plain } from "@/lib/chatFormat";
import { decryptedUri, filesOf, looks, openMessage, useDecryptedUri, useE2E } from "@/lib/e2e";
import { dayDivider } from "@/lib/format";
import { usePersonalChats } from "@/lib/people";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import type { Attachment } from "@/lib/types";

const TABS = [
  { id: "media", label: "Media", icon: "images-outline", empty: "No shared photos or videos" },
  { id: "links", label: "Links", icon: "link-outline", empty: "No shared links" },
  { id: "docs", label: "Docs", icon: "document-text-outline", empty: "No shared documents" },
] as const;

type Tab = (typeof TABS)[number]["id"];
type SharedItem = { key: string; createdAt: number; expiresAt?: number; author: string } &
  ({ file: Attachment } | { url: string; host: string });

const linksIn = (text: string) => {
  const links = new Map<string, string>();
  for (const match of plain(text).matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi)) {
    let candidate = match[0].replace(/[.,!?;:\]}]+$/, "");
    if (candidate.endsWith(")") && candidate.split(")").length > candidate.split("(").length) candidate = candidate.replace(/\)+$/, "");
    const address = /^www\./i.test(candidate) ? "https://" + candidate : candidate.replace(/^https?:/i, (scheme) => scheme.toLowerCase());
    const origin = address.match(/^https?:\/\/[^/?#]+/)?.[0];
    if (!origin || origin.includes("@") || address.includes("\\")) continue;
    try {
      const { hostname } = new URL(origin);
      if (hostname) links.set(new URL(address).href, hostname);
    } catch { /* invalid URL in chat text */ }
  }
  return links;
};

export default function GroupSharedScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { chats, groups } = usePersonalChats();
  const group = groups.find((item) => item.id === id);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { state, now, server, token, openFile, toast } = useStore();
  const showPdf = usePdf();
  const { me } = useE2E(state?.me?.id, []);
  const [tab, setTab] = useState<Tab>("media");
  const [photoKey, setPhotoKey] = useState<string | null>(null);
  const selectedTab = TABS.find((item) => item.id === tab) ?? TABS[0];

  const shared = useMemo(() => {
    const result: Record<Tab, SharedItem[]> = { media: [], links: [], docs: [] };
    for (const message of [...(group?.messages ?? [])].reverse()) {
      if (message.deleted || message.viewOnce || message.system) continue;
      const body = message.e2e ? openMessage(message.id, message.e2e, me) : null;
      if (message.e2e && !body) continue;
      const meta = { createdAt: message.createdAt, expiresAt: message.expiresAt, author: message.authorName };
      const files = message.e2e ? filesOf(body, message.attachments) : message.attachments;
      for (const [index, file] of files.entries()) {
        const category = /^(image|video)\//i.test(file.mime) ? "media" : "docs";
        result[category].push({ ...meta, key: message.id + ":" + file.id + ":" + index, file });
      }
      for (const [url, host] of linksIn(body?.text ?? message.text)) {
        result.links.push({ ...meta, key: message.id + ":" + url, url, host });
      }
    }
    return result;
  }, [group?.messages, me]);
  const visible = (item: SharedItem) => !item.expiresAt || item.expiresAt > now;
  const items = shared[tab].filter(visible);
  const photo = group && shared.media.find((item) => item.key === photoKey && visible(item));

  const viewFile = async (file: Attachment) => {
    if (isPdf(file)) return showPdf({ file });
    if (!file.e2e) return openFile(file);
    try {
      const uri = await decryptedUri(file, server, token);
      if (!uri) throw new Error("Unavailable");
      if (Platform.OS === "web") globalThis.open?.(uri, "_blank", "noopener,noreferrer");
      else if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: file.mime });
      else throw new Error("Unavailable");
    } catch { toast("Couldn't open this file", "error"); }
  };

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <Stack.Screen options={{ title: "Media, links and docs" }} />
      {!group ? (
        chats === null ? <ListSkeleton rows={4} /> : <Empty icon="people-outline" title="Group not found" />
      ) : (
        <View style={[styles.content, { maxWidth: 680 }]}>
          <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: c.card2 }]}>
            {TABS.map(({ id: key, label, icon }) => (
              <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
                onPress={() => setTab(key)}
                style={({ pressed }) => [styles.tab, { backgroundColor: tab === key ? c.card : pressed ? c.input : "transparent" }]}>
                <Ionicons name={icon} size={16} color={tab === key ? c.accentStrong : c.muted} />
                <T size={13} weight="700" color={tab === key ? c.text : c.muted}>{label}</T>
              </Pressable>
            ))}
          </View>
          <FlatList key={tab} data={items} keyExtractor={(item) => item.key} numColumns={tab === "media" ? 3 : 1}
            columnWrapperStyle={tab === "media" ? styles.columns : undefined}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 16, gap: 8 }}
            ListHeaderComponent={group.large ? <T size={12} muted>Showing items shared in recent messages.</T> : undefined}
            ListEmptyComponent={<Empty icon={selectedTab.icon} title={selectedTab.empty} />}
            renderItem={({ item }) => {
              if ("url" in item) return (
                <SharedRow icon="link-outline" title={item.host} detail={item.url} meta={item.author + " · " + dayDivider(item.createdAt)}
                  onPress={() => openExternalLink(item.url).catch(() => toast("Couldn't open the link", "error"))} />
              );
              const file = item.file;
              const image = file.mime.startsWith("image/");
              if (tab === "media") return (
                <Pressable accessibilityRole="button" accessibilityLabel={(image ? "View photo " : "Open video ") + file.name}
                  onPress={() => image ? setPhotoKey(item.key) : void viewFile(file)}
                  style={({ pressed }) => [styles.tile, { backgroundColor: c.card2, opacity: pressed ? 0.75 : 1 }]}>
                  {image ? <SharedImage file={file} /> : (
                    <View style={styles.video}>
                      <Ionicons name="play-circle-outline" size={30} color={c.accentStrong} />
                      <T size={11} muted numberOfLines={2} style={{ textAlign: "center" }}>{file.name}</T>
                    </View>
                  )}
                </Pressable>
              );
              return <SharedRow icon="document-text-outline" title={file.name}
                detail={file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(file.size / 1024)) + " KB"}
                meta={item.author + " · " + dayDivider(item.createdAt)} onPress={() => viewFile(file)} />;
            }} />
        </View>
      )}
      {photo && "file" in photo && (
        <Modal visible animationType="fade" onRequestClose={() => setPhotoKey(null)}>
          <ModalSafeArea style={{ backgroundColor: "#0b0d10" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 }}>
              <T color="#fff" numberOfLines={1} style={{ flex: 1 }}>{photo.file.name}</T>
              <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={() => setPhotoKey(null)} style={styles.close}>
                <Ionicons name="close" size={24} color="#fff" />
              </Pressable>
            </View>
            <View style={{ flex: 1 }}>
              <SharedImage key={photo.key} file={photo.file} full />
            </View>
          </ModalSafeArea>
        </Modal>
      )}
    </View>
  );
}

function SharedImage({ file, full }: { file: Attachment; full?: boolean }) {
  const remote = useFileSource(file);
  const decrypted = useDecryptedUri(file);
  const preview = looks(file).preview;
  const source = file.e2e ? (decrypted ? { uri: decrypted } : preview ? { uri: preview } : undefined) : remote;
  const { c } = useTheme();
  if (!source) return (
    <View style={styles.video}>
      <Ionicons name="image-outline" size={26} color={full ? "#fff" : c.muted} />
      {full && <T size={13} color="#fff">{decrypted === undefined ? "Opening photo…" : "Couldn't open photo"}</T>}
    </View>
  );
  return <Image source={source} accessibilityLabel={full ? file.name : undefined} style={StyleSheet.absoluteFill}
    blurRadius={file.e2e && !decrypted ? 2 : 0} resizeMode={full ? "contain" : "cover"} />;
}

function SharedRow({ icon, title, detail, meta, onPress }: {
  icon: "link-outline" | "document-text-outline"; title: string; detail: string; meta: string; onPress: () => unknown;
}) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.accentSoft : c.card, borderColor: c.border }]}>
      <View style={[styles.rowIcon, { backgroundColor: c.accentSoft }]}>
        <Ionicons name={icon} size={20} color={c.accentStrong} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <T size={15} weight="700" numberOfLines={1}>{title}</T>
        <T size={12} muted numberOfLines={1}>{detail}</T>
        <T size={11} muted numberOfLines={1}>{meta}</T>
      </View>
      <Ionicons name="open-outline" size={17} color={c.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, alignSelf: "center", width: "100%" },
  tabs: { flexDirection: "row", gap: 4, margin: 16, padding: 4, borderRadius: 17 },
  tab: { flex: 1, flexWrap: "wrap", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 44, padding: 6, borderRadius: 13 },
  columns: { gap: 6 },
  tile: { width: "32%", aspectRatio: 1, borderRadius: 12, overflow: "hidden" },
  video: { flex: 1, alignItems: "center", justifyContent: "center", gap: 5, padding: 5 },
  close: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, borderWidth: 1, padding: 12 },
  rowIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
