/**
 * Office: your own documents and spreadsheets, saved on the server (backend/src/office). Documents open in the note
 * editor (/task/note); spreadsheets open the Univer editor page the backend serves at /office/sheet.html.
 */
export type OfficeKind = "doc" | "sheet";
export type OfficeDocInfo = { id: string; kind: OfficeKind; title: string; createdAt: number; updatedAt: number; size: number };
export type OfficeDoc = OfficeDocInfo & { content: string };

export const OFFICE_TITLE_MAX = 80;
export const OFFICE_API = "/api/v1/office";
export const KIND_LABEL: Record<OfficeKind, string> = { doc: "Document", sheet: "Spreadsheet" };

type Api = (path: string, init?: RequestInit) => Promise<Response>;

export async function officeCall<T>(api: Api, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await api(`${OFFICE_API}${path}`, init?.body === undefined ? { method: init?.method } : {
      method: init.method ?? "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(init.body),
    });
  } catch {
    throw new Error("No connection to the server");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong");
  return data as T;
}

/** "edited just now" / "edited 5m ago" */
export const editedAgo = (ts: number, now = Date.now()) => {
  const m = Math.floor((now - ts) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : new Date(ts).toLocaleDateString();
};

export type SaveState = "saved" | "saving" | "error";

/** savers with a change not on the server yet (the file list waits for them before it reloads) */
const unsaved = new Set<{ flush: () => Promise<void> }>();
/** Save every pending change now; resolves when they're on the server (or failed). */
export const settleSaves = () => Promise.all([...unsaved].map((s) => s.flush())).then(() => undefined);

/**
 * Saves the latest content of one file: waits `delay` ms after the last change, one request at a time, and always ends
 * with the newest copy on the server (changes made while a save is running go in the next one).
 */
export function makeSaver(api: Api, id: string, onState: (s: SaveState) => void, delay = 600) {
  let pending: string | null = null;
  let title: string | undefined;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = async (content: string, name: string | undefined) => {
    onState("saving");
    try {
      await officeCall(api, `/${id}`, { method: "PUT", body: { content, title: name } });
      if (pending === null) onState("saved");
    } catch {
      if (pending === null) { pending = content; title ??= name; } // keep it: tried again with the next change or flush
      onState("error");
      throw new Error("not saved");
    }
  };
  const run = async (): Promise<void> => {
    timer = null;
    if (running) { await running.catch(() => {}); return pending === null ? undefined : run(); }
    if (pending === null) { unsaved.delete(self); return; }
    const content = pending;
    const name = title;
    pending = null;
    title = undefined;
    running = send(content, name);
    try { await running; } catch { return; } finally { running = null; }
    if (pending !== null) return run();
    unsaved.delete(self);
  };
  const self = {
    /** the newest content (and a new name, when it changes with it) */
    change(content: string, newTitle?: string) {
      pending = content;
      if (newTitle !== undefined) title = newTitle;
      unsaved.add(self);
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delay);
    },
    /** save now (leaving the screen) */
    flush() {
      if (timer) clearTimeout(timer);
      return run();
    },
  };
  return self;
}
