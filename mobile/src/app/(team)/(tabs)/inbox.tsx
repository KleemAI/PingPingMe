import { mark } from "@/lib/startupTiming";
import { callLogText } from "@/lib/calls/format";
import { attachmentLabel, countInboxes } from "@/shared/chatList";
import { useChatSelection } from "@/components/useChatSelection";
import { createdContact } from "@/shared/invitations";
import { NewChatButton, ContactPicker } from "@/components/ContactPicker";
import { ChatPhoto } from "@/components/ChatPhoto";
import { indexMessages } from "@/shared/inbox";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import Sponsored from "@/components/Sponsored";
import { router, Tabs, useLocalSearchParams } from "expo-router";
import { teamInbox, directSearch } from "@/shared/contactPicker";
import { validPhone, indexCustomerAccounts, matches, newChatCandidates, searchTerm, type NewChat } from "@/lib/inboxSearch";
import { ShopThreads } from "@/components/ShopThreads";
import { membersLabel, usePersonalChats } from "@/lib/people";
import { Ionicons } from "@expo/vector-icons";
import { useTeam } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import type { Contact, Person, ContactType, Conversation, GroupChat, PersonalChat } from "@/lib/types";
import { CONV_STATUS, PRIORITY, isUnanswered, listTime } from "@/lib/format";
import { ChatHeaderActions, Avatar, Badge, Chips, Empty, Input, Button, Pill, SearchBar, Sheet, StatusPill, T } from "@/components/ui";
import { Ticks } from "@/components/Thread";
import { plain } from "@/lib/chatFormat";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import { HitRowView, SEARCH_FILTERS, SearchEmpty, hitRows, useGlobalSearch, type SearchType } from "@/components/GlobalSearch";
import { msgText, useE2E } from "@/lib/e2e";
import { typingText, useTypingAll } from "@/lib/typing";
import { arrange, hasUnread, isMarkedUnread, unreadChats, type ChatRef } from "@/lib/chatList";
import { ChatActions, FolderTabs, DraftMark, RowMarks, SelectedTick, useChatPrefs, useFolderTab, type MenuChat } from "@/components/ChatFolders";
import { confirm } from "@/components/Confirm";
import { ListSkeleton } from "@/components/Skeleton";

type F = "open" | "mine" | "unassigned" | "unread" | "unanswered" | "waiting_customer" | "waiting_reseller" | "resolved" | "failed" | "all" | "blocked";

export default function Inbox() {
  const { c } = useTheme();
  const { db, me, now, act } = useTeam();
  const params = useLocalSearchParams<{ kind?: ContactType; filter?: F }>();
  const [scope, setKind] = useState<ContactType | "all" | "personal" | "groups">(params.kind ?? "all");
  const combined = scope === "all";
  const kind = scope === "business" ? "business" : "customer";
  const [filter, setFilter] = useState<F>(params.filter ?? "all");
  const [q, setQ] = useState("");
  const [create, setCreate] = useState(false);
  const [filters, setFilters] = useState(false);
  const [sim, setSim] = useState(false);
  const [routeFilter, setRouteFilter] = useState({ kind: params.kind, filter: params.filter });
  if (params.kind !== routeFilter.kind || params.filter !== routeFilter.filter) {
    setRouteFilter({ kind: params.kind, filter: params.filter });
    if (params.kind) setKind(params.kind);
    if (params.filter) setFilter(params.filter);
  }

  const contacts = useMemo(() => new Map(db.contacts.map(x => [x.id, x])), [db.contacts]);
  const ix = useChatPrefs();
  const { latest, failedIds } = useMemo(() => indexMessages(db.messages), [db.messages]);
  const contact = (cv: Conversation) => contacts.get(cv.contactId)!;
  const company = (cv: Conversation) => db.companies.find((x) => x.id === contact(cv).companyId);
  const failed = (cv: Conversation) => failedIds.has(cv.id);
  // "failed" and "unanswered" are cross-inbox filters from the overview
  const base = db.conversations.filter((cv) => filter === "failed" || filter === "unanswered" || combined || contact(cv)?.type === scope);
  // contacts blocked team-wide stay out of every filter except "Blocked" (search still finds them)
  const isBlocked = (cv: Conversation) => !!contact(cv)?.blockedAt;
  const match = (cv: Conversation, f: F) => {
    if (f === "blocked") return isBlocked(cv);
    if (isBlocked(cv)) return false;
    switch (f) {
      case "open": return cv.status !== "resolved";
      case "mine": return cv.assigneeId === me.id && cv.status !== "resolved";
      case "unassigned": return !cv.assigneeId && cv.status !== "resolved";
      case "unread": return hasUnread(ix, "conv", cv);
      case "unanswered": return isUnanswered(db, cv.id, now);
      case "failed": return failed(cv);
      case "all": return true;
      default: return cv.status === f;
    }
  };
  const term = useMemo(() => searchTerm(q), [q]);
  const customerByContact = useMemo(() => indexCustomerAccounts(db.customers), [db.customers]);
  const [stype, setStype] = useState<SearchType>("all");
  const work = teamInbox(scope, filter, term.text, stype);
  const showPersonal = !work && (combined || scope === "personal");
  const showGroups = !work && (combined || scope === "groups");
  const list = useMemo(() => {
    if (!work) return [];
    // a search looks through every chat of this inbox, like WhatsApp — the filter chips apply only without a search
    const pool = term.text ? db.conversations.filter((cv) => combined || contact(cv)?.type === scope) : base.filter((cv) => match(cv, filter));
    return pool.filter((cv) => {
      if (!term.text) return true;
      const ct = contact(cv);
      const customerMatch = matchesChatUsername(term.text, customerByContact.get(ct.id)?.username);
      const contactMatch = matches(term, { name: ct.name, phone: ct.phone, email: ct.email, company: company(cv)?.name });
      return customerMatch || contactMatch || db.messages.some((m) => m.conversationId === cv.id && m.text.toLowerCase().includes(term.text));
    }).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [work, db, scope, combined, filter, term, now, customerByContact, ix]); // eslint-disable-line react-hooks/exhaustive-deps
  // people found by the search who have no chat yet (contacts and app customers)
  const fresh = useMemo(() => work
    ? [...newChatCandidates(db, kind, term), ...(combined ? newChatCandidates(db, "business", term) : [])]
    : [], [work, db, kind, term, combined]);
  // group chats live in the Customer inbox too (customers and the team together)
  const { chats: personal, shopChats, groups, reload } = usePersonalChats();
  useEffect(() => { if (personal) mark("rows"); }, [personal]);
  const typingByChat = useTypingAll();
  // offline / a failed request: stop waiting for them after a while and show what we have
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGaveUp(true), 8000); return () => clearTimeout(t); }, []);
  const { me: myDev } = useE2E(me.id, []); // last line of encrypted groups
  // search filter chips: All · Business · Personal · Groups · Community · P2P
  const searchingNow = term.text.replace(/\s/g, "").length >= 2;
  const { hits, searching, error: searchError } = useGlobalSearch(q, stype);
  const serverOnly = searchingNow && stype !== "all" && stype !== "business";
  const localPeople = useMemo(() => showPersonal && term.text && stype === "all"
    ? directSearch(personal, db, term.text, hits) : [], [showPersonal, term.text, stype, personal, db, hits]);
  const matchedConversations = new Set(list.map((cv) => cv.id));
  const extra = searchingNow ? [...(hits ?? []), ...localPeople].filter((h) => {
    if (h.type === "business") return work && (combined || h.target.inbox === kind) && !matchedConversations.has(h.target.conversationId);
    if (stype !== "all" || work) return false;
    if (h.type === "person") return true;
    return h.type === "personal" || h.type === "community" || h.type === "p2p" || (h.type === "group" && h.id.startsWith("m:"));
  }) : [];
  const shownGroups = !showGroups || (searchingNow && stype === "business") ? [] : groups.filter((g) => term.text
    ? fuzzyScore(term.text, g.name) >= 0.55 || g.members.some((m) => matchesChatUsername(term.text, m.username)) /* large groups list only a page of members */
    : filter === "open" || filter === "all" || (filter === "unread" && hasUnread(ix, "group", g)));
  // personal chats too, like WhatsApp: one list, the latest chat on top (a search finds people through the results below)
  const shownChats = !showPersonal || term.text ? [] : (personal ?? []).filter((pc) => pc.messages.length > 0 &&
    (filter === "open" || filter === "all" || (filter === "unread" && hasUnread(ix, "pm", pc))));
  type Item = { id: string; at: number; cv?: Conversation; g?: GroupChat; pc?: PersonalChat };
  // pinned chats and folders (yours only; the web shows the same); long-press a chat for its menu
  const [tab, setTab] = useFolderTab(ix);
  const [menu, setMenu] = useState<MenuChat | null>(null);
  const refOf = (x: Item): ChatRef => ({ kind: x.pc ? "pm" : x.g ? "group" : "conv", id: x.id });
  const unreadOf = (x: Item) => (x.pc ?? x.g ?? x.cv)!.unread;
  const rowsAll: Item[] = [
    ...list.map((cv) => ({ id: cv.id, at: cv.lastMessageAt, cv })),
    ...shownGroups.map((g) => ({ id: g.id, at: g.lastMessageAt, g })),
    ...shownChats.map((pc) => ({ id: pc.id, at: pc.lastMessageAt, pc })),
  ];
  // a search lists every match newest first; otherwise the folder tab's chats, pinned on top
  const showShops = !term.text && combined && filter === "all" && shopChats.length > 0;
  const rows = term.text ? rowsAll.sort((a, b) => b.at - a.at) : arrange(rowsAll, ix, tab, refOf, (x) => x.at);
  // folder badges: unread chats of this inbox (blocked contacts left out)
  const allChats: Item[] = [
    ...db.conversations.filter((cv) => !isBlocked(cv)).map((cv) => ({ id: cv.id, at: cv.lastMessageAt, cv })),
    ...groups.map((g) => ({ id: g.id, at: g.lastMessageAt, g })),
    ...(personal ?? []).filter((pc) => pc.messages.length > 0).map((pc) => ({ id: pc.id, at: pc.lastMessageAt, pc })),
  ];
  const folderPool = allChats.filter(row =>
    row.pc ? showPersonal : row.g ? showGroups : work && (combined || contact(row.cv!)?.type === scope));
  const folderUnread = (f: string) => unreadChats(folderPool, ix, f, refOf, unreadOf);
  const blockPerson = (p: Person, off: boolean) => ({
    blocked: off,
    run: async () => {
      if (off) { await act("pm.unblock", { userId: p.id }, `${p.name} unblocked`).then(reload).catch(() => {}); return; }
      if (!(await confirm({ title: `Block ${p.name}?`, message: "They won't be able to message you. They won't be told.", ok: "Block", danger: true }))) return;
      await act("pm.block", { userId: p.id }, `${p.name} blocked`).then(reload).catch(() => {});
    },
  });
  const blockContact = (ct: Contact) => ({
    blocked: !!ct.blockedAt,
    run: async () => {
      if (ct.blockedAt) { await act("contact.unblock", { contactId: ct.id }, `${ct.name} unblocked`).catch(() => {}); return; }
      if (!(await confirm({ title: `Block ${ct.name}?`, message: "Their new messages won't reach the inbox and nobody on the team gets notified. They won't be told.", ok: "Block", danger: true }))) return;
      await act("contact.block", { contactId: ct.id }, `${ct.name} blocked`).catch(() => {});
    },
  });
  const menuOf = (x: Item): MenuChat => {
    if (x.pc) return { kind: "pm", id: x.id, name: x.pc.with.name, unread: x.pc.unread, canClear: true, block: blockPerson(x.pc.with, !!x.pc.blocked) };
    if (x.g) return { kind: "group", id: x.id, name: x.g.name, unread: x.g.unread, canClear: true };
    const ct = contact(x.cv!);
    return { kind: "conv", id: x.id, name: company(x.cv!)?.name ?? ct.name, unread: x.cv!.unread, block: blockContact(ct) };
  };
  const {selection,setSelection,checked,toggleRow,clearing,clearSelected} = useChatSelection(refOf,reload);
  const selected = (x: Item) => checked(x) || menu?.id === x.id;
  const [starting, setStarting] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const startChat = async (n: NewChat) => {
    setStarting(n.key);
    try {
      const id = (await (n.userId ? act("customer.chat", { id: n.userId }) : act("conv.start", { contactId: n.contactId }))) as string;
      setQ("");
      router.push(`/chat/${id}`);
    } catch { /* toast shown */ } finally { setStarting(null); }
  };

  const categories = { all: "All chats", personal: "Personal", customer: "Customers", business: "Business", groups: "Groups" } as const;
  const [businessForm, setBusinessForm] = useState(false);
  const chips: { id: F; label: string; count?: number }[] = (["open", "mine", "unassigned", "unread", "unanswered", "waiting_customer", "waiting_reseller", "resolved", "failed", "all", "blocked"] as F[]).map((id) => ({
    id, label: { open: "Open", mine: "Mine", unassigned: "Unassigned", unread: "Unread", unanswered: "Unanswered", waiting_customer: "Waiting on customer", waiting_reseller: "Waiting on reseller", resolved: "Resolved", failed: "Failed sends", all: "All", blocked: "Blocked" }[id],
    count: id === "unread" ? unreadChats(allChats.filter(row => !row.cv), ix, tab, refOf, unreadOf) : ["open", "mine", "blocked"].includes(id) ? db.conversations.filter((cv) => match(cv, id)).length : undefined,
  }));
  const [more,setMore] = useState(false);
  const current = combined ? filter : scope;
  const workUnread = countInboxes(ix, db, null, []);
  const quick = [
    {id:"all",label:"All chats",icon:"chatbubbles-outline"}, {id:"unread",label:"Unread",icon:"mail-unread-outline"},
    {id:"personal",label:"Personal",icon:"person-outline"}, {id:"groups",label:"Groups",icon:"people-outline"},
    {id:"customer",label:"Customers",icon:"chatbox-outline"}, {id:"business",label:"Business",icon:"business-outline"},
  ] as const;
  function choose(id:typeof quick[number]["id"]) {
    setKind(id==="unread" ? "all" : id);
    setFilter(id==="unread" ? id : "all");
    setFilters(false);
  }
  const rowSurface = { backgroundColor: c.surface, borderColor: c.border };

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.card) }}>
      <Tabs.Screen options={{ headerRight: () => (
        <ChatHeaderActions onSelect={!selection && !term.text ? () => setSelection([]) : undefined} />
      ) }} />
      {selection ? <View style={styles.searchRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel selection" disabled={clearing} onPress={()=>setSelection(null)} style={styles.incomingButton}><Ionicons name="close" size={22} color={c.text}/></Pressable>
        <T style={{flex:1}} weight="600">{selection.length} / 50 selected</T>
        <Pressable accessibilityRole="button" disabled={clearing || !selection.length} onPress={clearSelected} style={{minHeight:44,justifyContent:"center",opacity:selection.length ? 1 : 0.5}}>
          <T color={c.accentStrong} weight="600">Clear selected</T>
        </Pressable>
      </View> : <View style={styles.searchRow}>
        <SearchBar value={q} onChange={setQ} placeholder="Search chats or people" autoCorrect={false} clearable style={styles.searchField} />
        {!term.text && <>
          <Pressable onPress={() => {setMore(!quick.some(t=>t.id===current)); setFilters(true);}} accessibilityRole="button" accessibilityLabel="Filter chats"
            style={[styles.incomingButton, {borderColor:c.border, backgroundColor:c.accentSoft}]}>
            <Ionicons name="options-outline" size={22} color={c.accentStrong}/>
          </Pressable>
        </>}
      </View>}
      <Sheet open={filters} onClose={() => setFilters(false)} title="Filter chats">
        <Button title="New chat" icon="create-outline" onPress={()=>{setFilters(false);setCreate(true)}} />
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
          {quick.map(({id,icon,label}) => {
            const active = current === id;
            return <Pressable key={id} accessibilityRole="button" accessibilityState={{selected:active}}
              onPress={()=>choose(id)} style={{flexBasis:"46%",flexGrow:1,minHeight:58,paddingHorizontal:10,alignItems:"center",flexDirection:"row",gap:6,borderWidth:1,borderRadius:16,borderColor:active?c.accent:c.border,backgroundColor:active?c.accentSoft:c.card}}>
              <Ionicons name={icon} size={19} color={c.accentStrong}/>
              <T style={{flex:1}} size={14} weight="600" color={active?c.accentStrong:c.text}>{label}</T>
              {(id==="customer" || id==="business") && <Badge n={workUnread[id]}/>}
              {id==="unread" && <Badge n={chips.find(t=>t.id==="unread")?.count ?? 0}/>}
              {active && <Ionicons name="checkmark" size={16} color={c.accentStrong}/>}
            </Pressable>
          })}
        </View>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:more}} onPress={()=>setMore(!more)} style={{borderTopWidth:1,borderColor:c.border,minHeight:48,flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
          <T weight="600">More filters</T><Ionicons name={more?"chevron-up":"chevron-down"} size={18} color={c.muted}/>
        </Pressable>
        {more && chips.filter(chip => ["open", "mine", "blocked"].includes(chip.id)).map(({id,label,count})=>(
          <Pressable key={id} accessibilityRole="button" accessibilityState={{selected:filter===id}} onPress={()=>{setKind("all");setFilter(id);setFilters(false);}}
            style={{minHeight:44,flexDirection:"row",alignItems:"center",gap:12,paddingHorizontal:12,borderRadius:12,backgroundColor:filter===id?c.accentSoft:c.card}}>
            <T style={{flex:1}}>{label}</T>
            {count !== undefined && <T muted>{count}</T>}
            {filter===id && <Ionicons name="checkmark" size={20} color={c.accentStrong}/>}
          </Pressable>
        ))}
      </Sheet>
      {create && <ContactPicker chats={personal} db={{...db,directOnly:!work}} close={()=>setCreate(false)}
        newContact={()=>{setCreate(false);setAdding(true)}}
        openContact={entry=>{
          setCreate(false);
          if ("person" in entry) {
            const p=entry.person;
            if (p.shopOnly) router.push({ pathname: "/p2p/shop-chat/[id]", params: { id: p.id } });
            else router.push({pathname:"/people/[id]",params:entry.chatId?{id:entry.chatId}:{id:"new",userId:p.id,name:p.name,role:p.role,catalog:p.hasCatalog?"1":""}});
          } else if(entry.conversationId) router.push({pathname:"/chat/[id]",params:{id:entry.conversationId}});
          else void startChat({key:entry.id,name:entry.name,sub:entry.subtitle,contactId:entry.contactId,app:false});
        }}
        more={<>
          <ChatPhoto/>
          {combined && <Button title="New business contact" icon="business-outline" onPress={()=>{setCreate(false);setBusinessForm(true);setAdding(true)}}/>}
          {__DEV__ && process.env.EXPO_PUBLIC_CHAT_DEV_TOOLS==="1" && <Button title="Simulate incoming message" onPress={()=>{setCreate(false);setSim(true)}}/>}
        </>}/>}
      {selection ? null : searchingNow ? <Chips items={SEARCH_FILTERS} value={stype} onChange={setStype} /> : <>
        <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />
        {(!combined || filter !== "all") && <Pressable onPress={() => choose("all")} accessibilityLabel="Reset filter" accessibilityRole="button" style={{ paddingHorizontal:16,minHeight:44,justifyContent:"center",alignSelf:"flex-start",marginHorizontal:12,marginBottom:6,borderRadius:24,backgroundColor:c.accentSoft }}>
          <T weight="600" color={c.accentStrong}>{combined ? chips.find(x => x.id === filter)?.label : categories[scope]}  ×</T>
        </Pressable>}
      </>}
      {/* personal chats and groups (another request) are still on the way: rows, not a list that's missing its newest
          chats and then reshuffles when they arrive */}
      {kind === "customer" && personal === null && !gaveUp && !term.text ? <ListSkeleton style={{ marginTop: 6 }} /> : serverOnly ? (
        <FlatList data={hitRows(hits ?? [])} keyExtractor={(r) => r.key} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<SearchEmpty searching={searching || !hits} error={searchError} />} renderItem={({ item }) => <HitRowView row={item} />} />
      ) : (
      <FlatList
        data={rows}
        keyExtractor={(x) => x.id}
        extraData={typingByChat}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={!term.text && combined && filter === "all" ? <>{!selection && <Sponsored slot="all-chats" />}{showShops && <ShopThreads threads={shopChats} />}</> : undefined}
        ListEmptyComponent={showShops || fresh.length || extra.length ? undefined : kind === "business" && term.digits.length >= 8
          ? <View style={{ padding: 24, gap: 10, alignItems: "center" }}>
              <T muted>Nobody with this number yet.</T>
              <Button icon="person-add-outline" title={`Add ${q.trim()} as a new ${kind === "business" ? "contact" : "customer"}`} onPress={() => setAdding(true)} />
            </View>
          : filter === "blocked" && !term.text
            ? <Empty icon="ban-outline" title="No blocked customers" text="Block a contact from the ⋮ menu in their chat. Their new messages won't reach the inbox." />
            : <Empty icon="chatbubbles-outline" title="Nothing here" text={term.text ? searchError ?? (searching ? "Searching…" : "No chat matches your search.") : "Try another filter."} />}
        ListFooterComponent={fresh.length || extra.length ? (
          <View>
            {extra.length > 0 && <T size={12} weight="700" color={c.accentStrong} style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 4 }}>OTHER MATCHES</T>}
            {hitRows(extra).filter((x) => x.hit).map((x) => <HitRowView key={x.key} row={x} />)}
            {fresh.length > 0 && <>
            <T size={12} weight="700" color={c.accentStrong} style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 4 }}>START A NEW CHAT</T>
            {fresh.map((n) => (
              <Pressable key={n.key} disabled={!!starting} onPress={() => startChat(n)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, backgroundColor: pressed ? c.card2 : c.card, opacity: starting && starting !== n.key ? 0.6 : 1 })}>
                <View style={{ paddingVertical: 10 }}><Avatar name={n.name} size={50} /></View>
                <View style={{ flex: 1, paddingVertical: 14, paddingRight: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border, gap: 2 }}>
                  <T size={16} numberOfLines={1}>{n.name}</T>
                  <T size={13} muted numberOfLines={1}>{n.sub}</T>
                </View>
                <T size={13} weight="600" color={c.accent} style={{ paddingRight: 14 }}>{starting === n.key ? "…" : n.app ? "Chat in app" : "Message"}</T>
              </Pressable>
            ))}
            </>}
          </View>
        ) : undefined}
        renderItem={({ item }) => {
          if (item.pc) {
            const pc = item.pc;
            const last = pc.messages.at(-1);
            const typing = pc.blocked ? null : typingText(typingByChat[`pm:${pc.id}`] ?? [], false);
            return (
              <Pressable accessibilityRole={selection?"checkbox":"button"} accessibilityState={selection?{checked:checked(item)}:undefined} onPress={() => selection ? toggleRow(item) : router.push({ pathname: "/people/[id]", params: { id: pc.id } })} onLongPress={selection ? undefined : () => setMenu(menuOf(item))} delayLongPress={350}
                style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.accentSoft }]}>
                <View><Avatar photo={pc.with.photo} name={pc.with.name} size={50} />{selected(item) && <SelectedTick />}</View>
                <View style={styles.chatContent}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={16} weight={pc.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{pc.with.name}</T>
                    <T size={12} color={pc.unread || isMarkedUnread(ix, refOf(item)) ? c.accentStrong : c.muted} weight={pc.unread ? "600" : "400"}>{listTime(pc.lastMessageAt)}</T>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <DraftMark id={"pm:"+pc.with.id}/>
                    {typing ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typing}</T> : <T size={14} color={pc.unread?c.text:c.muted} numberOfLines={1} style={{ flex: 1 }}>{last?.call && !last.deleted ? callLogText(last.call,last.authorId===me.id,false) : last ? `${last.authorId === me.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : attachmentLabel(last.attachments)}` : ""}</T>}
                    <RowMarks ix={ix} chat={refOf(item)} unread={pc.unread} />
                    <Badge n={pc.unread} />
                  </View>
                </View>
              </Pressable>
            );
          }
          if (item.g) {
            const g = item.g;
            const last = g.messages.at(-1);
            const typing = typingText(typingByChat[`group:${g.id}`] ?? [], true);
            return (
              <Pressable accessibilityRole={selection?"checkbox":"button"} accessibilityState={selection?{checked:checked(item)}:undefined} onPress={() => selection ? toggleRow(item) : router.push({ pathname: "/people/group/[id]", params: { id: g.id } })} onLongPress={selection ? undefined : () => setMenu(menuOf(item))} delayLongPress={350}
                style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.accentSoft }]}>
                <View><Avatar photo={g.photo} name={g.name} size={50} icon={g.announcement ? "megaphone" : "people"} />{selected(item) && <SelectedTick />}</View>
                <View style={styles.chatContent}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={16} weight={g.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{g.name}</T>
                    <T size={12} color={g.unread || isMarkedUnread(ix, refOf(item)) ? c.accentStrong : c.muted} weight={g.unread ? "600" : "400"}>{listTime(g.lastMessageAt)}</T>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <DraftMark id={"group:"+g.id}/>
                    {typing ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typing}</T> : <T size={14} color={g.unread?c.text:c.muted} numberOfLines={1} style={{ flex: 1 }}>{!last ? membersLabel(g) : last.call && !last.deleted ? callLogText(last.call,last.authorId===me.id,true) : last.system ? last.text : `${last.authorId === me.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : attachmentLabel(last.attachments)}`}</T>}
                    <RowMarks ix={ix} chat={refOf(item)} unread={g.unread} />
                    <Badge n={g.unread} />
                  </View>
                </View>
              </Pressable>
            );
          }
          const cv = item.cv!;
          const ct = contact(cv);
          const co = company(cv);
          const last = latest.get(cv.id);
          const owner = db.users.find((u) => u.id === cv.assigneeId);
          const blocked = !!ct.blockedAt;
          return (
            <Pressable accessibilityRole={selection?"checkbox":"button"} accessibilityState={selection?{checked:checked(item)}:undefined} onPress={() => selection ? toggleRow(item) : router.push(`/chat/${cv.id}`)} onLongPress={selection ? undefined : () => setMenu(menuOf(item))} delayLongPress={350}
              style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.accentSoft }]}>
              <View><Avatar name={co?.name ?? ct.name} size={50} /><View style={{position:"absolute",right:-3,bottom:-1,backgroundColor:c.card,borderRadius:12,padding:3}}><Ionicons name={ct.type==="business"?"business-outline":"person-outline"} color={c.accentStrong} size={14}/></View>{selected(item) && <SelectedTick />}</View>
              <View style={styles.chatContent}>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                  <T size={16} weight={cv.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{co ? co.name : ct.name} · {cv.channel}</T>
                  <T size={12} color={cv.unread || isMarkedUnread(ix, refOf(item)) ? c.accentStrong : c.muted} weight={cv.unread ? "600" : "400"}>{listTime(cv.lastMessageAt)}</T>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <DraftMark id={"conv:"+cv.id}/>
                  {failed(cv) ? <Ionicons name="alert-circle" size={14} color={c.danger} /> : last?.direction === "out" && last.audience === "customer" ? <Ticks m={last} size={15} /> : null}
                  <T size={14} muted numberOfLines={1} style={{ flex: 1 }}>{last?.deleted ? "🚫 This message was deleted" : last?.audience === "internal" ? `📝 ${plain(last.text)}` : last ? plain(last.text) || (last.viewOnce ? "View-once media" : attachmentLabel(last.attachments)) : (ct.type==="business"?"Business":"Customer")+" · "+cv.channel}</T>
                  <RowMarks ix={ix} chat={refOf(item)} unread={cv.unread} />
                  <Badge n={cv.unread} />
                </View>
                {(blocked || cv.status!=="open" || cv.priority!=="normal" || cv.labels.length>0) && <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 }}>
                  {blocked ? <Pill tone="gray" icon="ban-outline" label="Blocked" /> : cv.status!=="open" && <StatusPill meta={CONV_STATUS[cv.status]} />}
                  {!blocked && cv.priority !== "normal" && <StatusPill meta={PRIORITY[cv.priority]} />}
                  {cv.labels.map((id) => { const l = db.settings.labels.find((x) => x.id === id); return l ? <Ionicons key={id} name="pricetag" size={12} color={l.color} /> : null; })}
                  {blocked
                    ? <Button small variant="outline" title="Unblock" style={{ marginLeft: "auto" }} onPress={() => act("contact.unblock", { contactId: ct.id }, `${ct.name} unblocked`).catch(() => {})} />
                    : owner && <T size={11.5} muted style={{ marginLeft: "auto" }}>{owner.name.split(" ")[0]}</T>}
                </View>}
              </View>
            </Pressable>
          );
        }}
      />
      )}

      {__DEV__ && <SimulateSheet open={sim} onClose={() => setSim(false)} />}
      <ChatActions chat={menu} ix={ix} folder={tab} onClose={() => setMenu(null)} />
      {!selection && !term.text && <NewChatButton onPress={()=>setCreate(true)}/>}
      <NewContactSheet key={adding ? "creating" : "closed"} open={adding} onClose={() => {setAdding(false); setBusinessForm(false);}} kind={businessForm ? "business" : kind} phone={term.digits.length >= 8 ? q.trim() : ""} onCreated={(id) => { setQ(""); router.push(`/chat/${id}`); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  searchRow: { flexDirection: "row", alignItems: "center", marginHorizontal: 14, marginTop: 8, gap: 8 },
  searchField: { flex: 1, marginHorizontal: 0, marginTop: 0, minHeight: 46 },
  incomingButton: { width: 46, height: 46, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  listContent: { paddingBottom: 88 },
  chatRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight:76 },
  chatContent: { flex: 1, minWidth: 0, gap: 5 },
});

/** New contact typed into the search (by phone number) → its chat opens. */
function NewContactSheet({ open, onClose, kind, phone, onCreated }: { open: boolean; onClose: () => void; kind: ContactType; phone: string; onCreated: (id: string) => void }) {
  const { c } = useTheme();
  const { act, toast } = useTeam();
  const [f, setF] = useState({ name: "", phone, email: "", city: "" });

  return (
    <Sheet open={open} onClose={onClose} title={kind === "business" ? "New business contact" : "New customer"}>
      <Input label="Name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} />
      <Input label="Phone (with country code)" value={f.phone} onChangeText={(v) => setF({ ...f, phone: v })} keyboardType="phone-pad" />
      {!!f.phone && !validPhone(f.phone) && <T size={13} color={c.danger}>Enter 8–15 digits including country code, e.g. +91 98765 43210.</T>}
      {kind === "customer" && <T muted size={13}>Private until assigned. Add an email to invite this customer to set a password within 24 hours.</T>}
      <Input label="Email (optional)" value={f.email} onChangeText={(v) => setF({ ...f, email: v })} keyboardType="email-address" autoCapitalize="none" />
      <Input label="City (optional)" value={f.city} onChangeText={(v) => setF({ ...f, city: v })} />
      <T muted size={12}>On WhatsApp, the first message to a new contact must use an approved template and the contact’s consent.</T>
      <Button title="Create and open team inbox" disabled={!f.name.trim() || !validPhone(f.phone)} onPress={async () => {
        const id = createdContact(await act("contact.create", { ...f, type: kind, reportInvitation: true }).catch(() => null), toast);
        if (id) { onClose(); onCreated(id); }
      }} />
    </Sheet>
  );
}

function SimulateSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { act } = useTeam();
  const [f, setF] = useState({ from: "+919876501234", name: "Rohan Mehta", text: "Hi, do you have wireless earbuds in stock?" });
  return (
    <Sheet open={open} onClose={onClose} title="Simulate incoming message">
      <T muted size={13}>Stands in for the WhatsApp webhook until the live channel is connected.</T>
      <Input label="From phone" value={f.from} onChangeText={(v) => setF({ ...f, from: v })} keyboardType="phone-pad" />
      <Input label="Profile name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} />
      <Input label="Message" multiline value={f.text} onChangeText={(v) => setF({ ...f, text: v })} />
      <Button title="Receive message" onPress={async () => { await act("inbound.simulate", f, "Message received"); onClose(); }} />
    </Sheet>
  );
}
