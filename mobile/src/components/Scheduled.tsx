import { useLayoutEffect, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text, TextInput } from "@/components/Typography";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ScheduledKind, ScheduledMessage } from "@/lib/types";
import { onScheduledChange, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { localDate } from "@/lib/tasks";
import { MAX_MESSAGE, plain } from "@/lib/chatFormat";
import { Sheet, T } from "./ui";
import { filesOf, openMessage, useE2E } from "@/lib/e2e";

/** a scheduled time must be at least this far ahead (the server says the same) */
export const MIN_AHEAD_MS = 10_000;

const versionOf = (s: unknown) => (s as { db?: { version?: number }; version?: number } | null)?.db?.version ?? (s as { version?: number } | null)?.version ?? 0;

/**
 * Your scheduled messages in one chat (kind + target), re-read whenever anything changes (the server bumps your version
 * when one is added, changed, cancelled or sent). `targetId` null / undefined: nothing (no chat yet).
 */
export function useScheduled(kind: ScheduledKind, targetId: string | null | undefined) {
  const { api, state, token } = useStore();
  const version = versionOf(state);
  const key = targetId === null || targetId === undefined || !token ? null : JSON.stringify([token, kind, targetId]);
  const [page, setPage] = useState<{ key: string; items: ScheduledMessage[] }>();
  const items = page && page.key === key ? page.items : [];
  const generation = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (key === null) return;
    const request = ++generation.current;
    try {
      const r = await api(`/api/v1/scheduled?kind=${kind}&target=${encodeURIComponent(targetId ?? "")}`);
      if (!r.ok) return;
      const data = await r.json() as { scheduled?: ScheduledMessage[] };
      if (!signal?.aborted && request === generation.current) setPage({ key, items: data.scheduled ?? [] });
    } catch { /* offline: keep what we have */ }
  }, [api, key, kind, targetId]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => { if (!controller.signal.aborted) return load(controller.signal); });
    return () => { controller.abort(); };
  }, [load, version]);
  useEffect(() => onScheduledChange(() => { void load(); }), [load]);
  // one going out at its time: look again just after it (live updates do too; this covers a missed one)
  const next = items.filter((s) => s.state === "scheduled").reduce((m, s) => Math.min(m, s.sendAt), Infinity);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const t = setTimeout(load, Math.max(1500, next - Date.now() + 2500));
    return () => clearTimeout(t);
  }, [next, load]);
  return { items, reload: () => load() };
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateStr = (ms: number) => localDate(0, new Date(ms));
const inAnHour = () => Math.ceil((Date.now() + 3_600_000) / 300_000) * 300_000;
/** the weekday (0=Sun) of a moment on this phone */
const weekdayOf = (ms: number) => new Date(ms).getDay();
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "9:00 am" */
const clock = (ms: number) => { const d = new Date(ms); return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() >= 12 ? "pm" : "am"}`; };
/** "Send 1 Dec at 9:00 am" */
const sendLabel = (ms: number) => { const d = new Date(ms); return `Send ${d.getDate()} ${MONTHS[d.getMonth()]} at ${clock(ms)}`; };
const inFuture = (ms: number) => Number.isFinite(ms) && ms >= Date.now() + MIN_AHEAD_MS;

/** "Today, 6:00 pm" · "Tomorrow, 9:00 am" · "Mon 2 Dec, 9:00 am" */
export function whenLabel(ms: number) {
  const d = new Date(ms);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = dateStr(ms);
  if (day === localDate(0)) return `Today, ${t}`;
  if (day === localDate(1)) return `Tomorrow, ${t}`;
  return `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${t}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const sameDays = (a: number[] | null | undefined, b: number[] | null | undefined) =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((x, i) => x === b?.[i]);

/** "Every day" · "Weekdays" · "Weekends" · "Every Mon" · "Mon, Wed, Fri" */
export function repeatLabel(days: number[]) {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "Every day";
  if (sameDays(d, [1, 2, 3, 4, 5])) return "Weekdays";
  if (sameDays(d, [0, 6])) return "Weekends";
  if (d.length === 1) return `Every ${DAYS[d[0]]}`;
  return d.map((x) => DAYS[x]).join(", ");
}
/** "then every day" · "then every weekday" · "then every Mon, Wed" */
const repeatThen = (days: number[]) => {
  const l = repeatLabel(days);
  return l === "Every day" ? "then every day" : l === "Weekdays" ? "then every weekday" : l === "Weekends" ? "then every weekend" : l.startsWith("Every ") ? `then every ${l.slice(6)}` : `then every ${l}`;
};

/** this phone's time zone (repeats follow it); undefined when Intl can't tell (the server then uses India's) */
export function localTz(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}
/** what scheduled.create gets for a repeat: { repeat, tz } or nothing (sends once) */
export const repeatPayload = (opts?: { repeat?: number[] }) => {
  if (!opts?.repeat?.length) return {};
  const tz = localTz();
  return tz ? { repeat: opts.repeat, tz } : { repeat: opts.repeat };
};
/** "Scheduled for Today, 6:00 pm" · "Scheduled: Every day, from Today, 6:00 pm" */
export const scheduledToast = (sendAt: number, repeat?: number[] | null) =>
  repeat?.length ? `Scheduled: ${repeatLabel(repeat)}, from ${whenLabel(sendAt)}` : `Scheduled for ${whenLabel(sendAt)}`;

/** The repeat choice: "weekly" follows the weekday of the picked date; "custom" keeps its own days. */
type RepeatKind = "never" | "daily" | "weekdays" | "weekly" | "custom";
type RepeatChoice = { kind: RepeatKind; days: number[] };
const NEVER: RepeatChoice = { kind: "never", days: [] };
const toDays = (r: RepeatChoice, weekday: number): number[] | null =>
  r.kind === "never" ? null : r.kind === "daily" ? [0, 1, 2, 3, 4, 5, 6] : r.kind === "weekdays" ? [1, 2, 3, 4, 5] : r.kind === "weekly" ? [weekday] : r.days.length ? r.days : null;
const fromDays = (days: number[] | undefined, weekday: number): RepeatChoice => {
  if (!days?.length) return NEVER;
  if (days.length === 7) return { kind: "daily", days };
  if (sameDays(days, [1, 2, 3, 4, 5])) return { kind: "weekdays", days };
  if (days.length === 1 && days[0] === weekday) return { kind: "weekly", days };
  return { kind: "custom", days };
};

/** "Repeat": Never · Every day · Weekdays · Every <weekday> · Custom (seven day toggles, at least one stays on). */
function RepeatField({ value, onChange, weekday }: { value: RepeatChoice; onChange: (r: RepeatChoice) => void; weekday: number }) {
  const { c } = useTheme();
  const opts: { kind: RepeatKind; label: string }[] = [
    { kind: "never", label: "Never" }, { kind: "daily", label: "Every day" }, { kind: "weekdays", label: "Weekdays" },
    { kind: "weekly", label: `Every ${DAYS[weekday]}` }, { kind: "custom", label: "Custom" },
  ];
  const pick = (kind: RepeatKind) => {
    if (kind === "custom") onChange({ kind, days: toDays(value, weekday) ?? [weekday] });
    else onChange({ kind, days: [] });
  };
  const toggleDay = (d: number) => {
    const has = value.days.includes(d);
    if (has && value.days.length === 1) return; // at least one day stays on
    onChange({ kind: "custom", days: has ? value.days.filter((x) => x !== d) : [...value.days, d].sort((a, b) => a - b) });
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Ionicons name="repeat" size={16} color={c.muted} />
        <T size={13.5} weight="600">Repeat</T>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {opts.map((o) => {
          const on = value.kind === o.kind;
          return (
            <Pressable key={o.kind} onPress={() => pick(o.kind)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={{ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: on ? c.accent : c.input, borderWidth: StyleSheet.hairlineWidth, borderColor: on ? c.accent : c.border }}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: on ? "#fff" : c.text }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {value.kind === "custom" && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 4 }}>
          {LETTERS.map((l, d) => {
            const on = value.days.includes(d);
            return (
              <Pressable key={d} onPress={() => toggleDay(d)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={DAYS[d]}
                style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.accent : c.input, borderWidth: StyleSheet.hairlineWidth, borderColor: on ? c.accent : c.border }}>
                <Text style={{ fontSize: 14, fontWeight: "700", color: on ? "#fff" : c.muted }}>{l}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** in place of the Repeat choice when this message can't repeat */
function RepeatOffNote({ why }: { why: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Ionicons name="repeat" size={16} color={c.muted} />
      <T size={12.5} muted style={{ flexShrink: 1 }}>{why}</T>
    </View>
  );
}

/** one row of the wheel; 5 show, the middle one is the pick */
const ITEM_H = 48;
const VISIBLE = 5;
/** how many days the Day column offers, starting today: messages can be scheduled up to 14 days ahead (the server says the same) */
const DAY_COUNT = 14;
const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));
const AMPM = ["am", "pm"];
const clampIdx = (i: number, len: number) => Math.max(0, Math.min(len - 1, i));

/**
 * One snapping column of the wheel. `index`: the picked item (scrolled to without animation when it changes from
 * outside); `onChange` is called only once a scroll settles (or an item is tapped), never for scrolls it made itself.
 */
function WheelColumn({ items, index, onChange, label, flex }: { items: string[]; index: number; onChange: (i: number) => void; label: string; flex: number }) {
  const ref = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const len = items.length;
  const y = useRef(index * ITEM_H); // where the column is now
  const [live, setLive] = useState(index); // the row in the middle right now (fading follows it while scrolling)
  const liveRef = useRef(index);
  const indexRef = useRef(index);
  useLayoutEffect(() => { indexRef.current = index; });
  // timers fire with an older render's closures: always call the latest onChange (it knows the latest value)
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => { onChangeRef.current = onChange; });
  const dragging = useRef(false);
  const pending = useRef<number | null>(null); // a tapped item being scrolled to
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => clear, []);

  const setMiddle = (i: number) => { if (liveRef.current !== i) { liveRef.current = i; setLive(i); } };
  const jump = (i: number) => {
    y.current = i * ITEM_H;
    setMiddle(i);
    ref.current?.scrollTo({ y: i * ITEM_H, animated: false });
  };
  // the value changed from outside (opened / edit started / another column moved the time): go there at once
  useEffect(() => {
    if (pending.current === index) return;
    if (Math.round(y.current / ITEM_H) !== index || Math.abs(y.current - index * ITEM_H) > 0.5) jump(index);
    else setMiddle(index);
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps

  const settle = () => {
    clear();
    const i = clampIdx(Math.round(y.current / ITEM_H), len);
    pending.current = null;
    // snap exactly onto the row (web has no native snapping; a fling can stop a hair off)
    if (Math.abs(y.current - i * ITEM_H) > 0.5) ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
    setMiddle(i);
    if (i !== indexRef.current) onChangeRef.current(i);
  };
  const later = (ms: number) => { clear(); timer.current = setTimeout(settle, ms); };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    y.current = e.nativeEvent.contentOffset.y;
    setMiddle(clampIdx(Math.round(y.current / ITEM_H), len));
    // web gives no drag / momentum events: settle once scrolling stops
    if (!dragging.current) later(160);
  };
  const tap = (i: number) => {
    if (i === indexRef.current && Math.abs(y.current - i * ITEM_H) <= 0.5) return;
    pending.current = i;
    setMiddle(i);
    ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
    // the scroll's own events settle it; this only clears `pending` if no scroll event comes at all
    later(450);
    if (i !== indexRef.current) onChangeRef.current(i);
  };
  // rows are memoised: a stable tap handler means only the few rows whose fade changes re-render while scrolling
  const tapRef = useRef(tap);
  useLayoutEffect(() => { tapRef.current = tap; });
  const onTap = useCallback((i: number) => tapRef.current(i), []);

  return (
    <View style={{ flex, height: ITEM_H * VISIBLE }} accessibilityLabel={label}>
      <ScrollView ref={ref} nestedScrollEnabled showsVerticalScrollIndicator={false} snapToInterval={ITEM_H} decelerationRate="fast"
        contentOffset={{ x: 0, y: index * ITEM_H }} scrollEventThrottle={16}
        contentContainerStyle={{ paddingVertical: ITEM_H * 2 }}
        // laid out (opened, or the sheet resized): sit on the picked row, unless a tapped row is still animating there
        onLayout={() => { if (pending.current === null) jump(indexRef.current); }}
        onScroll={onScroll}
        onScrollBeginDrag={() => { dragging.current = true; clear(); }}
        onScrollEndDrag={(e) => { dragging.current = false; y.current = e.nativeEvent.contentOffset.y; later(120); }}
        onMomentumScrollBegin={clear}
        onMomentumScrollEnd={(e) => { y.current = e.nativeEvent.contentOffset.y; settle(); }}>
        {items.map((it, i) => {
          const dist = Math.abs(i - live);
          return <WheelItem key={i} i={i} text={it} label={label} fade={dist === 0 ? 0 : dist === 1 ? 1 : 2} selected={i === index} onTap={onTap} />;
        })}
      </ScrollView>
    </View>
  );
}

/** one row of a wheel column; `fade` 0 = the middle row (bold), 1 = next to it, 2 = further out */
const WheelItem = memo(function WheelItem({ i, text, label, fade, selected, onTap }: { i: number; text: string; label: string; fade: 0 | 1 | 2; selected: boolean; onTap: (i: number) => void }) {
  const { c } = useTheme();
  const on = fade === 0;
  return (
    <Pressable onPress={() => onTap(i)} accessibilityRole="button" accessibilityLabel={`${label}: ${text}`} accessibilityState={{ selected }}
      style={{ height: ITEM_H, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, opacity: on ? 1 : fade === 1 ? 0.55 : 0.25 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
        style={{ fontSize: on ? 18 : 16.5, fontWeight: on ? "700" : "400", color: c.text }}>{text}</Text>
    </Pressable>
  );
});

/** midnight of the day `ms` falls on, this phone's time */
const dayStart = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/**
 * A day / hour / minute / am-pm scroll wheel (like a phone's own schedule sheet). `value`: epoch ms, this phone's time.
 * The Day column offers today and the next 364 days.
 */
function WheelPicker({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  const { c } = useTheme();
  const todayKey = localDate(0);
  const base = useMemo(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() }; }, [todayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => Array.from({ length: DAY_COUNT }, (_, i) => {
    if (i === 0) return "Today";
    const d = new Date(base.y, base.m, base.d + i); // calendar math, so DST changes never skip or repeat a day
    return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== base.y ? ` ${d.getFullYear()}` : ""}`;
  }), [base]);
  const v = new Date(value);
  const dayIdx = clampIdx(Math.round((dayStart(value) - new Date(base.y, base.m, base.d).getTime()) / 86_400_000), DAY_COUNT);
  const h24 = v.getHours();
  const parts = { day: dayIdx, hour: (h24 % 12 || 12) - 1, minute: v.getMinutes(), pm: h24 >= 12 ? 1 : 0 };
  // the latest value, also updated right as a column commits: two columns settling before a re-render must not undo each other
  const valueRef = useRef(value);
  useLayoutEffect(() => { valueRef.current = value; });
  const set = (p: Partial<typeof parts>) => {
    const cur = new Date(valueRef.current);
    const ch = cur.getHours();
    const now = {
      day: clampIdx(Math.round((dayStart(valueRef.current) - new Date(base.y, base.m, base.d).getTime()) / 86_400_000), DAY_COUNT),
      hour: (ch % 12 || 12) - 1, minute: cur.getMinutes(), pm: ch >= 12 ? 1 : 0,
    };
    const n = { ...now, ...p };
    const hours = ((n.hour + 1) % 12) + (n.pm ? 12 : 0); // 12 am = 0, 12 pm = 12
    const ms = new Date(base.y, base.m, base.d + n.day, hours, n.minute, 0, 0).getTime();
    valueRef.current = ms;
    onChange(ms);
  };
  return (
    <View style={{ height: ITEM_H * VISIBLE, justifyContent: "center" }}>
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: ITEM_H * 2, height: ITEM_H, borderRadius: 14, backgroundColor: c.card2 }} />
      <View style={{ flexDirection: "row", gap: 4 }}>
        <WheelColumn label="Day" flex={2} items={days} index={parts.day} onChange={(i) => set({ day: i })} />
        <WheelColumn label="Hour" flex={1} items={HOURS} index={parts.hour} onChange={(i) => set({ hour: i })} />
        <WheelColumn label="Minute" flex={1} items={MINUTES} index={parts.minute} onChange={(i) => set({ minute: i })} />
        <WheelColumn label="AM or PM" flex={1} items={AMPM} index={parts.pm} onChange={(i) => set({ pm: i })} />
      </View>
    </View>
  );
}

/** the full-width pill under the wheel, in the app's accent colour */
function PillButton({ title, disabled, busy, onPress }: { title: string; disabled?: boolean; busy?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable disabled={disabled || busy} onPress={onPress} accessibilityRole="button" accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      style={({ pressed }) => ({ height: 52, borderRadius: 999, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, paddingHorizontal: 18, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 })}>
      {busy && <ActivityIndicator size="small" color="#fff" />}
      <Text numberOfLines={1} style={{ color: "#fff", fontWeight: "700", fontSize: 15.5 }}>{title}</Text>
    </Pressable>
  );
}

/** why a message can't repeat (the server refuses it): encrypted or view-once; null = it can */
export const repeatBlocked = (m: { e2e?: unknown; viewOnce?: boolean }) =>
  m.e2e ? "Repeat isn't available in end-to-end encrypted chats" : m.viewOnce ? "View-once photos and videos can't repeat" : null;

/**
 * Pick when to send ("Schedule message"), and whether it repeats.
 * `repeatOff`: why repeating isn't offered here (shown instead of the Repeat choice); undefined = it is.
 */
export function SchedulePicker(props: { open: boolean; onClose: () => void; onPick: (sendAt: number, repeat?: number[]) => Promise<unknown>; repeatOff?: string | null }) {
  return props.open ? <OpenPicker {...props} /> : null;
}

function OpenPicker({ open, onClose, onPick, repeatOff }: React.ComponentProps<typeof SchedulePicker>) {
  const [at, setAt] = useState<number>(inAnHour);
  const [repeat, setRepeat] = useState<RepeatChoice>(NEVER);
  const [busy, setBusy] = useState(false);
  const ok = inFuture(at);
  const days = repeatOff ? null : toDays(repeat, weekdayOf(at));
  const go = async () => {
    if (busy || !inFuture(at)) return;
    setBusy(true);
    const r = (repeatOff ? null : days) ?? undefined;
    try { await onPick(at, r); onClose(); } catch { /* the store showed the error */ } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Schedule message">
      <WheelPicker value={at} onChange={setAt} />
      {repeatOff ? <RepeatOffNote why={repeatOff} /> : <RepeatField value={repeat} onChange={setRepeat} weekday={weekdayOf(at)} />}
      <WhenNote at={at} days={days} />
      <PillButton title={ok ? sendLabel(at) : "Pick a time in the future"} disabled={!ok} busy={busy} onPress={go} />
    </Sheet>
  );
}

/** the small muted line above the button when it repeats: "then every Mon, Wed" */
function WhenNote({ at, days }: { at: number; days: number[] | null }) {
  if (!days?.length || !inFuture(at)) return null;
  return <T size={12.5} muted style={{ textAlign: "center", marginBottom: -4 }}>{repeatThen(days)}</T>;
}

/** how many bubbles show before "Show N more" */
const SHOW = 3;

/**
 * Your scheduled messages at the bottom of the chat, above the message box, as faded "not sent yet" bubbles (like
 * WhatsApp). Tap one: Edit (words, time, repeat), Send now, Delete.
 * `textOf` gives the words (an encrypted one is opened on the phone; null = can't be opened here); `onSave` sends a change.
 */
export function ScheduledBar({ items, textOf, onSave }: {
  items: ScheduledMessage[];
  textOf: (s: ScheduledMessage) => string | null;
  onSave: (s: ScheduledMessage, change: { text?: string; sendAt?: number; repeat?: number[] | null }) => Promise<unknown>;
}) {
  const { c } = useTheme();
  const { act, toast, now } = useStore();
  // the bubbles never take more than a quarter of the screen, so the chat stays visible while typing
  const { height: screenH } = useWindowDimensions();
  const [more, setMore] = useState(false);
  // deleted / sent now from here: hidden at once (the list itself refreshes a moment later), shown again if refused
  const [gone, setGone] = useState<string[]>([]);
  // the message to show: right away (`now`, e.g. "Sending…") and/or when the server confirms (`done`)
  const drop = (s: ScheduledMessage, type: string, msg: { now?: string; done?: string }) => {
    if (gone.includes(s.id)) return;
    // "Send now" on a repeating one sends a copy; the schedule itself stays, so it isn't hidden
    const keep = type === "scheduled.sendNow" && !!s.repeat?.length;
    if (!keep) setGone((g) => [...g, s.id]);
    if (msg.now) toast(msg.now);
    act(type, { id: s.id }, msg.done).catch(() => setGone((g) => g.filter((x) => x !== s.id)));
  };
  /** delete, after a yes (a phone's alert; the browser's confirm in the web build, where Alert does nothing) */
  const askDelete = (s: ScheduledMessage) => {
    const go = () => { setSheet(null); drop(s, "scheduled.cancel", { now: "Scheduled message deleted" }); };
    const q = s.repeat?.length ? "Delete this repeating message? It won't be sent again." : "Delete this scheduled message? It won't be sent.";
    if (Platform.OS === "web") { if (globalThis.confirm?.(q) ?? true) go(); return; }
    Alert.alert("Delete scheduled message", q, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: go }]);
  };
  // the sheet: the menu for one message, or editing it
  const [sheet, setSheet] = useState<{ s: ScheduledMessage; edit: boolean } | null>(null);
  const [text, setText] = useState("");
  const [at, setAt] = useState<number>(inAnHour);
  const [repeat, setRepeat] = useState<RepeatChoice>(NEVER);
  const [busy, setBusy] = useState(false);
  // not-sent ones first (they need you), then the soonest
  const list = useMemo(() => items.filter((s) => !gone.includes(s.id))
    .sort((a, b) => (a.state === "failed" ? 0 : 1) - (b.state === "failed" ? 0 : 1) || a.sendAt - b.sendAt), [items, gone]);
  if (!list.length) return null;

  const editing = sheet?.edit ? sheet.s : null;
  const startEdit = (s: ScheduledMessage) => {
    const t = s.state === "failed" || s.sendAt < now + 60_000 ? inAnHour() : s.sendAt;
    setText(textOf(s) ?? ""); setAt(t);
    setRepeat(fromDays(s.repeat, new Date(t).getDay()));
    setSheet({ s, edit: true });
  };
  const original = editing ? textOf(editing) : null;
  // encrypted / view-once ones can't repeat (the server refuses it): no Repeat choice, and nothing sent for it
  const repeatOff = editing ? repeatBlocked(editing) : null;
  const days = repeatOff ? editing?.repeat ?? null : toDays(repeat, weekdayOf(at));
  const canSave = !!editing && inFuture(at) && (original === null || !!text.trim() || editing.attachments.length > 0);
  const save = async () => {
    if (!editing || !canSave || busy) return;
    setBusy(true);
    try {
      await onSave(editing, {
        ...(original !== null && text.trim() !== original.trim() ? { text: text.trim() } : {}),
        ...(at !== editing.sendAt || editing.state === "failed" ? { sendAt: at } : {}),
        ...(!sameDays(days, editing.repeat) ? { repeat: days } : {}),
      });
      setSheet(null);
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  const shown = more ? list : list.slice(0, SHOW);
  const preview = (s: ScheduledMessage) => {
    const t = textOf(s);
    return t === null ? "🔒 Encrypted message" : t ? plain(t) : `📎 ${s.attachments.length} attachment${s.attachments.length > 1 ? "s" : ""}`;
  };
  const menuRow = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, danger?: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 10, backgroundColor: pressed ? c.card2 : undefined })}>
      <Ionicons name={icon} size={21} color={danger ? c.danger : c.text} />
      <T size={15.5} color={danger ? c.danger : undefined}>{label}</T>
    </Pressable>
  );

  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 4, paddingBottom: 6 }}>
      <ScrollView style={{ maxHeight: Math.min(280, Math.round(screenH * 0.25)) }} contentContainerStyle={{ gap: 6 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {shown.map((s) => {
          const failed = s.state === "failed";
          const note = s.audience === "internal";
          const t = textOf(s);
          return (
            <View key={s.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 2 }}>
            {/* Edit and Delete right beside the bubble (a tap on the bubble still offers Send now too) */}
            <Pressable onPress={() => startEdit(s)} hitSlop={4} accessibilityRole="button" accessibilityLabel="Edit scheduled message"
              style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.card2 : undefined })}>
              <Ionicons name="create-outline" size={19} color={c.muted} />
            </Pressable>
            <Pressable onPress={() => askDelete(s)} hitSlop={4} accessibilityRole="button" accessibilityLabel="Delete scheduled message"
              style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.card2 : undefined })}>
              <Ionicons name="trash-outline" size={19} color={c.danger} />
            </Pressable>
            <Pressable onPress={() => setSheet({ s, edit: false })} onLongPress={() => setSheet({ s, edit: false })} delayLongPress={350}
              accessibilityRole="button" accessibilityLabel="Scheduled message" accessibilityHint="Edit, send now or delete"
              style={({ pressed }) => ({ flexShrink: 1, maxWidth: "78%", backgroundColor: c.bubbleOut, borderRadius: 10, paddingHorizontal: 9, paddingTop: 6, paddingBottom: 4,
                borderWidth: 1, borderStyle: "dashed", borderColor: failed ? c.danger : c.accent + "99", opacity: pressed ? 0.6 : 0.85 })}>
              {note && (
                <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#e0a40026", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, marginBottom: 3 }}>
                  <Ionicons name="document-text-outline" size={11} color="#b88600" />
                  <Text style={{ fontSize: 11, fontWeight: "700", color: "#b88600" }}>Note</Text>
                </View>
              )}
              <T size={15} numberOfLines={3}style={t === null ? { fontStyle: "italic" } : undefined}>
                {t && s.attachments.length > 0 ? "📎 " : ""}{preview(s)}
              </T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", columnGap: 8, rowGap: 2, marginTop: 3 }}>
                {failed ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 1 }}>
                    <Ionicons name="alert-circle" size={13} color={c.danger} />
                    <Text style={{ fontSize: 11.5, color: c.danger, flexShrink: 1 }} numberOfLines={2}>Not sent: {s.error ?? "try again"}</Text>
                  </View>
                ) : (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                    <Ionicons name="time-outline" size={12} color={c.muted} />
                    <T size={11.5} muted>Sends {whenLabel(s.sendAt)}</T>
                  </View>
                )}
                {!!s.repeat?.length && (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                    <Ionicons name="repeat" size={13} color={c.muted} />
                    <T size={11.5} muted>{repeatLabel(s.repeat)}</T>
                  </View>
                )}
              </View>
            </Pressable>
            </View>
          );
        })}
      </ScrollView>
      {list.length > SHOW && (
        <Pressable onPress={() => setMore((x) => !x)} hitSlop={6} accessibilityRole="button" style={{ alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: 4, paddingTop: 5, paddingHorizontal: 4 }}>
          <Ionicons name={more ? "chevron-up" : "chevron-down"} size={14} color={c.accentStrong} />
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: c.accentStrong }}>{more ? "Show less" : `Show ${list.length - SHOW} more scheduled`}</Text>
        </Pressable>
      )}
      <Sheet open={!!sheet} onClose={() => setSheet(null)} title={editing ? "Edit scheduled message" : "Scheduled message"}>
        {sheet && !sheet.edit && (
          <View style={{ gap: 2 }}>
            <T size={14} muted numberOfLines={3}>{preview(sheet.s)}</T>
            <T size={12.5} muted={sheet.s.state !== "failed"} color={sheet.s.state === "failed" ? c.danger : undefined} style={{ marginBottom: 6 }}>
              {sheet.s.state === "failed" ? `Not sent: ${sheet.s.error ?? "try again"}` : `Sends ${whenLabel(sheet.s.sendAt)}`}
              {sheet.s.repeat?.length ? ` · ${repeatLabel(sheet.s.repeat)}` : ""}
            </T>
            {menuRow("create-outline", "Edit", () => startEdit(sheet.s))}
            {menuRow("send-outline", "Send now", () => { const s = sheet.s; setSheet(null); drop(s, "scheduled.sendNow", { now: "Sending…", done: "Sent" }); })}
            {menuRow("trash-outline", "Delete", () => askDelete(sheet.s), true)}
          </View>
        )}
        {editing && original !== null && (
          <TextInput value={text} onChangeText={setText} multiline maxLength={MAX_MESSAGE} placeholder="Message" placeholderTextColor={c.muted}
            style={{ color: c.text, fontSize: 15.5, minHeight: 80, maxHeight: 200, borderWidth: 1, borderColor: c.borderStrong, borderRadius: 14, padding: 10, textAlignVertical: "top" }} />
        )}
        {editing && <WheelPicker value={at} onChange={setAt} />}
        {editing && (repeatOff ? <RepeatOffNote why={repeatOff} /> : <RepeatField value={repeat} onChange={setRepeat} weekday={weekdayOf(at)} />)}
        {editing && (inFuture(at)
          ? <T size={12.5} muted style={{ textAlign: "center", marginBottom: -4 }}>Sends {whenLabel(at)}{days?.length ? `, ${repeatThen(days)}` : ""}</T>
          : <T size={12.5} color={c.danger} style={{ textAlign: "center", marginBottom: -4 }}>Pick a time in the future</T>)}
        {editing && <PillButton title="Save" disabled={!canSave} busy={busy} onPress={save} />}
        {editing && (
          <Pressable onPress={() => askDelete(editing)} disabled={busy} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 44, borderRadius: 999, backgroundColor: pressed ? c.card2 : undefined })}>
            <Ionicons name="trash-outline" size={18} color={c.danger} />
            <Text style={{ fontSize: 15, fontWeight: "600", color: c.danger }}>Delete scheduled message</Text>
          </Pressable>
        )}
      </Sheet>
    </View>
  );
}

type ScheduledChange = { text?: string; sendAt?: number; repeat?: number[] | null };
/** the toast after saving a change */
const savedToast = (s: ScheduledMessage, change: ScheduledChange) =>
  change.sendAt !== undefined || change.repeat !== undefined
    ? scheduledToast(change.sendAt ?? s.sendAt, change.repeat === undefined ? s.repeat : change.repeat)
    : "Scheduled message updated";
/** repeat for scheduled.edit: the days (with this phone's time zone) or null to stop repeating; nothing when unchanged */
const repeatEdit = (change: ScheduledChange) =>
  change.repeat === undefined ? {} : change.repeat?.length ? repeatPayload({ repeat: change.repeat }) : { repeat: null };

/**
 * For personal chats and groups (end-to-end encrypted when the chat is): the words of a scheduled message (opened on
 * this phone) and saving a change (an encrypted one gets a new envelope with the same files, a plain one stays plain).
 */
export function scheduledE2E(e2e: ReturnType<typeof useE2E>, act: ReturnType<typeof useStore>["act"]) {
  const textOf = (s: ScheduledMessage) => (s.e2e ? openMessage(s.id, s.e2e, e2e.me)?.text ?? null : s.text);
  const onSave = async (s: ScheduledMessage, change: ScheduledChange) => {
    const payload: Record<string, unknown> = { id: s.id, ...repeatEdit(change) };
    if (change.sendAt !== undefined) payload.sendAt = change.sendAt;
    if (change.text !== undefined) {
      if (s.e2e) Object.assign(payload, await e2e.sealFor(change.text, filesOf(openMessage(s.id, s.e2e, e2e.me), s.attachments)));
      else payload.text = change.text;
    }
    await act("scheduled.edit", payload, savedToast(s, change));
  };
  return { textOf, onSave };
}

/** Plain chats (the inbox, the customer's chat with our team). */
export const plainSave = (act: ReturnType<typeof useStore>["act"]) => (s: ScheduledMessage, change: ScheduledChange) => {
  // undefined fields are left out of the request
  return act("scheduled.edit", { id: s.id, text: change.text, sendAt: change.sendAt, ...repeatEdit(change) }, savedToast(s, change));
};
