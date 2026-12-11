import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { indexCustomerAccounts, matches, newChatCandidates, searchTerm, type NewChat } from "@/lib/inboxSearch";
import { membersLabel, usePersonalChats } from "@/lib/people";
import { Ionicons } from "@expo/vector-icons";
import { useTeam } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import type { ContactType, Conversation, GroupChat, PersonalChat } from "@/lib/types";
import { CONV_STATUS, PRIORITY, isUnanswered, listTime } from "@/lib/format";
import { Avatar, Badge, Chips, Empty, Input, Button, Pill, SearchBar, Sheet, StatusPill, T } from "@/components/ui";
import { Ticks } from "@/components/Thread";
import { plain } from "@/lib/chatFormat";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import { HitRowView, SEARCH_FILTERS, SearchEmpty, hitRows, useGlobalSearch, type SearchType } from "@/components/GlobalSearch";
import { msgText, useE2E } from "@/lib/e2e";
import { typingText, useTypingAll } from "@/lib/typing";
import { arrange, isMarkedUnread, unreadChats, type ChatRef } from "@/lib/chatList";
import { ChatActions, FolderTabs, RowMarks, SelectedTick, useChatPrefs, useFolderTab, type MenuChat } from "@/components/ChatFolders";
import { confirm } from "@/components/Confirm";
import type { Contact, Person } from "@/lib/types";
import { ListSkeleton } from "@/components/Skeleton";

type F = "open" | "mine" | "unassigned" | "unread" | "unanswered" | "waiting_customer" | "waiting_reseller" | "resolved" | "failed" | "all" | "blocked";

export default function Inbox() {
  const { c } = useTheme();
  const { db, me, now, act } = useTeam();
  const params = useLocalSearchParams<{ kind?: ContactType; filter?: F }>();
  const [kind, setKind] = useState<ContactType>(params.kind ?? "customer");
  const [filter, setFilter] = useState<F>(params.filter ?? "open");
  const [q, setQ] = useState("");
  const [sim, setSim] = useState(false);
  useEffect(() => { if (params.kind) setKind(params.kind); if (params.filter) setFilter(params.filter); }, [params.kind, params.filter]);

  const contact = (cv: Conversation) => db.contacts.find((x) => x.id === cv.contactId)!;
  const company = (cv: Conversation) => db.companies.find((x) => x.id === contact(cv).companyId);
  const failed = (cv: Conversation) => db.messages.some((m) => m.conversationId === cv.id && m.status === "failed");
  // "failed" and "unanswered" are cross-inbox filters from the overview
  const base = db.conversations.filter((cv) => filter === "failed" || filter === "unanswered" || contact(cv)?.type === kind);
  // contacts blocked team-wide stay out of every filter except "Blocked" (search still finds them)
  const isBlocked = (cv: Conversation) => !!contact(cv)?.blockedAt;
  const match = (cv: Conversation, f: F) => {
    if (f === "blocked") return isBlocked(cv);
    if (isBlocked(cv)) return false;
    switch (f) {
      case "open": return cv.status !== "resolved";
      case "mine": return cv.assigneeId === me.id && cv.status !== "resolved";
      case "unassigned": return !cv.assigneeId && cv.status !== "resolved";
      case "unread": return cv.unread > 0;
      case "unanswered": return isUnanswered(db, cv.id, now);
      case "failed": return failed(cv);
      case "all": return true;
      default: return cv.status === f;
    }
  };
  const term = useMemo(() => searchTerm(q), [q]);
  const customerByContact = useMemo(() => indexCustomerAccounts(db.customers), [db.customers]);
  const list = useMemo(() => {
    // a search looks through every chat of this inbox, like WhatsApp — the filter chips apply only without a search
    const pool = term.text ? db.conversations.filter((cv) => contact(cv)?.type === kind) : base.filter((cv) => match(cv, filter));
    return pool.filter((cv) => {
      if (!term.text) return true;
      const ct = contact(cv);
      const customerMatch = matchesChatUsername(term.text, customerByContact.get(ct.id)?.username);
      const contactMatch = kind === "business" && matches(term, { name: ct.name, phone: ct.phone, email: ct.email, company: company(cv)?.name });
      return customerMatch || contactMatch || db.messages.some((m) => m.conversationId === cv.id && m.text.toLowerCase().includes(term.text));
    }).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [db, kind, filter, term, now, customerByContact]); // eslint-disable-line react-hooks/exhaustive-deps
  // people found by the search who have no chat yet (contacts and app customers)
  const fresh = useMemo(() => newChatCandidates(db, kind, term), [db, kind, term]);
  // group chats live in the Customer inbox too (customers and the team together)
  const { chats: personal, groups, reload } = usePersonalChats();
  const typingByChat = useTypingAll();
  // offline / a failed request: stop waiting for them after a while and show what we have
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGaveUp(true), 8000); return () => clearTimeout(t); }, []);
  const { me: myDev } = useE2E(me.id, []); // last line of encrypted groups
  // search filter chips: All · Business · Personal · Groups · Community · P2P
  const [stype, setStype] = useState<SearchType>("all");
  const searchingNow = term.text.replace(/\s/g, "").length >= 2;
  const { hits, searching, error: searchError } = useGlobalSearch(q, stype);
  const serverOnly = searchingNow && stype !== "all" && stype !== "business";
  const matchedConversations = new Set(list.map((cv) => cv.id));
  const matchedCustomers = new Set([...list.map((cv) => customerByContact.get(cv.contactId)?.id), ...fresh.map((cv) => cv.userId)]);
  const extra = searchingNow ? (hits ?? []).filter((h) => {
    if (h.type === "business") return h.target.inbox === kind && !matchedConversations.has(h.target.conversationId);
    if (stype !== "all") return false;
    if (h.type === "person") return !matchedCustomers.has(h.target.userId);
    return h.type === "personal" || h.type === "community" || h.type === "p2p" || (h.type === "group" && h.id.startsWith("m:"));
  }) : [];
  const shownGroups = kind !== "customer" || (searchingNow && stype === "business") ? [] : groups.filter((g) => term.text
    ? fuzzyScore(term.text, g.name) >= 0.55 || g.members.some((m) => matchesChatUsername(term.text, m.username)) /* large groups list only a page of members */
    : filter === "open" || filter === "all" || (filter === "unread" && g.unread > 0));
  // personal chats too, like WhatsApp: one list, the latest chat on top (a search finds people through the results below)
  const shownChats = kind !== "customer" || term.text ? [] : (personal ?? []).filter((pc) => pc.messages.length > 0 &&
    (filter === "open" || filter === "all" || (filter === "unread" && pc.unread > 0)));
  type Item = { id: string; at: number; cv?: Conversation; g?: GroupChat; pc?: PersonalChat };
  // pinned chats and folders (yours only; the web shows the same); long-press a chat for its menu
  const ix = useChatPrefs();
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
  const rows = term.text ? rowsAll.sort((a, b) => b.at - a.at) : arrange(rowsAll, ix, tab, refOf, (x) => x.at);
  // folder badges: unread chats of this inbox (blocked contacts left out)
  const folderPool: Item[] = [
    ...db.conversations.filter((cv) => contact(cv)?.type === kind && !isBlocked(cv)).map((cv) => ({ id: cv.id, at: cv.lastMessageAt, cv })),
    ...(kind === "customer" ? groups.map((g) => ({ id: g.id, at: g.lastMessageAt, g })) : []),
    ...(kind === "customer" ? (personal ?? []).filter((pc) => pc.messages.length > 0).map((pc) => ({ id: pc.id, at: pc.lastMessageAt, pc })) : []),
  ];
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
  const selected = (x: Item) => menu?.id === x.id;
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

  const kindCount = (k: ContactType) => db.conversations.filter((cv) => contact(cv)?.type === k && cv.unread > 0 && !isBlocked(cv)).length;
  const chips: { id: F; label: string; count?: number }[] = (["open", "mine", "unassigned", "unread", "unanswered", "waiting_customer", "waiting_reseller", "resolved", "failed", "all", "blocked"] as F[]).map((id) => ({
    id, label: { open: "Open", mine: "Mine", unassigned: "Unassigned", unread: "Unread", unanswered: "Unanswered", waiting_customer: "Waiting on customer", waiting_reseller: "Waiting on reseller", resolved: "Resolved", failed: "Failed sends", all: "All", blocked: "Blocked" }[id],
    count: ["open", "mine", "unassigned", "unread", "unanswered", "failed", "blocked"].includes(id) ? base.filter((cv) => match(cv, id)).length : undefined,
  }));
  const newChatActions = [
    { label: "New group", icon: "people-outline", href: "/people/new-group" },
    { label: "New community", icon: "megaphone-outline", href: "/people/new-community" },
  ] as const;
  const rowSurface = { backgroundColor: c.card, borderColor: c.border };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[styles.inboxTabs, { borderColor: c.border, backgroundColor: c.card2 }]}>
        {(["customer", "business"] as const).map((k) => {
          const active = kind === k;
          const color = active ? c.accentStrong : c.muted;
          return (
            <Pressable key={k} onPress={() => setKind(k)} accessibilityRole="tab" accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.inboxTab, { backgroundColor: pressed || active ? c.card : "transparent" }]}>
              <Ionicons name={k === "customer" ? "person-outline" : "business-outline"} size={16} color={color} />
              <T weight={active ? "700" : "500"} size={13.5} color={color} numberOfLines={1} style={{ flexShrink: 1 }}>{k === "customer" ? "Customers" : "Business"}</T>
              <Badge n={kindCount(k)} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.searchRow}>
        <SearchBar value={q} onChange={setQ} placeholder={kind === "business" ? "Search business chats" : "Search @username or message"} autoCorrect={false} clearable style={styles.searchField} />
        <Pressable onPress={() => setSim(true)} accessibilityRole="button" accessibilityLabel="Simulate incoming message"
          style={({ pressed }) => [styles.incomingButton, rowSurface, pressed && { backgroundColor: c.card2 }]}>
          <Ionicons name="download-outline" size={21} color={c.accentStrong} />
        </Pressable>
      </View>
      {kind === "customer" && !term.text && (
        <View style={styles.creationRow}>
          {newChatActions.map(({ label, icon, href }) => (
            <Pressable key={href} onPress={() => router.push(href)} accessibilityRole="button"
              style={({ pressed }) => [styles.creationButton, rowSurface, pressed && { backgroundColor: c.card2 }]}>
              <Ionicons name={icon} size={17} color={c.accentStrong} />
              <T size={13} weight="600" color={c.accentStrong} style={{ flexShrink: 1 }}>{label}</T>
            </Pressable>
          ))}
        </View>
      )}
      {searchingNow ? <Chips items={SEARCH_FILTERS} value={stype} onChange={setStype} /> : <>
        <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />
        <Chips items={chips} value={filter} onChange={setFilter} compact />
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
        ListEmptyComponent={fresh.length || extra.length ? undefined : kind === "business" && term.digits.length >= 8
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
              <Pressable onPress={() => router.push({ pathname: "/people/[id]", params: { id: pc.id } })} onLongPress={() => setMenu(menuOf(item))} delayLongPress={350}
                style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.card2 }]}>
                <View><Avatar name={pc.with.name} size={44} />{selected(item) && <SelectedTick />}</View>
                <View style={styles.chatContent}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={15.5} weight={pc.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{pc.with.name}</T>
                    <T size={12} color={pc.unread || isMarkedUnread(ix, refOf(item)) ? c.accent : c.muted} weight={pc.unread ? "600" : "400"}>{listTime(pc.lastMessageAt)}</T>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    {typing ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typing}</T> : <T size={14} muted numberOfLines={1} style={{ flex: 1 }}>{last ? `${last.authorId === me.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : "📎 Attachment"}` : ""}</T>}
                    <RowMarks ix={ix} chat={refOf(item)} unread={pc.unread} />
                    <Badge n={pc.unread} />
                  </View>
                  <T size={11.5} muted>{pc.with.role === "team" ? "Personal · our team" : "Personal"}</T>
                </View>
              </Pressable>
            );
          }
          if (item.g) {
            const g = item.g;
            const last = g.messages.at(-1);
            const typing = typingText(typingByChat[`group:${g.id}`] ?? [], true);
            return (
              <Pressable onPress={() => router.push({ pathname: "/people/group/[id]", params: { id: g.id } })} onLongPress={() => setMenu(menuOf(item))} delayLongPress={350}
                style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.card2 }]}>
                <View><Avatar name={g.name} size={44} icon={g.announcement ? "megaphone" : "people"} />{selected(item) && <SelectedTick />}</View>
                <View style={styles.chatContent}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                    <T size={15.5} weight={g.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{g.name}</T>
                    <T size={12} color={g.unread || isMarkedUnread(ix, refOf(item)) ? c.accent : c.muted} weight={g.unread ? "600" : "400"}>{listTime(g.lastMessageAt)}</T>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    {typing ? <T size={14} weight="600" color={c.accentStrong} numberOfLines={1} style={{ flex: 1 }}>{typing}</T> : <T size={14} muted numberOfLines={1} style={{ flex: 1 }}>{!last ? membersLabel(g) : last.system ? last.text : `${last.authorId === me.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, myDev) ? plain(msgText(last, myDev)) : "📎 Attachment"}`}</T>}
                    <RowMarks ix={ix} chat={refOf(item)} unread={g.unread} />
                    <Badge n={g.unread} />
                  </View>
                  <T size={11.5} muted>Group · {membersLabel(g)}</T>
                </View>
              </Pressable>
            );
          }
          const cv = item.cv!;
          const ct = contact(cv);
          const co = company(cv);
          const last = db.messages.filter((m) => m.conversationId === cv.id && m.audience !== "reseller").at(-1);
          const owner = db.users.find((u) => u.id === cv.assigneeId);
          const blocked = !!ct.blockedAt;
          return (
            <Pressable onPress={() => router.push(`/chat/${cv.id}`)} onLongPress={() => setMenu(menuOf(item))} delayLongPress={350}
              style={({ pressed }) => [styles.chatRow, rowSurface, (pressed || selected(item)) && { backgroundColor: c.card2 }]}>
              <View><Avatar name={co?.name ?? ct.name} size={44} />{selected(item) && <SelectedTick />}</View>
              <View style={styles.chatContent}>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                  <T size={15.5} weight={cv.unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>{co ? co.name : ct.name}</T>
                  <T size={12} color={cv.unread || isMarkedUnread(ix, refOf(item)) ? c.accent : c.muted} weight={cv.unread ? "600" : "400"}>{listTime(cv.lastMessageAt)}</T>
                </View>
                {co && <T size={12.5} muted numberOfLines={1}>{ct.name}{ct.designation ? ` · ${ct.designation}` : ""}</T>}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  {failed(cv) ? <Ionicons name="alert-circle" size={14} color={c.danger} /> : last?.direction === "out" && last.audience === "customer" ? <Ticks m={last} size={15} /> : null}
                  <T size={14} muted numberOfLines={1} style={{ flex: 1 }}>{last?.deleted ? "🚫 This message was deleted" : last?.audience === "internal" ? `📝 ${plain(last.text)}` : last ? plain(last.text) : ""}</T>
                  <RowMarks ix={ix} chat={refOf(item)} unread={cv.unread} />
                  <Badge n={cv.unread} />
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 }}>
                  {blocked ? <Pill tone="gray" icon="ban-outline" label="Blocked" /> : <StatusPill meta={CONV_STATUS[cv.status]} />}
                  {!blocked && cv.priority !== "normal" && <StatusPill meta={PRIORITY[cv.priority]} />}
                  {cv.labels.map((id) => { const l = db.settings.labels.find((x) => x.id === id); return l ? <Ionicons key={id} name="pricetag" size={12} color={l.color} /> : null; })}
                  {blocked
                    ? <Button small variant="outline" title="Unblock" style={{ marginLeft: "auto" }} onPress={() => act("contact.unblock", { contactId: ct.id }, `${ct.name} unblocked`).catch(() => {})} />
                    : <T size={11.5} muted style={{ marginLeft: "auto" }}>{owner ? owner.name.split(" ")[0] : "Unassigned"}</T>}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
      )}
      <SimulateSheet open={sim} onClose={() => setSim(false)} />
      <ChatActions chat={menu} ix={ix} folder={tab} onClose={() => setMenu(null)} />
      <NewContactSheet open={adding} onClose={() => setAdding(false)} kind={kind} phone={q.trim()} onCreated={(id) => { setQ(""); router.push(`/chat/${id}`); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  inboxTabs: { flexDirection: "row", marginHorizontal: 14, marginTop: 8, padding: 3, gap: 3, borderWidth: StyleSheet.hairlineWidth, borderRadius: 15 },
  inboxTab: { flex: 1, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 6, borderRadius: 12 },
  searchRow: { flexDirection: "row", alignItems: "center", marginHorizontal: 14, marginTop: 8, gap: 8 },
  searchField: { flex: 1, marginHorizontal: 0, marginTop: 0, minHeight: 46 },
  incomingButton: { width: 46, height: 46, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  creationRow: { flexDirection: "row", marginHorizontal: 14, marginTop: 8, marginBottom: 2, gap: 8 },
  creationButton: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 8, paddingVertical: 6, gap: 6, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  listContent: { paddingHorizontal: 14, paddingTop: 2, paddingBottom: 12, gap: 6 },
  chatRow: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 11, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  chatContent: { flex: 1, minWidth: 0, gap: 2 },
});

/** New contact typed into the search (by phone number) → its chat opens. */
function NewContactSheet({ open, onClose, kind, phone, onCreated }: { open: boolean; onClose: () => void; kind: ContactType; phone: string; onCreated: (id: string) => void }) {
  const { act } = useTeam();
  const [f, setF] = useState({ name: "", phone, email: "", city: "" });
  useEffect(() => { if (open) setF((x) => ({ ...x, phone })); }, [open, phone]);
  return (
    <Sheet open={open} onClose={onClose} title={kind === "business" ? "New business contact" : "New customer"}>
      <Input label="Name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} />
      <Input label="Phone (with country code)" value={f.phone} onChangeText={(v) => setF({ ...f, phone: v })} keyboardType="phone-pad" />
      <Input label="Email (optional)" value={f.email} onChangeText={(v) => setF({ ...f, email: v })} keyboardType="email-address" autoCapitalize="none" />
      <Input label="City (optional)" value={f.city} onChangeText={(v) => setF({ ...f, city: v })} />
      <T muted size={12}>On WhatsApp, the first message to a new contact must use an approved template and the contact's consent.</T>
      <Button title="Create and open chat" disabled={!f.name.trim() || !f.phone.trim()} onPress={async () => {
        const id = (await act("contact.create", { ...f, type: kind }, "Contact added").catch(() => null)) as string | null;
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
