import { useEffect, useMemo, useRef, useState } from "react";
import { ShopMenu, ShopMessage } from "@/components/p2p/ShopMenu";
import { useChatShop } from "@/shared/chatShop";
import { ChatMenuAction, ChatOptionButtons, useClearUnreadMark } from "@/components/ChatFolders";
import { Pressable, View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { usePersonalChats } from "@/lib/people";
import type { Message, Person } from "@/lib/types";
import { Avatar, Sheet, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";
import { taskRevokePrompt } from "@/shared/taskChat";
import { HeaderSkeleton, ThreadSkeleton } from "@/components/Skeleton";
import { Composer, DisappearingButton, MessageList, disappearLabel, usePendingEdits } from "@/components/Thread";
import { filesOf, msgText, openMessage, useE2E } from "@/lib/e2e";
import { ForwardSheet, useMessageTools } from "@/components/MessageTools";
import { CallHeaderButtons } from "@/components/calls/CallButtons";
import { useStartCall } from "@/components/calls/CallProvider";
import { ScheduledBar, repeatPayload, scheduledE2E, scheduledToast, useScheduled } from "@/components/Scheduled";
import { sendNow, useOutbox, withOutbox } from "@/lib/outbox";
import { typingText, useTyping } from "@/lib/typing";

/** One personal chat (`id` = chat id, or "new" with the person found by search). */
export default function PersonalChatScreen() {
  const params = useLocalSearchParams<{ id: string; userId?: string; name?: string; role?: string; hint?: string; catalog?: string }>();
  const { act, state } = useStore();
  const { c } = useTheme();
  const me = (state as { me?: { id: string; name: string } } | null)?.me;
  const headerHeight = useHeaderHeight();
  const { chats, blocked: blockedList, starred, reload } = usePersonalChats();
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const edits = usePendingEdits();
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const [menu, setMenu] = useState(false);
  const startCall = useStartCall();
  const [chatId, setChatId] = useState(params.id !== "new" ? params.id : undefined);
  const chat = chats?.find((c) => c.id === chatId || (!chatId && c.with.id === params.userId)) ?? null;
  const person: Person | null = chat?.with ?? (params.userId ? { id: params.userId, name: params.name ?? "", role: params.role === "team" || params.role === "reseller" ? params.role : "customer", hint: params.hint || undefined, hasCatalog: params.catalog === "1" } : null);

  // you blocked this person: they can't message you, and you can't message them until you unblock
  const blocked = !!chat?.blocked || (!!person && blockedList.some((b) => b.id === person.id));
  const block = async () => {
    if (!person) return;
    setMenu(false);
    if (!(await confirm({ title: `Block ${person.name}?`, message: "They won't be able to message you. They won't be told.", ok: "Block", danger: true, icon: "ban-outline" }))) return;
    act("pm.block", { userId: person.id }, `${person.name} blocked`).then(reload).catch(() => {});
  };
  const unblock = () => {
    if (!person) return;
    setMenu(false);
    act("pm.unblock", { userId: person.id }, `${person.name} unblocked`).then(reload).catch(() => {});
  };

  useClearUnreadMark(chat ? { kind: "pm", id: chat.id } : null); // opening it takes off "marked unread"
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

  // end-to-end encryption: on once both of you have a key
  const e2e = useE2E(me?.id, person ? [person.id] : []);
  // your scheduled messages in this chat
  const scheduled = useScheduled("pm", person?.id);
  const sched = scheduledE2E(e2e, act);
  const messages: Message[] = useMemo(() => (chat?.messages ?? []).map((m) => {
    const mine = m.authorId === me?.id;
    return {
      id: m.id, audience: "customer", direction: mine ? "out" : "in", authorId: m.authorId, authorName: mine ? me?.name ?? "You" : chat!.with.name,
      text: msgText(m, e2e.me), attachments: m.e2e ? filesOf(openMessage(m.id, m.e2e, e2e.me), m.attachments) : m.attachments, createdAt: m.createdAt,
      expiresAt: m.expiresAt, viewOnce: m.viewOnce, viewedAt: m.viewedAt,
      status: mine ? (m.undelivered ? "sent" : chat!.theirReadAt && chat!.theirReadAt >= m.createdAt ? "read" : "delivered") : undefined,
      replyTo: m.replyTo, forwarded: m.forwarded, editedAt: m.editedAt, deleted: m.deleted, encrypted: !!m.e2e, call: m.call, taskCard: m.taskCard, shopCard: m.shopCard,
    } as Message;
  }), [chat, me?.id, me?.name, e2e.me]);
  // the server's messages plus mine still sending — keyed by the person, so a first message (no chat yet) shows too
  const outKey = person ? `pm:${person.id}` : null;
  const out = useOutbox(outKey);
  const shopMenu = useChatShop(person?.hasCatalog && !blocked && !chat?.tasksOnly ? person.id : undefined, messages, act,
    tab => { if (person) router.push({ pathname: "/p2p/merchant/[id]", params: { id: person.id, tab } }); });
  const shown = useMemo(() => withOutbox(outKey, out, messages, { direction: "out", authorId: me?.id, authorName: me?.name ?? "You", audience: "customer" }),
    [outKey, out, messages, me?.id, me?.name]);

  // "typing…" under the name while they write (not once either of you blocked the other: the server doesn't relay it)
  const typingChat = useMemo(() => (chat && !blocked ? { kind: "pm" as const, id: chat.id } : null), [chat?.id, blocked]); // eslint-disable-line react-hooks/exhaustive-deps
  const typing = typingText(useTyping(typingChat), false);

  const tools = useMessageTools({
    starred, pinned: chat?.pinned, canPin: !!chat && !blocked, reload, onReply: (m) => { setEditing(null); setReplyTo(m); }, onForward: setForwarding,
    mine: (m) => m.direction === "out" && !blocked, onEdit: (m) => { setReplyTo(null); setEditing(m); },
    onDeleted: (ids) => { setEditing((e) => (e && ids.includes(e.id) ? null : e)); setReplyTo((r) => (r && ids.includes(r.id) ? null : r)); },
    pin: (messageId, on) => act("pm.pin", { chatId: chat?.id, messageId, on }, on ? "Pinned" : "Unpinned"),
  });

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{
        headerTitle: () => person ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, maxWidth: 260 }}>
            <Avatar photo={person.photo} name={person.name} size={36} />
            <View style={{ flexShrink: 1 }}>
              <T weight="600" numberOfLines={1}>{person.name}</T>
              {typing
                ? <T size={12} weight="600" color={c.accent} numberOfLines={1}>{typing}</T>
                : <T size={12} muted numberOfLines={1}>{e2e.enabled ? "🔒 Encrypted · " : ""}{person.role === "team" ? "Our team" : person.role === "reseller" ? "Reseller" : "Customer"}{person.hint ? ` · ${person.hint}` : ""}</T>}
            </View>
          </View>
        ) : chats === null ? <HeaderSkeleton /> : null,
        headerRight: () => person ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
            {!chat?.tasksOnly && <CallHeaderButtons photo={person.photo} name={person.name} target={{ type: "personal", userId: person.id }} blockedText={blocked ? `Unblock ${person.name} to call` : undefined} />}
            <Pressable onPress={() => setMenu(true)} hitSlop={10} accessibilityLabel="Chat options"><Ionicons name="ellipsis-vertical" size={22} color={c.text} /></Pressable>
          </View>
        ) : null,
      }} />
      <ScreenKeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
        {chat && !chat.tasksOnly && !blocked && <DisappearingButton row value={chat.disappearSeconds}
          onChange={(v) => act("pm.disappearing", { chatId: chat.id, seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off").then(reload).catch(() => {})} />}
        {(!chat && chatId && chats === null && !out.length) || (e2e.loadingDevice && chat?.messages.some(m=>m.e2e))
          ? <ThreadSkeleton /> /* loading, not "no messages" */
          : <MessageList shopMenu={shopMenu} renderShop={message => <ShopMessage message={message} menu={shopMenu} />} messages={edits.apply(shown)} side={(m) => (m.direction === "out" ? "right" : "left")} showAuthor={false} openAction="pm.open"
          onVote={blocked || !chat ? undefined : async (replyTo, text) => {
            const sealed = await e2e.sealFor(text, []);
            await act("pm.send", { chatId: chat.id, ...sealed, attachments: [], replyTo });
            await reload();
          }} tools={chat && !chat.tasksOnly ? tools : undefined}
              onCallPress={person && !blocked ? (m) => startCall({ type: "personal", userId: person.id }, m.call?.media ?? "audio", person.name, person.photo) : undefined} />}
        {person && !blocked && <ScheduledBar items={scheduled.items} textOf={sched.textOf} onSave={sched.onSave} />}
        {person && (
          <Composer shopMenu={!editing && !replyTo ? shopMenu : undefined} draftId={outKey}
            allowViewOnce
            replyTo={replyTo}
            onCancelReply={() => setReplyTo(null)}
            editing={editing}
            onCancelEdit={() => setEditing(null)}
            typing={typingChat}
            disabled={chat?.tasksOnly ? "Only to-do assignments are available in this chat." : blocked ? `You blocked ${person.name}. Tap to unblock.` : undefined}
            onDisabledPress={blocked ? unblock : undefined}
            encrypt={e2e.enabled}
            modes={[{ id: "pm", kind: "customer", label: "Message", hint: e2e.enabled ? `🔒 End-to-end encrypted — only ${person.name.split(" ")[0]} and you can read it` : `Only ${person.name.split(" ")[0]} and you see this chat` }]}
            onSend={async (_m, text, attachments, opts) => {
              if (editing) {
                // shows at once; an encrypted message gets a new envelope with the same files
                const m = editing;
                setEditing(null);
                edits.run(m.id, text, async () => {
                  const sealed = m.encrypted ? await e2e.sealFor(text, m.attachments) : { text };
                  await act("msg.edit", { messageId: m.id, ...sealed });
                  await reload();
                });
                return;
              }
              // instant send: the bubble shows now (plaintext, even when it goes encrypted) and the box clears; sealing and the
              // send run in the background — a seal that fails ("Couldn't encrypt…") fails the bubble, with Retry
              const target = chat ? { chatId: chat.id } : { userId: person.id }; // no chat yet: the server makes it (or finds it, on a second quick send)
              const viewOnce = opts?.viewOnce;
              const reply = replyTo?.id;
              setReplyTo(null);
              sendNow(`pm:${person.id}`, { text, attachments, viewOnce, replyTo: reply }, messages.map((m) => m.id), async () => {
                const sealed = await e2e.sealFor(text, attachments);
                const id = (await act("pm.send", { ...target, ...sealed, attachments: attachments.map((a) => a.id), viewOnce, replyTo: reply }, undefined, { quiet: true, silent: true })) as string;
                setChatId(id);
                void reload(); // the server has it: ✓ now; the reload brings its copy in the background
              });
            }}
            onSchedule={async (_m, text, attachments, sendAt, opts) => {
              const sealed = await e2e.sealFor(text, attachments);
              await act("scheduled.create", { kind: "pm", targetId: person.id, ...sealed, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat));
            }}
          />
        )}
        {!editing && !replyTo && <ShopMenu menu={shopMenu} />}
      </ScreenKeyboardAvoidingView>
      <ForwardSheet msgs={forwarding} meId={me?.id} onClose={() => setForwarding(null)} />
      <Sheet open={menu} onClose={() => setMenu(false)} title={person?.name ?? ""}>
        {chat && <View style={{ padding: 4, borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.bg }}>
          <Pressable accessibilityRole="switch" accessibilityLabel="Auto-accept to-dos"
            accessibilityState={{ checked: !!chat.autoAcceptTasks, disabled: !chat.autoAcceptTasks }}
            disabled={!chat.autoAcceptTasks} onPress={async () => {
              setMenu(false);
              if (await confirm({ ...taskRevokePrompt, icon: "checkbox-outline" })) {
                void act("task.revoke", { chatId: chat.id }, "Automatic acceptance turned off").catch(() => {});
              }
            }} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 10 }}>
            <View style={{ width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: c.accentSoft }}>
              <Ionicons name="checkbox-outline" size={19} color={c.accentStrong} />
            </View>
            <T size={15} weight="600" style={{ flex: 1 }}>Auto-accept to-dos</T>
            <View style={{ backgroundColor: chat.autoAcceptTasks ? c.accentSoft : c.card2, borderRadius: 15, paddingHorizontal: 10, paddingVertical: 5 }}>
              <T size={12} weight="700" color={chat.autoAcceptTasks ? c.accentStrong : c.muted}>{chat.autoAcceptTasks ? "ON" : "OFF"}</T>
            </View>
          </Pressable>
          <ChatOptionButtons onClose={() => setMenu(false)} chat={{ kind: "pm", id: chat.id }} />
        </View>}
        {blocked
          ? <ChatMenuAction icon="checkmark-circle-outline" title={`Unblock ${person?.name ?? ""}`} onPress={unblock} />
          : <ChatMenuAction danger icon="ban-outline" title={`Block ${person?.name ?? ""}`} onPress={block} />}
      </Sheet>
    </SafeAreaView>
  );
}
