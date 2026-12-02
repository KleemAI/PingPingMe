/**
 * Office: your own documents, spreadsheets, presentations and PDFs, saved on the server (backend/src/office).
 * Documents open in the rich text editor (noteEditorHtml); spreadsheets open the Univer editor page the backend serves
 * at /office-editor/sheet.html; presentations use lib/slides.ts; PDFs show the uploaded file.
 * The same file is in lib/office.ts (web) and mobile/src/lib/office.ts (app): keep them identical.
 */
export type OfficeKind = "doc" | "sheet" | "slides" | "pdf";
export type OfficeDocInfo = { id: string; kind: OfficeKind; title: string; createdAt: number; updatedAt: number; size: number };
export type OfficeDoc = OfficeDocInfo & { content: string };

export const OFFICE_TITLE_MAX = 80;
export const OFFICE_API = "/api/v1/office";
export const KIND_LABEL: Record<OfficeKind, string> = { doc: "Document", sheet: "Spreadsheet", slides: "Presentation", pdf: "PDF" };
/** the round buttons on the Office home and the file icons: Document blue, Spreadsheet green, Presentation orange, PDF red */
export const KIND_COLOR: Record<OfficeKind, string> = { doc: "#0b5fa5", sheet: "#08784a", slides: "#d9733a", pdf: "#b8282c" };
export const UNTITLED: Record<OfficeKind, string> = { doc: "Untitled document", sheet: "Untitled spreadsheet", slides: "Untitled presentation", pdf: "Untitled PDF" };

type Api = (path: string, init?: RequestInit) => Promise<Response>;

/** an answer from the Office API that wasn't OK (status 0 = no connection) */
export class OfficeError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function officeCall<T>(api: Api, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await api(`${OFFICE_API}${path}`, init?.body === undefined ? { method: init?.method } : {
      method: init.method ?? "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(init.body),
    });
  } catch {
    throw new OfficeError("No connection to the server", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new OfficeError((data as { error?: string }).error ?? "Something went wrong", res.status);
  return data as T;
}

/** "edited just now" / "edited 5m ago" */
export const editedAgo = (ts: number, now = Date.now()) => {
  const m = Math.floor((now - ts) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : new Date(ts).toLocaleDateString();
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 2, 2026, 12:19" */
export function fileDate(ts: number) {
  const d = new Date(ts);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** "64.3 KB" */
export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Files Office can open (Open file): extension → the type the upload is sent as */
export const OPENABLE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  pdf: "application/pdf",
  // old 97–2003 files
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
};
/** for a file picker: ".docx,.xlsx,…" */
export const OPEN_ACCEPT = Object.keys(OPENABLE).map((e) => `.${e}`).join(",");
/** The upload type of a file Office can open — or why it can't be opened. */
export function openableType(name: string, mimeType?: string | null): { mime: string; name: string } | { error: string } {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (name.includes(".") && OPENABLE[ext]) return { mime: OPENABLE[ext], name };
  // a phone's file picker can give a name without its ending ("Document", "1000234567"): go by the type it reports
  const byType = Object.entries(OPENABLE).find(([, m]) => m === (mimeType ?? "").toLowerCase());
  if (byType) return { mime: byType[1], name: `${name || "file"}.${byType[0]}` };
  return { error: "Office opens Word (.docx, .doc), Excel (.xlsx, .xls, .csv), PowerPoint (.pptx, .ppt), PDF and text files" };
}

/** Download: what each kind is saved as */
export const EXPORT_AS: Record<OfficeKind, { ext: string; app: string }> = {
  doc: { ext: "docx", app: "Word" }, sheet: { ext: "xlsx", app: "Excel" }, slides: { ext: "pptx", app: "PowerPoint" }, pdf: { ext: "pdf", app: "PDF" },
};
/** the download link of a file (as .docx / .xlsx / .pptx / .pdf) */
export const exportPath = (id: string) => `${OFFICE_API}/${id}/export`;

/** a PDF's content: the uploaded file it shows */
export const pdfFileId = (content: string): string | null => {
  try { const j = JSON.parse(content); return typeof j?.fileId === "string" ? j.fileId : null; } catch { return null; }
};

/** conflict = the file was changed somewhere else (another phone or tab) after this copy was opened; nothing more is saved */
export type SaveState = "saved" | "saving" | "error" | "conflict";

type Saver = { flush: () => Promise<void> };
/** savers with a change not on the server yet (a screen that opens a file waits for them first) */
const unsaved = new Set<Saver>();
/** Save every pending change now; resolves when they're on the server (or failed). */
export const settleSaves = () => Promise.all([...unsaved].map((s) => s.flush())).then(() => undefined);
/** Is any change still waiting to be saved? (the web asks before the tab closes) */
export const hasUnsaved = () => unsaved.size > 0;

/**
 * Saves the latest content of one file: waits `delay` ms after the last change, one request at a time, and always ends
 * with the newest copy on the server (changes made while a save is running go in the next one).
 * `version` is the file's updatedAt when it was opened: the server refuses a save over a newer copy (state "conflict").
 */
export function makeSaver(api: Api, id: string, onState: (s: SaveState) => void, delay = 600, version?: number) {
  let pending: string | null = null;
  let title: string | undefined;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const send = async (content: string, name: string | undefined) => {
    onState("saving");
    try {
      const r = await officeCall<OfficeDocInfo>(api, `/${id}`, { method: "PUT", body: { content, title: name, base: version } });
      version = r.updatedAt;
      if (pending === null) onState("saved");
    } catch (e) {
      if (e instanceof OfficeError && (e.status === 409 || e.status === 404)) {
        stopped = true; // changed or deleted elsewhere: never overwrite it
        pending = null;
        unsaved.delete(self);
        onState("conflict");
      } else {
        if (pending === null) { pending = content; title ??= name; } // keep it: tried again with the next change or flush
        onState("error");
      }
      throw new Error("not saved");
    }
  };
  const run = async (): Promise<void> => {
    timer = null;
    if (running) { await running.catch(() => {}); return pending === null ? undefined : run(); }
    if (pending === null || stopped) { unsaved.delete(self); return; }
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
      if (stopped) return;
      pending = content;
      if (newTitle !== undefined) title = newTitle;
      unsaved.add(self);
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delay);
    },
    /** the person renamed the file themselves: a name taken from the first line must not overwrite it */
    forgetTitle() { title = undefined; },
    /** save now (leaving the screen) */
    flush() {
      if (timer) clearTimeout(timer);
      return run();
    },
    /** is everything on the server? (false after a failed save or when it was changed elsewhere) */
    ok() { return pending === null && !stopped; },
  };
  return self;
}

/** Open a file for editing: first wait for any save of it still running (else the old copy would come back). */
export async function openFile(api: Api, id: string) {
  await settleSaves();
  return officeCall<OfficeDoc>(api, `/${id}`);
}
