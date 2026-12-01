"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { AlertCircle, Check, Clock, FileText, Loader2, Pencil, Repeat, SendHorizontal, Trash2, X } from "lucide-react";
import type { ScheduledKind, ScheduledMessage } from "@/lib/types";
import { onScheduledChange, useStore } from "@/lib/client/store";
import { Modal } from "./ui";
import { MAX_MESSAGE, plain } from "@/lib/chatFormat";

/** a scheduled time must be at least this far ahead (the server says the same) */
export const MIN_AHEAD_MS = 10_000;
/** messages can be scheduled up to 14 days ahead: today and the next 13 days (the server says the same) */
export const MAX_DAYS = 14;
/** midnight starting the first day that's too far (today + 14), in this browser's zone */
const tooFarFrom = (now: number) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + MAX_DAYS).getTime(); };
/** what's wrong with a picked time, or null when it can be scheduled */
const timeError = (at: number, now: number) =>
  !Number.isFinite(at) ? "Pick a date and time"
    : at < now + MIN_AHEAD_MS ? "Pick a time in the future"
      : at >= tooFarFrom(now) ? `You can schedule up to ${MAX_DAYS} days ahead`
        : null;

const versionOf = (s: unknown) => (s as { db?: { version?: number }; version?: number } | null)?.db?.version ?? (s as { version?: number } | null)?.version ?? 0;

/**
 * Your scheduled messages in one chat (kind + target), refreshed whenever anything changes (the server bumps your
 * version when one is added, changed, cancelled or sent). `targetId` null: the chat doesn't exist yet → nothing.
 */
export function useScheduled(kind: ScheduledKind, targetId: string | null | undefined) {
  const { state } = useStore();
  const version = versionOf(state);
  const [items, setItems] = useState<ScheduledMessage[]>([]);
  const key = targetId === null || targetId === undefined ? null : `${kind}:${targetId}`;
  const load = useCallback(async () => {
    if (key === null) { setItems([]); return; }
    try {
      const r = await fetch(`/api/scheduled?kind=${kind}&target=${encodeURIComponent(targetId ?? "")}`, { cache: "no-store" });
      if (r.ok) setItems(((await r.json()) as { scheduled?: ScheduledMessage[] }).scheduled ?? []);
      else if (r.status === 404) setItems([]); // demo server without the backend
    } catch { /* offline: keep what we have */ }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setItems([]); }, [key]);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => onScheduledChange(() => { void load(); }), [load]);
  // a message going out at its time: look again just after it (live updates do too; this covers a missed one)
  const next = items.filter((s) => s.state === "scheduled").reduce((m, s) => Math.min(m, s.sendAt), Infinity);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const t = setTimeout(load, Math.max(1500, next - Date.now() + 2500));
    return () => clearTimeout(t);
  }, [next, load]);
  return { items, reload: load };
}

const pad = (n: number) => String(n).padStart(2, "0");
const inAnHour = () => Math.ceil((Date.now() + 3_600_000) / 300_000) * 300_000;

/** "Today, 6:00 pm" · "Tomorrow, 9:00 am" · "Mon 2 Dec, 9:00 am" */
export function whenLabel(ms: number) {
  const d = new Date(ms);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - day.getTime()) / 86_400_000);
  const t = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (diff === 0) return `Today, ${t}`;
  if (diff === 1) return `Tomorrow, ${t}`;
  return `${d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) })}, ${t}`;
}

// ---- repeat days ----

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];
const clean = (days: number[]) => [...new Set(days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);

/** "Every day" · "Weekdays" · "Weekends" · "Every Mon" · "Mon, Wed, Fri" */
export function repeatLabel(days: number[]) {
  const d = clean(days);
  if (d.length === 7) return "Every day";
  if (d.join() === "1,2,3,4,5") return "Weekdays";
  if (d.join() === "0,6") return "Weekends";
  if (d.length === 1) return `Every ${DAY[d[0]]}`;
  return d.map((x) => DAY[x]).join(", ");
}

/** the tail of "Sends Today, 6:00 pm, then every Mon, Wed" */
function thenLabel(days: number[]) {
  const l = repeatLabel(days);
  if (l === "Weekdays") return "every weekday";
  if (l === "Weekends") return "every Sat and Sun";
  return l.startsWith("Every ") ? `every ${l.slice(6)}` : `every ${l}`;
}

/** this browser's time zone (the server repeats in it); undefined if the browser can't say */
export function localTz(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

/** extra fields for scheduled.create: the repeat days and the zone they follow (nothing for a one-off) */
export function repeatPayload(opts?: { repeat?: number[] }): { repeat?: number[]; tz?: string } {
  if (!opts?.repeat?.length) return {};
  const tz = localTz();
  return { repeat: clean(opts.repeat), ...(tz ? { tz } : {}) };
}

/** extra fields for scheduled.edit: undefined = unchanged, [] / null = stop repeating */
export function repeatEditPayload(repeat: number[] | null | undefined): { repeat?: number[] | null; tz?: string } {
  if (repeat === undefined) return {};
  if (!repeat?.length) return { repeat: null };
  return repeatPayload({ repeat });
}

/** "Scheduled for Today, 6:00 pm" or "Scheduled: Every Mon, from Today, 6:00 pm" (`what` e.g. "Note scheduled") */
export function scheduledToast(sendAt: number, repeat?: number[] | null, what = "Scheduled") {
  return repeat?.length ? `${what}: ${repeatLabel(repeat)}, from ${whenLabel(sendAt)}` : `${what} for ${whenLabel(sendAt)}`;
}

/** the toast after saving an edit; `was` is the message before it, so a new time on a repeating one still says it repeats */
export function editToast(change: { sendAt?: number; repeat?: number[] | null }, was?: ScheduledMessage) {
  if (change.sendAt) return scheduledToast(change.sendAt, change.repeat === undefined ? was?.repeat : change.repeat);
  if (change.repeat !== undefined) return change.repeat?.length ? `Repeats: ${repeatLabel(change.repeat)}` : "Won't repeat any more";
  return "Scheduled message updated";
}

type RepeatMode = "never" | "daily" | "weekdays" | "weekly" | "custom";
const sameDays = (a: number[] | null | undefined, b: number[] | null | undefined) => clean(a ?? []).join() === clean(b ?? []).join();

/** the days a choice means; "weekly" follows the weekday of the picked time */
function daysFor(mode: RepeatMode, custom: number[], at: number): number[] | undefined {
  if (mode === "daily") return [0, 1, 2, 3, 4, 5, 6];
  if (mode === "weekdays") return [1, 2, 3, 4, 5];
  if (mode === "weekly") return Number.isFinite(at) ? [new Date(at).getDay()] : undefined;
  if (mode === "custom") return clean(custom);
  return undefined;
}

/** the choice that shows a saved repeat */
function modeOf(repeat: number[] | undefined, at: number): { mode: RepeatMode; custom: number[] } {
  const d = clean(repeat ?? []);
  if (!d.length) return { mode: "never", custom: [] };
  if (d.length === 7) return { mode: "daily", custom: d };
  if (d.join() === "1,2,3,4,5") return { mode: "weekdays", custom: d };
  if (d.length === 1 && Number.isFinite(at) && d[0] === new Date(at).getDay()) return { mode: "weekly", custom: d };
  return { mode: "custom", custom: d };
}

/** why this message can't repeat (the server refuses these), or null when it can */
export const repeatBlocked = (m: { e2e?: unknown; viewOnce?: boolean }) =>
  m.e2e ? "Repeat isn't available in end-to-end encrypted chats" : m.viewOnce ? "View-once photos and videos can't repeat" : null;

function RepeatOffNote({ why }: { why: string }) {
  return <p className="flex items-center gap-1.5 text-[12.5px] text-[var(--muted)]"><Repeat size={13} /> {why}</p>;
}

// ---- the compact "Schedule message" popup: Date and time, Repeat, a round send button ----

/** "YYYY-MM-DD" / "HH:MM" of a moment in this browser's zone, and back */
const dateStr = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeStr = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const join = (date: string, time: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return NaN;
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
};

/** the time now, ticking while `on` (so "in the future" stays true while the popup is open) */
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** a small white card with ✕ and a title (WhatsApp-web style), closing on Escape or a click outside */
function Popup({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 px-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} className="animate-pop w-full max-w-[400px] rounded-lg bg-[var(--panel-solid)] shadow-[0_2px_5px_rgba(0,0,0,0.26),0_8px_24px_rgba(0,0,0,0.16)]">
        <header className="flex items-center gap-4 px-5 pt-4 pb-2">
          <button type="button" onClick={onClose} aria-label="Close" className="-ml-1 rounded-full p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={20} /></button>
          <h2 className="text-[16px] font-medium">{title}</h2>
        </header>
        <div className="px-5 pb-4">{children}</div>
      </div>
    </div>
  );
}

const lineInput = "w-full min-w-0 border-0 border-b border-[var(--border-strong)] bg-transparent px-0 py-1.5 text-[15px] text-[var(--text)] outline-none focus:border-b-2 focus:border-[var(--accent)] [color-scheme:light] dark:[color-scheme:dark]";

/** "Date and time": a date and a time side by side, underlined, with the browser's own pickers */
function DateTimeRow({ date, time, setDate, setTime, error }: { date: string; time: string; setDate: (v: string) => void; setTime: (v: string) => void; error?: string | null }) {
  return (
    <div>
      <div className="mb-1 text-[13px] text-[var(--muted)]">Date and time</div>
      <div className="flex gap-4">
        <input type="date" aria-label="Date" value={date} min={dateStr(Date.now())} max={dateStr(tooFarFrom(Date.now()) - 1)} onChange={(e) => setDate(e.target.value)} className={lineInput} />
        <input type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} className={lineInput} />
      </div>
      {error && <p className="mt-1.5 text-[12.5px] text-[var(--danger)]">{error}</p>}
    </div>
  );
}

/** Repeat as one compact line: a select (Never / Every day / Weekdays / Every Tue / Custom) and, for Custom, day circles */
function RepeatLine({ mode, custom, at, onMode, onCustom }: {
  mode: RepeatMode; custom: number[]; at: number; onMode: (m: RepeatMode) => void; onCustom: (d: number[]) => void;
}) {
  const weekday = Number.isFinite(at) ? new Date(at).getDay() : new Date().getDay();
  return (
    <div className="mt-4">
      <label className="flex items-center gap-2 text-[13px] text-[var(--muted)]">
        <Repeat size={15} /> Repeat
        <select value={mode} aria-label="Repeat"
          onChange={(e) => {
            const m = e.target.value as RepeatMode;
            // Custom starts from what was chosen (or the picked day), so it never starts empty
            if (m === "custom" && mode !== "custom") onCustom(daysFor(mode, custom, at) ?? [weekday]);
            onMode(m);
          }}
          className="ml-auto rounded-md border-0 bg-transparent py-1 pr-1 text-[14px] text-[var(--text)] outline-none hover:bg-[var(--hover)] focus:ring-2 focus:ring-[var(--accent)]/30">
          <option value="never">Never</option>
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekly">Every {DAY[weekday]}</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {mode === "custom" && (
        <div className="mt-2 flex justify-between gap-1">
          {DAY_LETTER.map((l, d) => {
            const on = custom.includes(d);
            return (
              <button key={d} type="button" aria-pressed={on} aria-label={DAY[d]} title={on && custom.length === 1 ? "At least one day stays on" : DAY[d]}
                onClick={() => { if (on && custom.length === 1) return; onCustom(clean(on ? custom.filter((x) => x !== d) : [...custom, d])); }}
                className={`flex h-8 w-8 items-center justify-center rounded-full border text-[12.5px] font-semibold transition ${on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)]"}`}>
                {l}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** the round button at the bottom right (send, or ✓ when saving an edit) */
function RoundButton({ disabled, busy, onClick, label, children }: { disabled?: boolean; busy?: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-label={label} title={label}
      className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_1px_3px_rgba(0,0,0,0.25)] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45">
      {busy ? <Loader2 size={20} className="animate-spin" /> : children}
    </button>
  );
}

/** the hint at the bottom left: "Sends Today, 6:00 pm, then every Mon" */
const sendsHint = (at: number, days?: number[] | null) => `Sends ${whenLabel(at)}${days?.length ? `, then ${thenLabel(days)}` : ""}`;

/**
 * "Schedule message": a small popup with Date and time, Repeat, and a round send button (WhatsApp-web style).
 * `repeatOff`: why repeating isn't offered here (shown instead of Repeat).
 */
export function SchedulePicker({ open, onClose, onPick, initial, title = "Schedule message", action = "Schedule", repeatOff }: {
  open: boolean; onClose: () => void; onPick: (sendAt: number, repeat?: number[]) => Promise<unknown>; initial?: number; title?: string; action?: string; repeatOff?: string | null;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<RepeatMode>("never");
  const [custom, setCustom] = useState<number[]>([]);
  const now = useNow(open);
  useEffect(() => {
    if (!open) return;
    const t = initial ?? inAnHour();
    setDate(dateStr(t)); setTime(timeStr(t));
    setMode("never"); setCustom([]);
  }, [open, initial]);
  const at = join(date, time);
  const days = repeatOff ? undefined : daysFor(mode, custom, at);
  const error = timeError(at, now);
  const go = async () => {
    if (busy || error) return;
    setBusy(true);
    try { await onPick(at, days); onClose(); } catch { /* the store showed the error */ } finally { setBusy(false); }
  };
  return (
    <Popup open={open} onClose={onClose} title={title}>
      <DateTimeRow date={date} time={time} setDate={setDate} setTime={setTime} error={date && time ? error : null} />
      {repeatOff ? <div className="mt-4"><RepeatOffNote why={repeatOff} /></div> : <RepeatLine mode={mode} custom={custom} at={at} onMode={setMode} onCustom={setCustom} />}
      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="pb-1 text-[12.5px] text-[var(--muted)]">{error ? "" : sendsHint(at, days)}</p>
        <RoundButton disabled={!!error || busy} busy={busy} onClick={go} label={action}><SendHorizontal size={22} /></RoundButton>
      </div>
    </Popup>
  );
}

/** how many bubbles show before "Show N more" */
const SHOWN = 3;

/**
 * Your scheduled messages in this chat, shown like the app (and WhatsApp): faded outgoing bubbles at the bottom of the
 * chat, just above the composer, each with when it sends (and how it repeats). Click one: a sheet with Edit (words,
 * time, repeat), Send now, Delete. `textOf` gives the words (an encrypted one is opened in the browser); `onSave` sends the change.
 */
export function ScheduledBar({ items, textOf, onSave }: {
  items: ScheduledMessage[];
  textOf: (s: ScheduledMessage) => string | null;
  onSave: (s: ScheduledMessage, change: { text?: string; sendAt?: number; repeat?: number[] | null }) => Promise<unknown>;
}) {
  const { act, toast } = useStore();
  const [more, setMore] = useState(false);
  // cancelled / sent now from here: hidden at once (the list itself refreshes a moment later), shown again if refused
  const [gone, setGone] = useState<string[]>([]);
  // the sheet: the menu for one message, or editing it
  const [sheet, setSheet] = useState<{ s: ScheduledMessage; edit: boolean } | null>(null);
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [mode, setMode] = useState<RepeatMode>("never");
  const [custom, setCustom] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const now = useNow(!!sheet?.edit);
  // the message to show: right away (`now`, e.g. "Sending…") and/or when the server confirms (`done`)
  const drop = (s: ScheduledMessage, type: string, msg: { now?: string; done?: string }) => {
    setSheet(null);
    if (gone.includes(s.id)) return;
    // "Send now" on a repeating one sends a copy; it stays scheduled (the server moves it on if its time has passed)
    const keep = type === "scheduled.sendNow" && !!s.repeat?.length;
    if (!keep) setGone((g) => [...g, s.id]);
    if (msg.now) toast(msg.now);
    act(type, { id: s.id }, msg.done).catch(() => setGone((g) => g.filter((x) => x !== s.id)));
  };
  /** delete, after a yes */
  const askDelete = (s: ScheduledMessage) => {
    const q = s.repeat?.length ? "Delete this repeating message? It won't be sent again." : "Delete this scheduled message? It won't be sent.";
    if (window.confirm(q)) drop(s, "scheduled.cancel", { now: "Scheduled message deleted" });
  };
  // a failed one needs attention: it comes first; then the soonest
  const list = items.filter((s) => !gone.includes(s.id))
    .sort((a, b) => (a.state === "failed" ? 0 : 1) - (b.state === "failed" ? 0 : 1) || a.sendAt - b.sendAt);
  if (!list.length && !sheet) return null;

  const editing = sheet?.edit ? sheet.s : null;
  const startEdit = (s: ScheduledMessage) => {
    const t = s.state === "failed" || s.sendAt < Date.now() + 60_000 ? inAnHour() : s.sendAt;
    setText(textOf(s) ?? ""); setDate(dateStr(t)); setTime(timeStr(t));
    // a saved "Every Mon" shows as Custom with Mon on: "Every <day>" follows the date, so a new date
    // (a failed one starts at now + 1 hour) would quietly move the repeat to another day
    const m = modeOf(s.repeat, s.sendAt);
    setMode(m.mode === "weekly" ? "custom" : m.mode); setCustom(m.custom);
    setSheet({ s, edit: true });
  };
  const at = join(date, time);
  // an encrypted / view-once one can't repeat: its repeat (none) is left as it is
  const repeatOff = editing ? repeatBlocked(editing) : null;
  const days = repeatOff ? editing?.repeat : daysFor(mode, custom, at);
  const original = editing ? textOf(editing) : null;
  const editError = editing ? timeError(at, now) : null;
  const canSave = !!editing && !editError && (original === null || !!text.trim() || editing.attachments.length > 0);
  const save = async () => {
    if (!editing || !canSave || busy) return;
    setBusy(true);
    try {
      // only what changed: the repeat goes as days, or null when switched to Never
      await onSave(editing, {
        ...(original !== null && text.trim() !== original.trim() ? { text: text.trim() } : {}),
        ...(at !== editing.sendAt || editing.state === "failed" ? { sendAt: at } : {}),
        ...(!sameDays(days, editing.repeat) ? { repeat: days?.length ? days : null } : {}),
      });
      setSheet(null);
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  const shown = more ? list : list.slice(0, SHOWN);
  const preview = (s: ScheduledMessage) => {
    const t = textOf(s);
    return t === null ? "🔒 Encrypted message" : t ? plain(t) : `📎 ${s.attachments.length} attachment${s.attachments.length > 1 ? "s" : ""}`;
  };
  const menuRow = (Icon: typeof Pencil, label: string, onClick: () => void, danger?: boolean) => (
    <button type="button" onClick={onClick}
      className={`flex w-full items-center gap-3.5 rounded-[10px] px-1 py-3 text-left text-[15.5px] hover:bg-[var(--hover)] ${danger ? "text-[var(--danger)]" : ""}`}>
      <Icon size={21} /> {label}
    </button>
  );
  return (
    <div className="shrink-0">
      {list.length > 0 && (
        <div className="px-[3%] pt-1 pb-1.5">
          <div className="scroll-thin flex max-h-[25vh] flex-col gap-1.5 overflow-y-auto">
            {shown.map((s) => {
              const t = textOf(s);
              const failed = s.state === "failed";
              return (
                <div key={s.id} className="flex items-center justify-end gap-0.5">
                {/* Edit and Delete right beside the bubble (a click on the bubble still offers Send now too) */}
                <button type="button" onClick={() => startEdit(s)} aria-label="Edit scheduled message" title="Edit"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"><Pencil size={16} /></button>
                <button type="button" onClick={() => askDelete(s)} aria-label="Delete scheduled message" title="Delete"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--danger)] hover:bg-[var(--hover)]"><Trash2 size={16} /></button>
                <button type="button" onClick={() => setSheet({ s, edit: false })} aria-label="Scheduled message: edit, send now or delete"
                  className={`min-w-0 max-w-[78%] rounded-[10px] border border-dashed bg-[var(--bubble-out)] px-[9px] pt-1.5 pb-1 text-left opacity-85 transition hover:opacity-100 active:opacity-60 ${failed ? "border-[var(--danger)]" : "border-[var(--accent)]/60"}`}>
                  {s.audience === "internal" && (
                    <span className="mb-[3px] inline-flex items-center gap-[3px] rounded-md bg-[#e0a40026] px-1.5 py-px text-[11px] font-bold text-[#b88600]"><FileText size={11} /> Note</span>
                  )}
                  <div className={`line-clamp-3 break-words whitespace-pre-wrap text-[15px] leading-[20px] ${t === null ? "italic" : ""}`}>
                    {t && s.attachments.length > 0 ? "📎 " : ""}{preview(s)}
                  </div>
                  <div className="mt-[3px] flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
                    {failed ? (
                      <span className="flex items-center gap-[3px] text-[var(--danger)]"><AlertCircle size={13} /> Not sent: {s.error ?? "try again"}</span>
                    ) : (
                      <span className="flex items-center gap-[3px]"><Clock size={12} /> Sends {whenLabel(s.sendAt)}</span>
                    )}
                    {!!s.repeat?.length && <span className="flex items-center gap-[3px]"><Repeat size={13} /> {repeatLabel(s.repeat)}</span>}
                  </div>
                </button>
                </div>
              );
            })}
          </div>
          {list.length > SHOWN && (
            <button type="button" onClick={() => setMore((x) => !x)}
              className="ml-auto flex items-center gap-1 px-1 pt-[5px] text-[12.5px] font-semibold text-[var(--accent-strong)] hover:underline">
              {more ? "Show less" : `Show ${list.length - SHOWN} more scheduled`}
            </button>
          )}
        </div>
      )}
      <Modal open={!!sheet} onClose={() => setSheet(null)} title={editing ? "Edit scheduled message" : "Scheduled message"}>
        {sheet && !sheet.edit && (
          <div className="space-y-0.5">
            <p className="line-clamp-3 text-[14px] text-[var(--muted)]">{preview(sheet.s)}</p>
            <p className={`mb-1.5 text-[12.5px] ${sheet.s.state === "failed" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
              {sheet.s.state === "failed" ? `Not sent: ${sheet.s.error ?? "try again"}` : `Sends ${whenLabel(sheet.s.sendAt)}`}
              {sheet.s.repeat?.length ? ` · ${repeatLabel(sheet.s.repeat)}` : ""}
            </p>
            {menuRow(Pencil, "Edit", () => startEdit(sheet.s))}
            {menuRow(SendHorizontal, "Send now", () => drop(sheet.s, "scheduled.sendNow", { now: "Sending…", done: "Sent" }))}
            {menuRow(Trash2, "Delete", () => askDelete(sheet.s), true)}
          </div>
        )}
        {editing && (
          <div className="space-y-4">
            {original !== null && (
              <textarea value={text} maxLength={MAX_MESSAGE} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message"
                className="min-h-20 max-h-[200px] w-full rounded-[14px] border border-[var(--border-strong)] bg-transparent p-2.5 text-[15.5px] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]" />
            )}
            <DateTimeRow date={date} time={time} setDate={setDate} setTime={setTime}
              error={editError} />
            {repeatOff ? <RepeatOffNote why={repeatOff} /> : <RepeatLine mode={mode} custom={custom} at={at} onMode={setMode} onCustom={setCustom} />}
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12.5px] text-[var(--muted)]">{editError ? "" : sendsHint(at, days)}</p>
                <button type="button" disabled={busy} onClick={() => askDelete(editing)}
                  className="-ml-2 mt-1 flex items-center gap-1.5 rounded-full px-2 py-1 text-[13.5px] font-medium text-[var(--danger)] hover:bg-[var(--hover)] disabled:opacity-45">
                  <Trash2 size={15} /> Delete
                </button>
              </div>
              <RoundButton disabled={!canSave || busy} busy={busy} onClick={save} label="Save"><Check size={22} /></RoundButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
