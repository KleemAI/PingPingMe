import { createOrderAlerts, orderNotice, type OrderAlert } from "@/shared/orderAlerts";
import { AppState, Platform } from "react-native";
import { isRunningInExpoGo } from "expo";
import { AndroidImportance, AndroidNotificationVisibility } from "expo-notifications";
import * as Notifications from "expo-notifications";

export const orderAlerts = createOrderAlerts();
export const localOrderId = (id: string) => `p2p-order-${id}`;

/** Expo Go can post a local notification from a live order even without remote push. */
export async function showOrderNotice(order: OrderAlert) {
  if (Platform.OS === "web") return;
  if (AppState.currentState !== "active" && !isRunningInExpoGo()) return;
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    const channelId = "order-inbox";
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(channelId, {
        name: "Order notifications", importance: AndroidImportance.DEFAULT,
        lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
      });
    }
    if (!orderAlerts.unread(order.id)) return;
    await Notifications.scheduleNotificationAsync({
      identifier: localOrderId(order.id),
      content: { ...orderNotice(order), sound: AppState.currentState !== "active" },
      trigger: Platform.OS === "android" ? { channelId } : null,
    });
  } catch { if (__DEV__) console.warn("Order notification unavailable"); }
}

/** Leave messages and payment updates in the tray. Only the initial alert is obsolete. */
export async function dismissOrderNotices(id: string) {
  if (Platform.OS === "web") return;
  try {
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      const d = n.request.content.data;
      if (d?.type === "p2p-order" && d.kind === "new" && d.id === id) {
        await Notifications.dismissNotificationAsync(n.request.identifier);
      }
    }
  } catch { /* Notifications may be unavailable in Expo Go. */ }
}
