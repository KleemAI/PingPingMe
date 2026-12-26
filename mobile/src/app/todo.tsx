import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, SectionList, StyleSheet, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { router, Stack } from "expo-router";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@expo/vector-icons";
import { taskConsent } from "@/shared/taskChat";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import type { Task, TodoNote } from "@/lib/types";
import { notificationsAllowed } from "@/lib/reminders";
import { onVoiceSetting, playTaskTitle, setVoiceLanguage, VOICE_LANGUAGES, voiceEnabled, voiceLanguage, type VoiceLanguage } from "@/lib/reminderVoice";
import { byDue, dueText, isOverdue, localDate, repeatLabel, SECTION_TITLE, sectionOf, type Section } from "@/lib/tasks";
import { Button, Sheet, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";
import { TodoPasswordSettings, TodoUnlock } from "@/components/TodoUnlock";
import { useTodoLock, type OpenTask } from "@/lib/useTodoLock";
import { NoteFormattingEditor, type NoteEditorControls, type NoteEditorHistory } from "@/components/NoteFormattingEditor";
import { ModalSafeArea } from "@/components/ModalSafeArea";
import { useNoteAutosave } from "@/lib/useNoteAutosave";
import { plainToHtml } from "@/lib/noteDraft";

type Item = { kind: "task" | "pending" | "given"; task: Task };
type ListFilter = "all" | "today" | "default" | "given" | string;
const ORDER: Section[] = ["overdue", "today", "tomorrow", "later", "nodate"];

/** To-Do — your own tasks, like a phone to-do app. (Reminders for everyone live on the Reminders screen.) */
export default function Todo() {
  const { c } = useTheme();
  const { state, act, now, toast, server, token } = useStore();
  const [tab, setTab] = useState<"Tasks" | "Notes">("Tasks");
  const [noteEditor, setNoteEditor] = useState<{ note?: TodoNote } | null>(null);
  const [legacyListId, setLegacyListId] = useState<string | null>(null);
  const notes = state?.todoNotes ?? [];
  const [newList, setNewList] = useState<string | null>(null);
  const [filter, setFilter] = useState<ListFilter>("all");
  const [pickList, setPickList] = useState(false);
  const [pickVoice, setPickVoice] = useState(false);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [needsAlarmAccess, setNeedsAlarmAccess] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(() => Platform.OS !== "web" && voiceEnabled());
  useEffect(() => {
    if (Platform.OS === "web") return;
    const refresh = () => {
      notificationsAllowed(false).then(setAllowed).catch(() => setAllowed(false));
      if (Platform.OS === "android") Notifications.getExactAlarmPermissionsAsync()
        .then((result) => setNeedsAlarmAccess(!result.granted && result.canAskAgain)).catch(() => {});
    };
    refresh();
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") refresh(); });
    return () => sub.remove();
  }, []);
  useEffect(() => onVoiceSetting(setVoiceOn), []);

  // Only an expanded legacy list needs its task titles decrypted in this screen.
  const lk = useTodoLock(legacyListId ? "decrypted" : "locked");
  const [gate, setGate] = useState<{ then?: () => Promise<void>; lock?: boolean } | null>(null); // the password sheet, and what to do once unlocked
  const [pwSettings, setPwSettings] = useState(false);
  const secretIds = useMemo(() => new Set(lk.lists.filter((l) => l.secret).map((l) => l.id)), [lk.lists]);
  const tasks = useMemo(() => lk.tasks.filter((t) => t.audience === "me" && t.status !== "pending" && !t.enc && !secretIds.has(t.listId ?? "")), [lk.tasks, secretIds]);
  const incoming = useMemo(() => lk.tasks.filter((t) => t.status === "pending"), [lk.tasks]);
  const given = useMemo(() => state?.assignedTasks ?? [], [state?.assignedTasks]);
  const lists = lk.lists.filter((l) => !l.secret);
  const legacyLists = lk.lists.filter((l) => l.secret);
  const legacyTasks = lk.tasks.filter((t) => t.enc && !secretIds.has(t.listId ?? ""));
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
    Keyboard.dismiss();
    setLegacyListId(null);
    setSearching(false);
    setQ("");
    lk.lock();
    setTab(next);
  };
  const listName = (id?: string) => (id ? lists.find((l) => l.id === id)?.name ?? "Default" : "Default");
  const curList = filter !== "all" && filter !== "today" && filter !== "default" && filter !== "given" ? lists.find((l) => l.id === filter) : undefined;
  /** a locked to-do asks for the password every time it's opened (closing it locks again — see task/[id]) */
  const openTask = (t: OpenTask) => {
    const go = async () => {
      router.push({
        pathname: "/task/[id]",
        params: { id: t.id, inList: secretIds.has(t.listId ?? "") ? "1" : "", view: tab === "Notes" ? "note" : "task" },
      });
    };
    if (t.enc && !lk.isUnlocked()) setGate({ then: async () => { if (lk.isUnlocked()) await go(); } }); else go().catch(() => {});
  };
  // leaving the to-do screen locks again
  const lockRef = useRef(lk.lock);
  useLayoutEffect(() => { lockRef.current = lk.lock; });
  useEffect(() => () => lockRef.current(), []);
  const filterName = filter === "all" ? "All Lists" : filter === "today" ? "Today" : filter === "default" ? "Default" : filter === "given" ? "Given by me" : listName(filter);

  const sections = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (t: Task) => {
      if (needle && !`${t.title} ${t.note ?? ""}`.toLowerCase().includes(needle)) return false;
      if (filter === "all") return true;
      if (filter === "today") return !t.done && !!t.dueDate && t.dueDate <= localDate(0);
      if (filter === "default") return !t.listId;
      return t.listId === filter;
    };
    const out: { key: string; title: string; data: Item[]; count: number }[] = [];
    if (filter === "given") {
      const g = given.filter((t) => !needle || t.title.toLowerCase().includes(needle) || t.ownerName.toLowerCase().includes(needle));
      const groups: [string, string, (t: Task) => boolean][] = [
        ["g-wait", "Waiting for OK", (t) => t.status === "pending"],
        ["g-open", "Accepted", (t) => t.status === "accepted" && !t.done],
        ["g-done", "Finished", (t) => t.status === "accepted" && t.done],
        ["g-no", "Declined", (t) => t.status === "declined"],
      ];
      for (const [key, title, f] of groups) {
        const data = g.filter(f);
        if (data.length) out.push({ key, title, data: data.map((task) => ({ kind: "given", task })), count: data.length });
      }
      return out;
    }
    const inc = incoming.filter((t) => !needle || t.title.toLowerCase().includes(needle));
    if (inc.length) out.push({ key: "incoming", title: "New for you — accept?", data: inc.map((task) => ({ kind: "pending", task })), count: inc.length });
    const shown = tasks.filter(match);
    for (const s of ORDER) {
      const data = shown.filter((t) => sectionOf(t, now) === s).sort(byDue);
      if (data.length) out.push({ key: s, title: SECTION_TITLE[s], data: data.map((task) => ({ kind: "task", task })), count: data.length });
    }
    const done = shown.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    if (done.length) out.push({ key: "done", title: SECTION_TITLE.done, data: showDone ? done.map((task) => ({ kind: "task", task })) : [], count: done.length });
    return out;
  }, [tasks, incoming, given, filter, q, now, showDone]);
  const [muting, setMuting] = useState<Record<string, boolean>>({});
  const [previousTasks, setPreviousTasks] = useState(state?.tasks);
  if (previousTasks !== state?.tasks) {
    setPreviousTasks(state?.tasks);
    const m = muting;
      const left = Object.fromEntries(Object.entries(m).filter(([id, v]) => !!state?.tasks?.find((t) => t.id === id)?.muted !== v));
    if (Object.keys(left).length !== Object.keys(m).length) setMuting(left);
  }

  if (!state) return null;
  const empty = !tasks.length && !sections.length && filter !== "given";
  const listParam = filter === "all" || filter === "default" || filter === "given" ? undefined : filter;

  const toggle = async (t: Task) => {
    const r = (await act("task.done", { id: t.id, done: !t.done }).catch(() => null)) as { next?: string | null } | null;
    if (r?.next) toast(`Done — next on ${dueText({ ...t, dueDate: r.next })}`);
  };
  const addList = async () => {
    const name = (newList ?? "").trim();
    if (!name) return;
    const id = await act("list.save", { name }, "List added").catch(() => null);
    if (typeof id === "string") setFilter(id);
    setNewList(null);
  };
  const deleteList = (id: string) => {
    const go = () => act("list.delete", { id }, "List deleted").then(() => setFilter("all")).catch(() => {});
    const message = "Its tasks move to Default.";
    confirm({ title: `Delete “${listName(id)}”?`, message, ok: "Delete", danger: true, icon: "folder-open-outline" }).then((ok) => { if (ok) go(); });
  };
  const clearDone = () => {
    const go = () => act("task.clearDone", {}, "Completed tasks cleared").catch(() => {});
    confirm({ title: "Clear completed tasks?", message: "Your finished tasks will be deleted.", ok: "Clear", danger: true, icon: "checkmark-done-outline" }).then((ok) => { if (ok) go(); });
  };

  /** a to-do someone gave you: turn its notifications off (it stays in your list) or back on */
  // shown at once (the saved state takes a few seconds to come back); dropped when that state arrives or the call fails
  const isMuted = (t: Task) => muting[t.id] ?? !!t.muted;
  const mute = (t: Task) => {
    const muted = !isMuted(t);
    setMuting((m) => ({ ...m, [t.id]: muted }));
    act("task.mute", { id: t.id, muted }, muted ? "Notifications off for this to-do" : "Notifications on again")
      .catch(() => setMuting((m) => { const { [t.id]: _, ...rest } = m; return rest; }));
  };
  const canMute = (t: Task) => !!t.assignedBy && t.status === "accepted" && !t.done;
  const bell = (t: Task) => canMute(t) && (
    <Pressable onPress={() => { mute(t); }} hitSlop={10} accessibilityRole="switch" accessibilityState={{ checked: !isMuted(t) }}
      accessibilityLabel={isMuted(t) ? "Turn notifications on" : "Turn notifications off"}>
      <Ionicons name={isMuted(t) ? "notifications-off-outline" : "notifications-outline"} size={20} color={isMuted(t) ? c.muted : c.accentStrong} />
    </Pressable>
  );
  const announceTitle = async (t: Task) => {
    if (!voiceEnabled() || speaking || t.enc || secretIds.has(t.listId ?? "")) return;
    setSpeaking(t.id);
    try {
      if (!await playTaskTitle(t.title, { server, token }) && voiceEnabled()) toast("Couldn’t play the task title. Try again shortly.", "error");
    } catch {
      if (voiceEnabled()) toast("Couldn’t play the task title. Try again shortly.", "error");
    } finally {
      setSpeaking(null);
    }
  };
  const taskRow = (t: Task) => {
    const late = isOverdue(t, now);
    const due = t.dueDate ? dueText(t) : "";
    const meta = [repeatLabel(t), t.assignedBy ? `From ${t.assignedByName}` : t.listId && listName(t.listId), isMuted(t) && "Notifications off"].filter(Boolean).join("  ·  ");
    const title = (t as OpenTask).locked ? "Locked to-do" : t.title;
    const linked = notes.filter((note) => note.taskId === t.id);
    return (
      <View key={t.id} style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 5, backgroundColor: c.card, borderRadius: 16, borderWidth: 1, borderColor: c.border }}>
        <Pressable onPress={() => { toggle(t); }} accessibilityRole="checkbox" accessibilityState={{ checked: t.done }} accessibilityLabel={`Done: ${title}`}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: pressed ? c.accentSoft : "transparent" })}>
          <Ionicons name={t.done ? "checkmark-circle" : "ellipse-outline"} size={23} color={t.done ? c.accentStrong : c.muted} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${title}`} onPress={() => openTask(t as OpenTask)}
          style={({ pressed }) => ({ flex: 1, minHeight: 52, backgroundColor: pressed ? c.card2 : "transparent", borderRadius: 11, paddingHorizontal: 5, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 6 })}>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              {!!t.enc && <Ionicons name="lock-closed-outline" size={13} color={c.muted} />}
              <T size={15.5} weight="600" muted={t.done} style={{ flex: 1, textDecorationLine: t.done ? "line-through" : "none" }}>{title}</T>
            </View>
            {!!due && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Ionicons name="calendar-outline" size={12} color={late ? c.danger : c.muted} />
              <T size={12} color={late ? c.danger : c.muted} style={{ flex: 1 }}>{due}</T>
            </View>}
            {!!meta && <T size={12} muted numberOfLines={1}>{meta}</T>}
          </View>
          <Ionicons name="chevron-forward" size={16} color={c.muted} />
        </Pressable>
        {voiceOn && !t.enc && !secretIds.has(t.listId ?? "") && (
          <Pressable onPress={() => void announceTitle(t)} onLongPress={() => setPickVoice(true)} disabled={speaking !== null} accessibilityRole="button"
            accessibilityHint="Hold to choose the pronunciation language"
            accessibilityLabel={`Read title aloud: ${title}`} accessibilityState={{ busy: speaking === t.id, disabled: speaking !== null }}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 11, backgroundColor: pressed ? c.card2 : "transparent" })}>
            {speaking === t.id ? <ActivityIndicator size="small" color={c.accentStrong} /> : <Ionicons name="volume-medium-outline" size={20} color={c.muted} />}
          </Pressable>
        )}
        {!t.enc && t.ownerId === state.me.id && linked.length > 0 && (
          <View style={{ gap: 3, paddingRight: 3 }}>
            {linked.map((note) => (
              <Pressable key={note.id} onPress={() => openNote(note)} accessibilityRole="button" accessibilityLabel={note.enc ? "Open locked note" : "Open note"}
                style={({ pressed }) => ({ minHeight: 46, borderRadius: 12, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: pressed ? c.card2 : c.accentSoft })}>
                <Ionicons name={note.enc ? "lock-closed-outline" : "document-text-outline"} size={15} color={c.accentStrong} />
                <T size={12} weight="600" color={c.accentStrong}>Note</T>
              </Pressable>
            ))}
          </View>
        )}
        {bell(t)}
      </View>
    );
  };
  const respond = (t: Task, accept: boolean) => act("task.respond", { id: t.id, accept }, accept ? "Accepted — it's in your to-do" : "Declined").catch(() => {});
  const takeBack = (t: Task) => {
    const go = () => act("task.delete", { id: t.id }, "Taken back").catch(() => {});
    confirm({ title: "Take this to-do back?", message: `It will be removed from ${t.ownerName}'s list.`, ok: "Take back", danger: true, icon: "arrow-undo-outline" }).then((ok) => { if (ok) go(); });
  };
  const pendingRow = (t: Task) => (
    <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 8, backgroundColor: c.accentSoft, borderBottomWidth: 1, borderColor: c.border }}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Ionicons name="mail-unread-outline" size={22} color={c.accentStrong} />
        <View style={{ flex: 1, gap: 2 }}>
          <T size={16} weight="600">{t.title}</T>
          {!!t.note && <T size={13.5}>{t.note}</T>}
          <T size={12.5} muted>{[`from ${t.assignedByName}`, dueText(t), repeatLabel(t) && `🔁 ${repeatLabel(t)}`].filter(Boolean).join("  ·  ")}</T>
        </View>
      </View>
      <T size={12.5} muted>{taskConsent}</T>
      <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
        <Button small variant="outline" icon="close" title="Decline" onPress={() => respond(t, false)} />
        <Button small icon="checkmark" title="Accept" onPress={() => respond(t, true)} />
      </View>
    </View>
  );
  const givenRow = (t: Task) => {
    const st = t.status === "pending" ? ["Waiting", c.muted] : t.status === "declined" ? ["Declined", c.danger] : t.done ? ["Done ✓", c.accentStrong] : ["Accepted", c.accentStrong];
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.border }}>
        <Ionicons name="person-circle-outline" size={26} color={c.muted} />
        <View style={{ flex: 1, gap: 2 }}>
          <T size={16} weight="500" style={t.done ? { textDecorationLine: "line-through" } : undefined}>{t.title}</T>
          <T size={12.5} muted numberOfLines={1}>{[`to ${t.ownerName}`, dueText(t), t.lastDoneAt && t.repeat !== "none" ? "last done " + new Date(t.lastDoneAt).toLocaleDateString() : ""].filter(Boolean).join("  ·  ")}</T>
        </View>
        <T size={12.5} weight="700" color={st[1]}>{st[0]}</T>
        <Pressable onPress={() => takeBack(t)} hitSlop={8} accessibilityLabel="Take back"><Ionicons name="trash-outline" size={19} color={c.danger} /></Pressable>
      </View>
    );
  };

  const noteQuery = q.trim().toLowerCase();
  const visibleNotes = noteQuery ? notes.filter((note) => (note.enc ? "locked note" : `${note.title} ${note.note ?? ""}`).toLowerCase().includes(noteQuery)) : notes;

  return (
    <ScreenKeyboardAvoidingView style={{ flex: 1, backgroundColor: c.screen }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{
        headerTitle: () => searching ? (
          <TextInput value={q} onChangeText={setQ} placeholder={tab === "Tasks" ? "Search tasks" : "Search notes"} accessibilityLabel={tab === "Tasks" ? "Search tasks" : "Search notes"}
            placeholderTextColor={c.muted} autoFocus style={{ color: c.text, fontSize: 17, minWidth: 140 }} />
        ) : (
          <T size={18} weight="600">To-Do</T>
        ),
        headerRight: () => (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {tab === "Tasks" && !searching && Platform.OS !== "web" && (
              <Pressable onPress={() => setPickVoice(true)} style={{ paddingHorizontal: 10, minHeight: 44, justifyContent: "center" }}
                accessibilityRole="button" accessibilityLabel="Task announcer language">
                <Ionicons name="language-outline" size={22} color={c.text} />
              </Pressable>
            )}
            {tab === "Notes" && !searching && <Pressable onPress={() => setPwSettings(true)} hitSlop={10} style={{ paddingHorizontal: 12 }} accessibilityRole="button" accessibilityLabel="Notes password">
              <Ionicons name="key-outline" size={21} color={c.text} />
            </Pressable>}
            <Pressable onPress={() => { if (searching) Keyboard.dismiss(); setSearching(!searching); setQ(""); }} hitSlop={10} style={{ paddingHorizontal: 10 }}
              accessibilityRole="button" accessibilityLabel={searching ? "Close search" : tab === "Tasks" ? "Search tasks" : "Search notes"}>
              <Ionicons name={searching ? "close" : "search"} size={22} color={c.text} />
            </Pressable>
          </View>
        ),
      }} />

      <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, marginHorizontal: 12, marginTop: 10, marginBottom: 5, padding: 4, borderRadius: 16, borderWidth: 1, backgroundColor: c.card2, borderColor: c.border }}>
        {([["Tasks", "list-outline"], ["Notes", "document-text-outline"]] as const).map(([name, icon]) => {
          const selected = tab === name;
          return (
            <Pressable key={name} accessibilityLabel={name} accessibilityRole="tab" accessibilityState={{ selected }}
              onPress={() => { if (!selected) changeTab(name); }}
              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 42, borderRadius: 12, backgroundColor: selected ? c.card : "transparent" }}>
              <Ionicons name={icon} size={18} color={selected ? c.accentStrong : c.muted} />
              <T weight="700" color={selected ? c.accentStrong : c.muted}>{name}</T>
            </Pressable>
          );
        })}
      </View>

      {tab === "Notes" ? (
        <ScrollView contentContainerStyle={{ padding: 12, gap: 9 }}>
          <Button icon="add" title="New note" onPress={() => setNoteEditor({})} style={{ alignSelf: "flex-end" }} />
          {visibleNotes.map((note) => (
            <Pressable key={note.id} accessibilityRole="button" accessibilityLabel={note.enc ? "Open locked note" : `Open note: ${note.title || "Untitled note"}`} onPress={() => openNote(note)}
              style={({ pressed }) => ({ backgroundColor: pressed ? c.card2 : c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, minHeight: 76, padding: 12, flexDirection: "row", alignItems: "center", gap: 11 })}>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: note.enc ? c.card2 : c.accentSoft, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={note.enc ? "lock-closed-outline" : "document-text-outline"} size={19} color={note.enc ? c.muted : c.accentStrong} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <T weight="700" numberOfLines={2}>{note.enc ? "Locked note" : note.title || "Untitled note"}</T>
                {note.enc ? <T muted size={12.5}>Password required</T> : !!note.note && <T muted size={13} numberOfLines={2}>{note.note}</T>}
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.muted} />
            </Pressable>
          ))}
          {!visibleNotes.length && <View style={{ alignItems: "center", gap: 8, borderRadius: 16, borderColor: c.border, borderWidth: 1, borderStyle: "dashed", paddingVertical: 28 }}>
            <Ionicons name="document-text-outline" size={24} color={c.muted} />
            <T muted>{noteQuery ? "No notes match your search" : "No notes yet"}</T>
          </View>}
          {!noteQuery && (legacyLists.length > 0 || legacyTasks.length > 0) && (
            <View style={{ gap: 8, borderTopWidth: 1, borderColor: c.border, paddingTop: 12 }}>
              <T weight="700">Previously locked items</T>
              {legacyLists.map((list) => (
                <Pressable key={list.id} accessibilityState={{ expanded: legacyListId === list.id && !list.locked }} onPress={() => {
                  if (legacyListId === list.id) { setLegacyListId(null); lk.lock(); }
                  else if (!list.locked) setLegacyListId(list.id);
                  else setGate({ then: async () => { if (lk.isUnlocked()) setLegacyListId(list.id); } });
                }} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 9, padding: 12, backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 14 }}>
                  <Ionicons name="lock-closed-outline" size={17} color={c.muted} />
                  <T style={{ flex: 1 }}>{list.locked ? "Locked list" : list.name}</T>
                  <Ionicons name={legacyListId === list.id && !list.locked ? "chevron-up" : "chevron-down"} size={15} color={c.muted} />
                </Pressable>
              ))}
              {legacyList && !legacyList.locked && lk.tasks.filter((t) => t.listId === legacyList.id).map(taskRow)}
              {legacyTasks.map(taskRow)}
            </View>
          )}
        </ScrollView>
      ) : (<>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginHorizontal: 12, marginTop: 7, marginBottom: 3 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`List: ${filterName}. Change list`} onPress={() => setPickList(true)}
          style={({ pressed }) => ({ flex: 1, minHeight: 44, borderWidth: 1, borderColor: c.border, borderRadius: 12, backgroundColor: pressed ? c.card2 : c.card, flexDirection: "row", alignItems: "center", paddingHorizontal: 9, gap: 6 })}>
          <Ionicons name="folder-outline" size={17} color={c.accentStrong} />
          <T style={{ flex: 1 }} numberOfLines={1} weight="600" size={13.5}>{filterName}</T>
          <Ionicons name="chevron-down" size={14} color={c.muted} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Add tasks in batch" onPress={() => router.push({ pathname: "/task/batch", params: { list: listParam } })}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 12, borderColor: c.border, borderWidth: 1, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.card2 : c.card })}>
          <Ionicons name="layers-outline" size={18} color={c.accentStrong} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/task/[id]", params: { id: "new", list: listParam } })}
          onLongPress={() => router.push({ pathname: "/task/batch", params: { list: listParam } })}
          style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 11, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 12, backgroundColor: c.primary, opacity: pressed ? 0.8 : 1 })}>
          <Ionicons name="add" size={18} color={c.onPrimary} /><T size={13.5} weight="700" color={c.onPrimary}>New task</T>
        </Pressable>
      </View>
      {Platform.OS !== "web" && allowed === false && (
        <Pressable onPress={async () => { const ok = await notificationsAllowed(true); setAllowed(ok); if (!ok) Linking.openSettings(); }}
          style={{ margin: 12, marginBottom: 0, backgroundColor: c.note, borderColor: c.noteBorder, borderWidth: 1, borderRadius: 12, padding: 12 }}>
          <T size={13.5} color={c.noteText}><T weight="700" size={13.5} color={c.noteText}>Notifications are off. </T>Tap to allow them, so your to-dos ring on this phone at their time.</T>
        </Pressable>
      )}

      {allowed && needsAlarmAccess && (
        <Pressable accessibilityRole="button" accessibilityLabel="Allow exact alarms"
          onPress={async () => {
            try {
              const result = await Notifications.requestExactAlarmPermissionsAsync();
              setNeedsAlarmAccess(!result.granted && result.canAskAgain);
            } catch { await Linking.openSettings(); }
          }}
          style={{ margin: 12, marginBottom: 0, backgroundColor: c.note, borderColor: c.noteBorder, borderWidth: 1, borderRadius: 12, padding: 12 }}>
          <T size={13.5} color={c.noteText}><T weight="700" size={13.5}>Allow exact alarms</T> so reminders ring on time, even with the app closed.</T>
        </Pressable>
      )}
      {empty ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 18, padding: 24 }}>
          <Ionicons name="list-outline" size={36} color={c.muted} />
          <T size={17} weight="600">No tasks yet</T>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(it) => it.task.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 12 }}
          renderSectionHeader={({ section }) => (
            <Pressable disabled={section.key !== "done"} onPress={() => setShowDone((s) => !s)}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingTop: 16, paddingBottom: 6 }}>
              <T weight="700" size={14} color={section.key === "overdue" ? c.danger : c.accentStrong} style={{ flex: 1 }}>{section.title} ({section.count})</T>
              {section.key === "done" && showDone && <Pressable onPress={clearDone} hitSlop={8}><T size={13} color={c.danger}>Clear</T></Pressable>}
              {section.key === "done" && <Ionicons name={showDone ? "chevron-up" : "chevron-down"} size={16} color={c.muted} />}
            </Pressable>
          )}
          renderItem={({ item }) => <View style={{ marginHorizontal: 12, marginBottom: 7 }}>
            {item.kind === "pending" ? pendingRow(item.task) : item.kind === "given" ? givenRow(item.task) : taskRow(item.task)}
          </View>}
          ListEmptyComponent={<T muted style={{ textAlign: "center", padding: 30 }}>{q ? "No tasks match your search" : filter === "given" ? "You haven't given a to-do to anyone yet. In New Task, pick people under “Assign to”." : "No tasks in this list"}</T>}
          ListFooterComponent={curList
            ? (
              <View style={{ flexDirection: "row", justifyContent: "center", gap: 24, padding: 20 }}>
                <Pressable onPress={() => deleteList(filter)}><T size={13} color={c.danger}>Delete this list</T></Pressable>
              </View>
            )
            : undefined}
        />
      )}

      </>)}

      <Sheet open={pickVoice} onClose={() => setPickVoice(false)} title="Task announcer language">
        {pickVoice && <>
          <T muted size={13}>Tasks and reminders use an Indian voice on this phone. Automatic detects the script. Choose a language if words sound wrong.</T>
          {(Object.keys(VOICE_LANGUAGES) as VoiceLanguage[]).map((code) => (
            <Pressable key={code} accessibilityRole="radio" accessibilityState={{ checked: voiceLanguage() === code }}
              onPress={() => { setVoiceLanguage(code); setPickVoice(false); }}
              style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <T style={{ flex: 1 }}>{VOICE_LANGUAGES[code]}</T>
              {voiceLanguage() === code && <Ionicons name="checkmark" size={21} color={c.accentStrong} />}
            </Pressable>
          ))}
        </>}
      </Sheet>
      <Sheet open={pickList} onClose={() => setPickList(false)} title="Lists">
        {([["all", "All Lists", "albums-outline"], ["today", "Today", "today-outline"], ["default", "Default", "list-outline"], ["given", "Given by me", "send-outline"]] as const)
          .concat(lists.map((l) => [l.id, l.name, "folder-outline"] as const) as never)
          .map(([id, name, icon]) => (
            <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: filter === id }} onPress={() => { setFilter(id); setPickList(false); }}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, backgroundColor: filter === id ? c.accentSoft : pressed ? c.card2 : c.card, borderWidth: 1, borderColor: c.border })}>
              <Ionicons name={icon} size={20} color={filter === id ? c.accentStrong : c.muted} />
              <T weight={filter === id ? "700" : "400"} color={filter === id ? c.accentStrong : c.text} style={{ flex: 1 }}>{name}</T>
              <T muted size={12.5}>{(id === "given" ? given.filter((t) => !t.done && t.status !== "declined").length : tasks.filter((t) => !t.done && (id === "all" || (id === "today" ? !!t.dueDate && t.dueDate <= localDate(0) : id === "default" ? !t.listId : t.listId === id))).length) || ""}</T>
              {filter === id && <Ionicons name="checkmark" size={17} color={c.accentStrong} />}
            </Pressable>
          ))}
        <Button variant="outline" icon="add" title="New List" onPress={() => { setPickList(false); setNewList(""); }} />
      </Sheet>
      {noteEditor && <NoteEditor {...noteEditor} onClose={() => { setNoteEditor(null); setLegacyListId(null); lk.lock(); }} />}
      <TodoUnlock open={!!gate} onClose={() => setGate(null)} then={gate?.then} lock={gate?.lock} />
      <TodoPasswordSettings open={pwSettings} onClose={() => setPwSettings(false)} />
      <Sheet open={newList !== null} onClose={() => setNewList(null)} title="New List">
        <TextInput value={newList ?? ""} onChangeText={setNewList} placeholder="Enter List Name" placeholderTextColor={c.muted} maxLength={60} autoFocus onSubmitEditing={addList}
          style={{ color: c.text, fontSize: 16, borderBottomWidth: 1.5, borderColor: c.accent, paddingVertical: 8 }} />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button variant="ghost" title="CANCEL" onPress={() => setNewList(null)} />
          <Button variant="ghost" title="ADD" disabled={!(newList ?? "").trim()} onPress={addList} />
        </View>
      </Sheet>
    </ScreenKeyboardAvoidingView>
  );
}

function NoteEditor({ note, onClose }: { note?: TodoNote; onClose: () => void }) {
  const { c } = useTheme();
  const { act } = useStore();
  const lk = useTodoLock("none");
  const editor = useNoteAutosave({ note, act, lock: lk, onClose });
  const { draft, edit, flush, busy, error } = editor;
  const controls = useRef<NoteEditorControls>(null);
  const [history, setHistory] = useState<NoteEditorHistory>({ canUndo: false, canRedo: false });
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => { if (state !== "active") void flush(); });
    return () => sub.remove();
  }, [flush]);
  const back = async () => {
    if (!error) return editor.close();
    if (await confirm({ title: "Discard unsaved changes?", ok: "Discard", danger: true })) onClose();
  };
  const remove = async () => {
    if (await confirm({ title: "Delete this note?", ok: "Delete", danger: true, icon: "trash-outline" })) await editor.remove();
  };
  if (note?.enc && !lk.isUnlocked()) {
    return <Sheet open onClose={onClose} title="Locked note"><Button title="Close" onPress={onClose} /></Sheet>;
  }
  return (
    <>
      <Modal visible={!editor.gate} animationType="slide" onRequestClose={() => { if (!controls.current?.closeMore()) void back(); }}>
        <ModalSafeArea style={{ backgroundColor: c.card }}>
          <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
            <View style={noteStyles.top}>
              <Pressable onPress={back} disabled={busy} accessibilityRole="button" accessibilityLabel="Back" style={noteStyles.icon}>
                <Ionicons name="chevron-back" size={24} color={c.accentStrong} />
              </Pressable>
              <View style={{ flex: 1 }} accessibilityLiveRegion="polite"><T muted size={12}>{editor.status}</T></View>
              {Platform.OS !== "web" && <View style={[noteStyles.history, { borderColor: c.border, backgroundColor: c.card2 }]}>
                {(["undo", "redo"] as const).map((command) => {
                  const enabled = command === "undo" ? history.canUndo : history.canRedo;
                  return <Pressable key={command} accessibilityRole="button"
                    accessibilityLabel={command === "undo" ? "Undo" : "Redo"} disabled={!enabled}
                    style={[noteStyles.icon, !enabled && { opacity: 0.35 }]} onPress={() => controls.current?.history(command)}>
                    <Ionicons name={command === "undo" ? "arrow-undo-outline" : "arrow-redo-outline"} size={19} color={c.text} />
                  </Pressable>;
                })}
              </View>}
            </View>
            <TextInput accessibilityLabel="Note title" placeholder="Title" placeholderTextColor={c.muted}
              value={draft.title} onChangeText={(title) => edit({ title })} maxLength={200} style={[noteStyles.title, { color: c.text }]} />
            <View style={[noteStyles.details, noteStyles.actions]}>
              <Pressable accessibilityRole="switch" accessibilityLabel="Lock this note" accessibilityState={{ checked: draft.locked }}
                disabled={busy} onPress={editor.toggleLock} style={[noteStyles.lock, { backgroundColor: draft.locked ? c.accentSoft : c.card2 }]}>
                <Ionicons name={draft.locked ? "lock-closed-outline" : "lock-open-outline"} size={16} color={c.accentStrong} />
                <T size={13}>Lock this note</T>
              </Pressable>
              {editor.id && <Pressable accessibilityRole="button" accessibilityLabel="Delete note" disabled={busy}
                style={noteStyles.icon} onPress={() => remove().catch(() => {})}>
                <Ionicons name="trash-outline" size={19} color={c.danger} />
              </Pressable>}
            </View>
            {!!error && <View accessibilityRole="alert" style={noteStyles.details}>
              <T size={13} color={c.danger}>{error}</T>
              {editor.canRetry && <Button small variant="ghost" title="Retry" onPress={() => void flush()} />}
            </View>}
            <NoteFormattingEditor html={draft.noteHtml ?? plainToHtml(draft.note)} onChange={edit} controls={controls} onHistory={setHistory} />
          </KeyboardAvoidingView>
        </ModalSafeArea>
      </Modal>
      <TodoUnlock lock open={editor.gate} onClose={editor.closeGate} then={editor.unlocked} />
    </>
  );
}

const noteStyles = StyleSheet.create({
  top: { minHeight: 54, paddingHorizontal: 12, gap: 8, flexDirection: "row", alignItems: "center" },
  history: { flexDirection: "row", borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { marginHorizontal: 18, paddingTop: 16, paddingBottom: 6, fontSize: 26, fontWeight: "700" },
  details: { paddingHorizontal: 18, paddingVertical: 4 },
  lock: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, minHeight: 36, borderRadius: 10 },
});
