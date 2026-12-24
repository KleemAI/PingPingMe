import { AndroidImportance, AndroidNotificationVisibility, AndroidNotificationPriority } from "expo-notifications";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { AppState, Platform, Vibration } from "react-native";
import { router } from "expo-router";
import * as Notifications from "expo-notifications";
import { callBusy, inCallRoom } from "./calls/events";
import { orderAlerts, localOrderId } from "./orderAlerts";
import type { Broadcast, Task } from "./types";
import { planTaskNotifications } from "./tasks";
import { confirm } from "@/components/Confirm";
import { File } from "expo-file-system";
import { cancelSnoozes, handleAction, REMINDER_CATEGORY, REMIND_AGAIN_LABEL, setupSnooze, snooze, taskReminderSoundKey, updateScheduledSnoozes } from "./snooze";
import { onVoiceSetting, playClip, prepareVoices, pruneVoices, voiceEnabled, voicePausedUntil, type Prepared, type VoiceAuth } from "./reminderVoice";
import { getTaskReminderSettings, getTodoRingtone, onTaskReminderSettings, onTodoRingtone, TODO_RINGTONE_VERSION, todoRingtoneScope, type TodoRingtone } from "./todoRingtone";

/**
 * Tasks and reminders → local phone notifications.
 * On every sync the app schedules what should ring (reminders for everyone, timed tasks, an 8:00 day summary for
 * all-day tasks) and drops what changed or was removed, so the phone rings on time even if the app is closed then.
 * A phone that never opened the app after something was created won't know about it (that needs real push).
 */

const CHANNEL = "reminders";
type Plan = { id: string; at: number; title: string; body: string; key: string; kind: "broadcast" | "task" | "day"; from?: string; speak?: string; taskId?: string };
type ReminderAuth = VoiceAuth & { accountId?: string };

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Reminders created as reminders (tasks shared with everyone come through the tasks list instead). */
function planBroadcasts(list: Broadcast[], now: number): Plan[] {
  return list
    .filter((b) => !b.id.startsWith("task:") && b.dueAt > now + 5_000)
    .map((b) => ({
      id: `broadcast-${b.id}`, at: b.dueAt, kind: "broadcast" as const, from: b.createdByName, speak: b.title,
      title: `⏰ Reminder: ${b.title}`,
      body: [b.message?.trim() || "Tap to see the details.", `${clock(b.dueAt)} · from ${b.createdByName}`].join("\n"),
      key: `v3:${b.id}:${b.dueAt}:${b.title}:${b.message ?? ""}`,
    }));
}

let handlerSet = false;
const MESSAGE_TONE = "foreground-message-tone";
const canChime = () => AppState.currentState === "active" && !callBusy() && !inCallRoom();

// The socket banner owns this sound. Android's native preview service skips
// foreground pushes, so relying on the remote push alone would be silent.
export async function playMessageTone() {
  if (Platform.OS === "web" || !canChime()) return;
  try {
    setHandler();
    if (!(await notificationsAllowed(false))) return;
    if (Platform.OS === "android" && Number(Platform.Version) >= 26) {
      const channel = await Notifications.getNotificationChannelAsync("messages");
      if (!channel?.sound || channel.importance < AndroidImportance.DEFAULT) return;
    }
    if (!canChime()) return;
    await Notifications.scheduleNotificationAsync({
      identifier: MESSAGE_TONE,
      content: { sound: "default" },
      trigger: Platform.OS === "android" ? { channelId: "messages" } : null,
    });
  } catch {
    if (__DEV__) console.warn("Message notification sound unavailable");
  }
}
let syncQueue: Promise<void> = Promise.resolve();
function setHandler() {
  if (handlerSet || Platform.OS === "web") return;
  handlerSet = true;
  setupSnooze().catch(() => {});
  Notifications.setNotificationHandler({
    // while the app is open ours show as an in-app pop-up (see below) instead of a second banner
    handleNotification: async (n) => {
      if (n.request.identifier === MESSAGE_TONE) {
        return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: canChime(), shouldSetBadge: false };
      }
      const d = n.request.content.data ?? {};
      // The banner owns the sound. Keep one tappable notification in the tray.
      if (d.type === "p2p-order" && d.kind === "new" && typeof d.id === "string") {
        if (n.request.identifier === localOrderId(d.id)) {
          return { shouldShowBanner: false, shouldShowList: orderAlerts.unread(d.id), shouldPlaySound: false, shouldSetBadge: false };
        }
        if (AppState.currentState === "active") {
          await new Promise(resolve => setTimeout(resolve, 350));
          if (AppState.currentState === "active" && !orderAlerts.claimPush(d.id)) {
            return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
          }
        }
      }
      // Keep the approval in the notification tray even when the seller is online.
      // MessageAlerts plays the foreground chime. A missed approval has no live banner.
      if (d.type === "p2p-verification") {
        const alert = AppState.currentState !== "active" || d.catchUp === true;
        return { shouldShowBanner: alert, shouldShowList: true, shouldPlaySound: alert, shouldSetBadge: false };
      }
      // an incoming call while the app is open: the full-screen incoming call rings instead
      // Chat updates are already shown by MessageAlerts while the app is active.
      if (d.type === "call" || (AppState.currentState === "active" && ["pm","group","conv","support"].includes(String(d.type)))) return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
      const ours = typeof d.planId === "string" || !!d.voiceTest || !!d.snoozeOf;
      // a spoken one: the app plays the saved clip itself (received listener); it still goes in the notification list,
      // but silently (no sound + no vibration → expo posts it with setSilent), so the title isn't played twice
      if (ours && hasClip(d)) return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
      return { shouldShowBanner: !ours, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    },
  });
}

/** The notification carries a spoken clip that is on the phone. */
function hasClip(d: Record<string, unknown>) {
  if (typeof d.voiceUri !== "string") return false;
  try { return new File(d.voiceUri).exists; } catch { return false; }
}

let asking: Promise<boolean> | null = null;
let askedOnce = false;
/**
 * Whether we may show notifications, asking when allowed: true = ask (a button the person pressed), "once" = ask at most
 * once per app run (automatic checks: reminders sync, push sign-up), false = never ask.
 * One system dialog at a time: callers that ask together share it (two dialogs in a row made a "Don't allow" permanent).
 */
export async function notificationsAllowed(ask: boolean | "once" = "once"): Promise<boolean> {
  if (Platform.OS === "web") return false;
  if (asking) return asking;
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted || !ask || !cur.canAskAgain || (ask === "once" && askedOnce)) return cur.granted;
  if (asking) return asking; // someone started asking while we looked
  askedOnce = true;
  asking = Notifications.requestPermissionsAsync().then((r) => r.granted).finally(() => { asking = null; });
  return asking;
}

export async function ensureReminderChannel() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: "Tasks & reminders", description: "Your tasks and reminders from our team, at their time", importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250], lightColor: "#2f7fe0", lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
  }
}

async function scheduledOurs() {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  // planId = this version; broadcastId = notifications scheduled by an older app version
  return all.filter((n) => typeof n.content.data?.planId === "string" || typeof n.content.data?.broadcastId === "string");
}

/**
 * Make the phone's scheduled notifications match the plan (null = signed out → remove them all).
 * With `auth`, each to-do / reminder rings with its title spoken (clip fetched now and kept on the phone).
 * Returns how many titles should have spoken but couldn't yet (worth another try shortly).
 */
export async function syncNotifications(broadcasts: Broadcast[] | null, tasks: Task[] = [], auth?: ReminderAuth): Promise<number> {
  if (Platform.OS === "web") return 0;
  setHandler();
  const scheduled = await scheduledOurs();
  if (!broadcasts) {
    for (const n of scheduled) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    await cancelSnoozes();
    await pruneVoices(new Set());
    return 0;
  }
  if (!(await notificationsAllowed())) return 0;
  await ensureReminderChannel();
  const now = Date.now();
  const base: Plan[] = [...planBroadcasts(broadcasts, now), ...planTaskNotifications(tasks, now)];
  const speak = voiceEnabled();
  const ringtone = getTodoRingtone();
  const overrides = getTaskReminderSettings(todoRingtoneScope(auth?.server ?? "", auth?.accountId));
  const ringtoneFor = (taskId?: string) => (taskId ? overrides[taskId]?.ringtone : undefined) ?? ringtone;
  const speaksTitle = (taskId?: string) => (taskId ? overrides[taskId]?.speakTitle : undefined) ?? speak;
  const voiceDeadline = base.reduce((deadline, p) => Math.min(deadline, p.at - 8_000), now + 45_000);
  const snoozes = (await Notifications.getAllScheduledNotificationsAsync().catch(() => []))
    .filter((n) => n.identifier.startsWith("snooze-") || n.identifier === "voice-test");
  const titlesByRingtone = new Map<TodoRingtone, Set<string>>();
  const addSound = (taskId?: string, title?: string) => {
    const tone = ringtoneFor(taskId);
    const titles = titlesByRingtone.get(tone) ?? new Set([""]);
    if (title && speaksTitle(taskId)) titles.add(title);
    titlesByRingtone.set(tone, titles);
  };
  for (const p of base) if (p.kind !== "broadcast") addSound(p.taskId, p.speak);
  for (const n of snoozes) {
    const d = n.content.data ?? {};
    if (d.kind === "task" || d.kind === "day") {
      const { taskId, title } = taskReminderSoundKey(d);
      addSound(taskId, title);
    }
  }
  const empty: Prepared = { voices: new Map(), keep: new Set(), missing: 0 };
  const todoDeadline = Math.min(now + 25_000, voiceDeadline);
  const todo = new Map<TodoRingtone, Prepared>();
  for (const [tone, titles] of titlesByRingtone) {
    todo.set(tone, await prepareVoices([...titles], auth ?? { server: "", token: null }, todoDeadline - Date.now(), tone));
  }
  const getSound = (taskId?: string, title?: string) => {
    const voices = todo.get(ringtoneFor(taskId))?.voices;
    const spoken = title && speaksTitle(taskId) ? voices?.get(title) : undefined;
    const sound = spoken ?? voices?.get("");
    return { sound, ringtoneOnly: !!sound && !spoken };
  };
  const broadcastsVoice = auth && speak
    ? await prepareVoices(base.flatMap((p) => p.kind === "broadcast" && p.speak ? [p.speak] : []), auth, Math.min(20_000, voiceDeadline - Date.now())) : empty;
  await updateScheduledSnoozes(snoozes, getSound, speak);
  const plan = base.map((p) => {
    const { sound: voice, ringtoneOnly } = p.kind === "broadcast"
      ? { sound: p.speak ? broadcastsVoice.voices.get(p.speak) : undefined, ringtoneOnly: false }
      : getSound(p.taskId, p.speak);
    // ":ac" = rings as an alarm (scheduled before that → rescheduled once)
    return { ...p, voice, ringtoneOnly, key: `${p.key}:${voice?.tag ?? "plain"}:ac` };
  });
  const want = new Map(plan.map((p) => [p.id, p]));
  for (const n of scheduled) {
    const p = want.get(n.identifier);
    if (p && n.content.data?.key === p.key) want.delete(p.id); // already scheduled, unchanged
    else await Notifications.cancelScheduledNotificationAsync(n.identifier); // removed, done or changed
  }
  const soon = Date.now() + 5_000; // fetching voices took a moment: something due by now can't be scheduled any more
  for (const p of want.values()) {
    if (p.at <= soon) continue;
    await Notifications.scheduleNotificationAsync({
      identifier: p.id,
      content: {
        title: p.title, subtitle: "pingpingme", body: p.body, sound: p.voice?.sound ?? true,
        data: {
          planId: p.id, key: p.key, kind: p.kind, title: p.title, message: p.body, channelId: p.voice?.channelId ?? CHANNEL,
          ...(p.kind === "task" ? { taskId: p.taskId, taskTitle: p.speak } : {}),
          ...(p.voice ? { voiceUri: p.voice.file, ringtoneOnly: p.ringtoneOnly } : {}), ...(p.voice?.sound ? { iosSound: p.voice.sound } : {}),
        },
        categoryIdentifier: REMINDER_CATEGORY,
        priority: AndroidNotificationPriority.HIGH, color: "#2f7fe0",
      },
      // alarmClock: Android rings it exactly on time even when the app is closed (phones may delay ordinary ones a lot)
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(p.at), channelId: p.voice?.channelId ?? CHANNEL, delivery: "alarmClock" },
    }).catch(() => {}); // one that can't be scheduled must not stop the others
  }
  const prepared = [...todo.values(), broadcastsVoice];
  if (auth) await pruneVoices(new Set(prepared.flatMap((p) => [...p.keep])), new Set(plan.flatMap((p) => (p.voice?.channelId ? [p.voice.channelId] : []))));
  return prepared.reduce((missing, p) => missing + p.missing, 0);
}

/** Keeps phone notifications in step with tasks and reminders; tapping one opens Tasks & reminders. */
export function useReminderNotifications(broadcasts: Broadcast[] | undefined, signedIn: boolean, tasks?: Task[], auth?: ReminderAuth) {
  // A cancellation can arrive before reminder sync, including on accounts without broadcasts.
  useLayoutEffect(setHandler, []);
  const last = useRef("");
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [voiceOn, setVoiceOn] = useState(() => (Platform.OS === "web" ? false : voiceEnabled()));
  const [ringtone, setRingtone] = useState(getTodoRingtone);
  const [taskSoundRevision, setTaskSoundRevision] = useState(0);
  useEffect(() => onVoiceSetting(setVoiceOn), []);
  useEffect(() => onTodoRingtone(setRingtone), []);
  useEffect(() => onTaskReminderSettings(() => setTaskSoundRevision((previous) => previous + 1)), []);
  const authRef = useRef(auth);
  useLayoutEffect(() => { authRef.current = auth; });
  const sig = signedIn
    ? [(broadcasts ?? []).map((b) => `${b.id}:${b.dueAt}:${b.title}:${b.message ?? ""}`).join("|"),
      (tasks ?? []).map((t) => `${t.id}:${t.status}:${t.done}:${t.dueDate}:${t.dueTime}:${t.repeat}:${t.repeatEvery}:${t.repeatUnit}:${t.title}:${t.note ?? ""}`).join("|"),
      new Date().toDateString(), voiceOn ? "voice" : "plain", TODO_RINGTONE_VERSION, ringtone, taskSoundRevision, auth?.accountId, auth?.server].join("#")
    : "signed-out";
  useEffect(() => {
    if (Platform.OS === "web" || sig === last.current) return;
    if (signedIn && !broadcasts) return; // still loading
    last.current = sig;
    if (retry.current) clearTimeout(retry.current);
    const mine = sig;
    // one sync at a time: fetching spoken titles takes a moment, and two at once would undo each other's channels
    const run = (tries: number) => {
      const args = [signedIn ? broadcasts ?? [] : null, tasks ?? [], authRef.current] as const;
      syncQueue = syncQueue.then(() => syncNotifications(...args)).then((missing) => {
        // a title that should speak but couldn't yet (slow server, a hiccup) → try again shortly, a few times
        // (after "voice service off" the server isn't asked again until the pause ends, so wait for that)
        const wait = Math.max(30_000, voicePausedUntil() - Date.now() + 1_000);
        if (missing > 0 && tries < 3 && last.current === mine) retry.current = setTimeout(() => run(tries + 1), wait);
      }).catch(() => {});
    };
    run(0);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (retry.current) clearTimeout(retry.current); }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const ours = (d: Record<string, unknown> | undefined) => !!(d?.planId || d?.broadcastId || d?.voiceTest || d?.snoozeOf);
    // to-do → To-Do; reminders for everyone (and shared reminders) → Reminders
    const screen = (d: Record<string, unknown>) => (d.kind === "broadcast" || d.broadcastId || String(d.title ?? "").startsWith("⏰") ? "/reminders" : "/todo");
    // tapped in the notification shade → open the To-Do or Reminders screen
    const tapped = Notifications.addNotificationResponseReceivedListener(async (r) => {
      if (await handleAction(r).catch(() => false)) return;
      const d = r.notification.request.content.data;
      if (ours(d)) router.push(screen(d ?? {}));
    });
    // app is open when it rings → show a clear pop-up inside the app
    const received = Notifications.addNotificationReceivedListener((n) => {
      const d = n.request.content.data ?? {};
      if (!ours(d)) return;
      // spoken title: the phone was kept quiet (handler above), so play the saved clip here
      if (hasClip(d) && playClip(String(d.voiceUri), undefined, d.kind === "task" || d.ringtoneOnly === true)) Vibration.vibrate([0, 250, 250, 250]);
      confirm({
        title: String(d.title ?? n.request.content.title ?? "Reminder"),
        message: String(d.message ?? n.request.content.body ?? ""),
        ok: REMIND_AGAIN_LABEL, cancel: "OK", matchActionStyle: true, confirmFirst: true, icon: "alarm-outline",
      })
        .then((again) => { if (again) snooze(n).catch(() => {}); });
    });
    return () => { tapped.remove(); received.remove(); };
  }, []);
}
