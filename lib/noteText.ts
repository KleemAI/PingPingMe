/**
 * Plain text from the rich text editor's HTML (lib/noteEditorHtml.ts). Same rules as mobile/src/lib/noteDraft.ts.
 */
export function htmlToText(html: string) {
  return html
    .replace(/<div class="ck done">/g, "☑ ").replace(/<div class="ck">/g, "☐ ")
    .replace(/<li[^>]*>/g, "• ").replace(/<img[^>]*>/g, "\n📷 Photo\n")
    .replace(/<(br|\/p|\/div|\/h[1-3]|\/li|\/blockquote)[^>]*>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
}

/** The first non-empty line (a task's title rule). */
export const titleOf = (html: string) => (htmlToText(html).split("\n").map((l) => l.replace(/^[☐☑•]\s*/, "").trim()).find((l) => l && l !== "📷 Photo") ?? "").slice(0, 200);

/** The first line of a note as the editor shows it (bare text followed by <div>s is two lines) — an Office name. */
export const firstLineOf = (html: string) => titleOf(html.replace(/<(div|p|h[1-3]|blockquote|li)(\s[^>]*)?>/g, "<br>$&"));
