/**
 * Hand-over between the task screen and the full-screen note editor: the task screen puts the note here and opens
 * /task/note; the editor writes the result back and goes back; the task screen picks it up when it's shown again.
 * An Office document uses the same editor with `onChange` instead: its changes go to that callback only and never
 * become a `result` (so they can't end up in the next task that is opened).
 */
type Draft = {
  html: string; readOnly: boolean; title: string; result?: string;
  /** shown while the page is empty (default "Write your note…") */
  placeholder?: string;
  /** Office: called with every change instead of keeping a result */
  onChange?: (html: string) => void;
  /** Office: save the document as a Word file and share it */
  onShare?: () => Promise<void>;
};
let draft: Draft = { html: "", readOnly: false, title: "" };
/** the last copy handed to onChange */
let sent = "";
/** Office: how saving goes ("saved" / "saving" / "error" / "conflict"), shown in the editor's header; null = a to-do note */
export type DraftStatus = "saved" | "saving" | "error" | "conflict";
let status: DraftStatus | null = null;
const statusListeners = new Set<(s: DraftStatus | null) => void>();

export const noteDraft = {
  open(d: Omit<Draft, "result">) { draft = { ...d }; sent = d.html; status = d.onChange ? "saved" : null; statusListeners.forEach((f) => f(status)); },
  /** the Office saver reports here */
  setStatus(s: DraftStatus) { status = s; statusListeners.forEach((f) => f(s)); },
  getStatus: () => status,
  onStatus(f: (s: DraftStatus | null) => void) { statusListeners.add(f); return () => { statusListeners.delete(f); }; },
  get: () => draft,
  finish(html: string) {
    if (draft.onChange) {
      if (html !== sent) { sent = html; draft.onChange(html); }
      return;
    }
    draft = { ...draft, result: html };
  },
  /** the edited note, once (undefined when nothing came back) */
  take() { const r = draft.result; draft = { ...draft, result: undefined }; return r; },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** An old plain-text note as editor HTML. */
export const plainToHtml = (text: string) => text ? text.split("\n").map((l) => `<div>${l ? esc(l) : "<br>"}</div>`).join("") : "";

/** Plain text of a formatted note, for the preview on the task screen. */
export function htmlToText(html: string) {
  return html
    .replace(/<div class="ck done">/g, "☑ ").replace(/<div class="ck">/g, "☐ ")
    .replace(/<li[^>]*>/g, "• ").replace(/<img[^>]*>/g, "\n📷 Photo\n")
    .replace(/<(br|\/p|\/div|\/h[1-3]|\/li|\/blockquote)[^>]*>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
}

/**
 * The task's title: the first line of its note. (Tasks keep this exact rule — their saved titles were made with it;
 * Office names use firstLineOf, which also breaks the line where a <div> starts.)
 */
export const titleOf = (html: string) => (htmlToText(html).split("\n").map((l) => l.replace(/^[☐☑•]\s*/, "").trim()).find((l) => l && l !== "📷 Photo") ?? "").slice(0, 200);

/** The first line of a note as the editor shows it (bare text followed by <div>s is two lines). */
export const firstLineOf = (html: string) => titleOf(html.replace(/<(div|p|h[1-3]|blockquote|li)(\s[^>]*)?>/g, "<br>$&"));

/** An old task (title + separate note) as one note whose first line is the title. */
export function noteWithTitle(title: string, html: string) {
  if (!title.trim() || titleOf(html) === title.trim().slice(0, 200)) return html;
  return `<div>${esc(title.trim())}</div>${html}`;
}
