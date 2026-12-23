import { AndroidImportance, AndroidNotificationVisibility, AndroidAudioUsage, AndroidAudioContentType } from "expo-notifications";
import { useLayoutEffect, useEffect, useRef } from "react";
import { Alert, AppState, Linking, Platform } from "react-native";
import { router } from "expo-router";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Notifications from "expo-notifications";
import { isRunningInExpoGo } from "expo";
import { useStore } from "./store";
import { emitCallEvent } from "./calls/events";
import { orderAlerts } from "./orderAlerts";
import { ensureReminderChannel, notificationsAllowed } from "./reminders";
import { setLastPushToken } from "./pushToken";
import { isolatedMarketTest, storage } from "./storage";
import { CallNotify } from "../../modules/call-notify";

/**
 * Push notifications for new messages (they ring even when the app is closed).
 * Needs an installed app build (APK) with Firebase set up — Expo Go on Android can't receive push since SDK 53,
 * so there this quietly does nothing. See mobile/PUSH-SETUP.md.
 */
const CHANNEL = "messages";
const ORDERS = "orders";
// incoming calls ring loud (Android keeps a channel's sound once made, so a change needs a new id: calls_v2…)
const CALLS = "calls_v1";
// calls_v2: a ~30 s ringtone at ring volume (calls_v1 played one 2 s chime); the server switches to it with CALLS_PUSH_CHANNEL
const CALLS_RING = "calls_v2";
// (expo's own check too: executionEnvironment isn't "storeClient" in Expo Go when expo-dev-client is in the project)
const inExpoGo = isRunningInExpoGo() || Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
/** notifications already opened (a tap is seen live and again as the "last response") */
const handled = new Set<string>();

type Data = { type?: string; id?: string; kind?: string; callId?: string; media?: string };

/**
 * Takes a call's "Incoming call" notification out of the tray once it no longer rings for me (answered, declined or
 * over). The server sends no "cancel" push, so a left-over one would later be tapped as if the call were still news.
 */
export async function dismissCallNotices(callId: string) {
  if (Platform.OS === "web") return;
  try { CallNotify?.cancel(callId); } catch { /* unavailable native module */ }
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    for (const n of shown) {
      const d = (n.request.content.data ?? {}) as Data;
      if (d.type === "call" && d.callId === callId) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
  } catch {
    // nothing to tidy (no notification permission, Expo Go…)
  }
}

/** Where a tapped notification leads, by the signed-in person's role. Returns false when it isn't one of ours. */
function open(d: Data, role?: string): boolean {
  // calls: the call manager looks the call up (still ringing → the incoming screen, otherwise "Missed call")
  if ((d.type === "call" || d.type === "call_missed") && d.callId) {
    emitCallEvent({ type: "push", callId: d.callId, media: d.media === "video" ? "video" : "audio", missed: d.type === "call_missed" });
  } else if (d.type === "meeting" && d.id && /^[a-f0-9]{32}$/.test(d.id)) {
    router.push({pathname:"/meeting",params:{reminder:d.id}});
  } else if (d.type === "support") router.push("/shop/support");
  else if (d.type === "p2p-verification" && (role === "customer" || role === "reseller")) router.navigate("/p2p/verification");
  else if (d.type === "p2p-order" && d.kind === "appeal") router.push("/p2p/appeals"); // the team decides it — not part of the order
  else if (d.type === "p2p-order" && d.id) {
    orderAlerts.dismiss(d.id);
    router.push({ pathname: "/p2p/order/[id]", params: { id: d.id } });
  }
  else if (d.type === "pm" && d.id) router.push({ pathname: "/people/[id]", params: { id: d.id } });
  else if (d.type === "group" && d.id) router.push({ pathname: "/people/group/[id]", params: { id: d.id } });
  else if (d.type === "conv" && d.id) router.push(`/chat/${d.id}`);
  else if (d.type === "request" && d.id) router.push(role === "reseller" ? `/portal/request/${d.id}` : `/request/${d.id}`);
  else return false;
  return true;
}

/**
 * A tap (live, or the one that started the app — that one came before any listener existed). Opened once, then
 * forgotten, so a later sign-in doesn't open it again. No age limit: on Android the notification's date is the
 * server's send time, not the tap time.
 */
function openTap(r: Notifications.NotificationResponse, role?: string) {
  const id = r.notification.request.identifier;
  if (handled.has(id)) return;
  // reminder / snooze taps belong to reminders.ts and snooze.ts (which read the last response too): leave those alone
  if (r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  if (!open((r.notification.request.content.data ?? {}) as Data, role)) return;
  handled.add(id);
  try { Notifications.clearLastNotificationResponse(); } catch { /* not on this platform */ }
}

/** Android channels, made before the server can send anything (it can't until the token is registered). */
async function setupChannels(sellerOnly = false) {
  if (Platform.OS !== "android") return;
  await ensureReminderChannel();
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Messages", description: "New chat messages", importance: AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250], lightColor: "#2f7fe0", lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  });
  if (sellerOnly) return;
  // new P2P orders on your ads ring loud, like a delivery app
  await Notifications.setNotificationChannelAsync(ORDERS, {
    name: "New orders", description: "Someone placed an order on your listing", importance: AndroidImportance.MAX,
    sound: "new_order.wav", vibrationPattern: [0, 600, 400, 600], lightColor: "#2f7fe0",
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC, bypassDnd: false,
  });
  // kept while the server still sends calls_v1
  await Notifications.setNotificationChannelAsync(CALLS, {
    name: "Incoming calls (short)", description: "Voice and video calls from your chats", importance: AndroidImportance.MAX,
    sound: "new_order.wav", vibrationPattern: [0, 1000, 800, 1000], lightColor: "#16a34a",
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC, bypassDnd: false,
  });
  await Notifications.setNotificationChannelAsync(CALLS_RING, {
    name: "Incoming calls", description: "Voice and video calls from your chats", importance: AndroidImportance.MAX,
    sound: "ringtone.wav", vibrationPattern: [0, 1000, 800, 1000, 800, 1000, 800, 1000], lightColor: "#16a34a",
    audioAttributes: { usage: AndroidAudioUsage.NOTIFICATION_RINGTONE, contentType: AndroidAudioContentType.SONIFICATION },
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC, bypassDnd: false,
  });
}

async function getToken(devicePushToken: Notifications.DevicePushToken): Promise<string> {
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
  return (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
}

/** Notifications blocked: nothing rings while the app is closed. Says so (at most every 3 days) with a way to Settings. */
async function noticeOff() {
  console.warn("Notifications are not allowed: calls and messages won't ring while the app is closed");
  const NOTICE = "bm_notif_off_notice";
  const last = Number(await storage.get(NOTICE).catch(() => null)) || 0;
  if (Date.now() - last < 3 * 86_400_000) return;
  await storage.set(NOTICE, String(Date.now())).catch(() => {});
  Alert.alert("Notifications are off", "Calls and messages won't ring while the app is closed. Allow notifications in Settings to get them.", [
    { text: "Not now", style: "cancel" },
    { text: "Open Settings", onPress: () => { void Linking.openSettings(); } },
  ]);
}

/** Register this phone for push after sign-in, and open the right chat when a notification is tapped. */
export function usePushNotifications() {
  const { token, state, api, server, ready: storeReady } = useStore();
  const role = (state as { me?: { role?: string } } | null)?.me?.role;
  const roleRef = useRef(role);
  useLayoutEffect(() => { roleRef.current = role; });
  // A USB seller test can opt in to approvals without subscribing this phone to other test activity.
  const sellerOnly = __DEV__ && isolatedMarketTest && Platform.OS === "android"
    && process.env.EXPO_PUBLIC_P2P_APPROVAL_PUSH === "true"
    && server === process.env.EXPO_PUBLIC_API_URL && /^https?:\/\/127\.0\.0\.1:\d+$/.test(server)
    && (role === "customer" || role === "reseller");
  const ready = (!isolatedMarketTest || sellerOnly) && !!token && !!state;

  // register at every launch / sign-in (the server ties the push token to this signed-in device). A failure is logged
  // and retried (30 s, 2 min, then every 5 min, and on return to the app); a token Firebase rotated is sent again.
  useEffect(() => {
    if (!ready || Platform.OS === "web" || inExpoGo) return;
    let cancelled = false;
    let busy = false;
    let queued: Notifications.DevicePushToken | undefined;
    let registered: Notifications.DevicePushToken | undefined;
    let done = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const register = async (changed?: Notifications.DevicePushToken) => {
      if (cancelled) return;
      if (busy) { if (changed) queued = changed; return; }
      if (done && (!changed || (registered?.type === changed.type && registered.data === changed.data))) return;
      busy = true;
      clearTimeout(timer);
      try {
        // Fetching the native token can itself notify the token listener.
        // Pass that token through to Expo and ignore repeated notifications for it.
        const native = changed ?? await Notifications.getDevicePushTokenAsync();
        if (cancelled) return;
        const push = await getToken(native);
        if (cancelled) return;
        const route = sellerOnly ? "/api/v1/push/register-seller" : "/api/v1/push/register";
        const body = sellerOnly ? { token: push } : {
          token: push, platform: Platform.OS === "android" && CallNotify?.enableMessagePreview ? "android-p" : Platform.OS,
        };
        const res = await api(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`server said ${res.status}`);
        if (cancelled) return;
        registered = native;
        setLastPushToken(push);
        // Pair a USB test installation with the local push relay without logging the token.
        if (__DEV__ && Platform.OS === "android" && /^https:\/\/(127\.0\.0\.1|localhost):4443\/?$/.test(server ?? "")) {
          void import("expo-crypto").then(async crypto => {
            const digest = await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, push);
            console.info("Local push fingerprint " + digest);
          }).catch(() => console.warn("Local push fingerprint unavailable"));
        }
        done = true;
        tries = 0;
      } catch {
        done = false;
        console.warn(sellerOnly ? "Seller approval notification registration failed. Retrying." :
          "Notification registration failed. Retrying.");
        // Preserve a rotation that arrived while the previous registration was in flight.
        const retry = queued ?? changed;
        if (!cancelled) timer = setTimeout(() => void register(retry), [30_000, 120_000, 300_000][Math.min(tries++, 2)]);
      } finally {
        busy = false;
        const next = queued;
        queued = undefined;
        if (done && next && !cancelled) void register(next);
      }
    };
    (async () => {
      try { await setupChannels(sellerOnly); } catch (e) { console.warn(`Notification channels: ${(e as Error)?.message ?? e}`); }
      // one permission prompt (shared with reminders); the token is registered either way, so allowing it later works
      const allowed = await notificationsAllowed("once").catch(() => false);
      if (cancelled) return;
      if (!allowed) void noticeOff();
      void register();
    })();
    const app = AppState.addEventListener("change", (s) => { if (s === "active" && !done) void register(); });
    const rotated = Notifications.addPushTokenListener(device => { void register(device); });
    return () => { cancelled = true; clearTimeout(timer); app.remove(); rotated.remove(); };
  }, [ready, token, api, server, sellerOnly]);

  // "Decline" on the phone-style call notification answers the server itself, with the app closed: it needs the session
  // (written as soon as the token is known; cleared only on sign-out, not while the store is still loading)
  useEffect(() => {
    if (isolatedMarketTest || Platform.OS !== "android" || !storeReady) return;
    try { CallNotify?.setSession(token ? server : null, token ?? null); } catch { /* older build */ }
  }, [storeReady, server, token]);

  // tapped → open the chat (also when the tap started the app)
  useEffect(() => {
    if (Platform.OS === "web" || !ready) return;
    const handleTap = (r: Notifications.NotificationResponse) => {
      if (sellerOnly && r.notification.request.content.data?.type !== "p2p-verification") return;
      openTap(r, roleRef.current);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(handleTap);
    // a call push while the app is open: normally the socket already rang, this covers a socket that is down
    const got = Notifications.addNotificationReceivedListener((n) => {
      const d = (n.request.content.data ?? {}) as Data;
      if (!sellerOnly && d.type === "call" && d.callId) emitCallEvent({ type: "push", callId: d.callId, quiet: true });
    });
    try {
      const r = Notifications.getLastNotificationResponse();
      if (r) handleTap(r);
    } catch { /* not on this platform */ }
    return () => { sub.remove(); got.remove(); };
  }, [ready, sellerOnly]);
}
