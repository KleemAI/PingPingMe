import { useEffect } from "react";
import { View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCustomer } from "@/lib/store";
import { useTeamChatSeen } from "@/lib/seen";
import { Avatar, T } from "@/components/ui";
import { Composer, DisappearingButton, MessageList, disappearLabel } from "@/components/Thread";
import { ScheduledBar, plainSave, repeatPayload, scheduledToast, useScheduled } from "@/components/Scheduled";
import { sendNow, useOutbox, withOutbox } from "@/lib/outbox";

/** The customer's chat with our team: text, photos, videos, documents and voice notes. It lands in the team's Customer inbox. */
export default function SupportChat() {
  const { cs, act } = useCustomer();
  const headerHeight = useHeaderHeight();
  const { markSeen } = useTeamChatSeen();
  const count = cs.messages.length;
  useEffect(() => { markSeen(); }, [count, markSeen]); // open = read
  const b = cs.business;
  const scheduled = useScheduled("chat", "");
  // instant send: the bubble shows at once with a clock, the real send runs in the background. Read-marking above keeps
  // counting the server's messages only
  const outbox = useOutbox("chat");
  const shown = withOutbox("chat", outbox, cs.messages, { direction: "in", authorId: cs.me.id, authorName: cs.profile?.name ?? cs.me.name, audience: "customer" });
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{
        headerTitle: () => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, maxWidth: 260 }}>
            <Avatar name={b.name} size={36} />
            <View style={{ flexShrink: 1 }}>
              <T weight="600" numberOfLines={1}>{b.name}</T>
              {!!b.hours && <T size={12} muted numberOfLines={1}>{b.hours}</T>}
            </View>
          </View>
        ),
      }} />
      <ScreenKeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
        <DisappearingButton row value={cs.disappearSeconds}
          onChange={(v) => act("chat.disappearing", { seconds: v }, v ? `Disappearing messages: ${disappearLabel(v)}` : "Disappearing messages off")} />
        {/* "in" = from the customer to us → their own messages on the right */}
        <MessageList messages={shown} side={(m) => (m.direction === "in" ? "right" : "left")} />
        <ScheduledBar items={scheduled.items} textOf={(s) => s.text} onSave={plainSave(act)} />
        <Composer
          modes={[{ id: "customer", kind: "customer", label: "Message", hint: "Text, photos, videos, documents or a voice note" }]}
          allowViewOnce
          onSend={async (_m, text, attachments, opts) => {
            // not awaited: the box clears now, the bubble shows how it went
            const viewOnce = opts?.viewOnce;
            sendNow("chat", { text, attachments, viewOnce, audience: "customer" }, cs.messages.map((m) => m.id),
              () => act("chat.send", { text, attachments: attachments.map((a) => a.id), viewOnce }, undefined, { quiet: true, silent: true }));
          }}
          onSchedule={(_m, text, attachments, sendAt, opts) => act("scheduled.create", { kind: "chat", text, attachments: attachments.map((a) => a.id), viewOnce: opts?.viewOnce, sendAt, ...repeatPayload(opts) }, scheduledToast(sendAt, opts?.repeat))}
        />
      </ScreenKeyboardAvoidingView>
    </View>
  );
}
