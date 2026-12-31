import { useEffect, useMemo, useState } from "react";
import { postingPrompt } from "@/shared/posting";
import { confirm } from "@/components/Confirm";
import { ChatOptionButtons, ChatMenuAction, useClearUnreadMark } from "@/components/ChatFolders";
import { Pressable, View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { LARGE_GROUP_TEXT, membersLabel, usePersonalChats } from "@/lib/people";
import type { Message } from "@/lib/types";
import { Avatar, Empty, Sheet, T } from "@/components/ui";
import { HeaderSkeleton, ThreadSkeleton } from "@/components/Skeleton";
import { Composer, DisappearingButton, MessageList, disappearLabel, usePendingEdits } from "@/components/Thread";
import { filesOf, msgText, openMessage, useE2E } from "@/lib/e2e";
import { ForwardSheet, useMessageTools } from "@/components/MessageTools";
import { CallHeaderButtons, GroupCallBanner } from "@/components/calls/CallButtons";
import { useCalls } from "@/components/calls/CallProvider";
import { ScheduledBar, repeatPayload, scheduledE2E, scheduledToast, useScheduled } from "@/components/Scheduled";
import { sendNow, useOutbox, withOutbox } from "@/lib/outbox";
import { typingText, useTyping } from "@/lib/typing";

/** A group chat. Tap the title for group info (members, add / remove, admins, rename, leave). */
export default function GroupChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { act, state } = useStore();
  const me = (state as { me?: { id: string; name: string } } | null)?.me;
  const headerHeight = useHeaderHeight();
  const { chats, groups, starred, reload } = usePersonalChats();
  const group = groups.find((g) => g.id === id) ?? null;
  const [menu, setMenu] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const edits = usePendingEdits();
  const [forwarding, setForwarding] = useState<Message[] | null>(null);
  const { groupCalls, joinGroup, refreshActive } = useCalls();
  const liveCall = groupCalls.find((x) => x.groupId === id && x.state !== "ended");
  // a call may have started here (bigger groups don't ring everyone): look again when the chat opens or moves
  useEffect(() => { refreshActive(); }, [id, group?.lastMessageAt, refreshActive]);
  const tools = useMessageTools({
    starred, pinned: group?.pinned, canPin: group?.canSend !== false, reload, onReply: (m) => { setEditing(null); setReplyTo(m); }, onForward: setForwarding,
    mine: (m) => m.authorId === me?.id, onEdit: (m) => { setReplyTo(null); setEditing(m); },
    onDeleted: (ids) => { setEditing((e) => (e && ids.includes(e.id) ? null : e)); setReplyTo((r) => (r && ids.includes(r.id) ? null : r)); },
    pin: (messageId, on) => act("group.pin", { groupId: id, messageId, on }, on ? "Pinned" : "Unpinned"),
  });

  useClearUnreadMark(group ? { kind: "group", id: group.id } : null); // opening it takes off "marked unread"
  useEffect(() => {
    if (group?.unread) act("group.read", { groupId: group.id }).then(reload).catch(() => {});
  }, [group?.id, group?.unread]); // eslint-disable-line react-hooks/exhaustive-deps

  // a large group (over 1,000) is not end-to-end encrypted: no device keys, messages go as plain text
  const large = !!group?.large;
  const e2e = useE2E(me?.id, large ? [] : group?.members.map((m) => m.id) ?? []);
  const scheduled = useScheduled("group", group ? group.id : null);
  const sched = scheduledE2E(e2e, act);
  const messages: Message[] = useMemo(() => (group?.messages ?? []).map((m) => ({
    id: m.id, audience: "customer", direction: m.authorId === me?.id ? "out" : "in", authorId: m.authorId, authorName: m.authorName,
    text: msgText(m, e2e.me), attachments: m.e2e ? filesOf(openMessage(m.id, m.e2e, e2e.me), m.attachments) : m.attachments, createdAt: m.createdAt, expiresAt: m.expiresAt, viewOnce: m.viewOnce, viewedAt: m.viewedAt,
    opened: m.opened, system: m.system, replyTo: m.replyTo, forwarded: m.forwarded, editedAt: m.editedAt, deleted: m.deleted, encrypted: !!m.e2e, call: m.call,
  } as Message)), [group, me?.id, e2e.me]);
  // the server's messages plus mine still sending
  const outKey = `group:${id}`;
  const out = useOutbox(outKey);
  const shown = useMemo(() => withOutbox(outKey, out, messages, { direction: "out", authorId: me?.id, authorName: me?.name ?? "You", audience: "customer" }),
    [outKey, out, messages, me?.id, me?.name]);
  // "Arjun is typing…" under the name (not in large groups: the server doesn't relay it there)
  const typingChat = useMemo(() => (group && !large ? { kind: "group" as const, id: group.id } : null), [group?.id, large]); // eslint-disable-line react-hooks/exhaustive-deps
  const typing = typingText(useTyping(typingChat), true);

  if (e2e.loadingDevice && group?.messages.some(m=>m.e2e)) return <ThreadSkeleton />;
  if (!group) return (
    <View style={{ flex: 1 }}>
      {/* setOptions sticks after unmount, so the not-found case must clear the skeleton title itself
          (undefined falls back to the layout's "Group" title) */}
      <Stack.Screen options={{ headerTitle: chats ? undefined : () => <HeaderSkeleton /> }} />
      {chats
        ? <Empty icon="people-outline" title="Group not found" text="You may have left it or been removed." />
        // still loading: a thread-shaped placeholder instead of a blank screen
        : <ThreadSkeleton />}
    </View>
  );
  // the announcements of a community open the community; other groups open group info
  const info = () => group.announcement && group.communityId
    ? router.push({ pathname: "/people/community/[id]", params: { id: group.communityId } })
    : router.push({ pathname: "/people/group/info", params: { id: group.id } });
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{
        headerTitle: () => (
          <Pressable onPress={info} style={{ flexDirection: "row", alignItems: "center", gap: 10, maxWidth: 240 }}>
            <Avatar photo={group.photo} name={group.name} size={36} icon={group.announcement ? "megaphone" : "people"} />
            <View style={{ flexShrink: 1 }}>
              <T weight="600" numberOfLines={1}>{group.name}</T>
              {typing ? <T size={12} weight="600" color={c.accent} numberOfLines={1}>{typing}</T> : <T size={12} muted numberOfLines={1}>{e2e.enabled ? "🔒 " : ""}{group.communityName ? `${group.communityName} · ` : ""}{large ? `${membersLabel(group)} · ${LARGE_GROUP_TEXT}` : group.announcement ? membersLabel(group) : group.members.map((m) => (m.id === me?.id ? "You" : m.name.split(" ")[0])).join(", ")}</T>}
            </View>
          </Pressable>
        ),
        headerRight: () => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
            {!group.announcement && group.canSend !== false && <CallHeaderButtons photo={group.photo} name={group.name} target={{ type: "group", groupId: group.id }} />}
            <Pressable onPress={() => setMenu(true)} hitSlop={10} accessibilityLabel="Chat options"><Ionicons name="ellipsis-vertical" size={25} color={c.text} /></Pressable>
          </View>
        ),
      }} />
      <ScreenKeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
        {!group.announcement && <GroupCallBanner groupId={group.id} />}
        {(group.announcement || group.adminsOnly) && group.canSend && <T size={13} muted style={{textAlign:"center",padding:8}}>Only {group.announcement ? "community admins" : "admins"} can send messages</T>}
        {group.canSend !== false && <DisappearingButton row value={group.disappearSeconds}
          onChange={(v) => act("group.disappearing", { groupId: group.id, seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off").then(reload).catch(() => {})} />}
        {large && (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 5, paddingHorizontal: 12 }}>
            <Ionicons name="lock-open-outline" size={13} color={c.muted} />
            <T size={12} muted numberOfLines={1}>{LARGE_GROUP_TEXT}</T>
          </View>
        )}
        <MessageList messages={edits.apply(shown)} side={(m) => (m.direction === "out" ? "right" : "left")} openAction="group.open"
          announcement={group.announcement}
          onVote={group.canSend === false ? undefined : async (replyTo, text) => {
            const sealed = await e2e.sealFor(text, []);
            await act("group.send", { groupId: group.id, plain: "text" in sealed || undefined, ...sealed, attachments: [], replyTo });
            await reload();
          }} tools={tools}
          onCallPress={!group.announcement && liveCall ? () => joinGroup(liveCall.id) : undefined} />
        {group.canSend !== false && <ScheduledBar items={scheduled.items} textOf={sched.textOf} onSave={sched.onSave} />}
        <Composer draftId={outKey}
          allowViewOnce
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          typing={typingChat}
          disabled={group.canSend === false ? "Only admins can send messages" : undefined}
          encrypt={e2e.enabled}
          modes={[{ id: "group", kind: "customer", label: "Message", hint: large ? LARGE_GROUP_TEXT : e2e.enabled ? `🔒 End-to-end encrypted — only members of ${group.name} can read it` : `Everyone in ${group.name} sees this` }]}
          onSend={async (_m, text, attachments, opts) => {
            if (editing) {
              const m = editing;
              setEditing(null);
              edits.run(m.id, text, async () => {
                const sealed = m.encrypted ? await e2e.sealFor(text, m.attachments) : { text };
                await act("msg.edit", { messageId: m.id, ...sealed });
                await reload();
              });
              return;
            }
            // instant send: the bubble shows now and the box clears; sealing and the send run in the background
            const groupId = group.id;
            const viewOnce = opts?.viewOnce;
            const reply = replyTo?.id;
            setReplyTo(null);
            sendNow(`group:${groupId}`, { text, attachments, viewOnce, replyTo: reply }, messages.map((m) => m.id), async () => {
              const sealed = await e2e.sealFor(text, attachments);
              // plain: this app knows the message isn't encrypted (the server turns away plain text from old apps in bigger groups)
              await act("group.send", { groupId, ...sealed, plain: "text" in sealed || undefined, attachments: attachments.map((a) => a.id), viewOnce, replyTo: reply }, undefined, { quiet: true, silent: true });
              void reload(); // the server has it: ✓ now; the reload brings its copy in the background
            });
          }}
          onSchedule={async (_m, text, attachments, sendAt, opts) => {
            const sealed = await e2e.sealFor(text, attachments);
            await act("scheduled.create", { kind: "group", targetId: group.id, ...sealed, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat));
          }}
        />
      </ScreenKeyboardAvoidingView>
      <Sheet open={menu} onClose={() => setMenu(false)} title={group.name}>
        <ChatMenuAction icon="information-circle-outline" title="Group info" onPress={() => {setMenu(false); info();}} />
        {group.admin && !group.announcement && <Pressable accessibilityRole="switch" accessibilityState={{checked:!!group.adminsOnly}} onPress={async () => {setMenu(false); if (!await confirm(postingPrompt(group))) return; void act("group.posting", {groupId:group.id, adminsOnly:!group.adminsOnly}, "Posting permissions updated").then(reload).catch(() => {});}} style={{flexDirection:"row",alignItems:"center",gap:12,minHeight:52}}>
          <T style={{flex:1}}>Only admins can send messages</T>
          <Ionicons name={group.adminsOnly ? "toggle" : "toggle-outline"} size={32} color={group.adminsOnly ? c.accent : c.muted} />
        </Pressable>}
        <ChatOptionButtons onClose={() => setMenu(false)} chat={{kind:"group", id:group.id}} />
      </Sheet>
      <ForwardSheet msgs={forwarding} meId={me?.id} onClose={() => setForwarding(null)} />
    </View>
  );
}
