import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { callLogText, callMissed } from "@/lib/calls/format";
import type { CallLog, CallMedia, CallTarget } from "@/lib/types";
import { T } from "@/components/ui";
import { notice } from "@/components/Confirm";
import { useCalls } from "./CallProvider";

/** Calls are a phone-app feature: no call UI in the web preview. */
export const showCallUI = Platform.OS !== "web";

/**
 * Voice + video icons for a chat header. `blockedText` = why calling isn't possible right now (e.g. you blocked them).
 * On app builds without call support the call manager says to install the latest version instead.
 */
export function CallHeaderButtons({ target, name, photo, blockedText, mediaOnly }: { name: string; photo?: string; mediaOnly?: CallMedia; target: CallTarget; blockedText?: string }) {
  const { c } = useTheme();
  const { startCall } = useCalls();
  if (!showCallUI) return null;
  const go = (media: CallMedia) => (blockedText ? notice(blockedText, undefined, "call-outline") : startCall(target, media, name, photo));
  return (
    <>
      {mediaOnly !== "audio" && <Pressable onPress={() => go("video")} hitSlop={mediaOnly?0:8} style={mediaOnly?{width:44,height:44,alignItems:"center",justifyContent:"center",backgroundColor:c.accentSoft,borderRadius:22}:undefined} accessibilityLabel="Video call"><Ionicons name="videocam-outline" size={24} color={mediaOnly?c.accentStrong:c.text} /></Pressable>}
      {mediaOnly !== "video" && <Pressable onPress={() => go("audio")} hitSlop={mediaOnly?0:8} style={mediaOnly?{width:44,height:44,alignItems:"center",justifyContent:"center",backgroundColor:c.accentSoft,borderRadius:22}:undefined} accessibilityLabel="Voice call"><Ionicons name="call-outline" size={21} color={mediaOnly?c.accentStrong:c.text} /></Pressable>}
    </>
  );
}

/** "Join call (n)" above a group chat while a call is going on in it. */
export function GroupCallBanner({ groupId }: { groupId: string }) {
  const { groupCalls, current, joinGroup } = useCalls();
  if (!showCallUI) return null;
  const call = groupCalls.find((g) => g.groupId === groupId && g.state !== "ended");
  if (!call) return null;
  const inIt = current?.call.id === call.id;
  const n = call.participants.filter((p) => p.state === "accepted").length;
  return (
    <Pressable onPress={() => joinGroup(call.id)} accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: pressed ? "#15803d" : "#16a34a" })}>
      <Ionicons name={call.media === "video" ? "videocam" : "call"} size={18} color="#fff" />
      <T size={14} weight="600" color="#fff" style={{ flex: 1 }}>{call.media === "video" ? "Video call" : "Voice call"} in progress</T>
      <View style={{ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: "rgba(255,255,255,0.22)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.5)" }}>
        <T size={13} weight="700" color="#fff">{inIt ? "Return to call" : `Join call${n ? ` (${n})` : ""}`}</T>
      </View>
    </Pressable>
  );
}

/** The compact row a finished call leaves in a chat. Tap = call back (personal) or join (a group call still going on). */
export function CallLogRow({ log, mine, group, time, onPress, onLongPress, selected }: { log: CallLog; mine: boolean; group: boolean; time: string; onPress?: () => void; onLongPress?: () => void; selected?: boolean }) {
  const { c } = useTheme();
  const red = callMissed(log.outcome);
  const color = red ? c.danger : c.text;
  const icon = log.media === "video" ? (red ? "videocam-off" : "videocam") : mine && !group ? "call-outline" : "call";
  const text = callLogText(log, mine, group);
  return (
    <View style={{ alignItems: group ? "center" : mine ? "flex-end" : "flex-start", marginVertical: 4 }}>
      <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={350} disabled={!onLongPress && (!onPress || !showCallUI)}
        accessibilityRole="button" accessibilityLabel={text} accessibilityState={{ selected }}
        accessibilityHint={selected !== undefined ? "Toggle selection" : onLongPress ? "Long press to select for deletion" : undefined}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, maxWidth: "85%", borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12,
          backgroundColor: group ? c.bubbleIn : mine ? c.bubbleOut : c.bubbleIn, opacity: pressed ? 0.75 : 1 })}>
        <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: red ? c.danger + "1f" : c.accentSoft }}>
          <Ionicons name={selected ? "checkmark-circle" : icon} size={selected ? 25 : 18} color={selected ? c.accentStrong : red ? c.danger : c.accent} />
        </View>
        <View style={{ flexShrink: 1 }}>
          <T size={14} weight="600" color={color} numberOfLines={1}>{text}</T>
          <T size={11.5} muted>{time}</T>
        </View>
      </Pressable>
    </View>
  );
}
