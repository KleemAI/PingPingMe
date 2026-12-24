import { createOrderAlerts, orderNotice, type CancellationNotice, type OrderAlert } from "@/shared/orderAlerts";
import { AppState, Platform } from "react-native";
import { isRunningInExpoGo } from "expo";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { AndroidImportance, AndroidNotificationVisibility } from "expo-notifications";
import * as Notifications from "expo-notifications";

export const orderAlerts = createOrderAlerts();
export const localOrderId = (id: string) => `p2p-order-${id}`;
export const inExpoGo = isRunningInExpoGo() || Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** Installed apps receive the server push. Expo Go needs a local tray entry from the live event. */
export async function showCancellationNotice(notice: CancellationNotice, current: () => boolean) {
  if (Platform.OS === "web" || !inExpoGo) return;
  try {
    if (!(await Notifications.getPermissionsAsync()).granted || !current()) return;
    await Notifications.scheduleNotificationAsync({
      identifier: `p2p-cancelled-${notice.data.id}`,
      content: { title: notice.title, body: notice.body, data: notice.data, sound: "default" },
      // Use the default channel. Some Expo Go versions cannot create a custom Android channel.
      trigger: null,
    });
  } catch { if (__DEV__) console.warn("Could not post the order cancellation notification"); }
}

/** Expo Go can post a local notification from a live order even without remote push. */
export async function showOrderNotice(order: OrderAlert) {
  if (Platform.OS === "web") return;
  if (AppState.currentState !== "active" && !inExpoGo) return;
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
