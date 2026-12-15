import { attachmentLabel } from "@/shared/chatList";
import { customerFilters, moreFilters } from "@/shared/customerFilters";
import { failedChatKeys } from "@/lib/outbox";
import { useChatSelection } from "./useChatSelection";
import { ChatPhoto } from "./ChatPhoto";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { listTime } from "@/lib/format";
import { plain } from "@/lib/chatFormat";
import { membersLabel, usePersonalChats } from "@/lib/people";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import type { Person } from "@/lib/types";
import { Badge, Button, Sheet as CreateSheet, Avatar, Chips, Empty, SearchBar, T } from "./ui";
import { HitRowView, SEARCH_FILTERS, SearchEmpty, hitRows, useGlobalSearch, type SearchType } from "./GlobalSearch";
import { msgText, useE2E } from "@/lib/e2e";
import { callLogText } from "@/lib/calls/format";
import { ALL, arrange, isMarkedUnread, unreadChats, type ChatRef } from "@/lib/chatList";
import { ChatActions, FolderTabs, DraftMark, RowMarks, SelectedTick, useChatPrefs, useFolderTab, type MenuChat } from "./ChatFolders";
import { confirm } from "./Confirm";
import { ListSkeleton } from "./Skeleton";
import { typingText, useTypingAll } from "@/lib/typing";

type Row = { draftId?: string; key: string; name: string; sub: string; right?: string; unread?: number; accent?: boolean; group?: boolean; community?: boolean; announcement?: boolean; at?: number; onPress: () => void; ref?: ChatRef; menu?: MenuChat };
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
  const customer = state?.scope === "customer";
  const {selection,setSelection,checked,toggleRow,clearing,clearSelected} = useChatSelection((r:Row)=>r.ref!,reload);
  const [filters,setFilters] = useState(false);
  const [more,setMore] = useState(false);
  const choices = [
    ["All chats","chatbubbles-outline"],["Unread","mail-unread-outline"],
    ["Personal","person-outline"],["Groups","people-outline"],
    ["Customers","chatbox-outline"],["Business","business-outline"],
    ["Support","headset-outline"],["Communities","megaphone-outline"]
  ] as const;
  const [filter,setFilter] = useState<string>("All chats");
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
      ...(chats ?? []).filter((ch) => !t || ch.with.name.toLowerCase().includes(t) || matchesChatUsername(t, ch.with.username)).map((ch): Row => {
        const last = ch.messages.at(-1);
        return { draftId:"pm:"+ch.with.id, key: ch.id, name: ch.with.name, unread: ch.unread, right: listTime(ch.lastMessageAt), at: ch.lastMessageAt, onPress: () => openPerson(ch.with, ch.id),
          ref: { kind: "pm", id: ch.id },
          menu: { kind: "pm", id: ch.id, name: ch.with.name, unread: ch.unread, canClear: true, block: blockOf(ch.with, !!ch.blocked || blocked.some((b) => b.id === ch.with.id)) },
          // a call: "Missed voice call", "Voice call · 4:12" (no "You:" in front)
          sub: last?.call ? callLogText(last.call, last.authorId === me?.id, false) : last ? `${last.authorId === me?.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : attachmentLabel(last.attachments)}` : "" };
      }),
      ...groups.filter((g) => !t || fuzzyScore(t, g.name) >= 0.55).map((g): Row => {
        const last = g.messages.at(-1);
        return { draftId:"group:"+g.id, key: g.id, name: g.name, group: true, announcement: !!g.announcement, unread: g.unread, right: listTime(g.lastMessageAt), at: g.lastMessageAt,
          ref: { kind: "group", id: g.id }, menu: { kind: "group", id: g.id, name: g.name, unread: g.unread, canClear: true },
          onPress: () => router.push({ pathname: "/people/group/[id]", params: { id: g.id } }),
          sub: !last ? membersLabel(g) : last.call ? callLogText(last.call, last.authorId === me?.id, true) : last.system ? last.text
            : `${last.authorId === me?.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : attachmentLabel(last.attachments)}` };
      }),
  ];
  if (customer && pinned && (!t || pinned.name.toLowerCase().includes(t))) {
    const ref = {kind:"conv",id:"support"} as const;
    chatRows.push({draftId:"support",key:"support", name:pinned.name, sub:pinned.sub, at:pinned.time ?? 0,
      right:pinned.time ? listTime(pinned.time) : undefined, unread:pinned.unread, onPress:pinned.onPress,
      ref, menu:{...ref,name:pinned.name,unread:pinned.unread ?? 0,canClear:true}});
  }
  const folderUnread = (f: string) => unreadChats(chatRows, ix, f, (r) => r.ref!, (r) => r.unread ?? 0);
  const allRows: Row[] = [
    ...(!customer && pinned && tab === ALL && (!t || pinned.name.toLowerCase().includes(t))
      ? [{ key: "pinned", name: pinned.name, sub: pinned.sub, right: pinned.time ? listTime(pinned.time) : undefined, unread: pinned.unread, accent: true, onPress: pinned.onPress }]
      : []),
    ...(!t && tab === ALL ? communities.map((cm): Row => ({ key: `cm-${cm.id}`, name: cm.name, community: true, right: "Community",
      sub: `📢 ${cm.groups.length - 1} group${cm.groups.length === 2 ? "" : "s"} · ${cm.memberCount} members`,
      onPress: () => router.push({ pathname: "/people/community/[id]", params: { id: cm.id } }) })) : []),
    // a search lists every match newest first; otherwise the folder tab's chats, pinned on top
    ...(t ? [...chatRows].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : arrange(chatRows, ix, tab, (r) => r.ref!, (r) => r.at ?? 0)),

  ];

  const matches = customerFilters(customer ? state : null,chats,groups,failedChatKeys());
  const rows = allRows.filter(r=>{
    if (selection && !r.ref) return false;
    if (t || filter==="All chats") return true;
    if (filter==="Unread") return !!r.unread || !!(r.ref && isMarkedUnread(ix,r.ref));
    if (filter==="Communities") return r.community || r.announcement;
    return !!r.ref && matches(r.ref,filter);
  });
  const action = {width:46,height:46,borderRadius:14,alignItems:"center",justifyContent:"center",borderWidth:StyleSheet.hairlineWidth,borderColor:c.border} as const;
  return (
    <View style={{flex:1,...screenSurface(c,c.card)}}>
      {customer && pinned && <Tabs.Screen options={{headerTitleStyle:{fontSize:24,fontWeight:"600"},headerRight:()=>(
        <View style={{flexDirection:"row",alignItems:"center",gap:6,paddingRight:12}}>
          {!selection && !t && <Pressable accessibilityRole="button" accessibilityLabel="Select chats" onPress={()=>setSelection([])} style={[action,{borderWidth:0}]}><Ionicons name="list-outline" size={24} color={c.text}/></Pressable>}

        </View>
      )}}/>}
      <View style={{ flexDirection:"row",alignItems:"center",marginHorizontal:14,marginTop:8,gap:8 }}>
        {selection ? <>
          <Pressable accessibilityLabel="Cancel selection" accessibilityRole="button" disabled={clearing} style={action} onPress={()=>setSelection(null)}><Ionicons name="close" size={22} color={c.text}/></Pressable>
          <T style={{flex:1}} weight="600">{selection.length} / 50 selected</T>
          <Pressable accessibilityRole="button" disabled={!selection.length || clearing} onPress={clearSelected} style={{minHeight:44,justifyContent:"center",opacity:selection.length?1:0.5}}>
            <T weight="600" color={c.accentStrong}>Clear selected</T>
          </Pressable>
        </> : <>
          <SearchBar value={q} onChange={changeSearch} placeholder="Search chats or people" autoFocus={autoFocus} autoCorrect={false} clearable style={{flex:1,marginHorizontal:0,marginTop:0,minHeight:46}} />
          {customer && !t && <>
            {!pinned && <Pressable accessibilityRole="button" accessibilityLabel="Select chats" style={action} onPress={()=>setSelection([])}><Ionicons name="checkbox-outline" size={22} color={c.text}/></Pressable>}
            <Pressable accessibilityRole="button" accessibilityLabel="Filter chats" style={[action,{backgroundColor:c.accentSoft,width:44}]} onPress={()=>setFilters(true)}><Ionicons name="options-outline" size={22} color={c.accentStrong}/></Pressable>
          </>}
        </>}
      </View>
      <CreateSheet open={filters} title="Filter chats" onClose={()=>setFilters(false)}>
        <Button title="New chat" icon="create-outline" onPress={()=>{setFilters(false);setCreating(true)}} />
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
          {choices.slice(0,6).map(([name,icon])=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:filter===name}} onPress={()=>{setFilter(name);setFilters(false)}}
            style={{flexBasis:"46%",flexGrow:1,minHeight:58,paddingHorizontal:10,alignItems:"center",flexDirection:"row",gap:6,borderWidth:1,borderRadius:16,borderColor:filter===name?c.accent:c.border,backgroundColor:filter===name?c.accentSoft:c.card}}>
            <Ionicons name={icon} size={19} color={c.accentStrong}/><T weight="600" style={{flex:1}} size={14}>{name}</T>
            {name==="Unread" && <Badge n={folderUnread(tab)}/>}
            {name===filter && <Ionicons name="checkmark" size={16} color={c.accentStrong}/>}
          </Pressable>)}
        </View>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:more}} onPress={()=>setMore(!more)} style={{borderTopWidth:1,borderColor:c.border,minHeight:48,flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
          <T weight="600">More filters</T><Ionicons name={more?"chevron-up":"chevron-down"} size={18} color={c.muted}/>
        </Pressable>
        {more && moreFilters.map(name=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:filter===name}} onPress={()=>{setFilter(name);setFilters(false)}}
          style={{minHeight:46,flexDirection:"row",alignItems:"center",gap:8,paddingHorizontal:12}}>
          <T style={{flex:1}} color={filter===name?c.accentStrong:c.text}>{name}</T>
          <T muted>{allRows.filter(r=>r.ref && matches(r.ref,name)).length}</T>
          {filter===name && <Ionicons name="checkmark" size={16} color={c.accentStrong}/>}
        </Pressable>)}
        <View style={{flexDirection:"row",gap:8}}>
          {choices.slice(6).map(([name,icon])=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:filter===name}} onPress={()=>{setFilter(name);setFilters(false)}} style={{flex:1,minHeight:48,flexDirection:"row",alignItems:"center",gap:6}}>
            <Ionicons name={icon} size={18} color={c.accentStrong}/><T size={14}>{name}</T>
          </Pressable>)}
        </View>
      </CreateSheet>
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
        {me?.username && <Text selectable style={{color:c.muted}}>Your username · @{me.username}</Text>}
        <ChatPhoto />
        <Pressable accessibilityRole="button" onPress={()=>{setCreating(false);router.push("/people?search=1")}} style={{minHeight:48,justifyContent:"center"}}><T weight="600" color={c.accentStrong}>Find people by name or @username</T></Pressable>
        {pinned && <Pressable accessibilityRole="button" onPress={()=>{setCreating(false);pinned.onPress()}} style={{minHeight:48,justifyContent:"center"}}><T weight="600">Chat with support</T></Pressable>}
        {([["people", "New group", "/people/new-group"], ["megaphone", "New community", "/people/new-community"]] as const).map(([icon, label, href]) => (
          <Pressable key={href} accessibilityRole="button" onPress={() => { setCreating(false); router.push(href); }} style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: pressed ? c.card2 : c.card })}>
            <View style={{ width: 42, height: 42, borderRadius: icon === "megaphone" ? 12 : 21, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" }}><Ionicons name={icon} size={20} color="#fff" /></View>
            <T size={15} weight="600">{label}</T>
          </Pressable>
        ))}
      </CreateSheet>}
      {!selection && <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />}
      {!selection && !t && filter!=="All chats" && <Pressable accessibilityRole="button" accessibilityLabel="Reset filter" onPress={()=>setFilter("All chats")} style={{alignSelf:"flex-start",padding:12,backgroundColor:c.accentSoft,borderRadius:22,marginLeft:12}}><T color={c.accentStrong} weight="600">{filter}  ×</T></Pressable>}
      {!chats && !pinned ? <ListSkeleton style={{ marginTop: 6 }} /> : (
        <FlatList
          data={rows}
          contentContainerStyle={{paddingBottom:88}}
          extraData={typingAll}
          style={{ marginTop: 6 }}
          keyExtractor={(r) => r.key}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={filter !== "All chats" && !t ? <Empty icon="filter-outline" title="No matching chats" text="Reset the filter to see all chats." /> : tab !== ALL && !t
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
              <Pressable accessibilityRole={selection?"checkbox":"button"} accessibilityState={selection?{checked:checked(r)}:undefined} onPress={selection?()=>toggleRow(r):r.onPress} onLongPress={!selection && r.menu ? () => setMenu(r.menu!) : undefined} delayLongPress={350}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 16, minHeight:76, backgroundColor: pressed || checked(r) || (menu && menu.id === r.ref?.id) ? c.accentSoft : c.card })}>
                <View style={{ paddingVertical: 10 }}>
                  <Avatar photo={r.ref?.kind === "pm" ? chats?.find(x => x.id === r.ref?.id)?.with.photo : groups.find(x => x.id === r.ref?.id)?.photo} name={r.name} size={50} square={r.community} icon={r.community || r.announcement ? "megaphone" : r.group ? "people" : undefined} />
                  {(checked(r) || (menu && r.ref && menu.id === r.ref.id)) && <SelectedTick />}
                </View>
                <View style={{ flex: 1, paddingVertical: 12, paddingRight: 16, gap: 5 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={16} numberOfLines={1} weight={r.accent || r.unread ? "700" : "600"} style={{ flex: 1 }}>{r.name}</T>
                    {!!r.right && <T size={12} color={r.right === "Message" || r.unread || (r.ref && isMarkedUnread(ix, r.ref)) ? c.accent : c.muted} weight={r.unread || r.right === "Message" ? "600" : "400"}>{r.right}</T>}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {r.draftId && <DraftMark id={r.draftId}/>}
                    {typingOf(r)
                      ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typingOf(r)}</T>
                      : <T size={14} color={r.unread?c.text:c.muted} numberOfLines={1} style={{ flex: 1 }}>{r.sub}</T>}
                    {r.ref && <RowMarks ix={ix} chat={r.ref} unread={r.unread ?? 0} />}
                    {!!r.unread && <View style={{ backgroundColor: c.primary, borderRadius: 10, minWidth: 20, height: 20, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 }}><T size={11} color={c.onPrimary} weight="700">{r.unread}</T></View>}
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
