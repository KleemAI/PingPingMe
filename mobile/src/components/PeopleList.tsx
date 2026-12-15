import { ChatPhoto } from "./ChatPhoto";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { listTime } from "@/lib/format";
import { plain } from "@/lib/chatFormat";
import { membersLabel, usePersonalChats } from "@/lib/people";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import type { Person } from "@/lib/types";
import { Sheet as CreateSheet, Avatar, Chips, Empty, SearchBar, T } from "./ui";
import { HitRowView, SEARCH_FILTERS, SearchEmpty, hitRows, useGlobalSearch, type SearchType } from "./GlobalSearch";
import { msgText, useE2E } from "@/lib/e2e";
import { callLogText } from "@/lib/calls/format";
import { ALL, arrange, isMarkedUnread, unreadChats, type ChatRef } from "@/lib/chatList";
import { ChatActions, FolderTabs, RowMarks, SelectedTick, useChatPrefs, useFolderTab, type MenuChat } from "./ChatFolders";
import { confirm } from "./Confirm";
import { ListSkeleton } from "./Skeleton";
import { typingText, useTypingAll } from "@/lib/typing";

type Row = { key: string; name: string; sub: string; right?: string; unread?: number; accent?: boolean; group?: boolean; community?: boolean; announcement?: boolean; at?: number; onPress: () => void; ref?: ChatRef; menu?: MenuChat };
/** A chat pinned at the top (the customer's chat with our team). */
export type Pinned = { name: string; sub: string; time?: number; unread?: number; onPress: () => void };

/**
 * WhatsApp-style chat list: username search, an optional pinned chat,
 * your personal chats, and — while searching — people you haven't chatted with yet.
 */
export function PeopleList({ pinned, autoFocus }: { pinned?: Pinned; autoFocus?: boolean }) {
  const { c } = useTheme();
  const { state, act } = useStore();
  const me = state?.me;
  const { chats, groups, communities, blocked, reload } = usePersonalChats();
  // pinned chats and folders (yours only; the web shows the same); long-press a chat for its menu
  const ix = useChatPrefs();
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useFolderTab(ix);
  const [menu, setMenu] = useState<MenuChat | null>(null);
  const blockOf = (p: Person, isBlocked: boolean) => ({
    blocked: isBlocked,
    run: async () => {
      if (isBlocked) { await act("pm.unblock", { userId: p.id }, `${p.name} unblocked`).then(reload).catch(() => {}); return; }
      if (!(await confirm({ title: `Block ${p.name}?`, message: "They won't be able to message you. They won't be told.", ok: "Block", danger: true }))) return;
      await act("pm.block", { userId: p.id }, `${p.name} blocked`).then(reload).catch(() => {});
    },
  });
  const { me: myDev } = useE2E(me?.id, []); // to show the last line of encrypted chats
  const [q, setQ] = useState("");
  const [type, setType] = useState<SearchType>("all");
  function changeSearch(next: string) {
    if (next.trimStart().startsWith("@") && !q.trimStart().startsWith("@")) setType("personal");
    setQ(next);
  }
  const { hits, searching: searchingAll, error: searchError } = useGlobalSearch(q, type);
  const serverSearch = q.trim().replace(/\s/g, "").length >= 2;

  const t = q.trim().toLowerCase();
  const typingAll = useTypingAll(); // "typing…" in a row replaces its last message while it lasts
  const typingOf = (r: Row) => (r.ref ? typingText(typingAll[`${r.ref.kind}:${r.ref.id}`] ?? [], r.ref.kind === "group") : null);
  const openPerson = (p: Person, chatId?: string) => router.push({
    pathname: "/people/[id]",
    params: chatId ? { id: chatId } : { id: "new", userId: p.id, name: p.name, role: p.role, hint: p.hint ?? "" },
  });
  const chatRows: Row[] = [
      ...(chats ?? []).filter((ch) => !t || matchesChatUsername(t, ch.with.username)).map((ch): Row => {
        const last = ch.messages.at(-1);
        return { key: ch.id, name: ch.with.name, unread: ch.unread, right: listTime(ch.lastMessageAt), at: ch.lastMessageAt, onPress: () => openPerson(ch.with, ch.id),
          ref: { kind: "pm", id: ch.id },
          menu: { kind: "pm", id: ch.id, name: ch.with.name, unread: ch.unread, canClear: true, block: blockOf(ch.with, !!ch.blocked || blocked.some((b) => b.id === ch.with.id)) },
          // a call: "Missed voice call", "Voice call · 4:12" (no "You:" in front)
          sub: last?.call ? callLogText(last.call, last.authorId === me?.id, false) : last ? `${last.authorId === me?.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : "📎 Attachment"}` : "" };
      }),
      ...groups.filter((g) => !t || fuzzyScore(t, g.name) >= 0.55).map((g): Row => {
        const last = g.messages.at(-1);
        return { key: g.id, name: g.name, group: true, announcement: !!g.announcement, unread: g.unread, right: listTime(g.lastMessageAt), at: g.lastMessageAt,
          ref: { kind: "group", id: g.id }, menu: { kind: "group", id: g.id, name: g.name, unread: g.unread, canClear: true },
          onPress: () => router.push({ pathname: "/people/group/[id]", params: { id: g.id } }),
          sub: !last ? membersLabel(g) : last.call ? callLogText(last.call, last.authorId === me?.id, true) : last.system ? last.text
            : `${last.authorId === me?.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : "📎 Attachment"}` };
      }),
  ];
  const folderUnread = (f: string) => unreadChats(chatRows, ix, f, (r) => r.ref!, (r) => r.unread ?? 0);
  const rows: Row[] = [
    ...(pinned && tab === ALL && (!t || pinned.name.toLowerCase().includes(t))
      ? [{ key: "pinned", name: pinned.name, sub: pinned.sub, right: pinned.time ? listTime(pinned.time) : undefined, unread: pinned.unread, accent: true, onPress: pinned.onPress }]
      : []),
    ...(!t && tab === ALL ? communities.map((cm): Row => ({ key: `cm-${cm.id}`, name: cm.name, community: true, right: "Community",
      sub: `📢 ${cm.groups.length - 1} group${cm.groups.length === 2 ? "" : "s"} · ${cm.memberCount} members`,
      onPress: () => router.push({ pathname: "/people/community/[id]", params: { id: cm.id } }) })) : []),
    // a search lists every match newest first; otherwise the folder tab's chats, pinned on top
    ...(t ? [...chatRows].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : arrange(chatRows, ix, tab, (r) => r.ref!, (r) => r.at ?? 0)),

  ];

  return (
    <View style={{ flex: 1, backgroundColor: c.card }}>
      <ChatPhoto />
      {me?.username && <View style={{ flexDirection: "row", gap: 5, paddingHorizontal: 16, paddingTop: 10 }}>
        <T muted size={12}>Your username</T>
        <Text selectable style={{ color: c.text, fontSize: 12, fontWeight: "600" }}>@{me.username}</Text>
      </View>}
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 10 }}>
        <SearchBar value={q} onChange={changeSearch} placeholder="Search @username or messages" autoFocus={autoFocus} autoCorrect={false} clearable style={{ flex: 1, marginHorizontal: 0, marginTop: 0 }} />
        {me?.role !== "reseller" && <Pressable accessibilityLabel="New chat" accessibilityRole="button" onPress={() => setCreating(true)}
          style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="add" size={26} color={c.onPrimary} />
        </Pressable>}
      </View>
      {serverSearch ? (
        <>
          <Chips items={SEARCH_FILTERS} value={type} onChange={setType} />
          <FlatList
            data={hitRows(hits ?? [])}
            keyExtractor={(r) => r.key}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<SearchEmpty searching={searchingAll || !hits} error={searchError} hint="To find someone, enter the @username shown on their Chats screen." />}
            renderItem={({ item }) => <HitRowView row={item} />}
          />
        </>
      ) : (<>
      {me?.role !== "reseller" && <CreateSheet open={creating} title="New chat" onClose={() => setCreating(false)}>
        {([["people", "New group", "/people/new-group"], ["megaphone", "New community", "/people/new-community"]] as const).map(([icon, label, href]) => (
          <Pressable key={href} accessibilityRole="button" onPress={() => { setCreating(false); router.push(href); }} style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: pressed ? c.card2 : c.card })}>
            <View style={{ width: 42, height: 42, borderRadius: icon === "megaphone" ? 12 : 21, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" }}><Ionicons name={icon} size={20} color="#fff" /></View>
            <T size={15} weight="600">{label}</T>
          </Pressable>
        ))}
      </CreateSheet>}
      <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />
      {!chats && !pinned ? <ListSkeleton style={{ marginTop: 6 }} /> : (
        <FlatList
          data={rows}
          extraData={typingAll}
          style={{ marginTop: 6 }}
          keyExtractor={(r) => r.key}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={tab !== ALL && !t
            ? <Empty icon="folder-open-outline" title="No chats in this folder" text="Long-press a chat in All and pick Add to folder." />
            : <Empty icon="people-outline" title={t ? "Nobody found" : "No chats yet"}
                text={t ? "Enter at least 2 characters of a username." : "Search by username above to start a chat."} />}
          ListFooterComponent={!t && blocked.length ? (
              <Pressable onPress={() => router.push("/people/blocked")} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 16, backgroundColor: pressed ? c.card2 : c.card })}>
                <Ionicons name="ban-outline" size={15} color={c.muted} />
                <T size={13} muted>Blocked contacts ({blocked.length})</T>
              </Pressable>
            ) : undefined}
          renderItem={({ item: r }) => (
            <View>
              <Pressable onPress={r.onPress} onLongPress={r.menu ? () => setMenu(r.menu!) : undefined} delayLongPress={350}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, backgroundColor: pressed || (menu && menu.id === r.ref?.id) ? c.card2 : c.card })}>
                <View style={{ paddingVertical: 10 }}>
                  <Avatar photo={r.ref?.kind === "pm" ? chats?.find(x => x.id === r.ref?.id)?.with.photo : groups.find(x => x.id === r.ref?.id)?.photo} name={r.name} size={50} square={r.community} icon={r.community || r.announcement ? "megaphone" : r.group ? "people" : undefined} />
                  {menu && r.ref && menu.id === r.ref.id && <SelectedTick />}
                </View>
                <View style={{ flex: 1, paddingVertical: 12, paddingRight: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border, gap: 3 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={16} numberOfLines={1} weight={r.accent ? "700" : "600"} style={{ flex: 1 }}>{r.name}</T>
                    {!!r.right && <T size={12} color={r.right === "Message" || r.unread || (r.ref && isMarkedUnread(ix, r.ref)) ? c.accent : c.muted} weight={r.unread || r.right === "Message" ? "600" : "400"}>{r.right}</T>}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {typingOf(r)
                      ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typingOf(r)}</T>
                      : <T size={14} muted numberOfLines={1} style={{ flex: 1 }}>{r.sub}</T>}
                    {r.ref && <RowMarks ix={ix} chat={r.ref} unread={r.unread ?? 0} />}
                    {!!r.unread && <View style={{ backgroundColor: c.accent, borderRadius: 10, minWidth: 20, height: 20, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 }}><T size={11} color="#fff" weight="700">{r.unread}</T></View>}
                  </View>
                </View>
              </Pressable>
            </View>
          )}
        />
      )}
      </>)}
      <ChatActions chat={menu} ix={ix} folder={tab} onClose={() => setMenu(null)} />
    </View>
  );
}
