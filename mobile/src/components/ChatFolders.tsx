import { draftLabel, watchDrafts } from "@/shared/chatList";
import { useSyncExternalStore, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import type { ChatPrefs } from "@/lib/types";
import { chatTabs, isArchived, isMuted, muteChoices, ALL, FOLDER_NAME_MAX, MAX_FOLDERS, MAX_PINNED_CHATS, indexPrefs, isMarkedUnread, isPinned, liveTab, readAction, type ChatRef, type PrefIndex } from "@/lib/chatList";
import { Button, Sheet, T } from "./ui";
import { confirm } from "./Confirm";

type IconName = keyof typeof Ionicons.glyphMap;

/** Your pinned chats and folders (from the app state; the web shows the same). */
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
export function useClearUnreadMark(chat: ChatRef | null) {
  const { act } = useStore();
  const ix = useChatPrefs();
  const marked = !!chat && isMarkedUnread(ix, chat);
  useEffect(() => {
    if (chat && marked) act("chat.unread", { ...chat, on: false }).catch(() => {});
  }, [chat?.kind, chat?.id, marked]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Folder tabs above a chat list: All + each folder with its unread chats, and a button to make / edit folders. */
export function FolderTabs({ ix, value, onChange, unread }: { ix: PrefIndex; value: string; onChange: (v: string) => void; unread: (folder: string) => number }) {
  const { c } = useTheme();
  const [manage, setManage] = useState(false);
  const tabs = chatTabs(ix);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
        {tabs.map((f) => {
          const on = value === f.id, n = unread(f.id);
          return (
            <Pressable key={f.id} onPress={() => onChange(f.id)} accessibilityRole="tab" accessibilityState={{ selected: on }}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, minHeight: 38, borderRadius: 20, backgroundColor: on ? c.accentSoft : c.card2 }}>
              <T size={14} weight={on ? "700" : "500"} color={on ? c.accentStrong : c.muted} numberOfLines={1}>{f.name}</T>
              {n > 0 && <View style={{ backgroundColor: on ? c.primary : c.border, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" }}>
                <T size={10.5} weight="700" color={on ? c.onPrimary : c.text}>{n}</T>
              </View>}
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable onPress={() => setManage(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel={ix.folders.length ? "Chat folders" : "New folder"} style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 14, paddingVertical: 8 }}>
        <Ionicons name={ix.folders.length ? "options-outline" : "folder-open-outline"} size={19} color={ix.folders.length ? c.muted : c.accent} />
        {!ix.folders.length && <Ionicons name="add-circle" size={13} color={c.accent} style={{position:"absolute",right:8,bottom:4,backgroundColor:c.card,borderRadius:7}} />}
      </Pressable>
      <FolderManager ix={ix} open={manage} onClose={() => setManage(false)} />
    </View>
  );
}

/** Pin icon and "marked unread" dot for a chat row. */
export function RowMarks({ ix, chat, unread }: { ix: PrefIndex; chat: ChatRef; unread: number }) {
  const { c } = useTheme();
  return (
    <>
      {isMuted(ix,chat) && <Ionicons name="notifications-off-outline" size={15} color={c.muted} accessibilityLabel="Muted" />}
      {isPinned(ix, chat) && <Ionicons name="pin" size={14} color={c.muted} accessibilityLabel="Pinned" />}
      {!unread && isMarkedUnread(ix, chat) && <View accessibilityLabel="Marked unread" style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.accent }} />}
    </>
  );
}

/** The tick on a chat's photo while its menu is open (long-pressed). */
export function SelectedTick() {
  const { c } = useTheme();
  return (
    <View style={{ position: "absolute", right: -2, bottom: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: c.accent, borderWidth: 2, borderColor: c.card, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="checkmark" size={13} color="#fff" />
    </View>
  );
}

/** A chat the menu acts on. block: Block / Unblock (personal chats and inbox contacts). canClear: personal chats and groups. */
export type MenuChat = ChatRef & { name: string; unread: number; canClear?: boolean; block?: { blocked: boolean; run: () => void } };

/** Long-press menu: Pin / Unpin, Add to folder… / Remove from folder, Mark as read / unread, Clear history, Block. */
function QuietActions({chat,ix,close}:{chat:ChatRef;ix:PrefIndex;close?:()=>void}) {
  const {act}=useStore();
  const [choosing,setChoosing]=useState(false);
  const muted=isMuted(ix,chat), archived=isArchived(ix,chat);
  const ref={kind:chat.kind,id:chat.id};
  function mute(duration:string) {
    setChoosing(false);
    close?.();
    void act("chat.mute",{...ref,duration},duration==="off"?"Chat unmuted":"Chat muted").catch(()=>{});
  }
  return <>
    <ChatMenuAction icon={muted?"notifications-outline":"notifications-off-outline"} title={muted?"Unmute chat":"Mute chat"} onPress={()=>muted?mute("off"):setChoosing(!choosing)}/>
    {choosing && !muted && <View style={{paddingLeft:24}}>
      {muteChoices.map(o=><ChatMenuAction icon="time-outline" key={o.duration} title={o.label} onPress={()=>mute(o.duration)}/>)}
    </View>}
    <ChatMenuAction icon={archived?"arrow-undo-outline":"archive-outline"} title={archived?"Unarchive chat":"Archive chat"} onPress={()=>{
      close?.();
      void act("chat.archive",{...ref,on:!archived},archived?"Chat unarchived":"Chat archived").catch(()=>{});
    }}/>
  </>;
}

export function ChatActions({ chat, ix, folder, onClose }: { chat: MenuChat | null; ix: PrefIndex; folder: string; onClose: () => void }) {
  const { c } = useTheme();
  const { act } = useStore();
  const [picking, setPicking] = useState(false);
  if (!chat && picking) setPicking(false);
  if (!chat) return null;
  const ref = { kind: chat.kind, id: chat.id };
  const pinned = isPinned(ix, ref);
  const unread = chat.unread > 0 || isMarkedUnread(ix, ref);
  const folderName = ix.folders.find((f) => f.id === folder)?.name;
  const run = (fn: () => Promise<unknown> | void) => () => { onClose(); Promise.resolve(fn()).catch(() => {}); };
  const items: { icon: IconName; label: string; danger?: boolean; onPress: () => void }[] = [
    { icon: pinned ? "pin-outline" : "pin", label: pinned ? "Unpin" : "Pin", onPress: run(() => act("chat.pin", { ...ref, on: !pinned }, pinned ? "Unpinned" : "Pinned")) },
    folder !== ALL && folderName
      ? { icon: "exit-outline", label: "Remove from folder", onPress: run(() => act("chat.folder", { ...ref, folderId: folder, on: false }, `Removed from ${folderName}`)) }
      : { icon: "folder-open-outline", label: "Add to folder…", onPress: () => setPicking(true) },
    unread
      ? { icon: "chatbubble-outline", label: "Mark as read", onPress: run(async () => {
          if (isMarkedUnread(ix, ref)) await act("chat.unread", { ...ref, on: false });
          if (chat.unread > 0) { const [type, p] = readAction(ref); await act(type, p); }
        }) }
      : { icon: "chatbubble-ellipses-outline", label: "Mark as unread", onPress: run(() => act("chat.unread", { ...ref, on: true })) },
    ...(chat.canClear || chat.kind === "conv" ? [{ icon: "brush-outline" as IconName, label: "Clear chat", onPress: run(async () => {
      if (!(await confirm({ title: `Clear history with ${chat.name}?`, message: "The messages leave this chat for you only, on all your devices. Others in the chat keep theirs.", ok: "Clear chat", danger: true }))) return;
      await act("chat.clear", ref, "History cleared");
    }) }] : []),
    { icon: "trash-outline" as IconName, label: "Delete chat for me", danger: true, onPress: run(async () => {
      if (!(await confirm({ title: "Delete chat for me?", message: "Clear your history and remove this chat from your list until the next message. Other people keep their copy.", ok: "Delete for me", danger: true }))) return;
      await act("chat.clear", { ...ref, remove: true }, "Chat deleted for you");
    }) },
    ...(chat.block ? [{ icon: "ban-outline" as IconName, label: chat.block.blocked ? "Unblock" : "Block user", danger: !chat.block.blocked, onPress: run(chat.block.run) }] : []),
  ];
  return (
    <Sheet open onClose={onClose} title={picking ? `Add ${chat.name} to folder` : chat.name}>
      {picking ? <FolderPicker ix={ix} chat={ref} onDone={onClose} /> : (
        <View style={{ marginHorizontal: -6 }}>
          <QuietActions chat={ref} ix={ix} close={onClose}/>
          {items.map((i) => (
            <Pressable key={i.label} onPress={i.onPress} accessibilityRole="menuitem" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 6, paddingVertical: 13, borderRadius: 12, backgroundColor: pressed ? c.card2 : "transparent" })}>
              <Ionicons name={i.icon} size={21} color={i.danger ? c.danger : c.text} />
              <T size={16} color={i.danger ? c.danger : undefined}>{i.label}</T>
            </Pressable>
          ))}
        </View>
      )}
    </Sheet>
  );
}

/** Pin chat / Add to folder… for a chat's ⋮ sheet (the folder picker opens in its place). */
export function ChatOptionButtons({ chat, onClose, onOpenChat, onViewChats, onViewMembers }: {
  chat: ChatRef | null; onClose?: () => void; onOpenChat?: () => void; onViewChats?: () => void; onViewMembers?: () => void;
}) {
  const { act, toast } = useStore();
  const { c, tone } = useTheme();
  const ix = useChatPrefs();
  const [picking, setPicking] = useState(false);
  const [pinLimit, setPinLimit] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  if (!chat) return null;
  if (picking && !onOpenChat) return <FolderPicker ix={ix} chat={chat} onDone={() => setPicking(false)} />;
  const pinned = isPinned(ix, chat);
  const inFolders = ix.get(chat)?.folders?.length ?? 0;
  const pinTitle = pinned ? "Unpin chat" : "Pin chat";
  const folderTitle = inFolders ? `Folders (${inFolders})…` : "Add to folder…";
  const togglePin = async () => {
    if (savingPin) return;
    setSavingPin(true);
    setPinLimit(false);
    try {
      await act("chat.pin", { ...chat, on: !pinned }, pinned ? "Unpinned" : "Pinned", { silent: !!onOpenChat });
    } catch (error) {
      if (!onOpenChat) return;
      const message = error instanceof Error ? error.message : "Couldn't update the pin";
      if (!pinned && message.startsWith(`You can pin up to ${MAX_PINNED_CHATS} chats`)) setPinLimit(true);
      else toast(message, "error");
    } finally {
      setSavingPin(false);
    }
  };
  if (!onOpenChat) return (
    <>
      <QuietActions chat={chat} ix={ix} close={onClose}/>
      <ChatMenuAction icon={pinned ? "pin" : "pin-outline"} title={pinTitle} busy={savingPin} onPress={togglePin} />
      <ChatMenuAction icon="folder-open-outline" title={folderTitle} onPress={() => setPicking(true)} />
      <ChatMenuAction icon="brush-outline" title="Clear chat" danger onPress={async () => {
        onClose?.();
        if (await confirm({title:"Clear chat?", message:"Remove your message history on all your devices? Other people keep their copy.", ok:"Clear chat", danger:true})) {
          await act("chat.clear", chat, "Chat cleared").catch(() => {});
        }
      }} />
    </>
  );
  const warning = tone("amber");
  return (
    <>
      <QuietActions chat={chat} ix={ix} close={onClose}/>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
        <ChatInfoAction label="Message" icon="chatbubble-ellipses-outline" highlighted onPress={onOpenChat} />
        <ChatInfoAction label={pinned ? "Unpin" : "Pin"} accessibilityLabel={pinTitle}
          icon={pinned ? "pin" : "pin-outline"} highlighted={pinned} busy={savingPin} onPress={togglePin} />
        <ChatInfoAction label="Folders" accessibilityLabel={folderTitle}
          icon="folder-open-outline" highlighted={inFolders > 0} onPress={() => setPicking(true)} />
        {onViewMembers && <ChatInfoAction label="Members" accessibilityLabel="View members" icon="people-outline" onPress={onViewMembers} />}
      </View>
      {pinLimit && !pinned && (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
          <View style={{ padding: 6, borderRadius: 10, backgroundColor: warning.bg }}>
            <Ionicons name="information-circle-outline" size={18} color={warning.fg} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <View accessibilityLiveRegion="polite" style={{ gap: 3 }}>
              <T size={14} weight="700">Pin limit reached</T>
              <T size={13} muted>Unpin one of your {MAX_PINNED_CHATS} pinned chats to pin this group.</T>
            </View>
            {onViewChats && (
              <Pressable accessibilityRole="button" onPress={onViewChats}
                style={({ pressed }) => ({ alignSelf: "flex-start", minHeight: 44, justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <T size={13} weight="700" color={c.accentStrong}>View chats</T>
                  <Ionicons name="arrow-forward" size={14} color={c.accentStrong} />
                </View>
              </Pressable>
            )}
          </View>
        </View>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title="Chat folders">
        {picking && <FolderPicker ix={ix} chat={chat} onDone={() => setPicking(false)} />}
      </Sheet>
    </>
  );
}

export function ChatMenuAction({ title, icon, danger, busy, onPress }: {
  title: string; icon: IconName; danger?: boolean; busy?: boolean; onPress: () => unknown;
}) {
  const { c, tone } = useTheme();
  const color = danger ? c.danger : c.accentStrong;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ busy: !!busy, disabled: !!busy }} disabled={busy} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 54, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 12,
        paddingVertical: 8, paddingHorizontal: 10, backgroundColor: pressed ? c.card2 : "transparent" })}>
      <View style={{ width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: danger ? tone("red").bg : c.accentSoft }}>
        {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={icon} size={19} color={color} />}
      </View>
      <T size={15} weight="600" color={danger ? color : c.text} style={{ flex: 1 }}>{title}</T>
      {!danger && <Ionicons name="chevron-forward" size={16} color={c.muted} />}
    </Pressable>
  );
}

function ChatInfoAction({ label, accessibilityLabel, icon, highlighted, busy, onPress }: {
  label: string; accessibilityLabel?: string; icon: IconName; highlighted?: boolean; busy?: boolean; onPress: () => unknown;
}) {
  const { c } = useTheme();
  const foreground = highlighted ? c.accentStrong : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!busy, busy: !!busy }}
      disabled={busy} onPress={onPress} style={({ pressed }) => ({
        flexGrow: 1, flexBasis: "22%", minWidth: 60, alignItems: "center", justifyContent: "center", gap: 6,
        paddingVertical: 9, paddingHorizontal: 4, minHeight: 68, borderRadius: 15, borderWidth: 1,
        borderColor: highlighted ? c.accentSoft : c.border,
        backgroundColor: pressed ? c.card2 : highlighted ? c.accentSoft : c.card,
      })}>
      {busy ? <ActivityIndicator size="small" color={foreground} /> : <Ionicons name={icon} size={20} color={foreground} />}
      <T size={13} weight="600" color={foreground} style={{ textAlign: "center" }}>{label}</T>
    </Pressable>
  );
}

/** Tick the folders a chat is in, or make a new folder for it. */
export function FolderPicker({ ix, chat, onDone }: { ix: PrefIndex; chat: ChatRef; onDone: () => void }) {
  const { c } = useTheme();
  const { act } = useStore();
  const saved = ix.get(chat)?.folders ?? [];
  // ticks change at once; the server's answer (with the app state) follows
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const isIn = (id: string) => local[id] ?? saved.includes(id);
  const [name, setName] = useState("");
  const create = async () => {
    const n = name.trim();
    if (!n) return;
    const id = (await act("folder.save", { name: n }).catch(() => null)) as string | null;
    if (!id) return;
    setName("");
    setLocal((l) => ({ ...l, [id]: true }));
    await act("chat.folder", { ...chat, folderId: id, on: true }, `Added to ${n}`).catch(() => setLocal((l) => ({ ...l, [id]: false })));
  };
  return (
    <View style={{ gap: 12 }}>
      {ix.folders.length ? (
        <View style={{ marginHorizontal: -6 }}>
          {ix.folders.map((f) => {
            const on = isIn(f.id);
            return (
              <Pressable key={f.id} onPress={() => { setLocal((l) => ({ ...l, [f.id]: !on })); return act("chat.folder", { ...chat, folderId: f.id, on: !on }).catch(() => setLocal((l) => ({ ...l, [f.id]: on }))); }} accessibilityRole="checkbox" accessibilityLabel={f.name} accessibilityState={{ checked: on }}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 6, paddingVertical: 12, borderRadius: 12, backgroundColor: pressed ? c.card2 : "transparent" })}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? c.accent : c.muted} />
                <T size={16} numberOfLines={1} style={{ flex: 1 }}>{f.name}</T>
              </Pressable>
            );
          })}
        </View>
      ) : <T muted size={14}>You have no folders yet. Make one for this chat:</T>}
      {ix.folders.length < MAX_FOLDERS && <NameRow value={name} onChange={setName} onSubmit={create} button="Add" />}
      <Button title="Done" variant="outline" onPress={onDone} />
    </View>
  );
}

/** A folder name box with a button beside it. */
function NameRow({ value, onChange, onSubmit, button, autoFocus }: { value: string; onChange: (v: string) => void; onSubmit: () => unknown; button: string; autoFocus?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <TextInput value={value} onChangeText={onChange} maxLength={FOLDER_NAME_MAX} placeholder="New folder, e.g. Work" placeholderTextColor={c.muted} autoFocus={autoFocus}
        onSubmitEditing={() => onSubmit()} returnKeyType="done" accessibilityLabel="Folder name"
        style={{ flex: 1, color: c.text, fontSize: 15, borderWidth: 1, borderColor: c.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: c.card2 }} />
      <Button small title={button} disabled={!value.trim()} onPress={onSubmit} />
    </View>
  );
}

/** Make, rename and delete your chat folders (at most MAX_FOLDERS). */
function FolderManager({ ix, open, onClose }: { ix: PrefIndex; open: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const { act } = useStore();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const remove = async (f: { id: string; name: string }) => {
    if (!(await confirm({ title: `Delete folder ${f.name}?`, message: "Its chats stay in All.", ok: "Delete", danger: true }))) return;
    await act("folder.delete", { id: f.id }, "Folder deleted").catch(() => {});
  };
  return (
    <Sheet open={open} onClose={() => { setEditing(null); onClose(); }} title="Chat folders">
      <T muted size={13}>Sort chats into folders, shown as tabs above your chats. Long-press a chat to add it. Up to {MAX_FOLDERS} folders; up to {MAX_PINNED_CHATS} pinned chats.</T>
      {ix.folders.map((f) => editing?.id === f.id ? (
        <NameRow key={f.id} value={editing.name} onChange={(v) => setEditing({ ...editing, name: v })} button="Save" autoFocus
          onSubmit={() => act("folder.save", { id: f.id, name: editing.name.trim() }, "Folder renamed").then(() => setEditing(null)).catch(() => {})} />
      ) : (
        <View key={f.id} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Ionicons name="folder-outline" size={19} color={c.muted} />
          <T size={16} numberOfLines={1} style={{ flex: 1, marginLeft: 6 }}>{f.name}</T>
          <Pressable onPress={() => setEditing(f)} hitSlop={8} accessibilityLabel={`Rename ${f.name}`} style={{ padding: 6 }}><Ionicons name="pencil" size={18} color={c.muted} /></Pressable>
          <Pressable onPress={() => remove(f)} hitSlop={8} accessibilityLabel={`Delete ${f.name}`} style={{ padding: 6 }}><Ionicons name="trash-outline" size={18} color={c.danger} /></Pressable>
        </View>
      ))}
      {ix.folders.length < MAX_FOLDERS
        ? <NameRow value={name} onChange={setName} button="New folder" onSubmit={() => act("folder.save", { name: name.trim() }, `Folder ${name.trim()} made`).then(() => setName("")).catch(() => {})} />
        : <T muted size={13}>You have {MAX_FOLDERS} folders — delete one to make another.</T>}
    </Sheet>
  );
}

export function DraftMark({id}: {id:string}) {
  const {state, server} = useStore();
  const key = JSON.stringify([server, state?.me.id, id]);
  const label = useSyncExternalStore(watchDrafts, () => draftLabel(key), () => "");
  const { c } = useTheme();
  if (!label) return null;
  return <T color={c.danger} size={12} weight="700">{label}</T>;
}
