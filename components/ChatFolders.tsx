"use client";

import { draftLabel, watchDrafts } from "@/mobile/src/shared/chatList";
import { useSyncExternalStore, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Archive, ArchiveRestore, Ban, Check, FolderInput, FolderMinus, FolderPlus, MessageCircle, MessageCircleMore, MoreVertical, Pencil, Pin, PinOff, Settings2, Trash2, Eraser } from "lucide-react";
import { useStore } from "@/lib/client/store";
import type { ChatPrefs } from "@/lib/types";
import { chatTabs, isArchived, isMuted, muteChoices, ALL, FOLDER_NAME_MAX, MAX_FOLDERS, MAX_PINNED_CHATS, indexPrefs, isMarkedUnread, isPinned, liveTab, readAction, type ChatRef, type PrefIndex } from "@/lib/chatList";
import { Button, Modal, inputCls, useClickAway } from "./ui";
import { ask } from "./Confirm";

/** Your pinned chats and folders (from the app state; the phone shows the same). */
export function useChatPrefs() {
  const { state } = useStore();
  const prefs = (state as { chatPrefs?: ChatPrefs } | null)?.chatPrefs;
  return useMemo(() => indexPrefs(prefs), [prefs]);
}

/** The selected folder tab; goes back to All if that folder was deleted (here or on another device). */
export function useFolderTab(ix: PrefIndex) {
  const [tab, setTab] = useState<string>(ALL);
  return [liveTab(ix, tab), setTab] as const;
}

/** Opening a chat you marked unread takes the mark off. */
export function useClearUnreadMark(ix: PrefIndex, chat: ChatRef | null) {
  const { act } = useStore();
  const marked = !!chat && isMarkedUnread(ix, chat);
  useEffect(() => {
    if (chat && marked) act("chat.unread", { ...chat, on: false }).catch(() => {});
  }, [chat?.kind, chat?.id, marked]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Folder tabs above a chat list: All + each folder with its unread chats, and a button to make / edit folders. */
export function FolderTabs({ ix, value, onChange, unread }: { ix: PrefIndex; value: string; onChange: (v: string) => void; unread: (folder: string) => number }) {
  const [manage, setManage] = useState(false);
  const tabs = chatTabs(ix);
  return (
    <div className="flex items-center gap-1 border-b border-[var(--border)] px-2">
      <div className="scroll-thin flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-2" role="tablist" aria-label="Chat folders">
        {tabs.map((f) => {
          const on = value === f.id, n = unread(f.id);
          return (
            <button key={f.id} role="tab" aria-selected={on} onClick={() => onChange(f.id)}
              className={`relative flex shrink-0 items-center gap-1.5 min-h-9 rounded-full px-3 text-[13px] transition ${on ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]" : "bg-[var(--input)] font-medium text-[var(--muted)] hover:text-[var(--text)]"}`}>
              <span className="max-w-[140px] truncate">{f.name}</span>
              {n > 0 && <span className={`min-w-[18px] rounded-full px-1.5 text-center text-[10.5px] font-semibold leading-[18px] ${on ? "bg-[var(--primary)] text-[var(--on-primary)]" : "bg-[var(--muted)]/25 text-[var(--text)]"}`}>{n}</span>}
            </button>
          );
        })}
      </div>
      {ix.folders.length ? (
        <button onClick={() => setManage(true)} title="Chat folders" aria-label="Chat folders" className="shrink-0 rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">
          <Settings2 size={16} />
        </button>
      ) : (
        <button onClick={() => setManage(true)} title="New folder" aria-label="New folder" className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--accent-strong)] hover:bg-[var(--hover)]">
          <FolderPlus size={20} />
        </button>
      )}
      {manage && <FolderManager ix={ix} onClose={() => setManage(false)} />}
    </div>
  );
}

/** A chat the menu acts on. block: Block / Unblock (personal chats and inbox contacts). canClear: personal chats and groups. */
export type MenuChat = ChatRef & { name: string; unread: number; canClear?: boolean; block?: { blocked: boolean; run: () => void } };
export type MenuAt = { chat: MenuChat; x: number; y: number };

/** Right-click on a chat row (or its ⋮ button): where the menu opens. */
export const menuFrom = (chat: MenuChat, e: React.MouseEvent): MenuAt => {
  e.preventDefault(); e.stopPropagation();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { chat, x: e.type === "contextmenu" ? e.clientX : r.right, y: e.type === "contextmenu" ? e.clientY : r.bottom };
};

/** The ⋮ on a chat row (shows on hover; the row's <li> needs `group relative`). */
export function RowMenuButton({ onOpen }: { onOpen: (e: React.MouseEvent) => void }) {
  return (
    <button onClick={onOpen} title="Chat options" aria-label="Chat options"
      className="absolute top-1.5 right-1.5 rounded-full bg-[var(--panel-solid)] p-1 text-[var(--muted)] opacity-0 shadow-sm transition group-hover:opacity-100 hover:text-[var(--text)] focus:opacity-100">
      <MoreVertical size={15} />
    </button>
  );
}

/** Pin icon and "marked unread" dot for a chat row. */
export function RowMarks({ ix, chat, unread }: { ix: PrefIndex; chat: ChatRef; unread: number }) {
  return (
    <>
      {isMuted(ix, chat) && <BellOff size={14} aria-label="Muted" />}
      {isPinned(ix, chat) && <Pin size={13} className="shrink-0 rotate-45 text-[var(--muted)]" aria-label="Pinned" />}
      {!unread && isMarkedUnread(ix, chat) && <span className="h-[11px] w-[11px] shrink-0 rounded-full bg-[var(--accent)]" aria-label="Marked unread" />}
    </>
  );
}

/** Pin / Unpin, Add to folder… / Remove from folder, Mark as read / unread, Clear history, Block. */
function QuietActions({chat,ix,close,menu=false}:{chat:ChatRef;ix:PrefIndex;close:()=>void;menu?:boolean}) {
  const {act}=useStore();
  const [choosing,setChoosing]=useState(false);
  const muted=isMuted(ix,chat), archived=isArchived(ix,chat);
  const ref={kind:chat.kind,id:chat.id};
  const cls="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-[var(--hover)]";
  const role=menu?"menuitem":undefined;
  function mute(duration:string) {
    close();
    void act("chat.mute",{...ref,duration},duration==="off"?"Chat unmuted":"Chat muted").catch(()=>{});
  }
  return <>
    <button role={role} className={cls} aria-expanded={!muted && choosing} onClick={()=>muted?mute("off"):setChoosing(!choosing)}>
      {muted?<Bell size={16}/>:<BellOff size={16}/>}{muted?"Unmute chat":"Mute chat"}
    </button>
    {choosing && !muted && <div className="bg-[var(--panel-2)] pl-5">
      {muteChoices.map(o=><button role={role} className={cls} key={o.duration} onClick={()=>mute(o.duration)}>{o.label}</button>)}
    </div>}
    <button role={role} className={cls} onClick={()=>{
      close();
      void act("chat.archive",{...ref,on:!archived},archived?"Chat unarchived":"Chat archived").catch(()=>{});
    }}>{archived?<ArchiveRestore size={16}/>:<Archive size={16}/>}{archived?"Unarchive chat":"Archive chat"}</button>
  </>;
}

export function ChatMenu({ at, ix, folder, onClose }: { at: MenuAt; ix: PrefIndex; folder: string; onClose: () => void }) {
  const { act } = useStore();
  const [picker, setPicker] = useState(false);
  const ref = useClickAway<HTMLDivElement>(!picker, onClose);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - Math.max(height,Math.min(420,window.innerHeight*0.75)) - 8)) });
  }, [at.x, at.y, ref]);
  const c = at.chat;
  const ref_ = { kind: c.kind, id: c.id };
  const pinned = isPinned(ix, ref_);
  const unread = c.unread > 0 || isMarkedUnread(ix, ref_);
  const folderName = ix.folders.find((f) => f.id === folder)?.name;
  const run = (fn: () => Promise<unknown> | void) => () => { onClose(); Promise.resolve(fn()).catch(() => {}); };
  const items: { icon: React.ComponentType<{ size?: number }>; label: string; danger?: boolean; onClick: () => void }[] = [
    { icon: pinned ? PinOff : Pin, label: pinned ? "Unpin" : "Pin", onClick: run(() => act("chat.pin", { ...ref_, on: !pinned }, pinned ? "Unpinned" : "Pinned")) },
    folder !== ALL && folderName
      ? { icon: FolderMinus, label: "Remove from folder", onClick: run(() => act("chat.folder", { ...ref_, folderId: folder, on: false }, `Removed from ${folderName}`)) }
      : { icon: FolderInput, label: "Add to folder…", onClick: () => setPicker(true) },
    unread
      ? { icon: MessageCircle, label: "Mark as read", onClick: run(async () => {
          if (isMarkedUnread(ix, ref_)) await act("chat.unread", { ...ref_, on: false });
          if (c.unread > 0) { const [type, p] = readAction(ref_); await act(type, p); }
        }) }
      : { icon: MessageCircleMore, label: "Mark as unread", onClick: run(() => act("chat.unread", { ...ref_, on: true })) },
    ...(c.canClear || c.kind === "conv" ? [{ icon: Eraser, label: "Clear chat", onClick: run(async () => {
      if (!(await ask({ title: `Clear history with ${c.name}?`, message: "The messages leave this chat for you only, on all your devices. Others in the chat keep theirs.", ok: "Clear chat", danger: true }))) return;
      await act("chat.clear", ref_, "History cleared");
    }) }] : []),
    { icon: Trash2, label: "Delete chat for me", danger: true, onClick: run(async () => {
      if (!(await ask({ title: "Delete chat for me?", message: "Clear your history and remove this chat from your list until the next message. Other people keep their copy.", ok: "Delete for me", danger: true }))) return;
      await act("chat.clear", { ...ref_, remove: true }, "Chat deleted for you");
    }) },
    ...(c.block ? [{ icon: Ban, label: c.block.blocked ? "Unblock" : "Block user", danger: !c.block.blocked, onClick: run(c.block.run) }] : []),
  ];
  return (
    <>
      {!picker && (
        <div ref={ref} role="menu" style={pos} className="animate-pop fixed z-[60] min-w-[210px] max-h-[min(75vh,420px)] overflow-y-auto rounded-[16px] border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-xl">
          <QuietActions menu chat={c} ix={ix} close={onClose}/>
          {items.map((i) => (
            <button key={i.label} role="menuitem" onClick={i.onClick} className={`flex w-full items-center gap-3 px-3.5 py-2 text-left text-[14px] hover:bg-[var(--hover)] ${i.danger ? "text-[var(--danger)]" : ""}`}>
              <i.icon size={16} /> {i.label}
            </button>
          ))}
        </div>
      )}
      {picker && <FolderPicker ix={ix} chat={c} onClose={onClose} />}
    </>
  );
}

/**
 * Pin chat / Add to folder… for the ⋮ menu at the top of an open chat. `items(close)` goes inside the dropdown;
 * `picker` (the folder picker) must be rendered outside it, so it stays open after the dropdown closes.
 */
export function useChatOptions(chat: MenuChat | null) {
  const { act } = useStore();
  const ix = useChatPrefs();
  const [pick, setPick] = useState(false);
  const cls = "flex w-full items-center gap-2 px-3 py-2 text-left text-[14px] hover:bg-[var(--hover)]";
  const items = (close: () => void) => {
    if (!chat) return null;
    const ref = { kind: chat.kind, id: chat.id };
    const pinned = isPinned(ix, ref);
    const inFolders = ix.get(ref)?.folders?.length ?? 0;
    return (
      <>
        <QuietActions chat={chat} ix={ix} close={close}/>
        <button onClick={() => { close(); act("chat.pin", { ...ref, on: !pinned }, pinned ? "Unpinned" : "Pinned").catch(() => {}); }} className={cls}>
          {pinned ? <PinOff size={15} /> : <Pin size={15} />} {pinned ? "Unpin chat" : "Pin chat"}
        </button>
        <button onClick={() => { close(); setPick(true); }} className={cls}>
          <FolderInput size={15} /> {inFolders ? `Folders (${inFolders})…` : "Add to folder…"}
        </button>
        <button className={cls} onClick={async () => {
          close();
          if (await ask({title: "Clear chat with " + chat.name + "?", message: "Remove your message history on all your devices? Other people keep their copy.", ok: "Clear chat", danger: true})) {
            await act("chat.clear", ref, "Chat cleared").catch(() => {});
          }
        }}><Eraser size={15} /> Clear chat</button>
      </>
    );
  };
  const picker = pick && chat ? <FolderPicker ix={ix} chat={chat} onClose={() => setPick(false)} /> : null;
  return { items, picker };
}

/** "Add to folder…": tick the folders this chat is in, or make a new one for it. */
export function FolderPicker({ ix, chat, onClose }: { ix: PrefIndex; chat: MenuChat; onClose: () => void }) {
  const { act } = useStore();
  const ref = { kind: chat.kind, id: chat.id };
  const saved = ix.get(ref)?.folders ?? [];
  // ticks change at once; the server's answer (with the app state) follows
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const isIn = (id: string) => local[id] ?? saved.includes(id);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (id: string, on: boolean) => {
    setLocal((l) => ({ ...l, [id]: on }));
    act("chat.folder", { ...ref, folderId: id, on }).catch(() => setLocal((l) => ({ ...l, [id]: !on })));
  };
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const id = (await act("folder.save", { name: name.trim() })) as string;
      setName("");
      setLocal((l) => ({ ...l, [id]: true }));
      await act("chat.folder", { ...ref, folderId: id, on: true }, `Added to ${name.trim()}`).catch(() => setLocal((l) => ({ ...l, [id]: false })));
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Add ${chat.name} to folder`}>
      {ix.folders.length > 0 ? (
        <ul className="-mx-2 mb-4">
          {ix.folders.map((f) => {
            const on = isIn(f.id);
            return (
              <li key={f.id}>
                <button onClick={() => toggle(f.id, !on)} aria-pressed={on} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-[var(--hover)]">
                  <span className={`flex h-5 w-5 items-center justify-center rounded-md border ${on ? "border-transparent bg-[var(--accent)] text-white" : "border-[var(--border-strong)]"}`}>{on && <Check size={14} />}</span>
                  <span className="flex-1 truncate text-[14.5px]">{f.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="mb-4 text-sm text-[var(--muted)]">You have no folders yet. Make one for this chat:</p>}
      {ix.folders.length < MAX_FOLDERS && (
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={FOLDER_NAME_MAX} placeholder="New folder, e.g. Work" aria-label="New folder name" className={inputCls} />
          <Button type="submit" disabled={!name.trim() || busy}><FolderPlus size={15} /> Add</Button>
        </form>
      )}
      <div className="mt-4 flex justify-end"><Button variant="outline" onClick={onClose}>Done</Button></div>
    </Modal>
  );
}

/** Make, rename and delete your chat folders (at most MAX_FOLDERS). */
export function FolderManager({ ix, onClose }: { ix: PrefIndex; onClose: () => void }) {
  const { act } = useStore();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, [editing?.id]);
  const create = async () => {
    if (!name.trim()) return;
    await act("folder.save", { name: name.trim() }, `Folder ${name.trim()} made`).then(() => setName("")).catch(() => {});
  };
  const rename = async () => {
    if (!editing || !editing.name.trim()) return;
    await act("folder.save", { id: editing.id, name: editing.name.trim() }, "Folder renamed").then(() => setEditing(null)).catch(() => {});
  };
  const remove = async (f: { id: string; name: string }) => {
    if (!(await ask({ title: `Delete folder ${f.name}?`, message: "Its chats stay in All.", ok: "Delete", danger: true }))) return;
    await act("folder.delete", { id: f.id }, "Folder deleted").catch(() => {});
  };
  return (
    <Modal open onClose={onClose} title="Chat folders">
      <p className="mb-3 text-[13px] text-[var(--muted)]">Sort chats into folders, shown as tabs above your chats. Right-click a chat (or use its ⋮) to add it. Up to {MAX_FOLDERS} folders; up to {MAX_PINNED_CHATS} pinned chats.</p>
      {ix.folders.length > 0 && (
        <ul className="-mx-2 mb-4">
          {ix.folders.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-[var(--hover)]">
              {editing?.id === f.id ? (
                <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="flex flex-1 gap-2">
                  <input ref={input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={FOLDER_NAME_MAX} aria-label="Folder name" className={inputCls} />
                  <Button type="submit" size="sm" disabled={!editing.name.trim()}>Save</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <span className="flex-1 truncate text-[14.5px]">{f.name}</span>
                  <button onClick={() => setEditing(f)} title={`Rename ${f.name}`} aria-label={`Rename ${f.name}`} className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--active)]"><Pencil size={15} /></button>
                  <button onClick={() => remove(f)} title={`Delete ${f.name}`} aria-label={`Delete ${f.name}`} className="rounded-full p-1.5 text-[var(--danger)] hover:bg-[var(--active)]"><Trash2 size={15} /></button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {ix.folders.length < MAX_FOLDERS
        ? (
          <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={FOLDER_NAME_MAX} placeholder="New folder, e.g. Work" aria-label="New folder name" className={inputCls} />
            <Button type="submit" disabled={!name.trim()}><FolderPlus size={15} /> New folder</Button>
          </form>
        )
        : <p className="text-[13px] text-[var(--muted)]">You have {MAX_FOLDERS} folders — delete one to make another.</p>}
    </Modal>
  );
}

export function DraftMark({id}: {id:string}) {
  const {state} = useStore();
  const key = JSON.stringify([state?.me.id, id]);
  const label = useSyncExternalStore(watchDrafts, () => draftLabel(key), () => "");
  if (!label) return null;
  return <span className="shrink-0 text-xs font-semibold text-[var(--danger)]">{label}</span>;
}
