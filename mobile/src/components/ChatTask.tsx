import { useState } from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { taskChatDate, taskConsent, taskStatus } from "@/shared/taskChat";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import type { TaskChatCard } from "@/lib/types";
import { Button, T } from "./ui";

export function ChatTask({ card, mine, selecting }: { card: TaskChatCard; mine: boolean; selecting: boolean }) {
  const { act } = useStore();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const pending = card.status === "pending" && !mine;
  async function respond(accept: boolean) {
    if (busy || !pending) return;
    setBusy(true);
    try {
      await act("task.respond", { id: card.id, accept }, accept ? "Added to your to-do list" : "To-do declined");
    } catch { /* act displays the error */ }
    finally { setBusy(false); }
  }
  const color = card.status === "accepted" ? c.accentStrong : card.status === "declined" ? c.danger : c.muted;
  return (
    <View style={{ width: 270, maxWidth: "100%", gap: 8, paddingVertical: 5 }}>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <Ionicons name="checkbox-outline" size={17} color={c.accentStrong} />
        <T size={13} weight="700" style={{ flex: 1 }}>To-Do</T>
        <View style={{ backgroundColor: c.card, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 14 }}>
          <T size={12} weight="600" color={color}>{taskStatus(card)}</T>
        </View>
      </View>
      <T size={16} weight="600">{card.title}</T>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <Ionicons name="calendar-outline" size={15} color={c.text} />
        <T size={13} style={{ flexShrink: 1 }}>{taskChatDate(card)}</T>
      </View>
      {pending && <>
        <T size={12.5} muted style={{ paddingTop: 8, borderTopWidth: 1, borderColor: c.border }}>{taskConsent}</T>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}><Button small variant="outline" title="Decline" disabled={busy || selecting} onPress={() => void respond(false)} /></View>
          <View style={{ flex: 1 }}><Button small title="Accept" disabled={busy || selecting} onPress={() => void respond(true)} /></View>
        </View>
      </>}
    </View>
  );
}
