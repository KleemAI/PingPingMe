import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCustomer } from "@/lib/store";
import { useTeamChatSeen } from "@/lib/seen";
import { ChatOptionButtons, useClearUnreadMark } from "@/components/ChatFolders";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import type { Message } from "@/lib/types";
import { Avatar, T, Sheet } from "@/components/ui";
import { Composer, DisappearingButton, MessageList, disappearLabel } from "@/components/Thread";
import { ScheduledBar, plainSave, repeatPayload, scheduledToast, useScheduled } from "@/components/Scheduled";
import { sendNow, useOutbox, withOutbox } from "@/lib/outbox";

/** The customer's chat with our team: text, photos, videos, documents and voice notes. It lands in the team's Customer inbox. */
export default function SupportChat() {
  const { cs, act, toast } = useCustomer();
  const { c } = useTheme();
  const [menu,setMenu] = useState(false);
  const [quote,setQuote] = useState<Message | null>(null);
  const reply = cs.messages.find(m=>m.id===quote?.id && !m.deleted && !m.disappeared);
  const support = {kind:"conv",id:"support"} as const;
  useClearUnreadMark(support);
  const headerHeight = useHeaderHeight();
  const { markSeen } = useTeamChatSeen();
  const count = cs.messages.length;
  useEffect(() => { markSeen(); }, [count, markSeen]); // open = read
  const b = cs.business;
  const name = b.name==="Your Company" ? "pingpingme support" : b.name;
  const scheduled = useScheduled("chat", "");
  // instant send: the bubble shows at once with a clock, the real send runs in the background. Read-marking above keeps
  // counting the server's messages only
  const outbox = useOutbox("chat");
  const shown = withOutbox("chat", outbox, cs.messages, { direction: "in", authorId: cs.me.id, authorName: cs.profile?.name ?? cs.me.name, audience: "customer" });
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{
        headerRight:()=> <Pressable accessibilityRole="button" accessibilityLabel="Chat options" onPress={()=>setMenu(true)} hitSlop={10}><Ionicons name="ellipsis-vertical" size={24} color={c.text}/></Pressable>,
        headerTitle: () => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, maxWidth: 260 }}>
            <Avatar name={name} size={36} />
            <View style={{ flexShrink: 1 }}>
              <T weight="600" numberOfLines={1}>{name}</T>
              <T size={12} muted numberOfLines={1}>Team support{b.hours ? " · "+b.hours : ""}</T>
            </View>
          </View>
        ),
      }} />
      <Sheet open={menu} title="Chat options" onClose={()=>setMenu(false)}>
        <ChatOptionButtons chat={support} onClose={()=>setMenu(false)}/>
      </Sheet>
      <ScreenKeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
        <DisappearingButton row value={cs.disappearSeconds}
          onChange={(v) => act("chat.disappearing", { seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off")} />
        {/* "in" = from the customer to us → their own messages on the right */}
        <MessageList messages={shown} onSwipeReply={m=>{if(m.conversationId===cs.conversationId) setQuote(m); else toast("You can only quote messages from this app chat.")}} side={(m) => (m.direction === "in" ? "right" : "left")} />
        <ScheduledBar items={scheduled.items} textOf={(s) => s.text} onSave={plainSave(act)} />
        <Composer draftId={"support"}
          modes={[{ id: "customer", kind: "customer", label: "Message", hint: "Text, photos, videos, documents or a voice note" }]}
          replyTo={reply} meId={cs.me.id} onCancelReply={()=>setQuote(null)}
          allowViewOnce
          onSend={async (_m, text, attachments, opts) => {
            // not awaited: the box clears now, the bubble shows how it went
            const viewOnce = opts?.viewOnce;
            setQuote(null);
            sendNow("chat", { text, attachments, viewOnce, replyTo:reply?.id, audience: "customer" }, cs.messages.map((m) => m.id),
              () => act("chat.send", { text, replyTo:reply?.id, attachments: attachments.map((a) => a.id), viewOnce }, undefined, { quiet: true, silent: true }));
          }}
          onSchedule={(_m, text, attachments, sendAt, opts) => act("scheduled.create", { kind: "chat", text, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat))}
        />
      </ScreenKeyboardAvoidingView>
    </View>
  );
}
