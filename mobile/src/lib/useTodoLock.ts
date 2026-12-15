/** Locked to-do lists in the app: the unlocked key lives only in memory (closing the app locks again). See todoLock.ts. */
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { useStore } from "./store";
import { fromB64, setRandom, toB64 } from "./e2eCore";
import type { Task, TaskList, TodoNote } from "./types";
import { keyIdOf, keyFits, lockPayload, newVault, onTodoKey, openTodos, openVault, seal, setTodoKey, todoKey, unlockPayload, unseal, wrapKey, type LockedTask, type NotesPasswordDeriver } from "./todoLock";

setRandom((n) => Crypto.getRandomBytes(n)); // the phone's secure random source (keys, salts, nonces)

export type OpenTask = Task & { locked: boolean };
export type OpenList = TaskList & { locked: boolean; secret: boolean };
type TaskView = "decrypted" | "locked" | "none";
const EMPTY_TASK_VIEW = { tasks: [] as OpenTask[], lists: [] as OpenList[] };

/** Give the password dialog a chance to show the busy state before key derivation. */
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Your to-dos and lists with locked ones opened (when unlocked), and the Notes password actions. */
export function useTodoLock(taskView: TaskView = "decrypted") {
  const { state, act, toast } = useStore();
  const uid = state?.me.id ?? "";
  const [, tick] = useState(0);
  useEffect(() => onTodoKey(() => tick((x) => x + 1)), []);
  const vault = state?.todoVault;
  const lockedNoteCount = state?.todoNotes?.filter((note) => !!note.enc).length ?? 0;
  // only a key that matches the Notes password on the server (a reset on another device replaces it)
  const raw = uid ? todoKey(uid) : null;
  const key = keyFits(raw, vault) ? raw : null;
  useEffect(() => { if (raw && vault && !keyFits(raw, vault)) setTodoKey(uid, null); }, [raw, vault, uid]);
  const taskKey = taskView === "decrypted" ? key : null;
  const opened = useMemo(
    () => taskView === "none" ? EMPTY_TASK_VIEW : openTodos(taskKey, state?.tasks ?? [], state?.taskLists ?? []),
    [taskView, taskKey, state?.tasks, state?.taskLists],
  );
  // the latest vault, also for callbacks made in an earlier render (e.g. "lock this list" queued before the password existed)
  const vaultRef = useRef(vault);
  useLayoutEffect(() => { vaultRef.current = vault; });
  /**
   * The unlocked key right now (fresh: it may have been unlocked a moment ago). A key that doesn't match the vault is
   * refused; right after creating the password the new vault may not be in the state yet, so then the key is trusted.
   */
  const liveKey = useCallback(() => {
    const k = todoKey(uid);
    return k && (!vaultRef.current || keyFits(k, vaultRef.current)) ? k : null;
  }, [uid]);

  /** open the key with the Notes password; false = wrong password */
  const unlock = useCallback(async (password: string, deriveKey?: NotesPasswordDeriver) => {
    if (!vault) return false;
    await nextTick();
    const k = await openVault(vault, password, deriveKey);
    if (k) setTodoKey(uid, k);
    // a password made before the key backup existed: back the key up now (so "forgot password" keeps the data)
    if (k && !vault.backup) act("todo.password.backup", { key: toB64(k) }, undefined, { quiet: true, silent: true }).catch(() => {});
    return !!k;
  }, [vault, uid, act]);
  /** create the Notes password (first time): a new key, wrapped with it */
  const create = useCallback(async (password: string) => {
    await nextTick();
    const { vault: v, key: k } = await newVault(password);
    await act("todo.password.create", { vault: v, key: toB64(k) }, "Notes password created");
    setTodoKey(uid, k);
  }, [act, uid]);
  /** email a code for change / forgot. Returns where it went (and, on a test server without email, the code). */
  const sendCode = useCallback(async () => (await act("todo.password.code", {})) as { email?: string; sent?: boolean; retryIn?: number; devCode?: string }, [act]);
  /** forgot: a new key and password; every locked list is deleted on the server */
  const reset = useCallback(async (code: string, newPassword: string) => {
    await nextTick();
    const { vault: v, key: k } = await newVault(newPassword);
    await act("todo.password.reset", { code, vault: v, key: toB64(k), deleteLocked: true, deleteLockedNotes: lockedNoteCount > 0 }, "New Notes password set — what was locked with the old one was deleted");
    setTodoKey(uid, k);
  }, [act, uid, lockedNoteCount]);
  /**
   * forgot, with the key backup: the email code gets the key back from the server, the new password wraps the same key —
   * nothing is deleted. false = no backup on the server (a password made before backups), so only reset() is left.
   */
  const recover = useCallback(async (code: string, newPassword: string) => {
    const r = (await act("todo.password.recover", { code })) as { key?: string } | null;
    if (!r?.key) return false;
    const k = fromB64(r.key);
    if (!keyFits(k, vaultRef.current)) throw new Error("The backup doesn't match your Notes password — please try again");
    await nextTick();
    await act("todo.password.rewrap", { key: r.key, vault: await wrapKey(k, newPassword) }, "New Notes password set — your locked items are kept");
    return true;
  }, [act]);
  const lock = useCallback(() => setTodoKey(uid, null), [uid]);

  /** for task.save / task.batch: the sealed to-do when the list is locked (or `lockIt`: this to-do alone is locked), else null */
  const sealFor = useCallback((listId: string | undefined, t: LockedTask, lockIt = false) => {
    const l = listId ? opened.lists.find((x) => x.id === listId) : undefined;
    if (!l?.secret && !lockIt) return null;
    if (l?.locked) throw new Error("Unlock this list first");
    const k = liveKey();
    if (!k) throw new Error("Unlock this list first");
    return seal(k, t);
  }, [opened.lists, liveKey]);

  // the latest raw to-dos: "lock this list" may run right after unlocking, before this hook renders with the key
  const rawRef = useRef({ tasks: state?.tasks ?? [], lists: state?.taskLists ?? [] });
  useLayoutEffect(() => { rawRef.current = { tasks: state?.tasks ?? [], lists: state?.taskLists ?? [] }; });
  const lockList = useCallback(async (l: OpenList) => {
    const k = liveKey();
    if (!k) throw new Error("Unlock first");
    const tasks = openTodos(k, rawRef.current.tasks, rawRef.current.lists).tasks; // opened with the key we have now
    if (tasks.some((t) => t.listId === l.id && t.locked)) return toast("A to-do in this list can't be opened with this password — the list wasn't locked", "error");
    await act("list.lock", lockPayload(k, l, tasks), "List locked 🔒");
  }, [act, liveKey, toast]);
  const unlockList = useCallback(async (l: OpenList) => {
    if (!liveKey() || l.locked) throw new Error("Unlock first");
    // a to-do that can't be opened would lose its only (encrypted) copy
    if (opened.tasks.some((t) => t.listId === l.id && t.locked)) return toast("A to-do in this list can't be opened with this password — the lock wasn't removed", "error");
    await act("list.unlock", unlockPayload(l, opened.tasks), "Lock removed — this list is readable again");
  }, [act, liveKey, opened.tasks, toast]);

  const openNote = (note: TodoNote) => {
    if (!note.enc) return note;
    const key = liveKey();
    const content = key && unseal<LockedTask>(key, note.enc);
    if (!content) {
      toast("This note couldn't be opened with your current password", "error");
      return null;
    }
    return { ...note, title: content.title, note: content.note, noteHtml: content.noteHtml };
  };

  const sealNote = (content: LockedTask) => {
    const key = liveKey();
    if (!key) throw new Error("Unlock with your Notes password first");
    return { enc: seal(key, content), keyId: keyIdOf(key) };
  };

  // what a password reset deletes: locked lists (with their to-dos) and to-dos locked on their own
  const lockedLists = useMemo(() => new Set(state?.taskLists?.filter((list) => list.enc).map((list) => list.id)), [state?.taskLists]);
  const lockedTodos = useMemo(() => state?.tasks?.filter((task) => task.enc && !lockedLists.has(task.listId ?? "")).length ?? 0, [state?.tasks, lockedLists]);

  return {
    lockedListCount: lockedLists.size, lockedTodoCount: lockedTodos,
    unlocked: !!key, hasPassword: !!vault, hasBackup: !!vault?.backup, tasks: opened.tasks as OpenTask[], lists: opened.lists as OpenList[],
    openNote, sealNote, lockedNoteCount,
    unlock, create, sendCode, recover, reset, lock, sealFor, lockList, unlockList,
    /** unlocked right now (fresh — also right after unlocking, before the next render) */
    isUnlocked: () => !!liveKey(),
  };
}
