"use client";
import Sponsored from "./Sponsored";

import { attachmentLabel } from "@/mobile/src/shared/chatList";
import { ShopThreads } from "./ShopThreads";
import { ShopMenu, ShopMessage } from "./ShopMenu";
import { useChatShop } from "@/mobile/src/shared/chatShop";
import { useChatSelection } from "./useChatSelection";
import ChatWelcome from "./layout/ChatWelcome";
import { customerFilters, moreFilters } from "@/mobile/src/shared/customerFilters";
import { ChevronDown, SquarePen, ListChecks, SlidersHorizontal, Headphones, UserRound, Inbox, Mail } from "lucide-react";
import { usePeopleSearch } from "@/lib/client/usePeopleSearch";
import { TodoButton } from "./Todo";
import ThemePicker from "./layout/ThemePicker";
import { ContactPicker, NewChatButton } from "./ContactPicker";
import { ChatPhoto } from "@/components/ChatPhoto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Ban, Check, Crown, Download, FolderOpen, Heart, Images, Info, Loader2, Lock, LogOut, Megaphone, MessagesSquare, MoreVertical, Pencil, Search, Settings, Trash2, UserMinus, UserPlus, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/client/store";
import type { Attachment, Community, GroupChat, GroupMember, GroupMembersPage, Message, Person, PersonalChat } from "@/lib/types";
import { listTime } from "@/lib/format";
import { plain } from "@/lib/chatFormat";
import { Avatar, Button, Empty, Modal, inputCls, useClickAway } from "./ui";
import { Composer, DisappearingPicker, MessageList, DELETED_TEXT, canDeleteOwn, canEditOwn, disappearLabel, snippet, usePendingEdits, type MessageTools } from "./Thread";
import { Forward as ForwardIcon } from "lucide-react";
import { CommunityInfo, NewCommunity } from "./Community";
import { SearchChips, SearchResults, useGlobalSearch, type SearchHit, type SearchType } from "./GlobalSearch";
import { fuzzyScore } from "@/lib/fuzzy";
import { matchesChatUsername } from "@/lib/username";
import { E2E_GROUP_LIMIT, LOCKED_TEXT, convertForForward, filesOf, openMessage, sealTo, shapeOf, useE2E } from "@/lib/client/e2e";
import type { E2EFile, MyDevice } from "@/lib/e2eCore";
import { postingPrompt } from "../mobile/src/shared/posting";
import { ask } from "@/components/Confirm";
import { taskRevokePrompt } from "@/mobile/src/shared/taskChat";
import { failedChatKeys, sendNow, useOutbox, withOutbox } from "@/lib/client/outbox";
import { CallHeaderButtons, GroupCallBanner } from "./calls/CallButtons";
import { useCalls, useCallStarter } from "./calls/CallProvider";
import { callLogText } from "@/lib/client/calls/format";
import type { CallLog, ScheduledMessage } from "@/lib/types";
import { ScheduledBar, editToast, repeatEditPayload, repeatPayload, scheduledToast, useScheduled } from "./Scheduled";
import { ChatMenu, FolderPicker, FolderTabs, DraftMark, RowMarks, RowMenuButton, menuFrom, useChatOptions, useChatPrefs, useClearUnreadMark, useFolderTab, type MenuAt, type MenuChat } from "./ChatFolders";
import { ALL, arrange, isMarkedUnread, MAX_FOLDERS, unreadChats, type ChatRef } from "@/lib/chatList";
import { BubblesSkeleton, ChatRowsSkeleton, ThreadSkeleton } from "./Skeleton";
import { typingText, useTyping, useTypingAll } from "@/lib/client/typing";
import { GroupShared } from "./GroupShared";

/** Scheduled messages of a personal / group chat: the words (opened here if encrypted) and saving a change (sealed again). */
function scheduledHelpers(e2e: ReturnType<typeof useE2E>, act: ReturnType<typeof useStore>["act"]) {
  const textOf = (s: ScheduledMessage) => (s.e2e ? openMessage(s.id, s.e2e, e2e.me)?.text ?? null : s.text);
  const onSave = async (s: ScheduledMessage, change: { text?: string; sendAt?: number; repeat?: number[] | null }) => {
    const payload: Record<string, unknown> = { id: s.id, ...repeatEditPayload(change.repeat) };
    if (change.sendAt !== undefined) payload.sendAt = change.sendAt;
    if (change.text !== undefined) {
      // an encrypted one gets a new envelope with the same files, a plain one stays plain
      if (s.e2e) Object.assign(payload, await sealFor(e2e, change.text, filesOf(openMessage(s.id, s.e2e, e2e.me), s.attachments), s.viewOnce));
      else payload.text = change.text;
    }
    await act("scheduled.edit", payload, editToast(change, s));
  };
  return { textOf, onSave };
}

/**
 * What to send: encrypted ({ e2e }) when the chat is encrypted, else plain ({ text }). Files uploaded encrypted can
 * only go in an encrypted message — if that isn't possible right now, stop instead of sending unreadable files.
 */
async function sealFor(e2e: ReturnType<typeof useE2E>, text: string, attachments: Attachment[], viewOnce?: boolean): Promise<{ text: string } | { e2e: NonNullable<Awaited<ReturnType<ReturnType<typeof useE2E>["seal"]>>> }> {
  const files = attachments.filter((a) => a.e2e).map((a) => e2eFile(a, viewOnce));
  if (!e2e.enabled && !files.length) return { text };
  const env = await e2e.seal({ text, files });
  if (env) return { e2e: env };
  if (files.length) throw new Error("Couldn't encrypt this message — try again");
  return { text };
}

/** A file as it goes inside an encrypted message. View once: no blurred stand-in (it would show the photo). */
function e2eFile(a: Attachment, viewOnce?: boolean): E2EFile {
  const shape = shapeOf(a);
  if (viewOnce) delete shape.preview;
  return { id: a.id, key: a.e2e!.key, nonce: a.e2e!.nonce, name: a.name, mime: a.mime, size: a.size, ...shape };
}

/** Text of a chat message for lists and bubbles — encrypted ones are opened on this device. */
export function msgText(m: { id: string; text: string; e2e?: Parameters<typeof openMessage>[1]; deleted?: boolean }, dev: MyDevice | null) {
  if (m.deleted) return `🚫 ${DELETED_TEXT}`;
  if (!m.e2e) return m.text;
  const b = openMessage(m.id, m.e2e, dev);
  return b ? b.text : dev ? LOCKED_TEXT : "🔒 Encrypted message";
}
/** Chat list preview of a call log line ("Missed voice call", "Voice call · 4:12"), or null for other messages. */
export function callPreview(m: { call?: CallLog; authorId: string; deleted?: boolean } | undefined, meId: string | undefined, group: boolean) {
  return m?.call && !m.deleted ? callLogText(m.call, m.authorId === meId, group) : null;
}
const EMPTY_STARRED = new Set<string>();
/** Groups can have up to 200,000 members (like Telegram); above E2E_GROUP_LIMIT they are "large" and not encrypted. */
export const MAX_GROUP = 200_000;
const ADD_BATCH = 1_000; // the server takes at most 1,000 people per create / add request
const num = (n: number) => n.toLocaleString("en-US");
/** The real member count (`members` is only a page in a large group). */
export const memberCountOf = (g: GroupChat) => g.memberCount ?? g.members.length;
export const isLargeGroup = (g: GroupChat) => !!g.large || memberCountOf(g) > E2E_GROUP_LIMIT;
export const LARGE_GROUP_TEXT = "Large group · messages are not end-to-end encrypted";

export function usePersonalChats() {
  const { peopleFeed } = useStore();
  const snapshot = useSyncExternalStore(peopleFeed.subscribe, peopleFeed.snapshot, peopleFeed.snapshot);
  const reload = useCallback(() => peopleFeed.load(), [peopleFeed]);
  const chats = snapshot?.chats ?? null;
  const groups = snapshot?.groups ?? [];
  const unread = (chats ?? []).reduce((n, c) => n + c.unread, 0) + groups.reduce((n, g) => n + g.unread, 0);
  return { chats, shopChats: snapshot?.shopChats ?? [], groups, communities: snapshot?.communities ?? [], blocked: snapshot?.blocked ?? [], starred: snapshot?.starred ?? EMPTY_STARRED, reload, unread };
}

/** Where a message can be forwarded: a personal chat or a group. */
type ForwardTarget = { key: string; name: string; username?: string; group: boolean; send: Record<string, unknown>; people: string[]; large: boolean; action: string; at: number; sub?: string };
const MAX_FORWARD_CHATS = 5; // like WhatsApp
const unreadable = (m: Message) => m.text === LOCKED_TEXT || m.text === "🔒 Encrypted message";

/**
 * Forward messages to up to 5 chats. Files get their own copy on the server (file.forward); encrypted chats get a new
 * envelope sealed for the people there (an encrypted file keeps its key, the copy is the same ciphertext).
 */
async function forwardOne(m: Message, t: ForwardTarget, meId: string, act: ReturnType<typeof useStore>["act"]) {
  // files of the same kind as the target chat get a server copy; the others are encrypted / opened here (convertForForward)
  const filesFor = async (encrypt: boolean): Promise<Attachment[]> => {
    const same = m.attachments.filter((a) => !!a.e2e === encrypt);
    const copies = same.length ? (await act("file.forward", { ids: same.map((a) => a.id) })) as Attachment[] : [];
    return Promise.all(m.attachments.map((a) => (!!a.e2e === encrypt ? { ...a, id: copies[same.indexOf(a)].id } : convertForForward(a, encrypt))));
  };
  // encrypted when everyone there can get encrypted messages (a large group never is)
  if (!t.large && await sealTo(meId, t.people, { text: "", files: [] })) {
    const files = await filesFor(true);
    const env = await sealTo(meId, t.people, { text: m.text, files: files.map((a) => e2eFile(a, m.viewOnce)) });
    if (!env) throw new Error(`Couldn't encrypt for ${t.name} — try again`);
    return act(t.action, { ...t.send, e2e: env, attachments: files.map((a) => a.id), forwarded: true });
  }
  // couldn't seal (they have no device key yet, or the key lookup failed): encrypted files stay encrypted — only a
  // large group, which is never encrypted, gets them opened
  if (!t.large && m.attachments.some((a) => a.e2e)) throw new Error(`Couldn't encrypt for ${t.name} — try again`);
  const files = await filesFor(false);
  return act(t.action, { ...t.send, text: m.text, ...(t.group ? { plain: true } : {}), attachments: files.map((a) => a.id), forwarded: true });
}

export function ForwardDialog({ msgs, meId, onClose }: { msgs: Message[]; meId: string; onClose: () => void }) {
  const { act, toast } = useStore();
  const { chats, groups, reload } = usePersonalChats();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<ForwardTarget[]>([]); // kept as targets: a searched person stays picked after the search changes
  const [busy, setBusy] = useState(false);
  // like WhatsApp: the search also finds people you haven't chatted with yet by username
  const { found, searching } = usePeopleSearch(q);
  const targets: ForwardTarget[] = useMemo(() => [
    ...(chats ?? []).filter((c) => !c.blocked && !c.tasksOnly).map((c) => ({ key: c.id, name: c.with.name, username: c.with.username, sub: c.with.hint, group: false, send: { chatId: c.id }, people: [c.with.id], large: false, action: "pm.send", at: c.lastMessageAt })),
    ...groups.filter((g) => g.canSend !== false).map((g) => ({ key: g.id, name: g.name, group: true, send: { groupId: g.id }, people: g.members.map((x) => x.id), large: isLargeGroup(g), action: "group.send", at: g.lastMessageAt })),
  ].sort((a, b) => b.at - a.at), [chats, groups]); // most recent chat first, like WhatsApp (where you just forwarded comes up top)
  const t = q.trim().toLowerCase();
  const shown = targets.filter((x) => !t || (x.group ? fuzzyScore(t, x.name) >= 0.55 || groups.find((g) => g.id === x.key)?.members.some((m) => matchesChatUsername(t, m.username)) : matchesChatUsername(t, x.username)));
  const others: ForwardTarget[] = t ? (found ?? [])
    .filter((p) => !p.blocked && p.id !== meId && !(chats ?? []).some((c) => c.with.id === p.id))
    .map((p) => ({ key: `u:${p.id}`, name: p.name, group: false, send: { userId: p.id }, people: [p.id], large: false, action: "pm.send", at: 0, sub: `${p.role === "team" ? "Our team" : p.role === "reseller" ? "Reseller" : "Customer"}${p.hint ? ` · ${p.hint}` : ""}` })) : [];
  const ok = msgs.filter((m) => !unreadable(m) && !m.viewOnce);
  const isPicked = (x: ForwardTarget) => picked.some((p) => p.key === x.key);
  const toggle = (x: ForwardTarget) => setPicked((p) => (p.some((y) => y.key === x.key) ? p.filter((y) => y.key !== x.key) : p.length >= MAX_FORWARD_CHATS ? (toast(`You can forward to up to ${MAX_FORWARD_CHATS} chats`, "error"), p) : [...p, x]));
  const send = async () => {
    setBusy(true);
    let failed = 0;
    try {
      for (const target of picked) {
        // a new chat: the first message creates it, the next ones go to that chat
        let to = target;
        for (const m of [...ok].sort((a, b) => a.createdAt - b.createdAt)) {
          try {
            const chatId = await forwardOne(m, to, meId, act);
            if (typeof chatId === "string" && "userId" in to.send) to = { ...to, send: { chatId } };
          } catch (e) { failed++; toast(e instanceof Error ? e.message : "Couldn't forward", "error"); }
        }
      }
      if (!failed) toast(picked.length === 1 ? `Forwarded to ${picked[0].name}` : `Forwarded to ${picked.length} chats`);
      await reload();
      onClose();
    } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Forward ${ok.length === 1 ? "message" : `${ok.length} messages`}`}>
      <div className="space-y-3">
        {ok.length < msgs.length && <p className="text-[12.5px] text-[var(--muted)]">{msgs.length - ok.length} can&apos;t be forwarded (view once, or not opened on this device).</p>}
        {ok[0] && <div className="rounded-[12px] border-l-4 border-[var(--accent)] bg-[var(--input)] px-3 py-1.5 text-[12.5px] text-[var(--muted)]"><span className="line-clamp-2">{snippet(ok[0])}{ok.length > 1 && ` · +${ok.length - 1} more`}</span></div>}
        <label className="flex items-center gap-2 rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] px-3 py-2 focus-within:border-[var(--accent)]">
          <Search size={15} className="text-[var(--muted)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username or group" className="w-full bg-transparent text-sm outline-none" autoFocus />
          {searching && <Loader2 size={14} className="shrink-0 animate-spin text-[var(--muted)]" />}
        </label>
        <ul className="scroll-thin max-h-64 overflow-y-auto">
          {!chats && <ChatRowsSkeleton count={4} avatar={34} compact />}
          {chats && !shown.length && !others.length && <li className="px-2 py-3 text-[13px] text-[var(--muted)]">{searching ? "Searching…" : t ? `Nobody found for \u201c${q.trim()}\u201d.` : "No chats yet — search for someone."}</li>}
          {[...shown, ...others].map((x, i) => {
            const on = isPicked(x);
            return (
              <li key={x.key}>
                {x.key.startsWith("u:") && i === shown.length && <div className="px-2 pt-2 pb-1 text-[11.5px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">Other people</div>}
                <button onClick={() => toggle(x)} className="flex w-full items-center gap-3 rounded-[14px] px-2 py-1.5 text-left hover:bg-[var(--hover)]">
                  <Avatar name={x.name} size={34} group={x.group} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{x.name}</span>
                    {x.sub && <span className="block truncate text-[12px] text-[var(--muted)]">{x.sub}</span>}
                  </span>
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border-strong)]"}`}>{on && <Check size={13} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-[var(--muted)]">{picked.length} of {MAX_FORWARD_CHATS} chats</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={!picked.length || !ok.length || busy} onClick={send}>{busy ? <Loader2 size={15} className="animate-spin" /> : <ForwardIcon size={15} />} Forward</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Reply / forward / star / pin / edit / delete for one personal chat, group or customer chat. */
export function useMessageTools({ starred, pinned, canPin, pin, reload, onReply, onForward, meId, mine, onEdit, deleteForMe = true, editable, onDeleted }: {
  starred: Set<string>; pinned?: string[]; canPin: boolean; reload: () => Promise<void>;
  pin: (messageId: string, on: boolean) => Promise<unknown>; onReply: (m: Message) => void; onForward: (ms: Message[]) => void;
  meId?: string;
  /** which messages are yours (edit / delete for everyone) */
  mine: (m: Message) => boolean;
  onEdit: (m: Message) => void;
  /** false in the shared customer inbox */
  deleteForMe?: boolean;
  /** extra rule for what may be edited / deleted for everyone (the inbox: internal notes only) */
  editable?: (m: Message) => boolean;
  /** after deleting: the screen drops an edit / reply that points at these */
  onDeleted?: (ids: string[]) => void;
}): MessageTools {
  const { act, toast, peopleFeed } = useStore();
  const ok = (m: Message) => !editable || editable(m);
  return {
    starred, pinned: pinned ?? [], canPin, onReply, onForward, meId,
    canEdit: (m) => ok(m) && canEditOwn(m, mine(m)),
    onEdit,
    deleteForMe,
    canDeleteForEveryone: (m) => ok(m) && canDeleteOwn(m, mine(m)),
    onDelete: async (ms, forEveryone) => {
      if (!forEveryone && ms.length && ms.every(m => m.call)) {
        const callLogIds = ms.map(m => m.id);
        try {
          await peopleFeed.hideCalls(callLogIds, () =>
            act("msg.delete", { callLogIds, forEveryone: false }, undefined, { quiet: true }));
          onDeleted?.(callLogIds);
          toast(ms.length === 1 ? "Call entry deleted" : ms.length + " call entries deleted");
        } catch { /* The feed restored the entries and act displayed the error. */ }
        return;
      }
      let done = 0;
      const gone: string[] = [];
      for (const m of ms) { try { await act("msg.delete", { messageId: m.id, forEveryone }); done++; gone.push(m.id); } catch { /* the error was shown */ } }
      if (gone.length) onDeleted?.(gone);
      if (done) toast(done > 1 ? `${done} messages deleted` : "Message deleted");
      await reload();
    },
    onStar: async (ms, on) => {
      try {
        for (const m of ms) await act("msg.star", { messageId: m.id, on });
        toast(on ? (ms.length > 1 ? `${ms.length} messages starred` : "Starred") : ms.length > 1 ? `${ms.length} messages unstarred` : "Unstarred");
      } catch { /* the error was shown */ }
      await reload();
    },
    onPin: async (m, on) => { try { await pin(m.id, on); } catch { /* shown */ } await reload(); },
  };
}

/** Block / unblock a person in personal chats (themed confirm before blocking). */
export function useBlocking(reload: () => Promise<void>) {
  const { act } = useStore();
  const block = async (p: Person) => {
    if (!(await ask({ title: `Block ${p.name}?`, message: "They won't be able to message you. They won't be told.", ok: "Block", danger: true }))) return;
    await act("pm.block", { userId: p.id }, `${p.name} blocked`).then(reload).catch(() => {});
  };
  const unblock = (p: Person) => act("pm.unblock", { userId: p.id }, `${p.name} unblocked`).then(reload).catch(() => {});
  return { block, unblock };
}

/** Search people by username (server side, debounced). */
type Open = { kind: "pm"; chatId?: string; person: Person } | { kind: "group"; id: string };

/** Chats page: personal chats and groups. Find people by username. */
export default function People() {
  const { state } = useStore();
  const router = useRouter();
  const me = state?.me;
  const { chats, shopChats, groups, communities, blocked, starred, reload } = usePersonalChats();
  const { block, unblock } = useBlocking(reload);
  const [creating, setCreating] = useState(false);
  const customer = state?.scope === "customer" ? state : null;
  const [filters,setFilters]=useState(false);
  const [supportSeen,setSupportSeen]=useState<number | null>(null);
  useEffect(()=>{
    if(!customer) return;
    const key="support-seen-"+customer.me.id;
    try {
      const stored=localStorage.getItem(key);
      const seen=stored===null ? customer.messages.at(-1)?.createdAt ?? 0 : Number(stored);
      if(stored===null) localStorage.setItem(key,String(seen));
      setSupportSeen(seen);
    } catch {}
  },[customer?.me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [category,setCategory]=useState("All chats");
  const [more,setMore]=useState(false);
  const options = [["All chats",Inbox],["Unread",Mail],["Personal",UserRound],["Groups",Users],["Support",Headphones],["Communities",Megaphone]] as const;
  const {selection,setSelection,clearing,checked,toggleRow,clearSelected}=useChatSelection((r:ChatRef)=>r,reload);
  const [showBlocked, setShowBlocked] = useState(false);
  const [q, setQ] = useState("");
  const [type, setType] = useState<SearchType>("all");
  function changeSearch(next: string) {
    if (next.trimStart().startsWith("@") && !q.trimStart().startsWith("@")) setType("personal");
    setQ(next);
  }
  const { hits, searching: searchingAll, unavailable, error: searchError } = useGlobalSearch(q, type);
  const { found, searching: searchingPeople } = usePeopleSearch(unavailable ? q : "", false, true);
  const searching = unavailable ? searchingPeople : searchingAll;
  const [open, setOpen] = useState<Open | null>(null);
  const [newGroup, setNewGroup] = useState(false);
  const [newCommunity, setNewCommunity] = useState(false);
  // this browser's key: the last line of encrypted chats in the list
  const e2e = useE2E(me?.id, []);
  const [communityId, setCommunityId] = useState<string | null>(null);
  const community = communities.find((c) => c.id === communityId) ?? null;

  // links from search elsewhere: ?u=<userId> (personal chat), ?g=<groupId>, ?cm=<communityId>
  useEffect(() => {
    if (!chats) return;
    const sp = new URLSearchParams(window.location.search);
    const u = sp.get("u"), g = sp.get("g"), cm = sp.get("cm");
    if (g) setOpen({ kind: "group", id: g });
    else if (cm) setCommunityId(cm);
    else if (u) {
      const c = chats.find((x) => x.with.id === u);
      setOpen({ kind: "pm", chatId: c?.id, person: c?.with ?? { id: u, name: sp.get("name") ?? "Chat", role: (sp.get("role") as Person["role"]) ?? "customer", hasCatalog: sp.get("catalog") === "1" } as Person });
    }
    if (u || g || cm) window.history.replaceState(null, "", window.location.pathname);
  }, [chats === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const openHit = (h: SearchHit) => {
    const t = h.target;
    if (t.kind === "shop") router.push("/p2p/shop-chat/" + encodeURIComponent(t.userId));
    else if (t.kind === "pm" || t.kind === "person") {
      const c = chats?.find((x) => x.with.id === t.userId);
      setOpen({ kind: "pm", chatId: c?.id, person: c?.with ?? { id: t.userId, name: t.name ?? h.title, role: (t.role as Person["role"]) ?? "customer", hint: t.hint || undefined, hasCatalog: t.catalog === "1" } as Person });
    } else if (t.kind === "group") setOpen({ kind: "group", id: t.groupId });
    else if (t.kind === "community") setCommunityId(t.communityId);
    else if (t.kind === "support") router.push("/c/chat");
    else if (t.kind === "conv") router.push(`/inbox/${t.inbox}?c=${t.conversationId}`);
    else if (t.kind === "p2p") router.push(`/p2p/order/${t.orderId}`);
    setQ("");
  };

  const chat = useMemo(() => (open?.kind === "pm" ? chats?.find((c) => c.id === open.chatId || c.with.id === open.person.id) ?? null : null), [open, chats]);
  const group = useMemo(() => (open?.kind === "group" ? groups.find((g) => g.id === open.id) ?? null : null), [open, groups]);
  // a group you left / were removed from disappears
  useEffect(() => { if (open?.kind === "group" && chats && !group) setOpen(null); }, [open, group, chats]);
  // pinned chats and folders (yours only; the phone shows the same)
  const ix = useChatPrefs();
  const [tab, setTab] = useFolderTab(ix);
  const [menuAt, setMenuAt] = useState<MenuAt | null>(null);
  useClearUnreadMark(ix, chat ? { kind: "pm", id: chat.id } : group ? { kind: "group", id: group.id } : null);

  const t = q.trim().toLowerCase();
  type Item = { draftId?: string; key: string; name: string; at: number; unread: number; sub: string; group: boolean; announcement?: boolean; onClick: () => void; active: boolean; ref: ChatRef; menu: MenuChat };
  const allItems: Item[] = [
    ...(chats ?? []).filter((c) => !t || c.with.name.toLowerCase().includes(t) || matchesChatUsername(t, c.with.username)).map((c) => {
      const last = c.messages.at(-1);
      return {
        draftId:"pm:"+c.with.id, key: c.id, name: c.with.name, at: c.lastMessageAt, unread: c.unread, group: false, active: chat?.id === c.id, ref: { kind: "pm" as const, id: c.id },
        menu: { kind: "pm" as const, id: c.id, name: c.with.name, unread: c.unread, canClear: true, block: (() => {
          const isOff = !!c.blocked || blocked.some((p) => p.id === c.with.id);
          return { blocked: isOff, run: () => (isOff ? unblock(c.with) : block(c.with)) };
        })() },
        sub: callPreview(last, me?.id, false) ?? (last ? `${last.shopCard ? "Shop · " : last.authorId === me?.id ? "You: " : ""}${last.viewOnce ? "📷 View-once photo" : msgText(last, e2e.me) ? plain(msgText(last, e2e.me)) : attachmentLabel(last.attachments)}` : ""),
        onClick: () => setOpen({ kind: "pm", chatId: c.id, person: c.with }),
      };
    }),
    ...groups.filter((g) => !t || fuzzyScore(t, g.name) >= 0.55).map((g) => {
      const last = g.messages.at(-1);
      return {
        draftId:"group:"+g.id, key: g.id, name: g.name, at: g.lastMessageAt, unread: g.unread, group: true, announcement: !!g.announcement, active: group?.id === g.id,
        ref: { kind: "group" as const, id: g.id }, menu: { kind: "group" as const, id: g.id, name: g.name, unread: g.unread, canClear: true },
        sub: !last ? `${num(memberCountOf(g))} members` : callPreview(last, me?.id, true) ?? (last.system ? last.text
          : `${last.authorId === me?.id ? "You" : last.authorName.split(" ")[0]}: ${last.viewOnce ? "📷 View-once photo" : msgText(last, e2e.me) ? plain(msgText(last, e2e.me)) : attachmentLabel(last.attachments)}`),
        onClick: () => setOpen({ kind: "group", id: g.id }),
      };
    }),
  ];
  // a search lists every match newest first; otherwise the folder tab's chats, pinned on top
  const typingAll = useTypingAll(); // "typing…" in a row replaces its last message while it lasts
  if(customer) {
    const name=customer.business.name==="Your Company"?"pingpingme support":customer.business.name;
    const last=customer.messages.at(-1);
    const unread=supportSeen===null?0:customer.messages.filter(m=>m.direction==="out" && m.createdAt>supportSeen && !m.disappeared).length;
    const ref={kind:"conv",id:"support"} as const;
    if(!t || name.toLowerCase().includes(t)) allItems.push({draftId:"support",key:"support",name,ref,menu:{...ref,name,unread,canClear:true},group:false,active:false,unread,at:last?.createdAt??0,
      sub:!last?"Ask about products or orders":last.deleted?"Message deleted":last.viewOnce?"View-once media":plain(last.text)||attachmentLabel(last.attachments),onClick:()=>router.push("/c/chat")});
  }
  const matches=customerFilters(customer,chats,groups,failedChatKeys());
  const visible=arrange(allItems,ix,tab,i=>i.ref,i=>i.at);
  const items = t ? allItems.sort((a,b)=>b.at-a.at) : visible.filter(i=>{
    if(category==="All chats") return true;
    if(category==="Unread") return i.unread || isMarkedUnread(ix,i.ref);
    if(category==="Communities") return i.announcement;
    return matches(i.ref,category);
  });
  const folderUnread = (f: string) => unreadChats(allItems, ix, f, (i) => i.ref, (i) => i.unread);
  const newPeople = (found ?? []).filter((p) => !(chats ?? []).some((c) => c.with.id === p.id));

  const row = (key: string, name: string, sub: React.ReactNode, right: React.ReactNode, onClick: () => void, active: boolean, isGroup = false, kind?: "community" | "announcement", menu?: MenuChat) => (
    <li key={key} className="group relative">
      <button aria-pressed={selection && menu?checked(menu):undefined} onClick={selection && menu?()=>toggleRow(menu):onClick} onContextMenu={!selection && menu ? (e) => setMenuAt(menuFrom(menu, e)) : undefined} className={`flex w-full items-center gap-3 px-3 text-left transition ${active ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
        {selection && menu && <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--accent-strong)] text-[var(--accent-strong)]">{checked(menu)&&<Check size={15}/>}</span>}
        <Avatar photo={menu?.kind === "pm" ? chats?.find(x => x.id === menu.id)?.with.photo : groups.find(x => x.id === menu?.id)?.photo} name={name} size={50} group={isGroup} community={kind === "community"} announcement={kind === "announcement"} />
        <div className="min-w-0 flex-1 border-b border-[var(--border)] py-2.5">
          <div className="flex items-baseline justify-between gap-2"><span className="truncate text-[15px] font-semibold">{name}</span>{right}</div>
          <div className="mt-0.5 truncate text-sm text-[var(--muted)]">{sub}</div>
        </div>
      </button>
      {!selection && menu && <RowMenuButton onOpen={(e) => setMenuAt(menuFrom(menu, e))} />}
    </li>
  );


  return (
    <div className="pp-inbox flex h-full min-h-0">
      <section className={`pp-list relative flex w-full min-w-0 flex-col border-r border-[var(--border)] md:w-[360px] md:shrink-0 ${open ? "hidden md:flex" : "flex"}`}>
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          {selection ? <>
            <button aria-label="Cancel selection" disabled={clearing} className="grid size-11 place-items-center" onClick={()=>setSelection(null)}><X size={20}/></button>
            <span className="text-sm font-medium">{selection.length} / 50 selected</span>
            <button className="min-h-11 text-sm font-semibold text-[var(--danger)] disabled:opacity-50" disabled={!selection.length || clearing} onClick={clearSelected}>Clear selected</button>
          </> : <>

          <h1 className="mr-auto text-2xl font-semibold tracking-tight">Chats</h1>
          <div className="flex shrink-0 items-center">
            {!t && <button aria-label="Select chats" title="Select chats" className="grid size-11 place-items-center rounded-full hover:bg-[var(--hover)]" onClick={()=>setSelection([])}><ListChecks size={22}/></button>}
            <TodoButton className="size-11 justify-center [&>svg]:size-5" />
            <ThemePicker quickToggle />
          </div>
          </>}
        </div>

        {!selection && <div className="flex items-center gap-2 px-3 pb-2">
          <label className="flex min-w-0 flex-1 items-center gap-2.5 min-h-11 rounded-2xl border border-transparent bg-[var(--panel-2)] px-3 py-2 focus-within:border-[var(--accent)]">
            {searching ? <Loader2 size={16} className="animate-spin text-[var(--muted)]" /> : <Search size={16} className="text-[var(--muted)]" />}
            <input value={q} onChange={(e) => changeSearch(e.target.value)} placeholder="Search chats or people" aria-label="Search chats" autoCapitalize="none" spellCheck={false}
              className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--muted)]" />
            {q && <button onClick={() => setQ("")} aria-label="Clear search" className="text-[var(--muted)]"><X size={15} /></button>}
          </label>
          {!t && <button title="Filters" aria-label="Filter chats" onClick={()=>setFilters(true)} className="flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--accent-soft)] px-3 text-sm font-semibold text-[var(--accent-strong)]"><SlidersHorizontal size={20}/></button>}
        </div>}
        <Modal open={filters} onClose={()=>setFilters(false)} title="Filter chats">
            {me?.role!=="reseller" && <button className="mb-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--accent-soft)] font-medium text-[var(--accent-strong)]" onClick={()=>{setFilters(false);setCreating(true)}}><SquarePen size={18} className="mr-2"/>New chat</button>}
          <div className="grid grid-cols-2 gap-2">
            {options.map(([name,Icon])=>!customer && name==="Support"?null:<button key={name} aria-pressed={category===name} onClick={()=>{setCategory(name);setFilters(false)}} className="flex min-h-14 items-center gap-2 rounded-2xl border border-[var(--border)] px-3 text-sm hover:bg-[var(--hover)] aria-pressed:bg-[var(--active)] aria-pressed:border-[var(--accent)]"><Icon size={18}/>{name}{name==="Unread" && <span className="ml-auto rounded-full bg-[var(--accent)] px-2 text-xs leading-5 text-[var(--on-primary)]">{folderUnread(tab)}</span>}{category===name&&<Check size={16}/>}</button>)}
          </div>
          {customer && <>
            <button aria-expanded={more} className="mt-3 flex min-h-12 w-full items-center justify-between border-t border-[var(--border)] text-sm font-semibold" onClick={()=>setMore(!more)}>More filters<ChevronDown size={18} className={more?"rotate-180":""}/></button>
            {more && moreFilters.map(name=><button key={name} aria-pressed={category===name} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-sm hover:bg-[var(--hover)] aria-pressed:bg-[var(--active)]" onClick={()=>{setCategory(name);setFilters(false)}}>
              {name}<span className="ml-auto text-[var(--muted)]">{visible.filter(i=>matches(i.ref,name)).length}</span>{category===name&&<Check size={16}/>}
            </button>)}
          </>}
          <button className="mt-3 flex min-h-11 items-center gap-2 text-sm" onClick={()=>{setFilters(false);setShowBlocked(true)}}><Ban size={17}/>Blocked contacts ({blocked.length})</button>
        </Modal>
        {!t && !selection && category!=="All chats" && <button aria-label="Reset filter" className="mx-3 mb-2 flex min-h-10 items-center gap-2 self-start rounded-full bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent-strong)]" onClick={()=>setCategory("All chats")}>{category}<X size={16}/></button>}
        {t && !unavailable && <SearchChips value={type} onChange={setType} />}
        {!selection && !t && <FolderTabs ix={ix} value={tab} onChange={setTab} unread={folderUnread} />}
        {t && !unavailable ? (
          <ul className="scroll-thin flex-1 overflow-y-auto"><SearchResults hits={hits} searching={searching} onOpen={openHit} error={searchError} empty="To find someone, enter the @username shown on their Chats screen." /></ul>
        ) : (
        <ul className="scroll-thin flex-1 overflow-y-auto">
          {!t && tab === ALL && category === "All chats" && <ShopThreads threads={shopChats} />}
          {!open && !selection && !t && tab === ALL && category === "All chats" && <li><Sponsored slot="all-chats" /></li>}
          {!chats && <ChatRowsSkeleton />}
          {!selection && !t && (category==="All chats" || category==="Communities") && tab === ALL && communities.map((c) => row(`cm:${c.id}`, c.name,
            <span className="flex items-center gap-1"><Megaphone size={12} className="shrink-0" /> <span className="truncate">Community · {c.groups.length - 1} group{c.groups.length === 2 ? "" : "s"} · {c.memberCount} members</span></span>,
            <span className="shrink-0 text-[11.5px] text-[var(--muted)]">Community</span>, () => setCommunityId(c.id), communityId === c.id, true, "community"))}
          {chats && !items.length && !newPeople.length && !(!t && tab === ALL && category === "All chats" && shopChats.length) && !(!t && tab===ALL && communities.length && (category==="All chats" || category==="Communities")) && (
            category!=="All chats" && !t ? <Empty icon={Users} title="No matching chats" text="Reset the filter to see all chats." /> :
            tab !== ALL && !t
              ? <Empty icon={Users} title="No chats in this folder" text="Right-click a chat in All (or use its ⋮) and pick Add to folder." />
              : <Empty icon={Users} title={t ? (searching ? "Searching…" : "Nobody found") : "No chats yet"}
                  text={t ? "Enter at least 2 characters of a username." : "Search by username above, or make a group."} />
          )}
          {items.map((i) => row(i.key, i.name,
            <span className="flex items-center gap-1.5">
              {i.draftId && <DraftMark id={i.draftId}/>}
              {(() => {
                const typing = typingText(typingAll[`${i.ref.kind}:${i.ref.id}`] ?? [], i.group);
                return typing ? <span className="flex-1 truncate font-medium text-[var(--accent)]">{typing}</span> : <span className="flex-1 truncate">{i.sub}</span>;
              })()}
              <RowMarks ix={ix} chat={i.ref} unread={i.unread} />
              {i.unread > 0 && <span className="pp-unread min-w-[19px] shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-[19px] text-white">{i.unread}</span>}
            </span>,
            <span className={`shrink-0 text-[11.5px] ${i.unread || isMarkedUnread(ix, i.ref) ? "font-semibold text-[var(--accent)]" : "text-[var(--muted)]"}`}>{i.at ? listTime(i.at) : ""}</span>,
            i.onClick, i.active, i.group, i.announcement ? "announcement" : undefined, i.menu))}
          {newPeople.length > 0 && (
            <>
              <li className="px-4 pt-3 pb-1 text-[12px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">Start a new chat</li>
              {newPeople.map((p) => row(p.id, p.name, `${p.role === "team" ? "Our team" : p.role === "reseller" ? "Reseller" : "Customer"}${p.hint ? ` · ${p.hint}` : ""}`,
                p.blocked || blocked.some((b) => b.id === p.id)
                  ? <span className="shrink-0 text-[12px] font-medium text-[var(--muted)]">Blocked</span>
                  : <span className="shrink-0 text-[12px] font-medium text-[var(--accent)]">Message</span>,
                () => { if (p.shopOnly) router.push("/p2p/shop-chat/" + encodeURIComponent(p.id)); else setOpen({ kind: "pm", person: p }); setQ(""); }, open?.kind === "pm" && open.person.id === p.id && !chat))}
            </>
          )}
        </ul>
        )}
        {customer && !selection && !t && <NewChatButton onClick={()=>setCreating(true)}/>}
      </section>
      <section className={`min-w-0 flex-1 flex-col ${open ? "flex" : "hidden md:flex"}`}>
        {group ? <GroupView key={group.id} group={group} meId={me?.id} onBack={() => setOpen(null)} reload={reload} communities={communities} groups={groups} starred={starred} onOpenGroup={(id) => setOpen({ kind: "group", id })} />
          : open?.kind === "group" && !chats ? <ThreadSkeleton /> /* a group opened before the list arrived: its shape, not the "Chats" placeholder */
          : open?.kind !== "pm" ? (
          <div className="pp-home flex flex-1 items-center justify-center text-center text-[var(--muted)]">{customer?<ChatWelcome start={()=>setCreating(true)}/>:<Empty icon={MessagesSquare} title="Chats" text="Search someone on the left and say hello." />}</div>
        ) : (
          <PersonalChatView key={open.person.id} person={open.person} chatId={open.chatId} chats={chats} blocked={blocked} starred={starred} reload={reload}
            onBack={() => setOpen(null)} onChatId={(personId, id) => setOpen((o) => (o?.kind === "pm" && o.person.id === personId ? { ...o, chatId: id } : o))} />
        )}
      </section>
      {menuAt && <ChatMenu at={menuAt} ix={ix} folder={tab} onClose={() => setMenuAt(null)} />}
      {creating && <ContactPicker customerDirectory={!!customer} chats={chats} close={()=>setCreating(false)}
        group={()=>{setCreating(false);setNewGroup(true)}} community={()=>{setCreating(false);setNewCommunity(true)}}
        support={customer?()=>{setCreating(false);router.push("/c/chat")}:undefined}
        openContact={entry=>{if("person" in entry){setCreating(false);setQ("");if(entry.person.shopOnly) router.push("/p2p/shop-chat/" + encodeURIComponent(entry.person.id)); else setOpen({kind:"pm",person:entry.person,chatId:entry.chatId})}}}
        more={<>{me?.username && <p>Your username · @{me.username}</p>}<ChatPhoto/></>}/>}
      {newCommunity && <NewCommunity groups={groups} onClose={() => setNewCommunity(false)} onCreated={async (id) => { setNewCommunity(false); await reload(); setCommunityId(id); }} />}
      {community && <CommunityInfo community={community} groups={groups} onClose={() => setCommunityId(null)} reload={reload} onOpenGroup={(id) => { setCommunityId(null); setOpen({ kind: "group", id }); }} />}
      {newGroup && <NewGroup onClose={() => setNewGroup(false)} onCreated={async (id) => { setNewGroup(false); await reload(); setOpen({ kind: "group", id }); }} />}
      {showBlocked && <BlockedContacts blocked={blocked} onUnblock={unblock} onClose={() => setShowBlocked(false)} />}
    </div>
  );
}

/** People you blocked in personal chats, each with Unblock. */
function BlockedContacts({ blocked, onUnblock, onClose }: { blocked: Person[]; onUnblock: (p: Person) => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Blocked contacts">
      <div className="space-y-3">
        <p className="text-[12.5px] text-[var(--muted)]">Blocked people can&apos;t message you in personal chats. They aren&apos;t told.</p>
        {blocked.length ? (
          <ul className="scroll-thin max-h-80 divide-y divide-[var(--border)] overflow-y-auto rounded-[20px] border border-[var(--border)] bg-[var(--panel)]">
            {blocked.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <Avatar name={p.name} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px]">{p.name}</div>
                  <div className="truncate text-[12px] text-[var(--muted)]">{p.role === "team" ? "Our team" : p.role === "reseller" ? "Reseller" : "Customer"}{p.hint ? ` · ${p.hint}` : ""}</div>
                </div>
                <Button size="sm" variant="outline" disabled={busy === p.id} onClick={async () => { setBusy(p.id); try { await onUnblock(p); } finally { setBusy(null); } }}>
                  {busy === p.id ? <Loader2 size={14} className="animate-spin" /> : "Unblock"}
                </Button>
              </li>
            ))}
          </ul>
        ) : <Empty icon={Ban} title="No blocked contacts" text="People you block in a chat show up here." />}
        <div className="flex justify-end"><Button variant="ghost" size="sm" onClick={onClose}>Close</Button></div>
      </div>
    </Modal>
  );
}

/** Pick people (search + tick) — used by "New group" and "Add members". */
function PeoplePicker({ picked, setPicked, exclude = [], max = ADD_BATCH }: { picked: Person[]; setPicked: (p: Person[]) => void; exclude?: string[]; max?: number }) {
  const [q, setQ] = useState("");
  const { found, searching } = usePeopleSearch(q);
  const { chats, groups, blocked } = usePersonalChats();
  const { state } = useStore();
  const known = [...(chats ?? []).map(chat => chat.with), ...groups.flatMap(group => group.members)];
  const recent = Array.from(new Map(known.map(p => [p.id, p])).values())
    .filter(p => p.id !== state?.me.id && !blocked.some(b => b.id === p.id));
  const candidates = q.trim() ? found ?? [] : recent;
  // at most `max` people per request (the server takes 1,000 at a time)
  const toggle = (p: Person) => setPicked(picked.some((x) => x.id === p.id) ? picked.filter((x) => x.id !== p.id) : picked.length >= max ? picked : [...picked, p]);
  return (
    <div>
      {picked.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <span key={p.id} className="flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--input)] py-1 pr-2 pl-1 text-[12.5px]">
              <Avatar name={p.name} size={20} /> {p.name}
              <button onClick={() => toggle(p)} aria-label={`Remove ${p.name}`} className="text-[var(--muted)]"><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      {picked.length >= max && <p className="mb-2 text-[12px] text-[var(--muted)]">You can add up to {num(max)} people at a time.</p>}
      <label className="flex items-center gap-2 rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] px-3 py-2 focus-within:border-[var(--accent)]">
        {searching ? <Loader2 size={15} className="animate-spin text-[var(--muted)]" /> : <Search size={15} className="text-[var(--muted)]" />}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or @username" className="w-full bg-transparent text-sm outline-none" autoFocus />
      </label>
      <ul className="scroll-thin mt-2 max-h-56 overflow-y-auto">
        {candidates.filter((p) => p.role !== "reseller" && !exclude.includes(p.id)).map((p) => {
          const on = picked.some((x) => x.id === p.id);
          return (
            <li key={p.id}>
              <button onClick={() => toggle(p)} className="flex w-full items-center gap-3 rounded-[14px] px-2 py-1.5 text-left hover:bg-[var(--hover)]">
                <Avatar name={p.name} size={34} />
                <div className="min-w-0 flex-1"><div className="truncate text-[14px]">{p.name}</div><div className="truncate text-[12px] text-[var(--muted)]">{p.role === "team" ? "Our team" : p.role === "reseller" ? "Reseller" : "Customer"}{p.hint ? ` · ${p.hint}` : ""}</div></div>
                <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border-strong)]"}`}>{on && <Check size={13} />}</span>
              </button>
            </li>
          );
        })}
        {q.trim() && found && !found.filter((p) => p.role !== "reseller" && !exclude.includes(p.id)).length && !searching && <li className="px-2 py-3 text-[13px] text-[var(--muted)]">Nobody found.</li>}
      </ul>
    </div>
  );
}

/** One group chat: header (calls, disappearing, info), messages and the message box. Used by Chats and the Customer inbox. */
/**
 * One personal chat: header (typing…, call, disappearing, ⋮ block), messages, scheduled bar and the box.
 * Used by the Chats page and by the Customer inbox (so the inbox list stays beside it, like WhatsApp).
 */
export function PersonalChatView({ person, chatId, chats, blocked, starred, reload, onBack, onChatId }: {
  person: Person; chatId?: string; chats: PersonalChat[] | null; blocked: Person[]; starred: Set<string>; reload: () => Promise<void>;
  onBack: () => void;
  /** the first message made the chat: its id */
  onChatId?: (personId: string, chatId: string) => void;
}) {
  const { state, act, toast } = useStore();
  const calls = useCallStarter();
  const me = (state as { me?: { id: string; name: string } } | null)?.me;
  const { block, unblock } = useBlocking(reload);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const pmEdits = usePendingEdits();
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const [menu, setMenu] = useState(false); // header menu
  const menuRef = useClickAway<HTMLDivElement>(menu, () => setMenu(false));
  const open = { kind: "pm" as const, person, chatId };
  // end-to-end encryption with this person
  const e2e = useE2E(me?.id, [person.id]);
  const chat = useMemo(() => chats?.find((c) => c.id === chatId || c.with.id === person.id) ?? null, [chats, chatId, person.id]);
  const reading = useRef<string | null>(null);
  const chatToRead = chat?.unread ? chat.id : undefined;
  const readKey = chat?.unread ? `${chat.id}:${chat.lastMessageAt}:${chat.unread}` : null;
  useEffect(() => {
    if (!chatToRead || !readKey || reading.current === readKey) return;
    reading.current = readKey;
    void act("pm.read", { chatId: chatToRead }).catch(() => {}).finally(() => {
      if (reading.current === readKey) reading.current = null;
    });
  }, [act, chatToRead, readKey]);

  const messages: Message[] = useMemo(() => {
    if (chat) {
      return chat.messages.map((m) => {
        const mine = m.authorId === me?.id;
        const body = m.e2e ? openMessage(m.id, m.e2e, e2e.me) : null;
        return {
          id: m.id, audience: "customer", direction: mine ? "out" : "in", authorId: m.authorId, authorName: mine ? me?.name ?? "You" : chat.with.name,
          text: callPreview(m, me?.id, false) ?? msgText(m, e2e.me), call: m.deleted ? undefined : m.call, taskCard: m.taskCard, shopCard: m.shopCard,
          attachments: m.e2e ? filesOf(body, m.attachments) : m.attachments, createdAt: m.createdAt, expiresAt: m.expiresAt, viewOnce: m.viewOnce, viewedAt: m.viewedAt,
          status: mine ? (m.undelivered ? "sent" : chat.theirReadAt && chat.theirReadAt >= m.createdAt ? "read" : "delivered") : undefined,
          replyTo: m.replyTo, forwarded: m.forwarded, editedAt: m.editedAt, deleted: m.deleted, encrypted: !!m.e2e,
        } as Message;
      });
    }
    return [];
  }, [chat, me?.id, me?.name, e2e.me]);
  // the server's messages plus mine still sending — keyed by the person, so a first message (no chat yet) shows too
  const pmKey = open?.kind === "pm" ? `pm:${open.person.id}` : null;
  const pmOut = useOutbox(pmKey);
  const shown = useMemo(() => withOutbox(pmKey, pmOut, messages, { direction: "out", authorId: me?.id, authorName: me?.name ?? "You", audience: "customer" }),
    [pmKey, pmOut, messages, me?.id, me?.name]);

  const sendPm = async (text: string, attachments: Attachment[], viewOnce?: boolean) => {
    if (editing) {
      // shows at once; an encrypted message gets a new envelope with the same files, a plain one stays plain
      const m = editing;
      setEditing(null);
      pmEdits.run(m.id, text, async () => {
        const sealed = m.encrypted ? await sealFor(e2e, text, m.attachments, m.viewOnce) : { text };
        await act("msg.edit", { messageId: m.id, ...sealed });
        await reload();
      });
      return;
    }
    // instant send: the bubble shows now (plaintext, even when it goes encrypted) and the box clears; sealing and the
    // send run in the background — a seal that fails ("Couldn't encrypt…") fails the bubble, with Retry
    const personId = open.person.id;
    const target = chat ? { chatId: chat.id } : { userId: personId }; // no chat yet: the server makes it (or finds it, on a second quick send)
    const reply = replyTo?.id;
    setReplyTo(null);
    sendNow(`pm:${personId}`, { text, attachments, viewOnce, replyTo: reply }, messages.map((m) => m.id), async () => {
      const sealed = await sealFor(e2e, text, attachments, viewOnce);
      const id = (await act("pm.send", { ...target, ...sealed, attachments: attachments.map((a) => a.id), viewOnce, replyTo: reply }, undefined, { quiet: true, silent: true })) as string;
      // only if that chat is still the open one (you may have moved on while it was sending)
      onChatId?.(personId, id);
      void reload(); // the server has it: ✓ now; the reload brings its copy in the background
    });
  };
  const pmTools = useMessageTools({
    starred, pinned: chat?.pinned, canPin: !!chat && !chat.blocked, reload, onReply: (m) => { setEditing(null); setReplyTo(m); }, onForward: setForwarding,
    mine: (m) => m.direction === "out" && !chat?.blocked, onEdit: (m) => { setReplyTo(null); setEditing(m); },
    onDeleted: (ids) => { setEditing((e) => (e && ids.includes(e.id) ? null : e)); setReplyTo((r) => (r && ids.includes(r.id) ? null : r)); },
    pin: (messageId, on) => act("pm.pin", { chatId: chat?.id, messageId, on }, on ? "Pinned" : "Unpinned"),
  });

  const header = open?.kind === "pm"
    ? { name: open.person.name, sub: `${open.person.role === "team" ? "Our team" : open.person.role === "reseller" ? "Reseller" : "Customer"}${open.person.hint ? ` · ${open.person.hint}` : ""}` }
    : null;
  // you blocked the person in the open personal chat
  const pmPerson = open?.kind === "pm" ? open.person : null;
  // scheduled messages in this chat (yours only)
  const pmScheduled = useScheduled("pm", pmPerson?.id);
  const pmSchedTools = scheduledHelpers(e2e, act);
  const schedulePm = async (text: string, attachments: Attachment[], sendAt: number, viewOnce?: boolean, repeat?: number[]) => {
    if (!pmPerson) return;
    const sealed = await sealFor(e2e, text, attachments, viewOnce).catch((e) => { toast(e instanceof Error ? e.message : "Couldn't encrypt", "error"); throw e; });
    await act("scheduled.create", { kind: "pm", targetId: pmPerson.id, ...sealed, attachments: attachments.map((a) => a.id), viewOnce, sendAt, ...repeatPayload({ repeat }) }, scheduledToast(sendAt, repeat));
  };
  const pmTypingChat = useMemo(() => (chat ? { kind: "pm" as const, id: chat.id } : null), [chat?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pmTyping = typingText(useTyping(pmTypingChat), false);
  const isBlocked = !!pmPerson && (!!chat?.blocked || blocked.some((p) => p.id === pmPerson.id));
  const router = useRouter();
  const shopMenu = useChatShop((chat?.with ?? person).hasCatalog && !isBlocked && !chat?.tasksOnly ? person.id : undefined,
    messages, act, tab => router.push("/p2p/merchant/" + encodeURIComponent(person.id) + "?tab=" + tab));
  useEffect(() => setMenu(false), [person.id]);
  // Pin chat / Add to folder… in the ⋮ menu (once the chat exists)
  const chatOptions = useChatOptions(chat ? { kind: "pm", id: chat.id, name: chat.with.name, unread: chat.unread } : null);
  if (!header) return null;
  return (
    <>
            <header className="glass-bar @container flex min-h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border)] px-3 py-2">
              <button onClick={onBack} className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)] md:hidden" aria-label="Back"><ArrowLeft size={19} /></button>
              <Avatar photo={chat?.with.photo} name={header.name} size={40} />
              <div className="min-w-[88px] flex-1">
                <div className="truncate text-[15px] font-medium">{header.name}</div>
                {pmTyping && !isBlocked
                  ? <div className="truncate text-[12px] font-medium text-[var(--accent)]">{pmTyping}</div>
                  : <div className="truncate text-[12px] text-[var(--muted)]">{header.sub}</div>}
              </div>
              {e2e.enabled && <span title="End-to-end encrypted: only the two of you can read these messages" className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)]/10 px-2 py-1 text-[11.5px] text-[var(--accent-strong)]"><Lock size={12} /><span className="@max-[640px]:hidden">Encrypted</span></span>}
              {!chat?.tasksOnly && <CallHeaderButtons photo={chat?.with.photo} name={header.name} target={{ type: "personal", userId: pmPerson?.id ?? "" }} blockedText={isBlocked ? `Unblock ${header.name} to call` : undefined} />}
              {chat && !chat.tasksOnly && !isBlocked && <DisappearingPicker value={chat.disappearSeconds} onChange={(v) => act("pm.disappearing", { chatId: chat.id, seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off").then(reload).catch(() => {})} />}
              <div ref={menuRef} className="relative">
                <button onClick={() => setMenu((x) => !x)} title="More" aria-label="More" aria-expanded={menu} className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]"><MoreVertical size={19} /></button>
                {menu && (
                  <>
                    <div className="animate-pop absolute top-full right-0 z-30 mt-1 max-h-[70vh] w-[265px] max-w-[86vw] overflow-y-auto rounded-[16px] border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-xl">
                      {chat && <button type="button" role="switch" aria-checked={!!chat.autoAcceptTasks} disabled={!chat.autoAcceptTasks}
                        className="flex w-full items-center gap-3 border-b border-[var(--border)] px-3 py-3 text-left text-sm enabled:hover:bg-[var(--hover)]"
                        onClick={async () => {
                          setMenu(false);
                          if (await ask(taskRevokePrompt)) {
                            void act("task.revoke", { chatId: chat.id }, "Automatic acceptance turned off").catch(() => {});
                          }
                        }}>
                        <span className="flex-1">Auto-accept to-dos</span>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${chat.autoAcceptTasks ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "bg-[var(--hover)] text-[var(--muted)]"}`}>
                          {chat.autoAcceptTasks ? "ON" : "OFF"}
                        </span>
                      </button>}
                      {chatOptions.items(() => setMenu(false))}
                      <button onClick={() => { setMenu(false); if (!pmPerson) return; if (isBlocked) unblock(pmPerson); else block(pmPerson); }}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] hover:bg-[var(--hover)] ${isBlocked ? "" : "text-[var(--danger)]"}`}>
                        <Ban size={15} /> {isBlocked ? "Unblock" : "Block"} {header.name}
                      </button>
                    </div>
                  </>
                )}
              </div>
              {chatOptions.picker}
            </header>
            {/* the chat list (and so this chat's messages) is still on the way; the header and message box already work */}
            {(!chats && !shown.length) || (e2e.loadingDevice && chat?.messages.some(m=>m.e2e)) ? <BubblesSkeleton /> : <MessageList shopMenu={shopMenu} renderShop={message => <ShopMessage message={message} menu={shopMenu} />} messages={pmEdits.apply(shown)} side={(m) => (m.direction === "out" ? "right" : "left")} showAuthor={false} openAction="pm.open"
          onVote={isBlocked || !chat ? undefined : async (replyTo, text) => {
            const sealed = await sealFor(e2e, text, []);
            await act("pm.send", { chatId: chat.id, ...sealed, attachments: [], replyTo });
            await reload();
          }} tools={chat && !chat.tasksOnly ? pmTools : undefined}
              onCallClick={calls.available ? (m) => {
                if (!m.call || !pmPerson) return;
                if (isBlocked) { toast(`Unblock ${header.name} to call`, "error"); return; }
                void calls.startCall({ type: "personal", userId: pmPerson.id }, m.call.media, pmPerson.name, chat?.with.photo);
              } : undefined} />}
            {!isBlocked && <ScheduledBar items={pmScheduled.items} textOf={pmSchedTools.textOf} onSave={pmSchedTools.onSave} />}
            <Composer shopMenu={!editing && !replyTo ? shopMenu : undefined} draftId={pmKey}
              allowViewOnce
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              editing={editing}
              onCancelEdit={() => setEditing(null)}
              typing={isBlocked ? null : pmTypingChat}
              disabled={chat?.tasksOnly ? "Only to-do assignments are available in this chat." : isBlocked ? `You blocked ${header.name}. Tap to unblock.` : undefined}
              onDisabledClick={isBlocked && pmPerson ? () => unblock(pmPerson) : undefined}
              encrypt={e2e.enabled}
              modes={[{ id: "pm", kind: "customer", label: "Message", hint: e2e.enabled ? `🔒 End-to-end encrypted — only ${header.name.split(" ")[0]} and you can read it` : `Only ${header.name.split(" ")[0]} and you can see this chat` }]}
              onSend={(_m, text, attachments, opts) => sendPm(text, attachments, opts?.viewOnce)}
              onSchedule={(_m, text, attachments, sendAt, opts) => schedulePm(text, attachments, sendAt, opts?.viewOnce, opts?.repeat)}
            />
            {!editing && !replyTo && <ShopMenu menu={shopMenu} />}
      {forwarding && me && <ForwardDialog msgs={forwarding} meId={me.id} onClose={() => setForwarding(null)} />}
    </>
  );
}

export function GroupView({ group, meId, onBack, reload, communities = [], groups = [], onOpenGroup, starred }: {
  group: GroupChat; meId?: string; onBack: () => void; reload: () => Promise<void>;
  communities?: Community[]; groups?: GroupChat[]; onOpenGroup?: (id: string) => void;
  starred?: Set<string>;
}) {
  const { state, act, toast } = useStore();
  const calls = useCalls();
  const { refreshActive } = calls;
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const edits = usePendingEdits();
  // the "Join call" bar: look again when the group opens and whenever a new line arrives (a call started / ended)
  const lastLine = group.messages.at(-1)?.id;
  useEffect(() => { refreshActive(); }, [group.id, lastLine, refreshActive]);
  const liveCall = calls.groupCalls.find((c) => c.groupId === group.id && c.state !== "ended");
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const tools = useMessageTools({
    starred: starred ?? new Set(), pinned: group.pinned, canPin: group.canSend !== false, reload, onReply: (m) => { setEditing(null); setReplyTo(m); }, onForward: setForwarding,
    mine: (m) => m.authorId === meId, onEdit: (m) => { setReplyTo(null); setEditing(m); },
    onDeleted: (ids) => { setEditing((e) => (e && ids.includes(e.id) ? null : e)); setReplyTo((r) => (r && ids.includes(r.id) ? null : r)); },
    pin: (messageId, on) => act("group.pin", { groupId: group.id, messageId, on }, on ? "Pinned" : "Unpinned"),
  });
  const [info, setInfo] = useState(false);
  const [showCommunity, setShowCommunity] = useState(false);
  const large = isLargeGroup(group);
  // a large group is not end-to-end encrypted: no device-key fetch, messages go plain
  const memberIds = useMemo(() => (large ? [] : group.members.map((m) => m.id)), [large, group.members]);
  const e2e = useE2E(meId, memberIds);
  const scheduled = useScheduled("group", group.id);
  const schedTools = scheduledHelpers(e2e, act);
  const community = communities.find((c) => c.id === group.communityId) ?? null;
  const openInfo = () => (group.announcement && community ? setShowCommunity(true) : setInfo(true));
  useEffect(() => {
    if (group.unread) act("group.read", { groupId: group.id }).then(reload).catch(() => {});
  }, [group.id, group.unread]); // eslint-disable-line react-hooks/exhaustive-deps
  const messages: Message[] = useMemo(() => group.messages.map((m) => ({
    id: m.id, audience: "customer", direction: m.authorId === meId ? "out" : "in", authorId: m.authorId, authorName: m.authorName,
    text: callPreview(m, meId, true) ?? msgText(m, e2e.me), call: m.deleted ? undefined : m.call,
    attachments: m.e2e ? filesOf(m.e2e ? openMessage(m.id, m.e2e, e2e.me) : null, m.attachments) : m.attachments, createdAt: m.createdAt, expiresAt: m.expiresAt, viewOnce: m.viewOnce, viewedAt: m.viewedAt,
    opened: m.opened, system: m.system, replyTo: m.replyTo, forwarded: m.forwarded, editedAt: m.editedAt, deleted: m.deleted, encrypted: !!m.e2e,
  } as Message)), [group, meId, e2e.me]);
  // plus mine still sending (lastLine above stays on the server's list: a temporary bubble isn't a new line from the server)
  const outKey = `group:${group.id}`;
  const out = useOutbox(outKey);
  const meName = (state as { me?: { name?: string } } | null)?.me?.name ?? "You";
  const shown = useMemo(() => withOutbox(outKey, out, messages, { direction: "out", authorId: meId, authorName: meName, audience: "customer" }),
    [outKey, out, messages, meId, meName]);
  // ⋮: Pin chat / Add to folder… (yours only)
  const [opts, setOpts] = useState(false);
  const optRef = useClickAway<HTMLDivElement>(opts, () => setOpts(false));
  const chatOptions = useChatOptions({ kind: "group", id: group.id, name: group.name, unread: group.unread });
  // "Arjun is typing…" (not in large groups: the server doesn't relay it there)
  const typingChat = useMemo(() => (large ? null : { kind: "group" as const, id: group.id }), [large, group.id]);
  const typing = typingText(useTyping(typingChat), true);
  return (
    <>
      <header className="glass-bar @container flex min-h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border)] px-3 py-2">
        <button onClick={onBack} className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)] md:hidden" aria-label="Back"><ArrowLeft size={19} /></button>
        <button className="flex min-w-[128px] flex-1 items-center gap-3 text-left" onClick={openInfo}>
          <Avatar photo={group.photo} name={group.name} size={40} group announcement={group.announcement} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-medium">{group.name}</div>
            {typing ? <div className="truncate text-[12px] font-medium text-[var(--accent)]">{typing}</div> : <div className="truncate text-[12px] text-[var(--muted)]">
              {group.communityName && <span className="font-medium text-[var(--accent-strong)]">{group.communityName} · </span>}
              {group.announcement || large ? `${num(memberCountOf(group))} members` : group.members.map((m) => (m.id === meId ? "You" : m.name.split(" ")[0])).join(", ")}
            </div>}
          </div>
        </button>
        {group.canSend !== false && <DisappearingPicker value={group.disappearSeconds} onChange={(v) => act("group.disappearing", { groupId: group.id, seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off").then(reload).catch(() => {})} />}
        {large && <span title={LARGE_GROUP_TEXT} className="shrink-0 rounded-full bg-[var(--panel-2)] px-2 py-1 text-[11.5px] text-[var(--muted)]">Large group · not encrypted</span>}
        {e2e.enabled && <span title="End-to-end encrypted: only the members can read these messages" className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)]/10 px-2 py-1 text-[11.5px] text-[var(--accent-strong)]"><Lock size={12} /><span className="@max-[640px]:hidden">Encrypted</span></span>}
        {!group.announcement && group.canSend !== false && <CallHeaderButtons photo={group.photo} name={group.name} target={{ type: "group", groupId: group.id }} />}
        <button onClick={openInfo} title="Group info" aria-label="Group info" className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]"><Info size={19} /></button>
        <div ref={optRef} className="relative">
          <button onClick={() => setOpts((x) => !x)} title="More" aria-label="More" aria-expanded={opts} className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]"><MoreVertical size={19} /></button>
          {opts && (
            <div className="animate-pop absolute top-full right-0 z-30 mt-1 min-w-[190px] overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-xl">
              {group.admin && !group.announcement && <button role="switch" aria-checked={!!group.adminsOnly} className="flex min-h-12 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-[var(--hover)]" onClick={async () => {setOpts(false); if (!await ask(postingPrompt(group))) return; void act("group.posting", {groupId:group.id, adminsOnly:!group.adminsOnly}, "Posting permissions updated").then(reload).catch(() => {});}}>
                Only admins can send messages
                <span className={"ml-auto shrink-0 rounded-full p-1 w-9 " + (group.adminsOnly ? "bg-[var(--accent)]" : "bg-[var(--muted)]")}><span className={"block size-3 rounded-full bg-white " + (group.adminsOnly ? "ml-auto" : "")} /></span>
              </button>}
              {chatOptions.items(() => setOpts(false))}
            </div>
          )}
        </div>
        {chatOptions.picker}
      </header>
      {!group.announcement && <GroupCallBanner groupId={group.id} />}
        {(group.announcement || group.adminsOnly) && group.canSend && <div className="p-2 text-center text-xs text-[var(--muted)]">Only {group.announcement ? "community admins" : "admins"} can send messages</div>}
      {e2e.loadingDevice && group.messages.some(m=>m.e2e) ? <BubblesSkeleton /> : <MessageList messages={edits.apply(shown)} side={(m) => (m.direction === "out" ? "right" : "left")} openAction="group.open"
          announcement={group.announcement}
          onVote={group.canSend === false ? undefined : async (replyTo, text) => {
            const sealed = await sealFor(e2e, text, []);
            await act("group.send", { groupId: group.id, plain: "text" in sealed || undefined, ...sealed, attachments: [], replyTo });
            await reload();
          }} tools={tools}
        onCallClick={!group.announcement && liveCall ? () => { void calls.joinGroup(liveCall.id); } : undefined} />}
      {group.canSend !== false && <ScheduledBar items={scheduled.items} textOf={schedTools.textOf} onSave={schedTools.onSave} />}
      <Composer draftId={outKey}
        allowViewOnce
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSchedule={async (_m, text, attachments, sendAt, opts) => {
          // like schedulePm: say why it wasn't scheduled (the Composer only puts the words back)
          const sealed = await sealFor(e2e, text, attachments, opts?.viewOnce).catch((e) => { toast(e instanceof Error ? e.message : "Couldn't encrypt", "error"); throw e; });
          await act("scheduled.create", { kind: "group", targetId: group.id, ...sealed, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat));
        }}
        typing={typingChat}
        disabled={group.canSend === false ? "Only admins can send messages" : undefined}
        encrypt={e2e.enabled}
        modes={[{ id: "group", kind: "customer", label: "Message", hint: large ? LARGE_GROUP_TEXT : e2e.enabled ? `🔒 End-to-end encrypted — only members of ${group.name} can read it` : `Everyone in ${group.name} sees this` }]}
        onSend={async (_m, text, attachments, opts) => {
          if (editing) {
            const m = editing;
            setEditing(null);
            edits.run(m.id, text, async () => {
              const sealed = m.encrypted ? await sealFor(e2e, text, m.attachments, m.viewOnce) : { text };
              await act("msg.edit", { messageId: m.id, ...sealed });
              await reload();
            });
            return;
          }
          // instant send: the bubble shows now (plaintext) and the box clears; sealing and the send run in the background
          const groupId = group.id, viewOnce = opts?.viewOnce, reply = replyTo?.id;
          setReplyTo(null);
          sendNow(outKey, { text, attachments, viewOnce, replyTo: reply }, messages.map((m) => m.id), async () => {
            const sealed = await sealFor(e2e, text, attachments, viewOnce);
            // plain: this app knows the message isn't encrypted (the server turns away plain text from old apps in bigger groups)
            await act("group.send", { groupId, ...sealed, plain: "text" in sealed || undefined, attachments: attachments.map((a) => a.id), viewOnce, replyTo: reply }, undefined, { quiet: true, silent: true });
            void reload();
          });
        }}
      />
      {forwarding && meId && <ForwardDialog msgs={forwarding} meId={meId} onClose={() => setForwarding(null)} />}
      {info && <GroupInfo group={group} meId={meId} device={e2e.me} onClose={() => setInfo(false)} onLeft={() => { setInfo(false); onBack(); reload(); }} reload={reload}
        onCreated={async (id) => { setInfo(false); await reload(); onOpenGroup?.(id); }}
        onCommunity={community ? () => { setInfo(false); setShowCommunity(true); } : undefined} />}
      {showCommunity && community && <CommunityInfo community={community} groups={groups} onClose={() => setShowCommunity(false)} reload={reload}
        onOpenGroup={(id) => { setShowCommunity(false); if (id !== group.id) onOpenGroup?.(id); }} />}
    </>
  );
}

export function NewGroup({ onClose, onCreated, source, meId }: { onClose: () => void; onCreated: (id: string) => void | Promise<void>; source?: GroupChat; meId?: string }) {
  const { act, toast } = useStore();
  const [name, setName] = useState(() => source ? source.name.slice(0, 73).trimEnd() + " (copy)" : "");
  const [picked, setPicked] = useState<Person[]>(() => source?.members.filter((member) => member.id !== meId).slice(0, ADD_BATCH) ?? []);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={source ? "Create a similar group" : "New group"}>
      <div className="space-y-3">
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Group name" aria-label="Group name" />
        {source && isLargeGroup(source) && <p className="text-xs text-[var(--muted)]">Available members are preselected. Search to add others.</p>}
        <PeoplePicker picked={picked} setPicked={setPicked} />
        <p className="text-[12px] text-[var(--muted)]">Up to {num(MAX_GROUP)} members. You&apos;ll be the group admin.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!name.trim() || !picked.length || busy} onClick={async () => {
            setBusy(true);
            try {
              const r = (await act("group.create", { name: name.trim(), memberIds: picked.map((p) => p.id) }, "Group created")) as { id: string; notAdded?: string[] };
              if (r.notAdded?.length) toast(`${r.notAdded.join(", ")} can't be added`, "error");
              await onCreated(r.id);
            } catch { /* toast */ } finally { setBusy(false); }
          }}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Users size={15} />} Create group ({picked.length + 1})</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Members of a large group from the server, 50 at a time (admins first), filtered by name / phone. null groupId = off. */
function useGroupMembers(groupId: string | null, tick: number) {
  const [q, setQ] = useState("");
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [next, setNext] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const fetchPage = useCallback(async (offset: number) => {
    if (!groupId) return null;
    const sp = new URLSearchParams({ offset: String(offset) });
    if (q.trim()) sp.set("q", q.trim());
    const r = await fetch(`/api/people/groups/${encodeURIComponent(groupId)}/members?${sp}`, { cache: "no-store" }).catch(() => null);
    return r?.ok ? (await r.json().catch(() => null)) as GroupMembersPage | null : null;
  }, [groupId, q]);
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    setLoading(true);
    const id = setTimeout(async () => {
      const p = await fetchPage(0);
      if (!live) return;
      if (p) { setMembers(p.members); setNext(p.next); }
      setLoading(false);
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(id); };
  }, [fetchPage, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const more = async () => {
    if (next === undefined || loading) return;
    setLoading(true);
    const p = await fetchPage(next);
    if (p) { setMembers((m) => [...(m ?? []), ...p.members.filter((x) => !m?.some((y) => y.id === x.id))]); setNext(p.next); }
    setLoading(false);
  };
  return { q, setQ, members, next, loading, more };
}

function downloadGroupChat(group: GroupChat, device: MyDevice | null) {
  const now = Date.now();
  const entries = group.messages.flatMap((message) => {
    if (message.deleted || message.viewOnce || (message.expiresAt && message.expiresAt <= now)) return [];
    const body = message.e2e ? openMessage(message.id, message.e2e, device) : null;
    if (message.e2e && !body) return [];
    const files = message.e2e ? filesOf(body, message.attachments) : message.attachments;
    const text = [body?.text ?? message.text, ...files.map((file) => `[Attachment: ${file.name}]`)].filter(Boolean).join("\n");
    return text ? [`[${new Date(message.createdAt).toLocaleString()}] ${message.authorName}: ${text}`] : [];
  });
  if (!entries.length) return false;
  const url = URL.createObjectURL(new Blob([[group.name, ...entries].join("\n\n") + "\n"], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = (group.name.replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 60) || "Group chat") + ".txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function GroupInfo({ group, meId, device, onClose, onLeft, reload, onCommunity, onCreated }: { group: GroupChat; meId?: string; device: MyDevice | null; onClose: () => void; onLeft: () => void; reload: () => Promise<void>; onCommunity?: () => void; onCreated: (id: string) => Promise<void> }) {
  const { act, toast } = useStore();
  const [name, setName] = useState(group.name);
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Person[]>([]);
  const [screen, setScreen] = useState<"info" | "settings" | "folders" | "copy" | "shared">("info");
  const [savingFavourite, setSavingFavourite] = useState(false);
  const prefs = useChatPrefs();
  const chat = { kind: "group" as const, id: group.id, name: group.name, unread: group.unread };
  const favourites = prefs.folders.find((folder) => /^(favourites|favorites)$/i.test(folder.name.trim()));
  const isFavourite = !!favourites && !!prefs.get(chat)?.folders?.includes(favourites.id);
  const noFavouriteSlot = !favourites && prefs.folders.length >= MAX_FOLDERS;
  const large = isLargeGroup(group);
  const count = memberCountOf(group);
  const [tick, setTick] = useState(0); // refetch the member page after an admin action
  const run = (type: string, payload: Record<string, unknown>, ok?: string) => act(type, { groupId: group.id, ...payload }, ok)
    .then((r) => {
      // group.addMembers: people who can't be added are skipped, the rest are added
      const notAdded = (r as { notAdded?: string[] } | null)?.notAdded;
      if (notAdded?.length) toast(`${notAdded.join(", ")} can't be added`, "error");
    })
    .then(reload).then(() => setTick((n) => n + 1)).catch(() => {});
  const page = useGroupMembers(large ? group.id : null, tick);
  const members = large ? page.members ?? group.members : group.members;
  const leave = async () => {
    if (await ask({ title: `Leave "${group.name}"?`, ok: "Leave", danger: true })) {
      await act("group.leave", { groupId: group.id }, "You left the group").then(onLeft).catch(() => {});
    }
  };
  if (screen === "copy") return <NewGroup source={group} meId={meId} onClose={() => setScreen("settings")} onCreated={onCreated} />;
  if (screen === "folders") return <FolderPicker ix={prefs} chat={chat} onClose={() => setScreen("settings")} />;
  if (screen === "shared") return <GroupShared group={group} device={device} recentOnly={large} onClose={() => setScreen("info")} />;
  if (screen === "settings") return (
    <Modal open onClose={() => setScreen("info")} title="Group settings">
      <div className="grid gap-2">
        <Button variant="outline" onClick={() => setScreen("copy")}><Users size={16} /> Create a similar group</Button>
        <Button variant="outline" disabled={savingFavourite || noFavouriteSlot} onClick={async () => {
          setSavingFavourite(true);
          try {
            const id = favourites?.id ?? (await act("folder.save", { name: "Favourites" }) as string);
            await act("chat.folder", { kind: chat.kind, id: chat.id, folderId: id, on: !isFavourite }, isFavourite ? "Removed from Favourites" : "Added to Favourites");
          } catch { /* toast shown */ } finally { setSavingFavourite(false); }
        }}><Heart size={16} fill={isFavourite ? "currentColor" : "none"} /> {isFavourite ? "Remove from Favourites" : "Add to Favourites"}</Button>
        {noFavouriteSlot && <p className="text-xs text-[var(--muted)]">Free a folder slot to create Favourites.</p>}
        <Button variant="outline" onClick={() => setScreen("folders")}><FolderOpen size={16} /> Add to list</Button>
        <Button variant="outline" onClick={() => {
          if (!downloadGroupChat(group, device)) toast("There are no readable messages to export.", "error");
        }}><Download size={16} /> Export chat</Button>
        <p className="text-xs text-[var(--muted)]">{large ? "Export includes recent messages. " : ""}Attachments are listed by name.</p>
        <Button variant="outline" onClick={async () => {
          if (!await ask({ title: `Clear the history for ${group.name}?`, message: "Other members keep their messages. You'll stay in the group.", ok: "Clear history", danger: true })) return;
          await act("chat.clear", { kind: chat.kind, id: chat.id }, "History cleared").then(reload).catch(() => {});
        }}><Trash2 size={16} /> Clear chat</Button>
        <Button variant="danger" onClick={leave}><LogOut size={16} /> Leave group</Button>
      </div>
    </Modal>
  );
  return (
    <Modal open onClose={onClose} title="Group info">
      <div className="space-y-4">
        {group.admin && !group.announcement && <ChatPhoto groupId={group.id} />}
        {group.admin && !group.announcement && <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={!!group.adminsOnly} onChange={async () => { if (await ask(postingPrompt(group))) void run("group.posting", { adminsOnly: !group.adminsOnly }, "Posting permissions updated"); }} />
          Only admins can send messages
        </label>}
        <div className="flex items-center gap-3">
          <Avatar photo={group.photo} name={group.name} size={52} group />
          {renaming ? (
            <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); run("group.rename", { name: name.trim() }, "Group renamed").then(() => setRenaming(false)); }}>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
              <Button disabled={!name.trim()}>Save</Button>
            </form>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[17px] font-semibold">{group.name}
                {group.admin && <button onClick={() => setRenaming(true)} title="Rename" className="text-[var(--muted)]"><Pencil size={14} /></button>}</div>
              <div className="text-[12.5px] text-[var(--muted)]">{num(count)} members</div>
            </div>
          )}
        </div>
        {group.communityName && (
          <button onClick={onCommunity} disabled={!onCommunity} className="flex w-full items-center gap-2 rounded-[14px] bg-[var(--panel-2)] px-3 py-2 text-left text-[13px]">
            <Megaphone size={15} className="text-[var(--accent-strong)]" /> Part of the community <b>{group.communityName}</b>
            {onCommunity && <span className="ml-auto text-[12px] text-[var(--accent)]">View</span>}
          </button>
        )}

        <Button variant="outline" className="w-full" onClick={() => setScreen("shared")}><Images size={16} /> Media, links and docs</Button>

        {group.admin && (adding ? (
          <div className="rounded-[20px] border border-[var(--border)] bg-[var(--panel)] p-3">
            <PeoplePicker picked={picked} setPicked={setPicked} exclude={group.members.map((m) => m.id)} max={Math.max(0, Math.min(ADD_BATCH, MAX_GROUP - count))} />
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => { setAdding(false); setPicked([]); }}>Cancel</Button>
              <Button size="sm" disabled={!picked.length} onClick={() => run("group.addMembers", { userIds: picked.map((p) => p.id) }, "Added").then(() => { setAdding(false); setPicked([]); })}><UserPlus size={14} /> Add {picked.length || ""}</Button>
            </div>
          </div>
        ) : <Button variant="outline" size="sm" onClick={() => setAdding(true)}><UserPlus size={14} /> Add members</Button>)}

        {large && (
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 rounded-[14px] bg-[var(--panel-2)] px-3 py-2 text-[12.5px] text-[var(--muted)]"><Users size={14} className="shrink-0" /> {LARGE_GROUP_TEXT}</p>
            <label className="flex items-center gap-2 rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] px-3 py-2 focus-within:border-[var(--accent)]">
              {page.loading ? <Loader2 size={15} className="animate-spin text-[var(--muted)]" /> : <Search size={15} className="text-[var(--muted)]" />}
              <input value={page.q} onChange={(e) => page.setQ(e.target.value)} placeholder="Search members by username" aria-label="Search members" className="w-full bg-transparent text-sm outline-none" />
            </label>
          </div>
        )}
        <ul className="scroll-thin max-h-72 divide-y divide-[var(--border)] overflow-y-auto rounded-[20px] border border-[var(--border)] bg-[var(--panel)]">
          {large && page.members && !page.members.length && !page.loading && <li className="px-3 py-3 text-[13px] text-[var(--muted)]">Nobody found.</li>}
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-3 py-2">
              <Avatar name={m.name} size={34} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px]">{m.id === meId ? "You" : m.name}</div>
                <div className="truncate text-[12px] text-[var(--muted)]">{m.role === "team" ? "Our team" : "Customer"}{m.hint ? ` · ${m.hint}` : ""}</div>
              </div>
              {m.admin && <span className="flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-strong)]"><Crown size={11} /> Admin</span>}
              {group.admin && m.id !== meId && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" title={m.admin ? "Remove as admin" : "Make admin"} onClick={() => run("group.setAdmin", { userId: m.id, admin: !m.admin })}><Crown size={14} /></Button>
                  <Button size="sm" variant="ghost" title="Remove from group" onClick={async () => (await ask({ title: `Remove ${m.name} from the group?`, ok: "Remove", danger: true })) && run("group.removeMember", { userId: m.id }, "Removed")}><UserMinus size={14} /></Button>
                </div>
              )}
            </li>
          ))}
          {large && page.next !== undefined && (
            <li><button onClick={page.more} disabled={page.loading} className="w-full px-3 py-2 text-center text-[13px] text-[var(--accent)]">{page.loading ? "Loading…" : "Show more"}</button></li>
          )}
        </ul>

        <div className="flex justify-between">
          <Button variant="outline" size="sm" onClick={() => setScreen("settings")}><Settings size={14} /> Group settings</Button>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Small unread badge for side menus. */
export function PeopleNavBadge() {
  const { unread } = usePersonalChats();
  return unread ? <span className="min-w-[20px] rounded-full bg-[var(--accent)] px-1.5 text-center text-[11px] font-semibold leading-5 text-white">{unread}</span> : null;
}
