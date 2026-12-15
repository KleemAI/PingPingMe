import { useState, useLayoutEffect, useCallback, useEffect, useRef, type ComponentType } from "react";
import { BackHandler, View } from "react-native";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { callsAvailable } from "@/lib/calls/globals";
import { callDuration, callEndText } from "@/lib/calls/format";
import { usePersonalChats } from "@/lib/people";
import type { CallView } from "@/lib/types";
import { Button, T } from "@/components/ui";
import { useCalls, type CurrentCall } from "@/components/calls/CallProvider";

type RoomProps = {
  current: CurrentCall; meId?: string; canEndForAll: boolean;
  onHangUp: () => void; onEndForAll: () => void; onRejoin: () => Promise<boolean>; onRoomClosed: () => Promise<boolean>;
};

/**
 * The call screen (full-screen modal). LiveKit is loaded only on app builds that have its native code.
 * Leaving this screen leaves the call; when the call ends elsewhere it says how and closes itself.
 */
export default function CallScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const calls = useCalls();
  const { groups } = usePersonalChats();
  const latest = useRef(calls);
  useLayoutEffect(() => { latest.current = calls; });
  const mine = calls.current?.call.id === id ? calls.current : null;
  const [lastCall, setLastCall] = useState<CallView | null>(null);
  if (mine && mine.call !== lastCall) setLastCall(mine.call);

  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  useLayoutEffect(() => { focusedRef.current = focused; });
  const closed = useRef(false);
  const close = useCallback(() => {
    // another call's screen was opened on top of this ended one: back() would close that one (and hang its call up).
    // This screen closes itself once it is on top again (the timer below restarts on focus).
    if (closed.current || !focusedRef.current) return;
    closed.current = true;
    if (router.canGoBack()) router.back(); else router.replace("/");
  }, []);

  // leaving the screen (Android back button included) leaves the call
  useEffect(() => () => {
    const s = latest.current;
    if (s.current?.call.id === id) s.leave();
  }, [id]);
  useEffect(() => {
    if (!mine) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { latest.current.leave().finally(close); return true; });
    return () => sub.remove();
  }, [!!mine, close]); // eslint-disable-line react-hooks/exhaustive-deps

  // ended by the other side, a timeout or another device → show how it ended for a moment, then close
  useEffect(() => {
    if (mine || !focused) return;
    const t = setTimeout(close, 1800);
    return () => clearTimeout(t);
  }, [!!mine, focused, close]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mine || !callsAvailable) {
    const ended = calls.ended?.id === id ? calls.ended : lastCall?.id === id ? lastCall : null;
    const text = !callsAvailable ? "Calls need the latest app version" : callEndText(ended?.endReason, ended?.createdBy.id === calls.meId);
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24, backgroundColor: "#0E1621" }}>
        <Ionicons name="call" size={40} color="#e5484d" style={{ transform: [{ rotate: "135deg" }] }} />
        <T weight="600" size={19} color="#fff">{text}</T>
        {ended?.endReason === "completed" && !!ended.durationMs && <T size={14} color="rgba(255,255,255,0.75)">{callDuration(ended.durationMs)}</T>}
        <Button variant="outline" small title="Close" onPress={close} />
      </View>
    );
  }

  const group = mine.call.kind === "group";
  const admin = group && !!groups.find((g) => g.id === mine.call.groupId)?.admin;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { CallRoom } = require("@/components/calls/CallRoom") as { CallRoom: ComponentType<RoomProps> };
  return (
    <CallRoom current={mine} meId={calls.meId} canEndForAll={group && (admin || mine.call.createdBy.id === calls.meId)}
      onHangUp={() => {
        // the call already ended (a failed rejoin found out): the ended view shows how and closes by itself
        if (latest.current.current?.call.id !== id) return;
        calls.leave().finally(close);
      }}
      onEndForAll={() => { calls.end().finally(close); }}
      onRejoin={calls.rejoin} onRoomClosed={calls.settle} />
  );
}
