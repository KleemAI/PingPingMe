import type { TodoNote } from "./types";

type Content = { title: string; note: string; noteHtml?: string };
type Draft = Content & { locked: boolean };
type Version = Pick<TodoNote, "id" | "updatedAt">;
export type NoteLock = { isUnlocked: () => boolean; sealNote: (value: Content) => { enc: string; keyId: string } };
type Write = (payload: Record<string, unknown>) => Promise<unknown>;

export function initialDraft(note?: TodoNote): Draft {
  return { title: note?.title ?? "", note: note?.note ?? "", noteHtml: note?.noteHtml, locked: !!note?.enc };
}

export function noteProblem(draft: Draft) {
  if (draft.note.length > 2000) return "Shorten the note to 2,000 characters.";
  if ((draft.noteHtml?.length ?? 0) > 100_000) return "This note has too much formatting. Simplify it before saving.";
  return "";
}

export type SaveState = { id?: string; pending: boolean; saving: boolean; error: string };

/** One queue per open editor. A create must return its ID before the next edit can be written. */
export function createNoteAutosave(initial: Draft, version: Version | undefined, write: Write, lock: NoteLock, notify: (state: SaveState) => void) {
  let draft = initial;
  let saved = initial;
  let active: Promise<boolean> | undefined;
  let flushing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function cancelTimers() {
    clearTimeout(timer);
    clearTimeout(deadline);
    timer = deadline = undefined;
  }
  function report(error = "") {
    notify({ id: version?.id, pending: draft !== saved, saving: !!active, error });
  }
  async function drain() {
    while (!stopped && saved !== draft) {
      const next = draft;
      const title = next.title.trim();
      const note = next.note.trim();
      if (!title && !note) {
        if (version) throw new Error("Add some text or delete this note.");
        return true;
      }
      if (noteProblem(next)) return false;
      const content = { title, note, noteHtml: next.noteHtml };
      const result = await write({
        id: version?.id, updatedAt: version?.updatedAt,
        ...(next.locked ? lock.sealNote(content) : content),
      }) as Version;
      if (!result?.id || typeof result.updatedAt !== "number") throw new Error("Could not confirm the save. Try again.");
      version = { id: result.id, updatedAt: result.updatedAt };
      saved = next;
      // New typing has its own debounce, unless the editor needs to close immediately.
      if (!flushing && timer) break;
    }
    return !stopped;
  }
  function save(immediately: boolean): Promise<boolean> {
    cancelTimers();
    if (active) {
      if (immediately) flushing = true;
      return active;
    }
    if (stopped || draft === saved) return Promise.resolve(!stopped);
    flushing = immediately;
    active = Promise.resolve().then(drain).then((ok) => {
      active = undefined;
      report();
      return ok;
    }, (error: unknown) => {
      active = undefined;
      report(error instanceof Error ? error.message : "Could not save the note. Try again.");
      return false;
    });
    report();
    return active;
  }
  const autosave = () => save(false);
  const flush = () => save(true);
  function edit(change: Partial<Draft>) {
    draft = { ...draft, ...change };
    report();
    clearTimeout(timer);
    if ((active && flushing) || stopped || noteProblem(draft) || (draft.locked && !lock.isUnlocked()) ||
        (!draft.title.trim() && !draft.note.trim())) {
      cancelTimers();
    } else {
      timer = setTimeout(autosave, 650);
      // Long, uninterrupted typing still gets periodic saves.
      deadline ??= setTimeout(autosave, 4000);
    }
    return draft;
  }
  return {
    edit, flush, cancelTimers,
    async remove(del: (id: string) => Promise<unknown>) {
      cancelTimers();
      stopped = true;
      await active;
      try {
        if (version) await del(version.id);
        return true;
      } catch (error) {
        stopped = false;
        report(error instanceof Error ? error.message : "Could not delete the note.");
        return false;
      }
    },
  };
}
