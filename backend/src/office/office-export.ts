import ExcelJS from "exceljs";
import HTMLtoDOCX from "html-to-docx";
import PptxGenJS from "pptxgenjs";

/**
 * Saving Office files back as real Word / Excel / PowerPoint files (Download): a document → .docx, a spreadsheet →
 * .xlsx (values, formulas, bold / italic / colours, merged cells, column widths), a presentation → .pptx.
 * Pictures (uploads linked by id) are put inside the file.
 */

/** pictures put inside one downloaded file, in all (a document / presentation with more leaves the rest out) */
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

export type LoadImage = (fileId: string) => Promise<{ data: Buffer; mime: string } | null>;
export const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A document (editor HTML) as a Word file. */
export async function htmlToDocx(html: string, title: string, loadImage: LoadImage): Promise<Buffer> {
  // pictures: put the picture itself in (Word can't load our links) — at most MAX_PICTURE_BYTES in all
  const ids = [...new Set([...html.matchAll(/data-file="([\w-]{1,40})"/g)].map((m) => m[1]))];
  const pics = new Map<string, string>();
  let bytes = 0;
  for (const id of ids.slice(0, 60)) {
    const img = await loadImage(id);
    if (!img || bytes + img.data.length > MAX_PICTURE_BYTES) continue;
    bytes += img.data.length;
    pics.set(id, `data:${img.mime};base64,${img.data.toString("base64")}`);
  }
  const body = html
    // our own pictures become a marker first…
    .replace(/<img\b[^>]*data-file="([\w-]{1,40})"[^>]*>/gi, (_, id: string) => (pics.has(id) ? `\u0001IMG:${id}\u0001` : ""))
    // …then nothing else that could make the server fetch an address goes through (html-to-docx downloads <img src="http…">)
    .replace(/<(img|image|svg|link|object|embed|iframe|video|audio|source|script|style)\b[\s\S]*?(<\/\1\s*>|\/?>)/gi, "")
    .replace(/\u0001IMG:([\w-]{1,40})\u0001/g, (_, id: string) => `<img src="${pics.get(id)}" style="max-width:600px" />`)
    // checklists: a box in front of the line
    .replace(/<div class="ck done">/g, "<p>☑ ").replace(/<div class="ck">/g, "<p>☐ ")
    // the editor writes <div> lines; Word wants paragraphs
    .replace(/<div(\s[^>]*)?>/g, "<p$1>").replace(/<\/div>/g, "</p>")
    .replace(/<p(\s[^>]*)?>\s*<br\s*\/?>\s*<\/p>/g, "<p$1>&nbsp;</p>");
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${body || "<p></p>"}</body></html>`;
  const out = await HTMLtoDOCX(doc, null, { title, creator: "Business Messaging Office", font: "Calibri", fontSize: 22, table: { row: { cantSplit: true } } });
  return Buffer.isBuffer(out) ? out : Buffer.from(await (out as Blob).arrayBuffer());
}

/** a cell of a Univer snapshot: `si` = a shared formula (only its first cell has `f`; the others are moved copies) */
type UCell = { v?: unknown; f?: string; si?: string; s?: string | UStyle | null };
type UStyle = { n?: { pattern?: string }; bl?: number; it?: number; ul?: { s?: number }; st?: { s?: number }; fs?: number; ff?: string; cl?: { rgb?: string }; bg?: { rgb?: string }; ht?: number; vt?: number; tb?: number };
type USheet = {
  name?: string; cellData?: Record<string, Record<string, UCell>>;
  mergeData?: { startRow: number; endRow: number; startColumn: number; endColumn: number }[];
  columnData?: Record<string, { w?: number; hd?: number }>; rowData?: Record<string, { h?: number; hd?: number }>;
};
type UWorkbook = { sheetOrder?: string[]; sheets?: Record<string, USheet>; styles?: Record<string, UStyle> };

const colNum = (l: string) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const colName = (n: number) => { let s = ""; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
/** a formula copied `dr` rows and `dc` columns away: relative references move, $-fixed ones and text in quotes stay */
export function moveFormula(f: string, dr: number, dc: number) {
  return f.split(/("(?:[^"]|"")*")/).map((part, i) => (i % 2 ? part : part.replace(
    /(^|[^A-Za-z0-9_.$])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g,
    (_m, pre: string, ca: string, col: string, ra: string, row: string) => {
      const c = ca ? colNum(col) : colNum(col) + dc;
      const r = ra ? Number(row) : Number(row) + dr;
      return c < 0 || r < 1 ? `${pre}#REF!` : `${pre}${ca}${colName(c)}${ra}${r}`;
    },
  ))).join("");
}

const argb = (rgb?: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(rgb ?? "") ?? /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/i.exec(rgb ?? "");
  if (!m) return undefined;
  if (m.length === 2) return `FF${m[1].toUpperCase()}`;
  return `FF${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
};

/** A spreadsheet (Univer workbook JSON) as an Excel file. */
export async function workbookToXlsx(json: string, title: string): Promise<Buffer> {
  let wbData: UWorkbook = {};
  try { wbData = json ? JSON.parse(json) : {}; } catch { /* a broken copy saves as an empty book */ }
  const wb = new ExcelJS.Workbook();
  wb.creator = "Business Messaging Office";
  wb.title = title;
  const order = wbData.sheetOrder?.length ? wbData.sheetOrder : Object.keys(wbData.sheets ?? {});
  const used = new Set<string>();
  for (const sid of order) {
    const sh = wbData.sheets?.[sid];
    if (!sh) continue;
    // Excel sheet names: ≤ 31 characters, none of []:*?/\ , no ' at either end, not "History", unique
    let base = (sh.name || "Sheet").replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").slice(0, 31).trim() || "Sheet";
    if (base.toLowerCase() === "history") base = "History sheet";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1).trim()} ${n}`;
    used.add(name.toLowerCase());
    // shared formulas: where each starts (its first cell has the formula)
    const shared = new Map<string, { f: string; r: number; c: number }>();
    for (const [r, row] of Object.entries(sh.cellData ?? {})) {
      for (const [c, cell] of Object.entries(row ?? {})) if (cell?.si && cell.f && !shared.has(cell.si)) shared.set(cell.si, { f: cell.f, r: Number(r), c: Number(c) });
    }
    const ws = wb.addWorksheet(name);
    for (const [r, row] of Object.entries(sh.cellData ?? {})) {
      for (const [c, cell] of Object.entries(row ?? {})) {
        if (!cell) continue;
        const x = ws.getCell(Number(r) + 1, Number(c) + 1);
        const v = cell.v;
        const val = typeof v === "number" || typeof v === "string" || typeof v === "boolean" ? v : undefined;
        const origin = !cell.f && cell.si ? shared.get(cell.si) : undefined;
        const formula = cell.f ?? (origin ? moveFormula(origin.f, Number(r) - origin.r, Number(c) - origin.c) : undefined);
        if (formula) x.value = { formula: formula.replace(/^=/, ""), result: val as ExcelJS.CellValue } as ExcelJS.CellFormulaValue;
        else if (val !== undefined) x.value = val;
        const st: UStyle | undefined = typeof cell.s === "string" ? wbData.styles?.[cell.s] : cell.s ?? undefined;
        if (st) {
          const color = argb(st.cl?.rgb);
          if (st.bl || st.it || st.ul?.s || st.st?.s || st.fs || color || st.ff) {
            x.font = { bold: !!st.bl, italic: !!st.it, underline: !!st.ul?.s, strike: !!st.st?.s, ...(st.fs ? { size: st.fs } : {}), ...(st.ff ? { name: st.ff } : {}), ...(color ? { color: { argb: color } } : {}) };
          }
          if (st.n?.pattern) x.numFmt = st.n.pattern; // dates, ₹, %, decimals
          const bg = argb(st.bg?.rgb);
          if (bg) x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
          const h = st.ht === 2 ? "center" : st.ht === 3 ? "right" : st.ht === 1 ? "left" : undefined;
          const vAlign = st.vt === 2 ? "middle" : st.vt === 1 ? "top" : st.vt === 3 ? "bottom" : undefined;
          if (h || vAlign || st.tb === 3) x.alignment = { ...(h ? { horizontal: h } : {}), ...(vAlign ? { vertical: vAlign } : {}), ...(st.tb === 3 ? { wrapText: true } : {}) };
        }
      }
    }
    for (const m of sh.mergeData ?? []) {
      try { ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1); } catch { /* overlapping merge */ }
    }
    for (const [c, col] of Object.entries(sh.columnData ?? {})) {
      const column = ws.getColumn(Number(c) + 1);
      if (col?.w) column.width = Math.max(2, Math.round(((col.w - 5) / 7) * 10) / 10);
      if (col?.hd) column.hidden = true;
    }
    for (const [r, row] of Object.entries(sh.rowData ?? {})) {
      const x = ws.getRow(Number(r) + 1);
      if (row?.h) x.height = Math.round(row.h * 0.75 * 10) / 10;
      if (row?.hd) x.hidden = true;
    }
  }
  if (!wb.worksheets.length) wb.addWorksheet("Sheet1");
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** the presentation colours — the same list as lib/slides.ts THEMES */
const THEMES = [
  { bg: "FFFFFF", text: "111827", accent: "D9733A" }, { bg: "0B5FA5", text: "FFFFFF", accent: "FFD166" },
  { bg: "111827", text: "F9FAFB", accent: "38BDF8" }, { bg: "D9733A", text: "FFFFFF", accent: "FFF3C4" },
  { bg: "08784A", text: "FFFFFF", accent: "BBF7D0" }, { bg: "FFF6D6", text: "3B2F00", accent: "B45309" },
  { bg: "EDE9FE", text: "2E1065", accent: "7C3AED" }, { bg: "B8282C", text: "FFFFFF", accent: "FECACA" },
];
type DeckSlide = { layout?: string; title?: string; body?: string; theme?: number; image?: string };

/** A presentation (the app's slides JSON) as a PowerPoint file (16:9). */
export async function deckToPptx(json: string, title: string, loadImage: LoadImage): Promise<Buffer> {
  let slides: DeckSlide[] = [];
  try { slides = (JSON.parse(json || "{}").slides ?? []) as DeckSlide[]; } catch { /* a broken copy: one empty slide */ }
  if (!slides.length) slides = [{ layout: "title", title: "", body: "", theme: 1 }];
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9"; // 10 × 5.625 in
  pptx.title = title;
  pptx.author = "Business Messaging Office";
  let pictureBytes = 0;
  for (const s of slides.slice(0, 100)) {
    const th = THEMES[s.theme ?? 0] ?? THEMES[0];
    const slide = pptx.addSlide();
    slide.background = { color: th.bg };
    const points = (s.body ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    let img = s.image ? await loadImage(s.image) : null;
    if (img && pictureBytes + img.data.length > MAX_PICTURE_BYTES) img = null;
    if (img) pictureBytes += img.data.length;
    const picture = img ? { data: `data:${img.mime};base64,${img.data.toString("base64")}` } : null;
    if (s.layout === "title") {
      if (picture) slide.addImage({ ...picture, x: 3.5, y: 0.35, w: 3, h: 1.6, sizing: { type: "contain", w: 3, h: 1.6 } });
      slide.addText(s.title || " ", { x: 0.6, y: picture ? 2.05 : 1.6, w: 8.8, h: 1.3, fontSize: 40, bold: true, color: th.text, align: "center", valign: "middle", fontFace: "Segoe UI" });
      if (points.length) {
        slide.addShape(pptx.ShapeType.rect, { x: 4.4, y: picture ? 3.45 : 3.0, w: 1.2, h: 0.06, fill: { color: th.accent }, line: { color: th.accent } });
        slide.addText(points.join(" · "), { x: 0.6, y: picture ? 3.6 : 3.15, w: 8.8, h: 0.9, fontSize: 20, color: th.text, align: "center", valign: "top", fontFace: "Segoe UI" });
      }
    } else {
      slide.addText(s.title || " ", { x: 0.6, y: 0.35, w: 8.8, h: 0.9, fontSize: 30, bold: true, color: th.text, valign: "middle", fontFace: "Segoe UI" });
      slide.addShape(pptx.ShapeType.rect, { x: 0.62, y: 1.25, w: 0.8, h: 0.05, fill: { color: th.accent }, line: { color: th.accent } });
      const textW = picture ? 5.2 : 8.8;
      if (points.length) {
        slide.addText(points.map((p) => ({ text: p, options: { bullet: { code: "2022" }, color: th.text, breakLine: true } })), {
          x: 0.6, y: 1.5, w: textW, h: 3.7, fontSize: 20, valign: "top", paraSpaceAfter: 8, fontFace: "Segoe UI",
        });
      }
      if (picture) slide.addImage({ ...picture, x: 6.0, y: 1.5, w: 3.4, h: 3.6, sizing: { type: "contain", w: 3.4, h: 3.6 } });
    }
  }
  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}
