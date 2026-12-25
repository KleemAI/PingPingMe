import { useCallback, useEffect, useState } from "react";
import { createNoteAutosave, initialDraft, noteProblem, type NoteLock, type SaveState } from "./noteAutosave";
import type { TodoNote } from "./types";

type Options = {
  note?: TodoNote;
  taskId?: string;
  act: (type: string, payload: Record<string, unknown>, message?: string, options?: { quiet?: boolean; silent?: boolean }) => Promise<unknown>;
  lock: NoteLock;
  onClose: () => void;
};

/** Shared by the Expo and desktop Notes editors. */
export function useNoteAutosave({ note, taskId, act, lock, onClose }: Options) {
  const [draft, setDraft] = useState(() => initialDraft(note));
  const [state, setState] = useState<SaveState>({ id: note?.id, pending: false, saving: false, error: "" });
  const [queue] = useState(() => createNoteAutosave(draft, note,
    (payload) => act("note.save", { ...payload, taskId }, undefined, { quiet: true, silent: true }), lock, setState));
  const [gate, setGate] = useState<"lock" | "close" | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = noteProblem(draft);
  const empty = !draft.title.trim() && !draft.note.trim();
  const needsKey = draft.locked && !lock.isUnlocked();
  const error = problem || state.error || (empty && state.id ? "Add some text or delete this note." : "");
  const status = error ? "Not saved" : needsKey ? "Unlock to save" : state.saving || (state.pending && !empty) ? "Saving…" : state.id ? "Saved" : "";

  useEffect(() => queue.cancelTimers, [queue]);
  const edit = useCallback((change: Partial<typeof draft>) => {
    setDraft(queue.edit(change));
  }, [queue]);
  const toggleLock = () => {
    edit({ locked: !draft.locked });
    if (!draft.locked && !lock.isUnlocked()) setGate("lock");
  };
  const closeGate = () => {
    // The dialog closes on success too. Only undo a new lock request on cancellation.
    if (gate === "lock" && !lock.isUnlocked()) edit({ locked: false });
    setGate(null);
  };
  const close = async () => {
    if (busy) return;
    if (needsKey && !empty && !lock.isUnlocked()) { setGate("close"); return; }
    setBusy(true);
    if (await queue.flush()) onClose();
    else setBusy(false);
  };
  const unlocked = async () => {
    if (gate === "close") await close();
    else await queue.flush();
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    if (await queue.remove((id) => act("note.delete", { id }, "Note deleted"))) onClose();
    else setBusy(false);
  };
  return {
    draft, edit, toggleLock, status, error, busy, id: state.id,
    canRetry: !!state.error && !busy && !problem && !empty && !needsKey,
    gate: !!gate, closeGate, unlocked, close, remove, flush: queue.flush,
  };
}
