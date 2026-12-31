"use client";
import Sponsored from "./Sponsored";

import { attachmentLabel, countInboxes } from "@/mobile/src/shared/chatList";
import { createdContact, reportInvitation } from "../mobile/src/shared/invitations";
import { TodoButton } from "./Todo";
import ThemePicker from "./layout/ThemePicker";
import { ContactPicker, NewChatButton } from "./ContactPicker";
import { ChatPhoto } from "@/components/ChatPhoto";
import { indexMessages } from "@/mobile/src/shared/inbox";
import Link from "next/link";
import { OpenNavigation, WelcomeToolbar } from "./layout/TeamRail";
import { useChatSelection } from "./useChatSelection";
import ChatWelcome from "./layout/ChatWelcome";
import { useContext, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { teamInbox, directSearch } from "@/mobile/src/shared/contactPicker";
import { validPhone, indexCustomerAccounts, matches, newChatCandidates, searchTerm, type NewChat } from "@/lib/inboxSearch";
import { ShopThreads } from "./ShopThreads";
import { ForwardDialog, GroupView, NewGroup, PersonalChatView, callPreview, memberCountOf, msgText, useBlocking, useMessageTools, usePersonalChats } from "./People";
import { ChatMenu, FolderTabs, DraftMark, RowMarks, RowMenuButton, menuFrom, useChatOptions, useChatPrefs, useClearUnreadMark, useFolderTab, type MenuAt, type MenuChat } from "./ChatFolders";
import { arrange, hasUnread, isMarkedUnread, unreadChats, type ChatRef } from "@/lib/chatList";
import { useE2E } from "@/lib/client/e2e";
import { typingText, useTypingAll } from "@/lib/client/typing";
import { NewCommunity } from "./Community";
import { SearchChips, SearchResults, useGlobalSearch, type SearchHit, type SearchType } from "./GlobalSearch";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import {
  Menu, SlidersHorizontal, Check, ListChecks, Loader2, Search, ArrowLeft, PanelRightOpen, PanelRightClose, Tag, Plus, ClipboardList, Bell, Scale, Building2, User as UserIcon, Pencil, RefreshCw,
  Phone, Mail, MapPin, MessageSquarePlus, Inbox as InboxIcon, AlertCircle, Users, X, Package, Download, MoreVertical, Ban,
} from "lucide-react";
import { ask } from "./Confirm";
import { useTeam } from "@/lib/client/store";
import type { Contact, Conversation, ContactType, GroupChat, Message, PersonalChat } from "@/lib/types";
import { CONV_STATUS, PRIORITY, REQ_STATUS, ORDER_STATUS, CASE_STATUS, isUnanswered, listTime, rupees, relative } from "@/lib/format";
import { Avatar, Button, Card, Empty, Field, Modal, PdfButton, Pill, StatusPill, Tabs, inputCls, useClickAway } from "./ui";
import { isPdf } from "@/mobile/src/shared/pdf";
import { Composer, MessageList, Ticks, DisappearingPicker, disappearLabel, usePendingEdits } from "./Thread";
import { CreateRequestModal, OpenCaseModal, ReminderModal } from "./forms";
import { CallHeaderButtons } from "./calls/CallButtons";
import { plain } from "@/lib/chatFormat";
import { ScheduledBar, editToast, repeatEditPayload, repeatPayload, scheduledToast, useScheduled } from "./Scheduled";
import { sendNow, useOutbox, withOutbox } from "@/lib/client/outbox";

/** Team-wide block of a customer / contact: their new messages never reach the inbox. Any team member can block or unblock. */
export function useContactBlock() {
  const { act } = useTeam();
  const block = async (ct: Contact) => {
    if (!(await ask({ title: `Block ${ct.name}?`, message: "Their new messages won't reach the inbox and nobody on the team gets notified. They won't be told.", ok: "Block", danger: true }))) return;
    await act("contact.block", { contactId: ct.id }, `${ct.name} blocked`).catch(() => {});
  };
  const unblock = (ct: Contact) => act("contact.unblock", { contactId: ct.id }, `${ct.name} unblocked`).catch(() => {});
  return { block, unblock };
}

type Filter = "open" | "all" | "blocked" | "mine" | "unassigned" | "unread" | "unanswered" | "failed" | "waiting_customer" | "waiting_reseller" | "resolved" | `label:${string}`;

export default function Inbox({ kind }: { kind: ContactType }) {
  const openNavigation = useContext(OpenNavigation);
  const welcomeToolbar = useContext(WelcomeToolbar);
  const { team, now, act } = useTeam();
  const db = team!.db;
  const me = team!.me;
  const params = useSearchParams();
  const scope = kind === "business" ? "business" : params.get("scope") ?? "all";
  const combined = scope === "all";
  const router = useRouter();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>((params.get("filter") as Filter) ?? "all");
  const activeId = params.get("c");
  const [details, setDetails] = useState(false);

  const [newChat, setNewChat] = useState(false);
  const [businessForm, setBusinessForm] = useState(false);
  const [create, setCreate] = useState(false);
  const [simulate, setSimulate] = useState(false);

  useEffect(() => { const f = params.get("filter"); if (f) setFilter(f as Filter); }, [params]);

  const contactIndex = useMemo(() => new Map(db.contacts.map(ct => [ct.id, ct])), [db.contacts]);
  const ix = useChatPrefs();
  const { latest, failedIds } = useMemo(() => indexMessages(db.messages), [db.messages]);
  const contactOf = (c: Conversation) => contactIndex.get(c.contactId)!;
  const companyOf = (ct?: Contact) => db.companies.find((x) => x.id === ct?.companyId);
  const lastMsg = (cid: string) => latest.get(cid);

  const convs = useMemo(() => db.conversations.filter((c) => combined || contactOf(c)?.type === scope), [db, scope, combined]); // eslint-disable-line react-hooks/exhaustive-deps

  const term = useMemo(() => searchTerm(q), [q]);
  const customerByContact = useMemo(() => indexCustomerAccounts(db.customers), [db.customers]);
  const [stype, setStype] = useState<SearchType>("all");
  const work = teamInbox(scope, filter, term.text, stype);
  const showPersonal = !work && (combined || scope === "personal");
  const showGroups = !work && (combined || scope === "groups");
  const list = useMemo(() => {
    if (!work) return [];
    return convs
      .filter((c) => {
        // a search looks through every chat, like WhatsApp — the filter tabs apply only without a search
        // blocked contacts show only in the Blocked tab (and in search results)
        if (!term.text && (filter === "blocked") !== !!contactOf(c)?.blockedAt) return false;
        if (!term.text) switch (filter) {
          case "open": if (c.status === "resolved") return false; break;
          case "mine": if (c.assigneeId !== me.id || c.status === "resolved") return false; break;
          case "unassigned": if (c.assigneeId || c.status === "resolved") return false; break;
          case "unread": if (!hasUnread(ix, "conv", c)) return false; break;
          case "unanswered": if (!isUnanswered(db, c.id, now)) return false; break;
          case "failed": if (!failedIds.has(c.id)) return false; break;
          case "waiting_customer": case "waiting_reseller": case "resolved": if (c.status !== filter) return false; break;
          default: if (filter.startsWith("label:") && !c.labels.includes(filter.slice(6))) return false;
        }
        if (!term.text) return true;
        const ct = contactOf(c);
        const customerMatch = matchesChatUsername(term.text, customerByContact.get(ct.id)?.username);
        const contactMatch = matches(term, { name: ct.name, phone: ct.phone, email: ct.email, company: companyOf(ct)?.name });
        return customerMatch || contactMatch ||
          db.messages.some((m) => m.conversationId === c.id && m.text.toLowerCase().includes(term.text));
      })
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }, [work, convs, filter, term, db, now, me.id, kind, customerByContact, ix]); // eslint-disable-line react-hooks/exhaustive-deps
  // people found by the search who have no chat yet (contacts and app customers)
  const fresh = useMemo(() => work
    ? [...newChatCandidates(db, kind, term), ...(combined ? newChatCandidates(db, "business", term) : [])]
    : [], [work, db, kind, term, combined]);
  const [starting, setStarting] = useState<string | null>(null);
  const startChat = async (n: NewChat) => {
    setStarting(n.key);
    try {
      const id = (await (n.userId ? act("customer.chat", { id: n.userId }) : act("conv.start", { contactId: n.contactId }))) as string;
      setQ("");
      select(id);
    } catch { /* toast shown */ } finally { setStarting(null); }
  };

  const active = convs.find((c) => c.id === activeId) ?? null;
  // group chats live in the Customer inbox too (customers and the team together)
  const { chats: personal, shopChats, groups, communities, starred, blocked: blockedPeople, reload: reloadGroups } = usePersonalChats();
  const typingByChat = useTypingAll();
  const { me: myDevice } = useE2E(me.id, []); // to show the last line of encrypted group messages
  const [newGroup, setNewGroup] = useState(false);
  const [newCommunity, setNewCommunity] = useState(false);
  // search filter chips: All · Business · Personal · Groups · Community · P2P
  const { hits, searching, unavailable, error: searchError } = useGlobalSearch(q, stype);
  const localPeople = useMemo(() => showPersonal && term.text && stype === "all"
    ? directSearch(personal, db, term.text, hits) : [], [showPersonal, term.text, stype, personal, db, hits]);
  const matchedConversations = new Set(list.map((c) => c.id));
  const extraHits = [...(hits ?? []), ...localPeople].filter((h) => {
    if (h.type === "business") return work && (combined || h.target.inbox === kind) && !matchedConversations.has(h.target.conversationId);
    if (stype !== "all" || work) return false;
    if (h.type === "person") return true;
    return h.type === "personal" || h.type === "community" || h.type === "p2p" || (h.type === "group" && h.id.startsWith("m:"));
  });
  const localOnly = !term.text || stype === "all" || stype === "business" || unavailable;
  const openHit = (h: SearchHit) => {
    const t = h.target;
    // a personal chat you already have opens here, beside this list; a new one starts on the Chats page
    const existing = (t.kind === "pm" || t.kind === "person") && kind === "customer" ? personal?.find((pc) => pc.with.id === t.userId) : undefined;
    if (existing) { setQ(""); selectPm(existing.with.id); }
    else if (t.kind === "shop") router.push("/p2p/shop-chat/" + encodeURIComponent(t.userId));
    else if (t.kind === "pm" || t.kind === "person") router.push(`/people?u=${t.userId}&name=${encodeURIComponent(t.name ?? h.title)}&role=${t.role ?? "customer"}&catalog=${t.catalog ?? ""}`);
    else if (t.kind === "community") router.push(`/people?cm=${t.communityId}`);
    else if (t.kind === "group") { if (kind === "customer") { setQ(""); selectGroup(t.groupId); } else router.push(`/inbox/customer?g=${t.groupId}`); }
    else if (t.kind === "conv") { if (t.inbox === kind) { setQ(""); select(t.conversationId); } else router.push(`/inbox/${t.inbox}?c=${t.conversationId}`); }
    else if (t.kind === "p2p") router.push(`/p2p/order/${t.orderId}`);
  };
  const activeGroup = kind === "customer" ? groups.find((g) => g.id === params.get("g")) ?? null : null;
  // a personal chat opened here (?p=<their user id>), like a group: the inbox list stays beside it
  const activePm = kind === "customer" && !activeGroup ? personal?.find((pc) => pc.with.id === params.get("p")) ?? null : null;
  // member names: in a large group only the listed page (admins + first 200) is matched
  const shownGroups = !showGroups || (term.text && stype === "business") ? [] : groups.filter((g) => term.text
    ? fuzzyScore(term.text, g.name) >= 0.55 || g.members.some((m) => matchesChatUsername(term.text, m.username))
    : filter === "open" || filter === "all" || (filter === "unread" && hasUnread(ix, "group", g)));
  // personal chats too, like WhatsApp: one list, the latest chat on top (a search finds people through the results below)
  const shownChats = !showPersonal || term.text ? [] : (personal ?? []).filter((pc) => pc.messages.length > 0 &&
    (filter === "open" || filter === "all" || (filter === "unread" && hasUnread(ix, "pm", pc))));
  // pinned chats and folders (yours only; the phone shows the same)
  const [tab, setTab] = useFolderTab(ix);
  const [menuAt, setMenuAt] = useState<MenuAt | null>(null);
  const pmBlock = useBlocking(reloadGroups);
  const { block: blockContact, unblock: unblockContact } = useContactBlock();
  type Row = { kind: "conv"; c: Conversation; at: number } | { kind: "group"; g: GroupChat; at: number } | { kind: "pm"; pc: PersonalChat; at: number };
  const refOf = (r: Row): ChatRef => ({ kind: r.kind, id: r.kind === "conv" ? r.c.id : r.kind === "group" ? r.g.id : r.pc.id });
  const unreadOf = (r: Row) => (r.kind === "conv" ? r.c.unread : r.kind === "group" ? r.g.unread : r.pc.unread);
  const rowsAll: Row[] = [
    ...list.map((c) => ({ kind: "conv" as const, c, at: c.lastMessageAt })),
    ...shownGroups.map((g) => ({ kind: "group" as const, g, at: g.lastMessageAt })),
    ...shownChats.map((pc) => ({ kind: "pm" as const, pc, at: pc.lastMessageAt })),
  ];
  // a search lists every match newest first; otherwise the folder tab's chats, pinned on top
  const showShops = !term.text && combined && filter === "all" && shopChats.length > 0;
  const rows = term.text ? rowsAll.sort((a, b) => b.at - a.at) : arrange(rowsAll, ix, tab, refOf, (r) => r.at);
  // folder badges: unread chats of this inbox (blocked contacts left out)
  const allChats: Row[] = [
    ...db.conversations.filter((c) => !contactOf(c)?.blockedAt).map((c) => ({ kind: "conv" as const, c, at: c.lastMessageAt })),
    ...groups.map((g) => ({ kind: "group" as const, g, at: g.lastMessageAt })),
    ...(personal ?? []).filter((pc) => pc.messages.length > 0).map((pc) => ({ kind: "pm" as const, pc, at: pc.lastMessageAt })),
  ];
  const folderPool = allChats.filter(row =>
    row.kind === "pm" ? showPersonal : row.kind === "group" ? showGroups : work && (combined || contactOf(row.c)?.type === scope));
  const folderUnread = (f: string) => unreadChats(folderPool, ix, f, refOf, unreadOf);
  const menuOf = (r: Row): MenuChat => {
    if (r.kind === "pm") {
      const off = !!r.pc.blocked;
      return { kind: "pm", id: r.pc.id, name: r.pc.with.name, unread: r.pc.unread, canClear: true, block: { blocked: off, run: () => (off ? pmBlock.unblock(r.pc.with) : pmBlock.block(r.pc.with)) } };
    }
    if (r.kind === "group") return { kind: "group", id: r.g.id, name: r.g.name, unread: r.g.unread, canClear: true };
    const ct = contactOf(r.c);
    const co = companyOf(ct);
    return { kind: "conv", id: r.c.id, name: co?.name ?? ct.name, unread: r.c.unread, block: { blocked: !!ct.blockedAt, run: () => (ct.blockedAt ? unblockContact(ct) : blockContact(ct)) } };
  };
  const onMenu = (r: Row) => (e: React.MouseEvent) => setMenuAt(menuFrom(menuOf(r), e));
  const selectGroup = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    sp.delete("c");
    if (id) sp.set("g", id); else sp.delete("g");
    sp.delete("p");
    router.replace(`?${sp.toString()}`, { scroll: false });
  };
  // if the contact was reclassified, follow it to the other inbox
  const moved = !active && activeId ? db.conversations.find((c) => c.id === activeId) : null;

  useClearUnreadMark(ix, active ? { kind: "conv", id: active.id } : activeGroup ? { kind: "group", id: activeGroup.id } : activePm ? { kind: "pm", id: activePm.id } : null);
  useEffect(() => {
    if (active?.unread) act("conv.read", { id: active.id }).catch(() => {});
  }, [active?.id, active?.unread]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("c", id); else sp.delete("c");
    sp.delete("filter");
    sp.delete("g");
    sp.delete("p");
    router.replace(`?${sp.toString()}`, { scroll: false });
  };
  const selectPm = (userId: string | null) => {
    const sp = new URLSearchParams(params.toString());
    sp.delete("c");
    sp.delete("g");
    if (userId) sp.set("p", userId); else sp.delete("p");
    router.replace(`?${sp.toString()}`, { scroll: false });
  };

  const {selection,setSelection,clearing,checked,toggleRow,clearSelected}=useChatSelection(refOf,reloadGroups);
  const [filters,setFilters] = useState(false);
  const workUnread = countInboxes(ix, db, null, []);
  const quick = [
    {id:"all", label:"All chats", icon:InboxIcon}, {id:"unread", label:"Unread", icon:Mail},
    {id:"category:personal", label:"Personal", icon:UserIcon}, {id:"category:groups", label:"Groups", icon:Users},
    {id:"category:customer", label:"Customers", icon:MessageSquarePlus}, {id:"category:business", label:"Business", icon:Building2},
  ];
  const current = combined ? filter : "category:" + scope;
  function choose(value:string) {
    setFilters(false);
    const category = value.startsWith("category:") ? value.slice(9) : "all";
    setFilter(category === "all" ? value as Filter : "all");
    if (scope !== category || params.has("filter")) router.push(category === "business" ? "/inbox/business" : category === "all" ? "/inbox/customer?filter=" + encodeURIComponent(value) : "/inbox/customer?scope=" + category);
  }
  const count = (f: (c: Conversation) => boolean) => db.conversations.filter((c) => !contactOf(c)?.blockedAt && f(c)).length;
  const blockedCount = db.conversations.filter((c) => !!contactOf(c)?.blockedAt).length;
  const tabs: { id: Filter; label: string; count?: number }[] = [
    { id: "open", label: "Open", count: count((c) => c.status !== "resolved") },
    { id: "mine", label: "Mine", count: count((c) => c.assigneeId === me.id && c.status !== "resolved") },
    { id: "unread", label: "Unread", count: unreadChats(allChats.filter(row => row.kind !== "conv"), ix, tab, refOf, unreadOf) },
    { id: "all", label: "All" },
    ...db.settings.labels.map((l) => ({ id: `label:${l.id}` as Filter, label: l.name })),
    ...(blockedCount || filter === "blocked" ? [{ id: "blocked" as Filter, label: "Blocked", count: blockedCount }] : []),
  ];

  return (
    <div className="pp-inbox flex h-full min-h-0">
      {/* list */}
      <section className={`${active || activeGroup || activePm ? "hidden md:flex" : "flex"} pp-list relative w-full flex-col border-r border-[var(--border)] md:w-[340px] md:shrink-0 xl:w-[360px]`}>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          {selection ? <>
            <button aria-label="Cancel selection" disabled={clearing} className="grid size-11 place-items-center" onClick={()=>setSelection(null)}><X size={20}/></button>
            <span className="text-sm font-medium">{selection.length} / 50 selected</span>
            <button className="min-h-11 text-sm font-semibold text-[var(--danger)] disabled:opacity-50" disabled={!selection.length || clearing} onClick={clearSelected}>Clear selected</button>
          </> : <>
          {openNavigation && <button aria-label="Open navigation" onClick={openNavigation} className="pp-icon grid lg:hidden"><Menu size={20}/></button>}
          <h1 className="mr-auto text-2xl font-semibold tracking-tight">Chats</h1>
          <div className="flex shrink-0 items-center">
            {!term.text && <button aria-label="Select chats" title="Select chats" className="grid size-11 place-items-center rounded-full hover:bg-[var(--hover)]" onClick={()=>setSelection([])}><ListChecks size={22}/></button>}
            <TodoButton className="size-11 justify-center [&>svg]:size-5" />
            <ThemePicker quickToggle />
          </div>
          </>}
        </div>
        {create && <ContactPicker chats={personal} db={{...db,directOnly:!work}} close={()=>setCreate(false)}
          group={()=>{setCreate(false);setNewGroup(true)}} community={()=>{setCreate(false);setNewCommunity(true)}}
          newContact={()=>{setCreate(false);setNewChat(true)}}
          openContact={entry=>{
            setCreate(false);
            if ("person" in entry) {
              if (entry.person.shopOnly) router.push("/p2p/shop-chat/" + encodeURIComponent(entry.person.id));
              else if (entry.chatId && kind==="customer") selectPm(entry.person.id);
              else router.push("/people?u="+encodeURIComponent(entry.person.id)+"&name="+encodeURIComponent(entry.name)+"&role="+entry.person.role+"&catalog="+(entry.person.hasCatalog?"1":""));
            } else if (entry.conversationId) {
              router.push("/inbox/"+(entry.business?"business":"customer")+"?c="+entry.conversationId);
            } else void startChat({key:entry.id,name:entry.name,sub:entry.subtitle,contactId:entry.contactId,app:false});
          }}
          more={<>
            <ChatPhoto/>
            {combined && <Button onClick={()=>{setCreate(false);setBusinessForm(true);setNewChat(true)}}><Building2 size={19}/>New business contact</Button>}
            {process.env.NODE_ENV==="development" && params.get("devTools")==="1" && <Button onClick={()=>{setCreate(false);setSimulate(true)}}><Download size={18}/>Simulate incoming message</Button>}
          </>}/>}
        <div className={selection ? "hidden" : "flex items-center gap-2 px-3 pb-2"}>
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-2xl border border-transparent bg-[var(--panel-2)] px-3 py-2 focus-within:border-[var(--accent)]">
            <Search size={16} className="text-[var(--muted)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === "business" ? "Search business chats" : "Search chats or people"} spellCheck={false} className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--muted)]" />
            {q && <button onClick={() => setQ("")} aria-label="Clear search" className="text-[var(--muted)]"><X size={15} /></button>}
          </label>
          {!term.text && !selection && <button title="Filters" aria-label="Filter chats" aria-haspopup="dialog" onClick={() => setFilters(true)}
            className="flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--accent-soft)] px-3 text-sm font-semibold text-[var(--accent-strong)]"><SlidersHorizontal size={20}/></button>}
          <Modal open={filters} onClose={() => setFilters(false)} title="Filter chats">
            <button className="mb-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--accent-soft)] font-medium text-[var(--accent-strong)]" onClick={()=>{setFilters(false);setCreate(true)}}>New chat</button>
            <div className="grid grid-cols-2 gap-2">
              {quick.map(({id,label,icon:Icon}) => <button key={id} aria-pressed={current === id} onClick={() => choose(id)}
                className={"flex min-h-14 items-center gap-2 rounded-2xl border px-3 text-left text-sm font-medium " + (current === id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] hover:bg-[var(--hover)]")}>
                <Icon size={18} className="shrink-0 text-[var(--accent-strong)]"/>{label}
                {(id === "category:customer" || id === "category:business") && <span className="ml-auto tabular-nums">{workUnread[id === "category:customer" ? "customer" : "business"] || null}</span>}
                {id === "unread" && <span className="ml-auto tabular-nums">{tabs.find(t=>t.id==="unread")?.count}</span>}
                {current === id && <Check className="ml-auto shrink-0" size={16}/>}
              </button>)}
            </div>
            <details className="mt-3 border-t border-[var(--border)]" open={!quick.some(t=>t.id===current)}>
              <summary className="cursor-pointer py-4 text-sm font-semibold">More filters</summary>
              {tabs.filter(t=>t.id !== "all" && t.id !== "unread").map(t=><button key={t.id} aria-pressed={current===t.id} onClick={()=>choose(t.id)}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-[var(--hover)] aria-pressed:bg-[var(--accent-soft)]">
                {t.id.startsWith("label:") && <Tag size={16}/>}{t.label}<span className="ml-auto text-[var(--muted)]">{t.count}</span>{current===t.id && <Check size={16}/>}
              </button>)}
            </details>
          </Modal>
        </div>
        {!selection && current !== "all" && <button aria-label="Reset filter" onClick={()=>choose("all")} className="mx-3 mb-2 flex min-h-10 max-w-[90%] items-center gap-2 self-start rounded-full bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent-strong)]">
          <span className="truncate">{[...quick,...tabs].find(t=>t.id===current)?.label ?? current}</span><X size={16}/>
        </button>}
        {selection ? null : term.text && !unavailable ? <SearchChips value={stype} onChange={setStype} /> : <>
          <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />

        </>}
        {!localOnly ? (
          <ul className="scroll-thin flex-1 overflow-y-auto"><SearchResults hits={hits} searching={searching} error={searchError} onOpen={openHit} /></ul>
        ) : (
        <ul className="scroll-thin flex-1 overflow-y-auto">
          {!active && !activePm && !activeGroup && !selection && !term.text && combined && filter === "all" && <li><Sponsored slot="all-chats" /></li>}
          {showShops && <ShopThreads threads={shopChats} />}
          {!showShops && rows.length === 0 && !fresh.length && !(term.text && extraHits.length) && (
            kind === "business" && term.digits.length >= 8
              ? <li className="p-4 text-center text-[13.5px]">
                  <p className="mb-2 text-[var(--muted)]">Nobody with this number yet.</p>
                  <Button size="sm" onClick={() => setNewChat(true)}><MessageSquarePlus size={14} /> Add {q.trim()} as a new {kind === "business" ? "contact" : "customer"}</Button>
                </li>
              : filter === "blocked" && !term.text
                ? <Empty icon={Ban} title="No blocked contacts" text="Contacts you block from a chat show up here. Their new messages never reach the inbox." />
                : <Empty icon={InboxIcon} title="Nothing here" text={term.text ? searchError ?? (searching ? "Searching…" : "No chat matches your search.") : "Try another filter or search."} />
          )}
          {rows.map((row) => {
            if (row.kind === "pm") {
              const pc = row.pc;
              const last = pc.messages.at(-1);
              const typing = pc.blocked ? null : typingText(typingByChat[`pm:${pc.id}`] ?? [], false);
              return (
                <li key={pc.id} className="group relative">
                  <button aria-pressed={selection ? checked(row) : undefined} onClick={() => selection ? toggleRow(row) : selectPm(pc.with.id)} onContextMenu={selection ? undefined : onMenu(row)} className={`flex w-full items-center gap-3 px-4 text-left transition-shadow ${pc.id === activePm?.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
                  {selection && <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--accent-strong)] text-[var(--accent-strong)]">{checked(row) && <Check size={15}/>}</span>}
                    <Avatar photo={pc.with.photo} name={pc.with.name} size={50} />
                    <div className="min-w-0 flex-1 border-b border-[var(--border)] py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span title={pc.with.role === "team" ? "Personal · our team" : "Personal"} className="truncate text-base font-semibold">{pc.with.name}</span>
                        <span className={`shrink-0 text-xs ${pc.unread || isMarkedUnread(ix, refOf(row)) ? "font-semibold text-[var(--accent-strong)]" : "text-[var(--muted)]"}`}>{listTime(pc.lastMessageAt)}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[13px] text-[var(--muted)]">
                        <DraftMark id={"pm:"+pc.with.id}/>
                        {typing ? <span className="truncate font-medium text-[var(--accent)]">{typing}</span> : <span className="truncate">{callPreview(last, me.id, false) ?? (last ? `${last.authorId === me.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, myDevice) ? plain(msgText(last, myDevice)) : attachmentLabel(last.attachments)}` : "")}</span>}
                        <span className="ml-auto" /><RowMarks ix={ix} chat={refOf(row)} unread={pc.unread} />
                        {pc.unread > 0 && <span className="pp-unread ml-auto min-w-[19px] shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-[19px] text-white">{pc.unread}</span>}
                      </div>
                    </div>
                  </button>
                  {!selection && <RowMenuButton onOpen={onMenu(row)} />}
                </li>
              );
            }
            if (row.kind === "group") {
              const g = row.g;
              const last = g.messages.at(-1);
              const typing = typingText(typingByChat[`group:${g.id}`] ?? [], true);
              return (
                <li key={g.id} className="group relative">
                  <button aria-pressed={selection ? checked(row) : undefined} onClick={() => selection ? toggleRow(row) : selectGroup(g.id)} onContextMenu={selection ? undefined : onMenu(row)} className={`flex w-full items-center gap-3 px-4 text-left transition-shadow ${g.id === activeGroup?.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
                  {selection && <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--accent-strong)] text-[var(--accent-strong)]">{checked(row) && <Check size={15}/>}</span>}
                    <Avatar photo={g.photo} name={g.name} size={50} group announcement={g.announcement} />
                    <div className="min-w-0 flex-1 border-b border-[var(--border)] py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span title={"Group · "+memberCountOf(g)+" members"} className="truncate text-base font-semibold">{g.name}</span>
                        <span className={`shrink-0 text-xs ${g.unread || isMarkedUnread(ix, refOf(row)) ? "font-semibold text-[var(--accent-strong)]" : "text-[var(--muted)]"}`}>{listTime(g.lastMessageAt)}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[13px] text-[var(--muted)]">
                        <DraftMark id={"group:"+g.id}/>
                        {typing ? <span className="truncate font-medium text-[var(--accent)]">{typing}</span> : <span className="truncate">{!last ? `${memberCountOf(g).toLocaleString("en-US")} members` : callPreview(last, me.id, true) ?? (last.system ? last.text : `${last.authorId === me.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, myDevice) ? plain(msgText(last, myDevice)) : attachmentLabel(last.attachments)}`)}</span>}
                        <span className="ml-auto" /><RowMarks ix={ix} chat={refOf(row)} unread={g.unread} />
                        {g.unread > 0 && <span className="pp-unread ml-auto min-w-[19px] shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-[19px] text-white">{g.unread}</span>}
                      </div>
                    </div>
                  </button>
                  {!selection && <RowMenuButton onOpen={onMenu(row)} />}
                </li>
              );
            }
            const c = row.c;
            const ct = contactOf(c);
            const co = companyOf(ct);
            const last = lastMsg(c.id);
            const failed = failedIds.has(c.id);
            const assignee = db.users.find((u) => u.id === c.assigneeId);
            const blockedRow = !!ct.blockedAt && filter === "blocked" && !term.text;
            return (
              <li key={c.id} className="group relative">
                <button aria-pressed={selection ? checked(row) : undefined} onClick={() => selection ? toggleRow(row) : select(c.id)} onContextMenu={selection ? undefined : onMenu(row)} className={`flex w-full items-center gap-3 px-4 text-left transition-shadow ${c.id === activeId ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
                  {selection && <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--accent-strong)] text-[var(--accent-strong)]">{checked(row) && <Check size={15}/>}</span>}
                  <span className="relative shrink-0">
                    <Avatar name={co?.name ?? ct.name} size={50} />
                    <span className="absolute -right-1 -bottom-0.5 grid size-5 place-items-center rounded-full bg-[var(--panel-solid)] text-[var(--accent-strong)]" title={ct.type==="business"?"Business":"Customer"}>
                      {ct.type==="business"?<Building2 size={14}/>:<UserIcon size={14}/>}
                    </span>
                  </span>
                  <div className="min-w-0 flex-1 border-b border-[var(--border)] py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span title={[ct.name,ct.designation,c.channel,assignee?.name ?? "Unassigned",CONV_STATUS[c.status].label].filter(Boolean).join(" · ")} className="truncate text-base font-semibold">{co ? co.name : ct.name} · {c.channel}</span>
                      <span className={`shrink-0 text-xs ${c.unread || isMarkedUnread(ix, refOf(row)) ? "font-semibold text-[var(--accent-strong)]" : "text-[var(--muted)]"}`}>{listTime(c.lastMessageAt)}</span>
                    </div>

                    <div className="mt-0.5 flex items-center gap-1 text-[13px] text-[var(--muted)]">
                      <DraftMark id={"conv:"+c.id}/>
                      {failed ? <AlertCircle size={13} className="shrink-0 text-rose-500" /> : last?.direction === "out" && last.audience === "customer" && <Ticks m={last} />}
                      <span className="truncate">{last?.deleted ? "🚫 This message was deleted" : last?.audience === "internal" ? `📝 ${plain(last.text)}` : last ? plain(last.text) || (last.viewOnce ? "View-once media" : attachmentLabel(last.attachments)) : (ct.type === "business" ? "Business" : "Customer") + " · " + c.channel}</span>
                      <span className="ml-auto" /><RowMarks ix={ix} chat={refOf(row)} unread={c.unread} />
                      {c.unread > 0 && <span className="pp-unread ml-auto min-w-[19px] shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-[19px] text-white">{c.unread}</span>}
                    </div>
                    {(ct.blockedAt || c.priority !== "normal" || c.status !== "open" || c.labels.length > 0) && <div className="mt-1 flex flex-wrap items-center gap-1">
                      {ct.blockedAt ? <BlockedPill /> : <>
                        {c.status!=="open" && <StatusPill meta={CONV_STATUS[c.status]} />}
                        {c.priority !== "normal" && <StatusPill meta={PRIORITY[c.priority]} />}
                        {c.labels.map((id) => { const l = db.settings.labels.find((x) => x.id === id); return l ? <Tag key={id} size={12} style={{ color: l.color }} fill={l.color} /> : null; })}
                      </>}
                      {!blockedRow && assignee && <span className="ml-auto truncate text-[11px] text-[var(--muted)]">{assignee ? assignee.name.split(" ")[0] : "Unassigned"}</span>}
                    </div>}
                  </div>
                </button>
                {/* the Blocked tab is the team's list of blocked contacts */}
                {!selection && !blockedRow && <RowMenuButton onOpen={onMenu(row)} />}
                {blockedRow && (
                  <button onClick={() => unblockContact(ct)} className="absolute right-3 bottom-2.5 rounded-full border border-[var(--border-strong)] bg-[var(--input)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--hover)]">Unblock</button>
                )}
              </li>
            );
          })}
          {fresh.length > 0 && (
            <>
              <li className="px-4 pt-3 pb-1 text-[12px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">Start a new chat</li>
              {fresh.map((n) => (
                <li key={n.key}>
                  <button onClick={() => startChat(n)} disabled={!!starting} className="flex w-full items-center gap-3 px-3 text-left hover:bg-[var(--hover)] disabled:opacity-60">
                    <Avatar name={n.name} size={50} />
                    <div className="min-w-0 flex-1 border-b border-[var(--border)] py-3">
                      <div className="truncate text-base font-semibold">{n.name}</div>
                      <div className="truncate text-[12.5px] text-[var(--muted)]">{n.sub}</div>
                    </div>
                    <span className="shrink-0 text-[12px] font-medium text-[var(--accent)]">{starting === n.key ? <Loader2 size={15} className="animate-spin" /> : n.app ? "Chat in app" : "Message"}</span>
                  </button>
                </li>
              ))}
            </>
          )}
          {term.text && extraHits.length > 0 && (
            <>
              <li className="px-4 pt-3 pb-1 text-[12px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">Other matches</li>
              <SearchResults hits={extraHits} searching={searching} onOpen={openHit} />
            </>
          )}
        </ul>
        )}
        {!selection && !term.text && <NewChatButton onClick={()=>setCreate(true)}/>}
      </section>

      {/* chat */}
      {activeGroup ? (
        <section className="flex min-w-0 flex-1 flex-col">
          <GroupView key={activeGroup.id} group={activeGroup} meId={me.id} onBack={() => selectGroup(null)} reload={reloadGroups} communities={communities} groups={groups} starred={starred} onOpenGroup={selectGroup} />
        </section>
      ) : activePm ? (
        <section className="flex min-w-0 flex-1 flex-col">
          <PersonalChatView key={activePm.with.id} person={activePm.with} chatId={activePm.id} chats={personal} blocked={blockedPeople} starred={starred} reload={reloadGroups} onBack={() => selectPm(null)} />
        </section>
      ) : active ? (
        <Chat key={active.id} conv={active} onBack={() => select(null)} details={details} setDetails={setDetails} meId={me.id} starred={starred} reloadStars={reloadGroups} />
      ) : (
        <section className="hidden min-w-0 flex-1 flex-col md:flex">
          <header className="pp-top relative z-30 flex h-[68px] shrink-0 items-center gap-2 border-b border-[var(--border)] px-4">
            <span className="truncate text-lg font-semibold tracking-tight">pingpingme</span>
            <div ref={welcomeToolbar} className="ml-auto shrink-0" />
          </header>
          <div className="pp-home flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto text-center text-[var(--muted)]">
          {moved ? (
            <>
              <RefreshCw size={36} />
              <p className="text-sm">This contact was reclassified.</p>
              <Link className="text-sm font-medium text-[var(--accent)]" href={`/inbox/${contactOf(moved).type}?c=${moved.id}`}>Open in {contactOf(moved).type} inbox →</Link>
            </>
          ) : (
            <ChatWelcome start={()=>setCreate(true)}/>
          )}
        </div>
        </section>
      )}

      {menuAt && <ChatMenu at={menuAt} ix={ix} folder={tab} onClose={() => setMenuAt(null)} />}
      {newCommunity && <NewCommunity groups={groups} onClose={() => setNewCommunity(false)} onCreated={async () => { setNewCommunity(false); await reloadGroups(); }} />}
      {newGroup && <NewGroup onClose={() => setNewGroup(false)} onCreated={async (id) => { setNewGroup(false); await reloadGroups(); selectGroup(id); }} />}
      <NewChatModal open={newChat} onClose={() => { setNewChat(false); setBusinessForm(false); }} kind={businessForm ? "business" : kind} phone={term.digits.length >= 8 ? q.trim() : ""} onCreated={(id) => { setQ(""); select(id); }} />
      {process.env.NODE_ENV === "development" && <SimulateModal open={simulate} onClose={() => setSimulate(false)} />}
    </div>
  );
}

function Chat({ conv, onBack, details, setDetails, meId, starred, reloadStars }: {
  conv: Conversation; onBack: () => void; details: boolean; setDetails: (v: boolean) => void;
  meId: string; starred: Set<string>; reloadStars: () => Promise<void>;
}) {
  const { team, act, toast } = useTeam();
  const db = team!.db;
  const ct = db.contacts.find((c) => c.id === conv.contactId)!;
  const co = db.companies.find((x) => x.id === ct.companyId);
  const messages = db.messages.filter((m) => m.conversationId === conv.id && m.audience !== "reseller");
  // instant send: my messages still on their way show at once (same key as the request's customer tab)
  const outKey = `conv:${conv.id}`;
  const outbox = useOutbox(outKey);
  const shown = withOutbox(outKey, outbox, messages, { direction: "out", authorId: meId, authorName: team!.me.name, audience: "customer" });
  const owner = db.users.find((u) => u.id === conv.assigneeId);
  const channel = { whatsapp: "WhatsApp", web: "Web chat", email: "Email" }[conv.channel];
  const blocked = !!ct.blockedAt;
  const scheduled = useScheduled("conv", conv.id);
  // calls reach customers who use our app (their account is linked to this contact); WhatsApp / email contacts can't be called
  const appCustomer = (db.customers ?? []).find((u) => u.contactId === ct.id);
  const noCall = blocked ? `Unblock ${ct.name} to call` : !appCustomer ? `${ct.name} isn't on our app. Calls work only with customers who use the app.` : undefined;
  const { block, unblock } = useContactBlock();
  const [menu, setMenu] = useState(false);
  const menuRef = useClickAway<HTMLDivElement>(menu, () => setMenu(false));
  // Pin chat / Add to folder… (yours only)
  const chatOptions = useChatOptions({ kind: "conv", id: conv.id, name: co?.name ?? ct.name, unread: conv.unread });
  // WhatsApp-style tools: reply, forward (to personal chats / groups), star (only for you), pin (for the team, at most 50)
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const edits = usePendingEdits();
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const tools = useMessageTools({
    starred, pinned: conv.pinned, canPin: true, reload: reloadStars, onReply: (m) => { setEditing(null); setReplyTo(m); }, onForward: setForwarding, meId,
    // Delete for me: any message. Edit (50 minutes) / delete for everyone: your own notes and app / web-chat replies
    // your notes, and your chat replies to a customer on the app / web chat (WhatsApp messages are already on their phone)
    mine: (m) => m.authorId === meId && !blocked, editable: (m) => m.audience === "internal" || (m.audience === "customer" && m.direction === "out" && !!m.fromChat && conv.channel === "web"),
    onEdit: (m) => { setReplyTo(null); setEditing(m); },
    onDeleted: (ids) => { setEditing((e) => (e && ids.includes(e.id) ? null : e)); setReplyTo((r) => (r && ids.includes(r.id) ? null : r)); },
    pin: (messageId, on) => act("conv.pin", { conversationId: conv.id, messageId, on }, on ? "Pinned" : "Unpinned"),
  });

  return (
    <div className="flex min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar @container relative z-[6] flex min-h-[68px] shrink-0 items-center gap-3 border-b border-[var(--border)] px-3 py-2">
          <button onClick={onBack} className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--active)] md:hidden"><ArrowLeft size={20} /></button>
          <Avatar name={co?.name ?? ct.name} size={40} />
          <div className="min-w-[96px] flex-1">
            <button type="button" aria-label="Contact details" onClick={() => setDetails(!details)} className="block max-w-full truncate text-left font-semibold">{co ? `${co.name} · ${ct.name}` : ct.name}</button>
            <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--muted)]">
              {blocked && <BlockedPill />}
              <span className="truncate">Team inbox · {channel} · {ct.phone} · Owner: <b className="font-medium text-[var(--text)]">{owner?.name ?? "Unassigned"}</b></span>
            </div>
          </div>
          <select aria-label="Conversation status" value={conv.status} onChange={(e) => act("conv.update", { id: conv.id, status: e.target.value }, "Status updated")} className="hidden rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--accent)] @min-[740px]:block">
            {Object.entries(CONV_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <CallHeaderButtons name={ct.name} target={{ type: "personal", userId: appCustomer?.id ?? "" }} blockedText={noCall} />
          {!blocked && <DisappearingPicker value={conv.disappearSeconds} onChange={(v) => act("conv.disappearing", { conversationId: conv.id, seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off")} />}
          <div ref={menuRef} className="relative">
            <button onClick={() => setMenu((x) => !x)} title="More" aria-label="More" aria-expanded={menu} className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--active)]"><MoreVertical size={19} /></button>
            {menu && (
              <>
                <div className="animate-pop absolute top-full right-0 z-30 mt-1 min-w-[200px] overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-xl">
                  {chatOptions.items(() => setMenu(false))}
                  {ct.invitationPending && !blocked && <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[var(--hover)]" onClick={async () => {
                    setMenu(false);
                    if (!await ask({title:"Resend invitation?", message:"Send a new 24-hour setup link to " + ct.email + "? The old link will expire.", ok:"Send invitation"})) return;
                    await act("contact.resendInvitation", {id:ct.id}).then(result => reportInvitation(result,toast)).catch(() => {});
                  }}><Mail size={15} /> Resend invitation</button>}
                  <button onClick={() => { setMenu(false); if (blocked) unblock(ct); else block(ct); }}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] hover:bg-[var(--hover)] ${blocked ? "" : "text-[var(--danger)]"}`}>
                    <Ban size={15} /> {blocked ? "Unblock" : "Block"} {ct.name}
                  </button>
                </div>
              </>
            )}
          </div>
          {chatOptions.picker}
          <button onClick={() => setDetails(!details)} title="Details" className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--active)]">{details ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}</button>
        </header>
        <MessageList
          messages={edits.apply(shown)}
          side={(m) => (m.direction === "out" ? "right" : "left")}
          onRetry={(m) => act("conv.retry", { messageId: m.id, text: m.text.replace("[fail]", "").trim() }, "Retrying…")}
          tools={tools}
        />
        {!blocked && <ScheduledBar items={scheduled.items} textOf={(s) => s.text}
          onSave={(s, { repeat, ...c }) => act("scheduled.edit", { id: s.id, ...c, ...repeatEditPayload(repeat) }, editToast({ ...c, repeat }, s))} />}
        <Composer draftId={outKey}
          savedReplies={db.savedReplies}
          modes={[
            { id: "customer", kind: "customer", label: `Reply to ${ct.name.split(" ")[0]}`, hint: `Sent to the customer via ${channel}` },
            { id: "internal", kind: "internal", label: "Internal note", hint: "Only your team can see this — never sent" },
          ]}
          allowViewOnce
          disabled={blocked ? `${ct.name} is blocked. Tap to unblock.` : undefined}
          onDisabledClick={blocked ? () => unblock(ct) : undefined}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          meId={meId}
          onSend={async (mode, text, attachments, opts) => {
            if (editing) {
              const m = editing;
              setEditing(null);
              edits.run(m.id, text, () => act("msg.edit", { messageId: m.id, text })); // shows at once
              return;
            }
            // a reply to the customer can only quote what the customer can see
            const quote = replyTo && (mode === "internal" || replyTo.audience === "customer") ? replyTo.id : undefined;
            const audience = mode as Message["audience"];
            const viewOnce = opts?.viewOnce;
            // shows at once with a clock; the box clears now and the bubble itself says if it didn't go
            sendNow(outKey, { text, attachments, viewOnce, replyTo: quote, audience }, messages.map((m) => m.id),
              () => act("conv.send", { conversationId: conv.id, audience, text, attachments: attachments.map((a) => a.id), viewOnce, replyTo: quote }, undefined, { quiet: true, silent: true }));
            setReplyTo(null);
          }}
          onSchedule={(mode, text, attachments, sendAt, opts) => act("scheduled.create", { kind: "conv", targetId: conv.id, audience: mode, text, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) },
            scheduledToast(sendAt, opts?.repeat, `${mode === "internal" ? "Note" : "Reply"} scheduled`))}
        />
      </section>
      {forwarding && <ForwardDialog msgs={forwarding} meId={meId} onClose={() => setForwarding(null)} />}
      {details && <Details conv={conv} onClose={() => setDetails(false)} />}
    </div>
  );
}

function Details({ conv, onClose }: { conv: Conversation; onClose: () => void }) {
  const { team, act, now } = useTeam();
  const db = team!.db;
  const ct = db.contacts.find((c) => c.id === conv.contactId)!;
  const co = db.companies.find((x) => x.id === ct.companyId);
  const [modal, setModal] = useState<null | "request" | "reminder" | "case" | "contact" | "company">(null);
  const requests = db.requests.filter((r) => r.contactId === ct.id);
  const orders = db.orders.filter((o) => o.contactId === ct.id || (co && db.contacts.find((c) => c.id === o.contactId)?.companyId === co.id));
  const cases = db.cases.filter((c) => c.contactId === ct.id);
  const reminders = db.reminders.filter((r) => !r.done && r.entity === "conversation" && r.entityId === conv.id);
  const colleagues = co ? db.contacts.filter((c) => c.companyId === co.id && c.id !== ct.id) : [];
  const agents = db.users.filter((u) => u.role !== "reseller" && u.active);
  const files = db.messages.filter((m) => m.conversationId === conv.id).flatMap((m) => m.attachments);
  const lastIn = db.messages.filter((m) => m.conversationId === conv.id && m.direction === "in").at(-1);
  const { block, unblock } = useContactBlock();
  const blockedBy = db.users.find((u) => u.id === ct.blockedBy);

  return (
    <aside className="animate-slide fixed inset-0 z-30 flex flex-col bg-[var(--panel-solid)] sm:left-auto sm:w-[360px] sm:border-l sm:border-[var(--border)] sm:shadow-2xl 2xl:static 2xl:bg-transparent 2xl:shadow-none">
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--panel-solid)] px-4 2xl:hidden">
        <button onClick={onClose} className="text-[var(--muted)]"><ArrowLeft size={20} /></button>
        <span className="font-medium">Details</span>
      </header>
      <div className="scroll-thin flex-1 space-y-3 overflow-y-auto p-3">
        <Card>
          <div className="flex flex-col items-center p-4 text-center">
            <Avatar name={ct.name} size={64} />
            <div className="mt-2 text-[17px] font-semibold">{ct.name}</div>
            {ct.designation && <div className="text-[13px] text-[var(--muted)]">{ct.designation}</div>}
            <div className="mt-2 space-y-1 text-[13px] text-[var(--muted)]">
              <div className="flex items-center justify-center gap-1.5"><Phone size={13} />{ct.phone}</div>
              {ct.email && <div className="flex items-center justify-center gap-1.5"><Mail size={13} />{ct.email}</div>}
              {ct.city && <div className="flex items-center justify-center gap-1.5"><MapPin size={13} />{ct.city}</div>}
              {lastIn && <div>Last message {relative(lastIn.createdAt, now)}</div>}
              {ct.blockedAt && <div className="flex items-center justify-center gap-1.5 text-[var(--danger)]"><Ban size={13} />Blocked{blockedBy ? ` by ${blockedBy.name}` : ""} · {relative(ct.blockedAt, now)}</div>}
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setModal("contact")}><Pencil size={13} /> Edit</Button>
              <Button size="sm" variant="outline" onClick={() => act("contact.update", { id: ct.id, type: ct.type === "customer" ? "business" : "customer" }, `Moved to ${ct.type === "customer" ? "business" : "customer"} inbox — history kept`)}>
                <RefreshCw size={13} /> Make {ct.type === "customer" ? "business" : "customer"}
              </Button>
            </div>
            <Button size="sm" variant={ct.blockedAt ? "outline" : "danger"} className="mt-2" onClick={() => (ct.blockedAt ? unblock(ct) : block(ct))}>
              <Ban size={13} /> {ct.blockedAt ? "Unblock" : "Block"} {ct.name.split(" ")[0]}
            </Button>
          </div>
        </Card>

        {ct.type === "business" && (
          <Card title={<span className="flex items-center gap-2"><Building2 size={15} /> Company profile</span>} action={!co && <Button size="sm" variant="ghost" onClick={() => setModal("company")}><Plus size={14} /> Add</Button>}>
            {co ? (
              <div className="space-y-1 p-4 text-[13px]">
                <div className="text-[15px] font-semibold">{co.name}</div>
                <div className="text-[var(--muted)]">{co.industry}{co.gstin ? ` · GSTIN ${co.gstin}` : ""}</div>
                <div className="text-[var(--muted)]">{co.address}</div>
                {co.website && <div className="text-[var(--accent)]">{co.website}</div>}
                <div className="pt-2 text-[12px] font-semibold text-[var(--muted)]"><Users size={12} className="mr-1 inline" />Contact people</div>
                <div className="flex items-center gap-2"><Avatar name={ct.name} size={24} /><span>{ct.name}</span><Pill tone="green">this chat</Pill></div>
                {colleagues.map((c) => {
                  const cv = db.conversations.find((x) => x.contactId === c.id);
                  return <Link key={c.id} href={cv ? `/inbox/business?c=${cv.id}` : "#"} className="flex items-center gap-2 hover:underline"><Avatar name={c.name} size={24} /><span>{c.name}</span><span className="text-[var(--muted)]">{c.designation}</span></Link>;
                })}
              </div>
            ) : <p className="p-4 text-[13px] text-[var(--muted)]">No company linked yet.</p>}
          </Card>
        )}

        <Card title="Conversation">
          <div className="space-y-3 p-4">
            <Field label="Assigned agent">
              <select className={inputCls} value={conv.assigneeId ?? ""} onChange={(e) => act("conv.update", { id: conv.id, assigneeId: e.target.value }, "Assigned")}>
                <option value="">Unassigned</option>
                {agents.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Status">
                <select className={inputCls} value={conv.status} onChange={(e) => act("conv.update", { id: conv.id, status: e.target.value })}>
                  {Object.entries(CONV_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select className={inputCls} value={conv.priority} onChange={(e) => act("conv.update", { id: conv.id, priority: e.target.value })}>
                  {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </Field>
            </div>
            <div>
              <div className="mb-1.5 text-[12.5px] font-medium text-[var(--muted)]">Labels</div>
              <div className="flex flex-wrap gap-1.5">
                {db.settings.labels.map((l) => {
                  const on = conv.labels.includes(l.id);
                  return (
                    <button key={l.id} onClick={() => act("conv.update", { id: conv.id, labels: on ? conv.labels.filter((x) => x !== l.id) : [...conv.labels, l.id] })}
                      className="rounded-full border px-2.5 py-0.5 text-[12px] transition" style={on ? { background: l.color, borderColor: l.color, color: "#fff" } : { borderColor: l.color, color: l.color }}>
                      {l.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <Card title={<span className="flex items-center gap-2"><ClipboardList size={15} /> Requests</span>} action={<Button size="sm" variant="ghost" onClick={() => setModal("request")}><Plus size={14} /> New</Button>}>
          <ul className="divide-y divide-[var(--border)]">
            {requests.length === 0 && <li className="px-4 py-3 text-[13px] text-[var(--muted)]">No requests yet — create one to bring in a reseller.</li>}
            {requests.map((r) => (
              <li key={r.id}><Link href={`/requests/${r.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] hover:bg-[var(--hover)]">
                <span className="tabular-nums text-[11.5px] text-[var(--muted)]">{r.ref}</span><span className="min-w-0 flex-1 truncate">{r.title}</span><StatusPill meta={REQ_STATUS[r.status]} />
              </Link></li>
            ))}
          </ul>
        </Card>

        <Card title={<span className="flex items-center gap-2"><Package size={15} /> Order history</span>}>
          <ul className="divide-y divide-[var(--border)]">
            {orders.length === 0 && <li className="px-4 py-3 text-[13px] text-[var(--muted)]">No orders yet.</li>}
            {orders.map((o) => (
              <li key={o.id}><Link href={`/orders?o=${o.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] hover:bg-[var(--hover)]">
                <span className="tabular-nums text-[11.5px] text-[var(--muted)]">{o.ref}</span><span className="flex-1">{rupees(o.total)}</span><StatusPill meta={ORDER_STATUS[o.status]} />
              </Link></li>
            ))}
          </ul>
        </Card>

        <Card title={<span className="flex items-center gap-2"><Scale size={15} /> Cases</span>} action={<Button size="sm" variant="ghost" onClick={() => setModal("case")}><Plus size={14} /> Open</Button>}>
          <ul className="divide-y divide-[var(--border)]">
            {cases.length === 0 && <li className="px-4 py-3 text-[13px] text-[var(--muted)]">No complaints.</li>}
            {cases.map((c) => (
              <li key={c.id}><Link href={`/mediation?case=${c.id}`} className="flex items-center gap-2 px-4 py-2.5 text-[13px] hover:bg-[var(--hover)]">
                <span className="tabular-nums text-[11.5px] text-[var(--muted)]">{c.ref}</span><span className="min-w-0 flex-1 truncate">{c.title}</span><StatusPill meta={CASE_STATUS[c.status]} />
              </Link></li>
            ))}
          </ul>
        </Card>

        <Card title={<span className="flex items-center gap-2"><Bell size={15} /> Follow-ups</span>} action={<Button size="sm" variant="ghost" onClick={() => setModal("reminder")}><Plus size={14} /> Add</Button>}>
          <ul className="divide-y divide-[var(--border)]">
            {reminders.length === 0 && <li className="px-4 py-3 text-[13px] text-[var(--muted)]">No reminders.</li>}
            {reminders.map((r) => (
              <li key={r.id} className="flex items-center gap-2 px-4 py-2.5 text-[13px]">
                <span className="min-w-0 flex-1"><span className="block truncate">{r.text}</span><span className={`text-[11.5px] ${r.dueAt < now ? "text-rose-500" : "text-[var(--muted)]"}`}>{relative(r.dueAt, now)}</span></span>
                <button onClick={() => act("reminder.done", { id: r.id })} className="text-[12px] font-medium text-[var(--accent)]">Done</button>
              </li>
            ))}
          </ul>
        </Card>

        {files.length > 0 && (
          <Card title="Attachments">
            <div className="space-y-1 p-3">{files.map((a) => {
              const url = `/api/files/${a.id}`;
              const style = "block max-w-full truncate text-[13px] text-[var(--accent)] hover:underline";
              return isPdf(a)
                ? <PdfButton key={a.id} url={url} name={a.name} className={style}>{a.name}</PdfButton>
                : <a key={a.id} href={url} target="_blank" rel="noreferrer" className={style}>{a.name}</a>;
            })}</div>
          </Card>
        )}
      </div>

      <CreateRequestModal open={modal === "request"} onClose={() => setModal(null)} conversationId={conv.id} contactId={ct.id}
        defaultText={db.messages.filter((m) => m.conversationId === conv.id && m.direction === "in").slice(-2).map((m) => m.text).join("\n")} />
      <ReminderModal open={modal === "reminder"} onClose={() => setModal(null)} entity="conversation" entityId={conv.id} defaultText={`Follow up with ${ct.name}`} />
      <OpenCaseModal open={modal === "case"} onClose={() => setModal(null)} contactId={ct.id} />
      <EditContactModal open={modal === "contact"} onClose={() => setModal(null)} contact={ct} />
      <CompanyModal open={modal === "company"} onClose={() => setModal(null)} contactId={ct.id} />
    </aside>
  );
}

/** Muted label for a conversation whose contact the team blocked. */
export function BlockedPill() {
  return <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--input)] px-2 py-0.5 text-[11px] text-[var(--muted)]"><Ban size={11} /> Blocked</span>;
}

function EditContactModal({ open, onClose, contact }: { open: boolean; onClose: () => void; contact: Contact }) {
  const { team, act } = useTeam();
  const [f, setF] = useState({ name: contact.name, email: contact.email ?? "", city: contact.city ?? "", designation: contact.designation ?? "", companyId: contact.companyId ?? "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Edit contact">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act("contact.update", { id: contact.id, ...f }, "Contact saved").then(onClose).catch(() => {}); }}>
        <Field label="Name"><input className={inputCls} value={f.name} onChange={set("name")} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email"><input className={inputCls} value={f.email} onChange={set("email")} /></Field>
          <Field label="City"><input className={inputCls} value={f.city} onChange={set("city")} /></Field>
          <Field label="Designation"><input className={inputCls} value={f.designation} onChange={set("designation")} /></Field>
          <Field label="Company">
            <select className={inputCls} value={f.companyId} onChange={set("companyId")}>
              <option value="">— none —</option>
              {team!.db.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button>Save</Button></div>
      </form>
    </Modal>
  );
}

function CompanyModal({ open, onClose, contactId }: { open: boolean; onClose: () => void; contactId: string }) {
  const { act } = useTeam();
  const [f, setF] = useState({ name: "", industry: "", address: "", gstin: "", website: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Add company profile">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act("company.create", { ...f, contactId }, "Company added").then(onClose).catch(() => {}); }}>
        <Field label="Company name"><input className={inputCls} value={f.name} onChange={set("name")} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Industry"><input className={inputCls} value={f.industry} onChange={set("industry")} /></Field>
          <Field label="GSTIN"><input className={inputCls} value={f.gstin} onChange={set("gstin")} /></Field>
        </div>
        <Field label="Address"><input className={inputCls} value={f.address} onChange={set("address")} /></Field>
        <Field label="Website"><input className={inputCls} value={f.website} onChange={set("website")} /></Field>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button>Save</Button></div>
      </form>
    </Modal>
  );
}

function NewChatModal({ open, onClose, kind, onCreated, phone = "" }: { open: boolean; onClose: () => void; kind: ContactType; onCreated: (id: string) => void; phone?: string }) {
  const { team, act, toast } = useTeam();
  const [f, setF] = useState({ name: "", phone, email: "", city: "", companyId: "" });
  useEffect(() => { if (open && phone) setF((x) => ({ ...x, phone })); }, [open, phone]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title={kind === "business" ? "New business contact" : "New customer"}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (!validPhone(f.phone)) return;
        const id = createdContact(await act("contact.create", { ...f, type: kind, reportInvitation: true }).catch(() => null), toast);
        if (id) { onClose(); onCreated(id as string); }
      }}>
        <Field label="Name"><input className={inputCls} value={f.name} onChange={set("name")} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone (with country code)"><input className={inputCls} type="tel" value={f.phone} onChange={set("phone")} placeholder="+91…" required />{f.phone && !validPhone(f.phone) && <span role="alert">Enter 8–15 digits including country code.</span>}</Field>
          <Field label="City"><input className={inputCls} value={f.city} onChange={set("city")} /></Field>
        </div>
        {kind === "customer" && <p className="text-sm text-[var(--muted)]">Private until assigned. Add an email for a 24-hour password setup link.</p>}
        <Field label="Email"><input className={inputCls} value={f.email} onChange={set("email")} /></Field>
        {kind === "business" && (
          <Field label="Company"><select className={inputCls} value={f.companyId} onChange={set("companyId")}><option value="">— add later —</option>{team!.db.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        )}
        <p className="text-[12px] text-[var(--muted)]">Note: on WhatsApp, the first message to a new contact must use an approved template and the contact&apos;s consent.</p>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!validPhone(f.phone)}>Create</Button></div>
      </form>
    </Modal>
  );
}

function SimulateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { act } = useTeam();
  const [f, setF] = useState({ from: "+919876501234", name: "Rohan Mehta", text: "Hi, do you have wireless earbuds in stock?", eventId: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Simulate incoming message">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        const r = (await act("inbound.simulate", { ...f, eventId: f.eventId || undefined }).catch(() => null)) as { duplicate?: boolean } | null;
        if (r) { if (r.duplicate) alertDup(); onClose(); }
      }}>
        <p className="text-[12.5px] text-[var(--muted)]">Stands in for the channel webhook until WhatsApp is connected. A known phone number is matched to its contact; a new one creates a customer.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From phone"><input className={inputCls} value={f.from} onChange={set("from")} required /></Field>
          <Field label="Profile name"><input className={inputCls} value={f.name} onChange={set("name")} /></Field>
        </div>
        <Field label="Message"><textarea className={inputCls} rows={3} value={f.text} onChange={set("text")} required /></Field>
        <Field label="Provider event ID (optional)" hint="Send the same ID twice to see duplicate protection."><input className={inputCls} value={f.eventId} onChange={set("eventId")} placeholder="wamid.HBgM…" /></Field>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button>Receive</Button></div>
      </form>
    </Modal>
  );
}

function alertDup() {
  const el = document.createElement("div");
  el.textContent = "Duplicate event ignored — no new message created";
  el.className = "fixed bottom-16 left-1/2 z-[100] -translate-x-1/2 rounded-lg bg-amber-500 px-4 py-2 text-sm text-white shadow-lg";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}
