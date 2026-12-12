"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BellOff, BellRing, CalendarDays, Check, ChevronDown, ChevronRight, Eye, EyeOff, FileText, Folder, KeyRound, ListTodo, Lock, LockOpen, Plus, Search, Send, ShieldAlert, Trash2, UserPlus, X } from "lucide-react";
import { useStore } from "@/lib/client/store";
import type { Task, TaskPerson, TodoNote } from "@/lib/types";
import { REPEAT_LABEL, UNITS, repeatText, type Repeat, type RepeatUnit } from "@/lib/recurrence";
import { byDue, dueText, isOverdue, localDate, planTaskNotifications, repeatLabel, SECTION_TITLE, sectionOf, timeText, tz, type Section } from "@/lib/tasks";
import { Button, Field, Modal, inputCls } from "./ui";
import { ask } from "@/components/Confirm";
import { useTodoLock, type OpenTask } from "@/lib/client/todoLock";
import { TODO_MIN_PASSWORD, lockedText } from "@/lib/todoLock";
import { NoteFormattingFrame, type NoteFormattingChange } from "../mobile/src/components/NoteFormattingFrame";
import { plainToHtml } from "../mobile/src/lib/noteDraft";

type Filter = "all" | "today" | "default" | "given" | string;
const ORDER: Section[] = ["overdue", "today", "tomorrow", "later", "nodate"];
const todayStr = () => localDate(0);

/** ☑ button (next to ⏰) — opens My To-Do; the badge counts new to-dos waiting for your OK + tasks due today / overdue. */
export function TodoButton({ className = "p-2", label }: { className?: string; label?: boolean }) {
  const { state } = useStore();
  const [open, setOpen] = useState(false);
  const n = (state?.tasks ?? []).filter((t) => t.audience === "me" && (t.status === "pending" || (!t.done && !!t.dueDate && t.dueDate <= todayStr()))).length;
  return (
    <>
      <button onClick={() => setOpen(true)} title="My To-Do" aria-label={n ? `To-Do, ${n} due` : "To-Do"}
        className={`relative flex items-center gap-1.5 text-[var(--muted)] hover:bg-[var(--hover)] ${label ? "rounded-[14px] text-[12.5px] font-medium" : "rounded-full"} ${className}`}>
        <ListTodo size={17} />{label && <span>To-Do</span>}
        {n > 0 && <span className={`${label ? "" : "absolute -top-0.5 -right-0.5 "}min-w-[16px] rounded-full bg-[var(--accent)] px-1 text-center text-[10px] font-bold leading-4 text-white`}>{n}</span>}
      </button>
      {/* The glass header creates a containing block for fixed-position dialogs. */}
      {open && createPortal(<TodoPanel onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function TodoPanel({ onClose }: { onClose: () => void }) {
  const { state, act, now, toast } = useStore();
  const [tab, setTab] = useState<"Tasks" | "Notes">("Tasks");
  const [noteEditor, setNoteEditor] = useState<{ note?: TodoNote; taskId?: string } | null>(null);
  const [legacyListId, setLegacyListId] = useState<string | null>(null);
  const notes = state?.todoNotes ?? [];
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [edit, setEdit] = useState<Task | "new" | "batch" | null>(null);
  const [newList, setNewList] = useState<string | null>(null);

  const lk = useTodoLock();
  const [gate, setGate] = useState<{ then?: () => Promise<void>; lock?: boolean } | null>(null); // the password dialog, and what to do once unlocked
  const [pwSettings, setPwSettings] = useState(false);
  const all = lk.tasks;
  const secretIds = useMemo(() => new Set(lk.lists.filter((l) => l.secret).map((l) => l.id)), [lk.lists]);
  const tasks = useMemo(() => all.filter((t) => t.audience === "me" && t.status !== "pending" && !t.enc && !secretIds.has(t.listId ?? "")), [all, secretIds]);
  const incoming = useMemo(() => all.filter((t) => t.status === "pending"), [all]);
  const given = state?.assignedTasks ?? [];
  const lists = lk.lists.filter((l) => !l.secret);
  const legacyLists = lk.lists.filter((l) => l.secret);
  const legacyTasks = all.filter((t) => t.enc && !secretIds.has(t.listId ?? ""));
  const legacyList = legacyLists.find((l) => l.id === legacyListId);
  const openNote = (note: TodoNote) => {
    const open = async () => {
      const opened = lk.openNote(note);
      if (opened) setNoteEditor({ note: opened });
      else lk.lock();
    };
    if (note.enc) setGate({ then: open });
    else void open();
  };
  const changeTab = (next: "Tasks" | "Notes") => {
    setLegacyListId(null);
    lk.lock();
    setTab(next);
  };
  const listName = (id?: string) => (id ? lists.find((l) => l.id === id)?.name ?? "Default" : "Default");
  const isList = filter !== "all" && filter !== "today" && filter !== "default" && filter !== "given";
  const curList = isList ? lists.find((l) => l.id === filter) : undefined;
  // the password is asked every time a locked to-do is opened: closing it (or this panel) locks again
  const lockRef = useRef(lk.lock);
  lockRef.current = lk.lock;
  useEffect(() => () => lockRef.current(), []);
  const openTask = (t: OpenTask) => { if (t.enc && !lk.isUnlocked()) setGate({ then: async () => { if (lk.isUnlocked()) setEdit(t); } }); else setEdit(t); };
  // the to-do being edited got locked again (e.g. "Lock now") or is gone (deleted, or a password reset): close it
  useEffect(() => { if (edit && edit !== "new" && edit !== "batch") { const cur = lk.tasks.find((x) => x.id === edit.id); if (!cur || cur.locked) setEdit(null); } }, [edit, lk.tasks]);
  /** a to-do locked on its own locks again when its editor closes (also one just saved locked); an open locked list stays open */
  const closeEditor = (savedLocked = false) => {
    const solo = !!edit && edit !== "new" && edit !== "batch" && !!edit.enc && !secretIds.has(edit.listId ?? "");
    setEdit(null);
    if (solo || (savedLocked && !legacyListId)) lk.lock();
  };
  const sections = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const hit = (t: Task) => !needle || `${t.title} ${t.note ?? ""} ${t.ownerName}`.toLowerCase().includes(needle);
    const out: { key: string; title: string; kind: "task" | "pending" | "given"; data: Task[]; count: number }[] = [];
    if (filter === "given") {
      const groups: [string, string, (t: Task) => boolean][] = [
        ["g-wait", "Waiting for OK", (t) => t.status === "pending"],
        ["g-open", "Accepted", (t) => t.status === "accepted" && !t.done],
        ["g-done", "Finished", (t) => t.status === "accepted" && t.done],
        ["g-no", "Declined", (t) => t.status === "declined"],
      ];
      for (const [key, title, f] of groups) {
        const data = given.filter((t) => hit(t) && f(t));
        if (data.length) out.push({ key, title, kind: "given", data, count: data.length });
      }
      return out;
    }
    const inc = incoming.filter(hit);
    if (inc.length) out.push({ key: "incoming", title: "New for you — accept?", kind: "pending", data: inc, count: inc.length });
    const shown = tasks.filter((t) => hit(t) && (filter === "all" || (filter === "today" ? !t.done && !!t.dueDate && t.dueDate <= todayStr() : filter === "default" ? !t.listId : t.listId === filter)));
    for (const s of ORDER) {
      const data = shown.filter((t) => sectionOf(t, now) === s).sort(byDue);
      if (data.length) out.push({ key: s, title: SECTION_TITLE[s], kind: "task", data, count: data.length });
    }
    const done = shown.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    if (done.length) out.push({ key: "done", title: SECTION_TITLE.done, kind: "task", data: showDone ? done : [], count: done.length });
    return out;
  }, [tasks, incoming, given, filter, q, now, showDone]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;

  const toggle = async (t: Task) => {
    const r = (await act("task.done", { id: t.id, done: !t.done }).catch(() => null)) as { next?: string | null } | null;
    if (r?.next) toast(`Done — next on ${dueText({ ...t, dueDate: r.next })}`);
  };
  const respond = (t: Task, accept: boolean) => act("task.respond", { id: t.id, accept }, accept ? "Accepted — it's in your to-do" : "Declined").catch(() => {});
  /** a to-do someone gave you: turn its notifications off (it stays in your list) or back on */
  // shown at once (the saved state takes a few seconds to come back); dropped when that state arrives or the call fails
  const [muting, setMuting] = useState<Record<string, boolean>>({});
  const isMuted = (t: Task) => muting[t.id] ?? !!t.muted;
  useEffect(() => setMuting((m) => {
    const left = Object.fromEntries(Object.entries(m).filter(([id, v]) => !!all.find((t) => t.id === id)?.muted !== v)); // still waiting for the saved state
    return Object.keys(left).length === Object.keys(m).length ? m : left;
  }), [all]);
  const mute = (t: Task, muted: boolean) => {
    setMuting((m) => ({ ...m, [t.id]: muted }));
    act("task.mute", { id: t.id, muted }, muted ? "Notifications off for this to-do" : "Notifications on again")
      .catch(() => setMuting((m) => { const { [t.id]: _, ...rest } = m; return rest; }));
  };
  const takeBack = async (t: Task) => { if (await ask({ title: `Take “${t.title}” back?`, message: `It will be removed from ${t.ownerName}'s list.`, ok: "Take back", danger: true })) act("task.delete", { id: t.id }, "Taken back").catch(() => {}); };
  const addList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = (newList ?? "").trim();
    if (!name) return;
    const id = await act("list.save", { name }, "List added").catch(() => null);
    if (typeof id === "string") setFilter(id);
    setNewList(null);
  };
  const deleteList = async () => {
    const message = "Its tasks move to Default.";
    if (await ask({ title: `Delete the list “${listName(filter)}”?`, message, ok: "Delete", danger: true })) act("list.delete", { id: filter }, "List deleted").then(() => setFilter("all")).catch(() => {});
  };
  const clearDone = async () => { if (await ask({ title: "Delete your completed tasks?", ok: "Delete", danger: true })) act("task.clearDone", {}, "Completed tasks cleared").catch(() => {}); };

  const taskRow = (t: Task) => {
    const late = isOverdue(t, now);
    const due = t.dueDate ? dueText(t) : "";
    const meta = [repeatLabel(t), t.assignedBy ? `From ${t.assignedByName}` : t.listId && listName(t.listId), isMuted(t) && "Notifications off"].filter(Boolean).join(" · ");
    const title = (t as OpenTask).locked ? "Locked to-do" : t.title;
    const linked = notes.filter((n) => n.taskId === t.id);
    const canMute = !!t.assignedBy && t.status === "accepted" && !t.done;
    return (
      <li key={t.id} className="flex items-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--panel-solid)] px-2 transition-colors hover:border-[var(--border-strong)]">
        <button onClick={() => toggle(t)} role="checkbox" aria-checked={t.done} aria-label={`Done: ${title}`}
          className="grid size-10 shrink-0 place-items-center rounded-xl hover:bg-[var(--hover)]">
          <span className={`grid size-5 place-items-center rounded-md border ${t.done ? "border-[var(--accent-strong)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--muted)]"}`}>
          {t.done && <Check size={14} strokeWidth={3} />}
          </span>
        </button>
        <button onClick={() => openTask(t as OpenTask)} aria-label={`Open ${title}`} className="group flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-2.5 text-left hover:bg-[var(--hover)]">
          <span className="min-w-0 flex-1">
            <span className={`flex items-center gap-1.5 text-sm font-semibold ${t.done ? "text-[var(--muted)] line-through" : ""}`}>{t.enc && <Lock size={13} className="shrink-0 text-[var(--muted)]" aria-hidden="true" />}<span className="break-words [overflow-wrap:anywhere]">{title}</span></span>
            {(due || meta) && <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
              {due && <span className={`inline-flex items-center gap-1 ${late ? "font-medium text-rose-600 dark:text-rose-400" : ""}`}><CalendarDays size={12} aria-hidden="true" />{due}</span>}
              {meta && <span>{meta}</span>}
            </span>}
          </span>
          <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-[var(--muted)] group-hover:text-[var(--accent-strong)]" />
        </button>
        {!t.enc && t.ownerId === state.me.id && <span className="flex shrink-0 flex-col items-stretch gap-1 py-1.5">
          {linked.length ? linked.map((note) => (
            <button key={note.id} onClick={() => openNote(note)} aria-label={note.enc ? "Open locked note" : "Open note"} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--accent-strong)] hover:bg-[var(--hover)]">
              {note.enc ? <Lock size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}<span className="hidden md:inline">Open note</span>
            </button>
          )) : (
            <button onClick={() => setNoteEditor({ taskId: t.id })} aria-label="Add note" className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--accent-strong)]"><Plus size={14} aria-hidden="true" /><span className="hidden md:inline">Add note</span></button>
          )}
        </span>}
        {canMute && (
          <button onClick={() => mute(t, !isMuted(t))} title={isMuted(t) ? "Turn notifications back on" : "Turn notifications off for this to-do"}
            aria-label={isMuted(t) ? "Turn notifications on" : "Turn notifications off"} aria-pressed={isMuted(t)}
            className={`shrink-0 rounded-full p-1.5 hover:bg-[var(--hover)] ${isMuted(t) ? "text-[var(--muted)]" : "text-[var(--accent-strong)]"}`}>
            {isMuted(t) ? <BellOff size={17} /> : <BellRing size={17} />}
          </button>
        )}
      </li>
    );
  };
  const pendingRow = (t: Task) => (
    <li key={t.id} className="space-y-2 rounded-[14px] bg-[var(--accent-soft)] p-3">
      <div>
        <div className="text-[14.5px] font-semibold">{t.title}</div>
        {t.note && <p className="whitespace-pre-wrap text-[13px]">{t.note}</p>}
        <div className="text-[12px] text-[var(--muted)]">{[`from ${t.assignedByName}`, dueText(t), repeatLabel(t) && `🔁 ${repeatLabel(t)}`].filter(Boolean).join("  ·  ")}</div>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => respond(t, false)}><X size={14} /> Decline</Button>
        <Button size="sm" onClick={() => respond(t, true)}><Check size={14} /> Accept</Button>
      </div>
    </li>
  );
  const givenRow = (t: Task) => {
    const [label, cls] = t.status === "pending" ? ["Waiting", "text-[var(--muted)]"] : t.status === "declined" ? ["Declined", "text-rose-600"] : t.done ? ["Done ✓", "text-[var(--accent-strong)]"] : ["Accepted", "text-[var(--accent-strong)]"];
    return (
      <li key={t.id} className="flex items-center gap-3 border-b border-[var(--border)] px-1 py-2.5 last:border-0">
        <div className="min-w-0 flex-1">
          <div className={`text-[14.5px] font-medium ${t.done ? "line-through" : ""}`}>{t.title}</div>
          <div className="truncate text-[12px] text-[var(--muted)]">{[`to ${t.ownerName}`, dueText(t), t.lastDoneAt && t.repeat !== "none" ? `last done ${new Date(t.lastDoneAt).toLocaleDateString()}` : ""].filter(Boolean).join("  ·  ")}</div>
        </div>
        <span className={`text-[12.5px] font-bold ${cls}`}>{label}</span>
        <button onClick={() => takeBack(t)} title="Take back" aria-label="Take back" className="rounded-full p-1.5 text-rose-600 hover:bg-[var(--hover)]"><Trash2 size={15} /></button>
      </li>
    );
  };

  const count = (id: Filter) => id === "given" ? given.filter((t) => !t.done && t.status !== "declined").length
    : tasks.filter((t) => !t.done && (id === "all" || (id === "today" ? !!t.dueDate && t.dueDate <= todayStr() : id === "default" ? !t.listId : t.listId === id))).length;
  const filters: [Filter, string][] = [["all", "All Lists"], ["today", "Today"], ["default", "Default"], ...lists.map((l) => [l.id, l.name] as [Filter, string]), ["given", "Given by me"]];

  return (
    <>
      <Modal open={!edit && !noteEditor} onClose={onClose} title="My To-Do" wide>
        <div role="group" aria-label="To-Do view" className="mb-5 grid grid-cols-2 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--panel-2)] p-1">
          {([["Tasks", ListTodo], ["Notes", FileText]] as const).map(([name, Icon]) => (
            <button key={name} aria-pressed={tab === name} onClick={() => { if (tab !== name) changeTab(name); }}
              className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold ${tab === name ? "bg-[var(--panel-solid)] text-[var(--accent-strong)] shadow-sm" : "text-[var(--muted)] hover:bg-[var(--hover)]"}`}><Icon size={17} aria-hidden="true" />{name}</button>
          ))}
        </div>
        {tab === "Notes" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button onClick={() => setNoteEditor({})}><Plus size={15} /> New note</Button>
              <Button variant="ghost" onClick={() => setPwSettings(true)}><KeyRound size={15} /> Notes password</Button>
            </div>
            {notes.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {notes.map((note) => (
                  <li key={note.id} className="min-w-0">
                    <button onClick={() => openNote(note)} aria-label={note.enc ? "Open locked note" : `Open note: ${note.title}`}
                      className="group flex h-full min-h-24 w-full items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--panel-solid)] p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--hover)]">
                      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${note.enc ? "bg-[var(--panel-2)] text-[var(--muted)]" : "bg-[var(--accent-soft)] text-[var(--accent-strong)]"}`}>
                        {note.enc ? <Lock size={17} aria-hidden="true" /> : <FileText size={17} aria-hidden="true" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-semibold">{note.enc ? "Locked note" : note.title}</span>
                        {note.enc ? <span className="mt-1 block text-xs text-[var(--muted)]">Password required</span>
                          : note.note && <span className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-[13px] text-[var(--muted)]">{note.note}</span>}
                      </span>
                      <ChevronRight size={16} aria-hidden="true" className="mt-2 shrink-0 text-[var(--muted)] group-hover:text-[var(--accent-strong)]" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-2xl border border-dashed border-[var(--border)] py-8 text-center text-sm text-[var(--muted)]">No notes yet</p>}
            {(legacyLists.length > 0 || legacyTasks.length > 0) && (
              <section className="space-y-2 border-t border-[var(--border)] pt-3">
                <h3 className="text-sm font-semibold">Previously locked items</h3>
                {legacyLists.map((list) => (
                  <button key={list.id} onClick={() => {
                    if (legacyListId === list.id) { setLegacyListId(null); lk.lock(); }
                    else if (!list.locked) setLegacyListId(list.id);
                    else setGate({ then: async () => { if (lk.isUnlocked()) setLegacyListId(list.id); } });
                  }} aria-expanded={legacyListId === list.id && !list.locked} className="flex w-full items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2.5 text-left text-sm hover:bg-[var(--hover)]">
                    <Lock size={14} aria-hidden="true" /> <span className="flex-1">{list.locked ? "Locked list" : list.name}</span><ChevronDown size={15} aria-hidden="true" className={legacyListId === list.id && !list.locked ? "rotate-180" : ""} />
                  </button>
                ))}
                {legacyList && !legacyList.locked && <ul className="space-y-2">{all.filter((t) => t.listId === legacyList.id).map(taskRow)}</ul>}
                {legacyTasks.length > 0 && <ul className="space-y-2">{legacyTasks.map(taskRow)}</ul>}
              </section>
            )}
          </div>
        ) : (
        <div className="flex gap-4">
        {/* the lists, one under the other (a dropdown on narrow screens) */}
        <nav aria-label="Lists" className="hidden w-44 shrink-0 flex-col gap-0.5 border-r border-[var(--border)] pr-3 sm:flex">
          {filters.map(([id, name]) => (
            <button key={id} onClick={() => setFilter(id)} aria-current={filter === id ? "page" : undefined}
              className={`flex items-center gap-2 rounded-[12px] px-2.5 py-2 text-left text-[13.5px] ${filter === id ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]" : "hover:bg-[var(--hover)]"}`}>
              {id === "today" ? <CalendarDays size={15} className="shrink-0" aria-hidden="true" /> : id === "given" ? <Send size={14} className="shrink-0" aria-hidden="true" /> : <Folder size={15} className="shrink-0" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {!!count(id) && <span className="text-[12px] text-[var(--muted)]">{count(id)}</span>}
            </button>
          ))}
          <button onClick={() => setNewList("")} className="mt-1 rounded-[12px] px-2.5 py-2 text-left text-[13px] text-[var(--accent-strong)] hover:bg-[var(--hover)]">+ New list</button>
        </nav>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="List" className={`${inputCls} w-auto font-medium sm:hidden`}>
              {filters.map(([id, name]) => <option key={id} value={id}>{name}{count(id) ? ` (${count(id)})` : ""}</option>)}
            </select>
            <button onClick={() => setNewList("")} className="rounded-[14px] px-2 py-1.5 text-[13px] text-[var(--accent-strong)] hover:bg-[var(--hover)] sm:hidden">+ New list</button>
            <div className="relative ml-auto min-w-[160px] flex-1 sm:max-w-[220px]">
              <Search size={15} className="absolute left-2.5 top-2.5 text-[var(--muted)]" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks" className={`${inputCls} pl-8`} />
            </div>
          </div>

          {newList !== null && (
            <form onSubmit={addList} className="flex gap-2 rounded-[14px] border border-[var(--border)] p-2">
              <input autoFocus value={newList} onChange={(e) => setNewList(e.target.value)} maxLength={60} placeholder="Enter List Name" className={inputCls} />
              <Button type="button" variant="ghost" onClick={() => setNewList(null)}>Cancel</Button>
              <Button type="submit" disabled={!newList.trim()}>Add</Button>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="whitespace-nowrap" onClick={() => setEdit("new")}><Plus size={15} /> New task</Button>
            <Button type="button" variant="ghost" onClick={() => setEdit("batch")} title="Add many at once (one per line)">Batch</Button>
          </div>

          {typeof Notification !== "undefined" && Notification.permission === "default" && (
            <button onClick={() => Notification.requestPermission()} className="flex w-full items-center gap-2 rounded-[14px] border border-amber-300 bg-amber-50 px-3 py-2 text-left text-[13px] text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
              <BellRing size={16} /> Allow browser notifications so to-dos also ring when this tab is in the background.
            </button>
          )}

          {!sections.length ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[var(--border)] py-9 text-center">
              <ListTodo size={28} className="text-[var(--muted)]" aria-hidden="true" />
              <div className="font-semibold">{q ? "No tasks match your search" : filter === "given" ? "You haven't given a to-do to anyone yet" : "Add First Task"}</div>
              {filter === "given" && <p className="text-[13px] text-[var(--muted)]">In New Task, pick people under “Assign to”.</p>}
            </div>
          ) : sections.map((s) => (
            <section key={s.key}>
              <div className="mb-1 flex items-center gap-2">
                <button disabled={s.key !== "done"} onClick={() => setShowDone((x) => !x)} className={`text-[13px] font-bold ${s.key === "overdue" ? "text-rose-600" : "text-[var(--accent-strong)]"}`}>
                  {s.title} ({s.count}){s.key === "done" ? (showDone ? " ▴" : " ▾") : ""}
                </button>
                {s.key === "done" && showDone && <button onClick={clearDone} className="text-[12px] text-rose-600 hover:underline">Clear</button>}
              </div>
              <ul className={s.kind === "given" ? undefined : "space-y-2"}>{s.data.map((t) => (s.kind === "pending" ? pendingRow(t) : s.kind === "given" ? givenRow(t) : taskRow(t)))}</ul>
            </section>
          ))}
          {curList && (
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 pt-2 text-[12.5px]">
              <button onClick={deleteList} className="text-rose-600 hover:underline">Delete this list</button>
            </div>
          )}
        </div>
        </div>
        )}
      </Modal>
      {noteEditor && <NoteEditor {...noteEditor} onClose={() => { setNoteEditor(null); setLegacyListId(null); lk.lock(); }} />}
      {gate && <UnlockDialog onClose={() => setGate(null)} then={gate.then} lock={gate.lock} />}
      {pwSettings && <PasswordSettings onClose={() => setPwSettings(false)} />}
      {edit === "batch" && <BatchEditor list={isList ? filter : ""} onClose={() => setEdit(null)} />}
      {edit && edit !== "batch" && (edit === "new" || lk.tasks.find((x) => x.id === edit.id)?.locked === false) && (
        <TaskEditor task={edit === "new" ? undefined : lk.tasks.find((x) => x.id === edit.id)} list={isList ? filter : ""} today={filter === "today"} onClose={closeEditor} />
      )}
    </>
  );
}

function TaskEditor({ task, list, today, onClose }: { task?: OpenTask; list: string; today: boolean; onClose: (savedLocked?: boolean) => void }) {
  const { state, act, toast } = useStore();
  const lk = useTodoLock();
  const [f, setF] = useState(() => ({
    title: task?.title ?? "", note: task?.note ?? "",
    dueDate: task ? task.dueDate ?? "" : today ? todayStr() : "", dueTime: task?.dueTime ?? "",
    repeat: (task?.repeat ?? "none") as Repeat, repeatEvery: String(task?.repeatEvery ?? 1), repeatUnit: (task?.repeatUnit ?? "day") as RepeatUnit,
    listId: task ? task.listId ?? "" : list,
  }));
  const me = state?.me.id ?? "";
  const [to, setTo] = useState<string[]>([me]);
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState(false); // the password dialog, before saving a locked to-do
  const formRef = useRef<HTMLFormElement>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  if (!state) return null;
  const people = state.taskPeople ?? [];
  const lists = lk.lists.filter((l) => !l.secret || l.id === task?.listId);
  const others = to.filter((x) => x !== me);
  const nameOf = (uid: string) => (uid === me ? "Me" : people.find((p) => p.id === uid)?.name ?? "Someone");
  const toggleTo = (uid: string) => setTo((x) => (x.includes(uid) ? x.filter((y) => y !== uid) : [...x, uid]));
  const matches = who.trim() ? [{ id: me, name: "Me", kind: "team" } as TaskPerson, ...people].filter((p) => p.name.toLowerCase().includes(who.trim().toLowerCase())).slice(0, 8) : [];
  const readOnly = !!task && task.ownerId !== me && state.me.role !== "admin";
  const notification = !f.dueDate ? "No notifications if date not set." : f.dueTime ? `At ${timeText(f.dueTime)} on the day.` : "Day summary on the same day at 8:00 am.";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || (!task && !to.length)) return;
    const giving = !task && others.length > 0;
    setBusy(true);
    try {
      const note = f.note.trim() || undefined;
      // a to-do given to others can't go in a locked list: your copy goes to Default
      const listId = (giving && lists.find((l) => l.id === f.listId)?.secret) ? undefined : f.listId || undefined;
      // a note formatted on the phone keeps its formatting (and photos) while unchanged — also when it leaves a locked list
      const keepHtml = task?.noteHtml && (task.note ?? "") === (note ?? "") ? task.noteHtml : undefined;
      // in a locked list: title + note encrypted here
      const lockThis = !!task?.enc;
      if ((lockThis || lists.find((l) => l.id === listId)?.secret) && !lk.isUnlocked()) { setGate(true); return; } // password first, then save again
      let enc: string | null;
      try { enc = lk.sealFor(listId, { title: f.title.trim(), note, noteHtml: keepHtml }, lockThis); } catch (x) { toast(x instanceof Error ? x.message : "Unlock this list first", "error"); return; }
      await act("task.save", {
        ...(giving ? { assignees: to } : {}),
        id: task?.id, ...(enc ? { enc } : { title: f.title.trim(), note, ...(keepHtml ? { noteHtml: keepHtml } : {}) }), dueDate: f.dueDate || undefined, dueTime: f.dueDate ? f.dueTime || undefined : undefined,
        repeat: f.dueDate ? f.repeat : "none", repeatEvery: Number(f.repeatEvery) || 1, repeatUnit: f.repeatUnit,
        listId, audience: task?.audience ?? "me", tzOffset: tz(),
      }, task ? "Task saved" : giving ? `Sent to ${others.length === 1 ? nameOf(others[0]) : `${others.length} people`} — it starts once they accept` : "Task added");
      onClose(lockThis && !lists.find((l) => l.id === listId)?.secret);
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!task || !(await ask({ title: "Delete this task?", ok: "Delete", danger: true }))) return;
    await act("task.delete", { id: task.id }, "Task deleted").then(() => onClose()).catch(() => {});
  };

  return (
    <>
    <Modal open onClose={() => onClose()} title={task ? (readOnly ? "Task" : "Edit Task") : "New Task"}>
      <form ref={formRef} onSubmit={save} className="space-y-3.5">
        <Field label="Task title">
          <input autoFocus={!task} value={f.title} onChange={(e) => set("title", e.target.value)} maxLength={200} disabled={readOnly} className={`${inputCls} font-semibold`} />
        </Field>
        {task?.assignedBy && <p className="text-[12.5px] text-[var(--muted)]">Given to you by {task.assignedByName}.</p>}

        {!task && (
          <Field label="Assign to" hint={others.length ? "They must accept it first. You'll be told when they accept, decline or finish it." : undefined}>
            <div className="flex flex-wrap items-center gap-1.5 rounded-[14px] border border-[var(--border-strong)] bg-[var(--input)] p-1.5">
              {to.map((uid) => (
                <button type="button" key={uid} onClick={() => toggleTo(uid)} className="flex items-center gap-1 rounded-full bg-[var(--accent-soft)] py-1 pl-2.5 pr-1.5 text-[13px] font-semibold text-[var(--accent-strong)]">
                  {nameOf(uid)} <X size={12} />
                </button>
              ))}
              <div className="relative min-w-[140px] flex-1">
                <UserPlus size={14} className="absolute left-1.5 top-2 text-[var(--muted)]" />
                <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Search by name…" className="w-full bg-transparent py-1 pl-6 text-sm outline-none" />
                {matches.length > 0 && (
                  <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--panel-solid)] shadow-lg">
                    {matches.map((p) => (
                      <li key={p.id}>
                        <button type="button" onClick={() => { toggleTo(p.id); setWho(""); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13.5px] hover:bg-[var(--hover)]">
                          <span className={`flex h-4 w-4 items-center justify-center rounded border ${to.includes(p.id) ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border-strong)]"}`}>{to.includes(p.id) && <Check size={11} strokeWidth={3} />}</span>
                          <span className="flex-1">{p.name}</span>
                          {p.id !== me && <span className="text-[11.5px] text-[var(--muted)]">{p.kind === "team" ? "Team" : p.kind === "reseller" ? "Reseller" : "Customer"}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Due date">
            <input type="date" value={f.dueDate} onChange={(e) => setF((x) => ({ ...x, dueDate: e.target.value, ...(e.target.value ? {} : { dueTime: "", repeat: "none" as Repeat }) }))} disabled={readOnly} className={inputCls} />
          </Field>
          <Field label="Time (empty = all day)">
            <input type="time" value={f.dueTime} onChange={(e) => set("dueTime", e.target.value)} disabled={readOnly || !f.dueDate} className={inputCls} />
          </Field>
        </div>
        <p className="-mt-1 text-[12.5px] text-[var(--muted)]"><span className="font-semibold text-[var(--accent-strong)]">Notification: </span>{notification}</p>

        {f.dueDate && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Repeat">
              <select value={f.repeat} onChange={(e) => set("repeat", e.target.value as Repeat)} disabled={readOnly} className={inputCls}>
                {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
              </select>
            </Field>
            {f.repeat === "custom" && (
              <>
                <Field label="Every"><input type="number" min={1} max={365} value={f.repeatEvery} onChange={(e) => set("repeatEvery", e.target.value)} className={`${inputCls} w-20`} /></Field>
                <Field label="Unit">
                  <select value={f.repeatUnit} onChange={(e) => set("repeatUnit", e.target.value as RepeatUnit)} className={inputCls}>
                    {UNITS.map((u) => <option key={u} value={u}>{u}{Number(f.repeatEvery) === 1 ? "" : "s"}</option>)}
                  </select>
                </Field>
              </>
            )}
            {f.repeat !== "none" && <span className="pb-2 text-[12.5px] text-[var(--muted)]">{repeatText({ repeat: f.repeat, repeatEvery: Number(f.repeatEvery) || 1, repeatUnit: f.repeatUnit })}</span>}
          </div>
        )}

        {(task ? task.audience === "me" && !task.assignedBy : to.includes(me)) && !readOnly && (
          <Field label={!task && others.length ? "Add to List (your copy)" : "Add to List"}>
            <select value={f.listId} onChange={(e) => set("listId", e.target.value)} className={inputCls}>
              <option value="">Default</option>
              {lists.map((l) => <option key={l.id} value={l.id} disabled={l.secret && (l.locked || others.length > 0 || !!task?.assignedBy)}>{l.secret ? "🔒 " : ""}{l.name}</option>)}
            </select>
          </Field>
        )}
        {!!(task?.note || task?.noteHtml) && (
          <Field label="Task details"><textarea value={f.note} onChange={(e) => set("note", e.target.value)} rows={2} maxLength={2000} disabled={readOnly} className={inputCls} /></Field>
        )}

        {!readOnly && (
          <div className="flex items-center gap-2">
            {task && <Button type="button" variant="ghost" className="text-rose-600" onClick={remove}><Trash2 size={15} /> Delete</Button>}
            <Button type="button" variant="ghost" className="ml-auto" onClick={() => onClose()}>Cancel</Button>
            <Button type="submit" disabled={busy || !f.title.trim() || (!task && !to.length)}>{task ? "Save" : others.length ? "Send" : "Add task"}</Button>
          </div>
        )}
      </form>
    </Modal>
    {gate && <UnlockDialog lock onClose={() => setGate(false)} then={async () => { setGate(false); formRef.current?.requestSubmit(); }} />}
    </>
  );
}

function NoteEditor({ note, taskId, onClose }: { note?: TodoNote; taskId?: string; onClose: () => void }) {
  const { act } = useStore();
  const lk = useTodoLock();
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState<NoteFormattingChange>({ note: note?.note ?? "", noteHtml: note?.noteHtml });
  const [locked, setLocked] = useState(!!note?.enc);
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState(false);
  const tooLong = body.note.length > 2000 || (body.noteHtml?.length ?? 0) > 100_000;
  const valid = !!title.trim() && !!body.note.trim() && !tooLong;

  const save = async () => {
    if (!valid || busy) return;
    if (locked && !lk.isUnlocked()) { setGate(true); return; }
    setBusy(true);
    try {
      const content = { title: title.trim(), note: body.note.trim(), noteHtml: body.noteHtml };
      await act("note.save", { id: note?.id, updatedAt: note?.updatedAt, taskId, ...(locked ? lk.sealNote(content) : content) }, "Note saved");
      onClose();
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!note || !await ask({ title: "Delete this note?", ok: "Delete", danger: true })) return;
    await act("note.delete", { id: note.id }, "Note deleted");
    onClose();
  };

  if (note?.enc && !lk.isUnlocked()) {
    return <Modal open onClose={onClose} title="Locked note"><Button onClick={onClose}>Close</Button></Modal>;
  }
  return (
    <>
      <Modal open={!gate} onClose={onClose} title={note ? "Edit note" : "New note"} wide="editor">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save().catch(() => {}); }}>
          <input aria-label="Note title" placeholder="Title" className="w-full rounded-lg bg-transparent px-2 py-2 text-2xl font-semibold outline-offset-2" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
          <div className="overflow-hidden rounded-xl border border-[var(--border)]">
            <NoteFormattingFrame html={body.noteHtml ?? plainToHtml(body.note)} onChange={setBody} desktopToolbar />
          </div>
          {tooLong && <p className="text-sm text-rose-600" role="alert">Shorten the note before saving. The text limit is 2,000 characters.</p>}
          {(valid || locked) && (
            <label className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 text-sm font-medium ${locked ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "bg-[var(--hover)]"}`}>
              <Lock size={15} aria-hidden="true" /><span className="flex-1">Lock this note</span><input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} className="size-4 accent-[var(--accent-strong)]" />
            </label>
          )}
          <div className="flex items-center gap-2">
            {note && <Button type="button" variant="ghost" className="text-rose-600" disabled={busy} onClick={() => remove().catch(() => {})}>Delete</Button>}
            <Button type="button" variant="ghost" className="ml-auto" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!valid || busy}>Save note</Button>
          </div>
        </form>
      </Modal>
      {gate && <UnlockDialog lock onClose={() => setGate(false)} then={save} />}
    </>
  );
}

function BatchEditor({ list, onClose }: { list: string; onClose: () => void }) {
  const { act } = useStore();
  const lk = useTodoLock();
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [listId, setListId] = useState(list);
  const n = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!n) return;
    await act("task.batch", { titles: text, dueDate: dueDate || undefined, listId: listId || undefined, tzOffset: tz() }, `${n} task${n > 1 ? "s" : ""} added`).then(onClose).catch(() => {});
  };
  return (
    <Modal open onClose={onClose} title="Add in Batch Mode">
      <form onSubmit={save} className="space-y-3">
        <Field label="What is to be done?" hint="One task per line">
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder={"Task 1\nTask 2\nTask 3"} className={inputCls} />
        </Field>
        <Field label="Due date" hint={dueDate ? "Day summary on the same day at 8:00 am." : "No notifications if date not set."}>
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Add to List">
          <select value={listId} onChange={(e) => setListId(e.target.value)} className={inputCls}>
            <option value="">Default</option>
            {lk.lists.filter((l) => !l.secret).map((l) => <option key={l.id} value={l.id} disabled={l.locked}>{l.secret ? "🔒 " : ""}{l.name}</option>)}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!n}>{n ? `Add ${n} task${n > 1 ? "s" : ""}` : "Add tasks"}</Button>
        </div>
      </form>
    </Modal>
  );
}

const Warning = ({ children }: { children: React.ReactNode }) => (
  <div className="flex gap-2 rounded-[14px] border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
    <ShieldAlert size={18} className="shrink-0" />
    <div className="space-y-1">{children}</div>
  </div>
);
/** a password field with a show / hide eye (so a typo can be seen) */
function PwField({ label, value, set, autoFocus, autoComplete }: { label: string; value: string; set: (v: string) => void; autoFocus?: boolean; autoComplete?: string }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label}>
      <div className="relative">
        <input type={show ? "text" : "password"} name="todo-password" value={value} onChange={(e) => set(e.target.value)} autoFocus={autoFocus} autoComplete={autoComplete ?? "new-password"}
          spellCheck={false} autoCapitalize="none" className={`${inputCls} pr-10`} />
        <button type="button" onClick={() => setShow((x) => !x)} aria-label={show ? "Hide password" : "Show password"} tabIndex={-1}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
    </Field>
  );
}
const pwInput = (label: string, value: string, set: (v: string) => void, opts: { autoFocus?: boolean; autoComplete?: string } = {}) => (
  <PwField label={label} value={value} set={set} autoFocus={opts.autoFocus} autoComplete={opts.autoComplete} />
);
/**
 * The Notes password is not the login password. Without this the browser treats these forms as the login form: it fills
 * in the saved login password (→ "Wrong Notes password") or saves the Notes password over the login one. This hidden
 * "username" makes the browser keep the To-Do password as its own entry ("To-Do password").
 */
const TodoPwUser = () => <input type="text" name="username" autoComplete="username" value="To-Do password" readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />;
/** a new password + its repeat: an error text, or "" when fine */
const newPwError = (a: string, b: string) => (a.length < TODO_MIN_PASSWORD ? `At least ${TODO_MIN_PASSWORD} characters` : a !== b ? "The two passwords don't match" : "");

/** Create the Notes password (first time) — with a clear warning about forgetting it. */
function CreatePassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const lk = useTodoLock();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const bad = newPwError(pw, pw2);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return; // already saving (a second click or Enter would use the email code twice)
    if (bad || !sure) return setErr(bad);
    setBusy(true); setErr("");
    try { await lk.create(pw); onDone(); } catch (x) { setErr(x instanceof Error ? x.message : "Couldn't create it"); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={go} className="space-y-3">
          <TodoPwUser />
      <Warning>
        <p>Make a <b>Notes password</b> (not your login password). What you lock is encrypted on your device with it — other people in the app can’t read it.</p>
        <p><b>If you forget it, you can set a new one with a code sent to your email</b> — your locked to-dos are kept.</p>
        <p className="text-[12px] opacity-80">Dates and times stay readable so reminders can ring (as “🔒 To-Do reminder”). Photos in notes aren't encrypted.</p>
      </Warning>
      {pwInput("New Notes password", pw, setPw, { autoFocus: true })}
      {pwInput("Repeat it", pw2, setPw2)}
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5" />
        I understand: I need this password to open what I lock (if I forget it, I can set a new one with an email code).
      </label>
      {err && <p className="text-[13px] text-rose-600">{err}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={busy || !pw || !pw2 || !sure}>{busy ? "Creating…" : "Create password"}</Button>
      </div>
    </form>
  );
}

/** Asks for the Notes password to open locked lists (or creates it, the first time). `then` runs once it's open. */
/** `lock`: the password is asked to lock something (save a locked to-do, lock a list) — the dialog says Lock, not Unlock */
function UnlockDialog({ onClose, then, lock }: { onClose: () => void; then?: () => Promise<void>; lock?: boolean }) {
  const lk = useTodoLock();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [forgot, setForgot] = useState(false);
  const done = () => { onClose(); then?.().catch(() => {}); };
  if (forgot) return <PasswordSettings onClose={onClose} onSaved={() => then?.().catch(() => {})} start="forgot" />;
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true); setErr("");
    try { if (await lk.unlock(pw)) done(); else setErr("Wrong Notes password. Use the Notes password you made (not your login password) — the newest one if you used Forgot password. Forgot it? Tap “Forgot password?”: your locked to-dos are kept."); } catch (x) { setErr(x instanceof Error ? x.message : "Couldn't unlock"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={!lk.hasPassword ? "Create a Notes password" : lock ? "Lock with your Notes password" : "Enter your Notes password"}>
      {!lk.hasPassword ? <CreatePassword onDone={done} onCancel={onClose} /> : (
        <form onSubmit={go} className="space-y-3">
          <TodoPwUser />
          <p className="text-[13px] text-[var(--muted)]">{lock ? "Enter your Notes password to lock it. Only this password opens it later." : "It opens what you locked. It locks again as soon as you close it."}</p>
          {pwInput("Notes password", pw, setPw, { autoFocus: true, autoComplete: "current-password" })}
          {err && <p className="text-[13px] text-rose-600">{err}</p>}
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setForgot(true)} className="text-[12.5px] text-[var(--accent-strong)] hover:underline">Forgot password?</button>
            <Button type="button" variant="ghost" className="ml-auto" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !pw}>{lock ? <Lock size={15} /> : <LockOpen size={15} />} {busy ? (lock ? "Locking…" : "Unlocking…") : lock ? "Lock" : "Unlock"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/**
 * Notes password settings: create it, or forgot it (code from your email + a new password — what was locked is deleted).
 */
function PasswordSettings({ onClose, onSaved, start }: { onClose: () => void; onSaved?: () => void; start?: "forgot" }) {
  const lk = useTodoLock();
  const { toast } = useStore();
  const [mode, setMode] = useState<"menu" | "forgot">(start ?? "menu");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ email?: string; devCode?: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const lockedAll = lockedText(lk.lockedListCount, lk.lockedTodoCount, lk.lockedNoteCount);
  // with the key backup on the server, "forgot" keeps everything; without it (an old password) what was locked is deleted
  const [noBackup, setNoBackup] = useState(false);
  const deletes = !!lockedAll && (!lk.hasBackup || noBackup);
  const send = async () => {
    setErr("");
    try {
      const r = await lk.sendCode();
      setSent({ email: r.email, devCode: r.devCode });
      if (r.sent === false) toast("A code was just sent — check your email (you can ask for a new one in a minute)");
    } catch { /* toast shown */ }
  };
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return; // already saving (a second click or Enter would use the email code twice)
    const bad = newPwError(pw, pw2) || (code.replace(/\D/g, "").length !== 6 ? "Enter the 6-digit code from the email" : "") || (deletes && !sure ? "Tick the box to confirm" : "");
    if (bad) return setErr(bad);
    setBusy(true); setErr("");
    try {
      if (!deletes) {
        if (!(await lk.recover(code, pw))) {
          // no backup after all: only a reset is left (it deletes what was locked), so ask first
          if (lockedAll) { setNoBackup(true); setErr("There's no backup of your key, so a new password deletes what you locked. Tick the box to go ahead."); return; }
          await lk.reset(code, pw);
        }
      } else await lk.reset(code, pw);
      onClose();
      onSaved?.();
    } catch (x) { setErr(x instanceof Error ? x.message : "Couldn't save it"); } finally { setBusy(false); }
  };
  const title = mode === "forgot" ? "Forgot Notes password" : "Notes password";
  return (
    <Modal open onClose={onClose} title={title}>
      {!lk.hasPassword ? <CreatePassword onDone={onClose} onCancel={onClose} /> : mode === "menu" ? (
        <div className="space-y-3">
          <p className="text-[13px] text-[var(--muted)]">Use your Notes password to lock notes and open items you previously locked. {lockedAll ? `Locked now: ${lockedAll}.` : "Nothing is locked yet."}</p>
          <Button className="w-full" variant="outline" onClick={() => setMode("forgot")}><KeyRound size={15} /> Forgot password?</Button>
        </div>
      ) : (
        <form onSubmit={go} className="space-y-3">
          <TodoPwUser />
          {mode === "forgot" && (
            <Warning>
              <p>We'll email you a code to set a new Notes password.</p>
              {deletes ? <p><b>Your {lockedAll} will be deleted</b> — they can't be opened without the old password.</p>
                : lockedAll ? <p><b>Your {lockedAll} stay as they are</b> — only the password changes.</p> : null}
            </Warning>
          )}
          <div className="flex items-end gap-2">
            <div className="flex-1"><Field label="Code from your email"><input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="6 digits" className={inputCls} /></Field></div>
            <Button type="button" variant="outline" onClick={send}>{sent ? "Send again" : "Send code"}</Button>
          </div>
          {sent?.email && <p className="-mt-1 text-[12.5px] text-[var(--muted)]">Sent to {sent.email}. It works for 15 minutes.</p>}
          {sent?.devCode && <p className="-mt-1 text-[12px] text-[var(--muted)]">Testing: the server has no email set up, so here is the code — <b>{sent.devCode}</b></p>}
          {pwInput("New Notes password", pw, setPw)}
          {pwInput("Repeat it", pw2, setPw2)}
          {mode === "forgot" && deletes && (
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5" />
              Delete my {lockedAll} and set the new password.
            </label>
          )}
          {err && <p className="text-[13px] text-rose-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={start ? onClose : () => setMode("menu")}>{start ? "Cancel" : "Back"}</Button>
            <Button type="submit" variant={mode === "forgot" && deletes ? "danger" : undefined} disabled={busy}>{busy ? "Saving…" : "Set new password"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

const RUNG_KEY = "bm-todo-rung";
const SINCE_KEY = "bm-todo-events-since";
const LATE_MS = 10 * 60_000;

/**
 * While the site is open: rings your to-dos at their time (pop-up + browser notification), and tells you when
 * someone gives you a to-do or accepts / declines / finishes one you gave. Rendered once inside StoreProvider.
 */
export function TodoAlerts() {
  const { state, now, toast } = useStore();
  const [ringing, setRinging] = useState<{ id: string; title: string; body: string }[]>([]);
  const rung = useRef<Set<string> | null>(null);
  const notify = (title: string, body: string, tag: string) => {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") { try { new Notification(title, { body, tag }); } catch {} }
  };

  // due to-dos
  useEffect(() => {
    if (!state?.tasks) return;
    if (!rung.current) { try { rung.current = new Set(JSON.parse(localStorage.getItem(RUNG_KEY) ?? "[]")); } catch { rung.current = new Set(); } }
    const due = planTaskNotifications(state.tasks.filter((t) => t.audience === "me"), now - LATE_MS).filter((p) => p.at <= now && !rung.current!.has(p.id));
    if (!due.length) return;
    for (const p of due) { rung.current.add(p.id); notify(p.title, p.body, p.id); }
    try { localStorage.setItem(RUNG_KEY, JSON.stringify([...rung.current].slice(-300))); } catch {}
    setRinging((r) => [...r, ...due.map((p) => ({ id: p.id, title: p.title, body: p.body }))]);
  }, [state?.tasks, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // given to / by you
  useEffect(() => {
    if (!state?.tasks) return;
    const key = `${SINCE_KEY}:${state.me.id}`;
    let since = 0;
    try { since = Number(localStorage.getItem(key)) || 0; } catch {}
    if (!since) { try { localStorage.setItem(key, String(Date.now())); } catch {} return; }
    const events: { at: number; title: string; body: string }[] = [];
    for (const t of state.tasks) if (t.assignedBy && t.status === "pending" && t.createdAt > since) events.push({ at: t.createdAt, title: `📥 New to-do from ${t.assignedByName}`, body: t.title });
    for (const t of state.assignedTasks ?? []) {
      if (t.respondedAt && t.respondedAt > since) events.push({ at: t.respondedAt, title: t.status === "declined" ? `❌ ${t.ownerName} declined` : `👍 ${t.ownerName} accepted`, body: t.title });
      if (t.lastDoneAt && t.lastDoneAt > since) events.push({ at: t.lastDoneAt, title: `✅ ${t.ownerName} finished`, body: t.title });
    }
    if (!events.length) return;
    try { localStorage.setItem(key, String(Math.max(since, ...events.map((e) => e.at)))); } catch {}
    for (const e of events) { toast(`${e.title}: ${e.body}`); notify(e.title, e.body, `todo-${e.at}`); }
  }, [state?.tasks, state?.assignedTasks]); // eslint-disable-line react-hooks/exhaustive-deps

  const r = ringing[0];
  if (!r) return null;
  return (
    <Modal open onClose={() => setRinging((x) => x.slice(1))} title="☑ To-Do">
      <div className="space-y-3">
        <div className="text-[18px] font-bold">{r.title}</div>
        <p className="whitespace-pre-wrap text-[14.5px]">{r.body}</p>
        <Button className="w-full" onClick={() => setRinging((x) => x.slice(1))}>OK</Button>
      </div>
    </Modal>
  );
}
