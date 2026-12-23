import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Platform, Pressable, Vibration, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, usePathname } from "expo-router";
import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import { Text } from "@/components/Typography";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { playLoop } from "@/lib/playLoop";
import { orderAlerts, dismissOrderNotices, showOrderNotice } from "@/lib/orderAlerts";
import { openOrderId, orderNotice, startOrderAlertTimeout, type OrderAlert } from "@/shared/orderAlerts";
import { inCallRoom, subscribeCallRoom } from "@/lib/calls/events";

export function NewOrderAlert() {
  const { token } = useStore();
  return token ? <OrderQueue key={token} /> : null;
}

function OrderQueue() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [queue, setQueue] = useState<OrderAlert[]>([]);
  const player = useAudioPlayer(require("../../assets/sounds/new_order.wav"));
  const openId = openOrderId(usePathname());
  const onCall = useSyncExternalStore(subscribeCallRoom, inCallRoom, inCallRoom);

  useEffect(() => orderAlerts.subscribe(
    order => {
      void showOrderNotice(order);
      if (Platform.OS === "web" || AppState.currentState === "active") {
        setQueue(q => [order, ...q]);
      }
    },
    id => {
      setQueue(q => q.some(x => x.id === id) ? q.filter(x => x.id !== id) : q);
      void dismissOrderNotices(id);
    },
  ), []);
  useEffect(() => {
    orderAlerts.view(openId);
    return () => orderAlerts.view(undefined);
  }, [openId]);

  const order = queue[0];
  const showing = !!order && order.id !== openId;

  // Leave missed notifications in the tray after the banner and sound expire.
  useEffect(() => {
    if (!showing) return;
    const stop = () => setQueue([]);
    const cancel = startOrderAlertTimeout(stop);
    // Stop native playback before the OS suspends JavaScript timers.
    const sub = Platform.OS !== "web" && AppState.addEventListener("change", state => {
      if (state === "background") stop();
    });
    return () => { cancel(); if (sub) sub.remove(); };
  }, [showing]);

  useEffect(() => {
    if (!showing || onCall) return;
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    try { playLoop(player); } catch {}
    if (Platform.OS !== "web") Vibration.vibrate([0, 350, 150, 350]);
    return () => {
      try { player.pause(); } catch {}
      if (Platform.OS !== "web") Vibration.cancel();
    };
  }, [showing, onCall, player]);

  if (!showing) return null;
  const { title, body } = orderNotice(order);
  const view = () => {
    orderAlerts.dismiss(order.id);
    router.push({ pathname: "/p2p/order/[id]", params: { id: order.id } });
  };

  return (
    <View style={{ position: "absolute", top: insets.top + 8, left: 10, right: 10, zIndex: 90, elevation: 12,
      backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 22, flexDirection: "row",
      alignItems: "center", boxShadow: "0 6px 24px rgba(0,0,0,0.18)" }}>
      <Pressable onPress={view} accessibilityRole="button" accessibilityLiveRegion="polite"
        accessibilityLabel={`${title}. ${body}. View order`}
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}>
        <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: c.accentSoft }}>
          <Ionicons name="bag-handle-outline" size={24} color={c.accentStrong} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontWeight: "700", fontSize: 16, color: c.text }}>{title}</Text>
          <Text numberOfLines={2} style={{ color: c.muted, fontSize: 14 }}>{body}</Text>
          <Text style={{ color: c.accentStrong, fontWeight: "600", fontSize: 13 }}>
            View order{queue.length > 1 ? ` · +${queue.length - 1} more` : ""}
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={() => setQueue([])} accessibilityRole="button" accessibilityLabel="Later"
        style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="close" size={21} color={c.muted} />
      </Pressable>
    </View>
  );
}
