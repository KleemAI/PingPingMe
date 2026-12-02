import ExcelJS from "exceljs";
import JSZip from "jszip";
import mammoth from "mammoth";

/**
 * Opening existing files in Office: Word, Excel / CSV, PowerPoint and text files become an Office document,
 * spreadsheet or presentation the apps can edit. (A PDF is kept as it is.)
 * Pictures inside a file are saved as uploads of their own (`saveImage`) and linked by id.
 */

export type ImportKind = "doc" | "sheet" | "slides" | "pdf";
export type SaveImage = (data: Buffer, mime: string, name: string) => Promise<string | null>;

export const IMPORT_MIME: Record<string, ImportKind> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "slides",
  "text/csv": "sheet",
  "text/plain": "doc",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.ms-excel": "sheet",
  "application/vnd.ms-powerpoint": "slides",
};
/** pictures we keep (the ones every browser and phone shows) */
const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/** at most this many pictures are taken from one file */
const MAX_IMAGES = 40;
/** a spreadsheet: rows / columns taken from each sheet */
const MAX_ROWS = 5000;
const MAX_COLS = 200;
const MAX_SHEETS = 20;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

/** A Word file (.docx) as editor HTML: headings, bold / italic, lists, tables and pictures. */
export async function docxToHtml(data: Buffer, saveImage: SaveImage) {
  let images = 0;
  const r = await mammoth.convertToHtml({ buffer: data }, {
    convertImage: mammoth.images.imgElement(async (img) => {
      const type = img.contentType.toLowerCase();
      if (images >= MAX_IMAGES || !Object.values(IMAGE_MIME).includes(type)) return { src: "" };
      images++;
      const id = await saveImage(await img.readAsBuffer(), type, `picture-${images}.${type.split("/")[1]}`);
      // the editor shows <img data-file="id"> (it puts in the address itself)
      return (id ? { "data-file": id } : { src: "" }) as unknown as { src: string };
    }),
  });
  return r.value.replace(/<img src="">/g, "") || "<div><br></div>";
}

/** A text file as editor HTML (one line per line). */
export function textToHtml(data: Buffer) {
  const text = data.toString("utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  return text.split("\n").map((l) => `<div>${l ? esc(l) : "<br>"}</div>`).join("") || "<div><br></div>";
}

type Cell = { v?: string | number | boolean; f?: string; s?: Record<string, unknown> };
type SheetData = {
  id: string; name: string; rowCount: number; columnCount: number;
  cellData: Record<number, Record<number, Cell>>;
  mergeData: { startRow: number; endRow: number; startColumn: number; endColumn: number }[];
  columnData: Record<number, { w: number }>;
};
const sheetId = (i: number) => `sheet${i + 1}`;
const workbook = (name: string, sheets: SheetData[]) => ({
  id: `wb${Date.now().toString(36)}`,
  name,
  sheetOrder: sheets.map((s) => s.id),
  sheets: Object.fromEntries(sheets.map((s) => [s.id, s])),
});

/** "A1:B2" → zero-based range */
function range(ref: string) {
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(ref.replace(/\$/g, ""));
  if (!m) return null;
  const col = (l: string) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return { startRow: Number(m[2]) - 1, endRow: Number(m[4]) - 1, startColumn: col(m[1]), endColumn: col(m[3]) };
}

/** an Excel cell value → a Univer cell */
function cellOf(c: ExcelJS.Cell): Cell | null {
  const v = c.value;
  if (v === null || v === undefined) return null;
  const out: Cell = {};
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.v = v;
  else if (v instanceof Date) out.v = v.toISOString().slice(0, v.getUTCHours() || v.getUTCMinutes() ? 16 : 10).replace("T", " ");
  else if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if ("formula" in o || "sharedFormula" in o) {
      const f = c.formula;
      if (f) out.f = `=${f}`;
      const res = o.result;
      if (typeof res === "number" || typeof res === "string" || typeof res === "boolean") out.v = res;
      else if (res instanceof Date) out.v = res.toISOString().slice(0, 10);
    } else if (Array.isArray(o.richText)) out.v = (o.richText as { text: string }[]).map((t) => t.text).join("");
    else if ("text" in o) out.v = String(o.text ?? "");
    else if ("error" in o) out.v = String(o.error);
  }
  const font = c.font;
  if (font && (font.bold || font.italic || font.underline || font.size)) {
    out.s = {
      ...(font.bold ? { bl: 1 } : {}), ...(font.italic ? { it: 1 } : {}), ...(font.underline ? { ul: { s: 1 } } : {}),
      ...(font.size && font.size !== 11 ? { fs: font.size } : {}),
    };
    if (!Object.keys(out.s).length) delete out.s;
  }
  return out.v === undefined && !out.f ? null : out;
}

/** An Excel file (.xlsx) as a Univer workbook: values, formulas, bold / italic / size, merged cells, column widths. */
export async function xlsxToWorkbook(data: Buffer, name: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as unknown as ArrayBuffer);
  const sheets: SheetData[] = [];
  wb.worksheets.slice(0, MAX_SHEETS).forEach((ws, i) => {
    const s: SheetData = { id: sheetId(i), name: ws.name.slice(0, 31) || `Sheet${i + 1}`, rowCount: 100, columnCount: 26, cellData: {}, mergeData: [], columnData: {} };
    let maxR = 0, maxC = 0;
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r > MAX_ROWS) return;
      row.eachCell({ includeEmpty: false }, (cell, col) => {
        if (col > MAX_COLS) return;
        if (cell.isMerged && cell.master.address !== cell.address) return; // a merged block keeps its value in its first cell
        const v = cellOf(cell);
        if (!v) return;
        (s.cellData[r - 1] ??= {})[col - 1] = v;
        maxR = Math.max(maxR, r);
        maxC = Math.max(maxC, col);
      });
    });
    for (const m of (ws.model as { merges?: string[] }).merges ?? []) { const g = range(m); if (g) s.mergeData.push(g); }
    ws.columns?.forEach((col, ci) => { if (col?.width && ci < MAX_COLS) s.columnData[ci] = { w: Math.round(col.width * 7 + 5) }; });
    s.rowCount = Math.max(100, maxR + 20);
    s.columnCount = Math.max(26, maxC + 5);
    sheets.push(s);
  });
  if (!sheets.length) sheets.push({ id: sheetId(0), name: "Sheet1", rowCount: 100, columnCount: 26, cellData: {}, mergeData: [], columnData: {} });
  return workbook(name, sheets);
}

/** A CSV file as a one-sheet workbook (commas or semicolons; "quoted, values" kept together). */
export function csvToWorkbook(data: Buffer, name: string) {
  const text = data.toString("utf8").replace(/^﻿/, "");
  const first = text.split("\n", 1)[0] ?? "";
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cur = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
      if (rows.length >= MAX_ROWS) break;
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const s: SheetData = { id: sheetId(0), name: "Sheet1", rowCount: 100, columnCount: 26, cellData: {}, mergeData: [], columnData: {} };
  let maxC = 0;
  rows.forEach((r, ri) => r.slice(0, MAX_COLS).forEach((v, ci) => {
    if (v === "") return;
    const n = Number(v);
    (s.cellData[ri] ??= {})[ci] = { v: v.trim() !== "" && Number.isFinite(n) && !/^0\d/.test(v.trim()) ? n : v };
    maxC = Math.max(maxC, ci + 1);
  }));
  s.rowCount = Math.max(100, rows.length + 20);
  s.columnCount = Math.max(26, maxC + 5);
  return workbook(name, [s]);
}

/** paragraphs (each a line of text) of a slide's shape XML */
function paragraphs(xml: string) {
  return [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p [^>]*>([\s\S]*?)<\/a:p>/g)]
    .map((m) => [...(m[1] ?? m[2] ?? "").matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:t [^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => unxml(t[1] ?? t[2] ?? "")).join("").trim())
    .filter(Boolean);
}

/** relationship id → target path, from a .rels file */
function rels(xml: string | undefined) {
  const out: Record<string, string> = {};
  for (const m of (xml ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1];
    const target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) out[id] = target;
  }
  return out;
}
/** "slides/slide1.xml" relative to "ppt/" etc. */
function resolve(base: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const p of target.split("/")) { if (p === "..") parts.pop(); else if (p !== ".") parts.push(p); }
  return parts.join("/");
}

/**
 * A PowerPoint file (.pptx) as an Office presentation: each slide's title, its other text as points, and its first
 * picture. (Layouts, animations and exact positions are not kept.)
 */
export async function pptxToDeck(data: Buffer, saveImage: SaveImage) {
  const zip = await JSZip.loadAsync(data);
  const read = (p: string) => zip.file(p)?.async("string");
  const pres = (await read("ppt/presentation.xml")) ?? "";
  const presRels = rels(await read("ppt/_rels/presentation.xml.rels"));
  const order = [...pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map((m) => presRels[m[1]]).filter(Boolean).map((t) => resolve("ppt/presentation.xml", t));
  let images = 0;
  const slides = [];
  for (const [n, path] of order.slice(0, 100).entries()) {
    const xml = (await read(path)) ?? "";
    const slideRels = rels(await read(path.replace(/slides\/(slide\d+\.xml)$/, "slides/_rels/$1.rels")));
    let title = "";
    let isTitleSlide = false;
    const body: string[] = [];
    for (const sp of xml.match(/<p:sp>[\s\S]*?<\/p:sp>|<p:sp [^>]*>[\s\S]*?<\/p:sp>/g) ?? []) {
      const ph = /<p:ph\b[^>]*?(?:type="([^"]+)")?[^>]*\/?>/.exec(sp)?.[1];
      const lines = paragraphs(sp);
      if (!lines.length) continue;
      if (!title && (ph === "title" || ph === "ctrTitle")) { title = lines.join(" "); isTitleSlide = ph === "ctrTitle"; }
      else body.push(...lines);
    }
    if (!title && body.length) title = body.shift() ?? "";
    let image: string | undefined;
    const blip = /<a:blip\b[^>]*r:embed="([^"]+)"/.exec(xml)?.[1];
    const target = blip ? slideRels[blip] : undefined;
    if (target && images < MAX_IMAGES) {
      const file = resolve(path, target);
      const ext = file.split(".").pop()?.toLowerCase() ?? "";
      const bytes = IMAGE_MIME[ext] ? await zip.file(file)?.async("nodebuffer") : undefined;
      if (bytes) { images++; image = (await saveImage(bytes, IMAGE_MIME[ext], `slide-${n + 1}.${ext}`)) ?? undefined; }
    }
    slides.push({
      id: `s${n + 1}`, layout: isTitleSlide || (n === 0 && body.length <= 1) ? "title" : "content",
      title: title.slice(0, 120), body: body.join("\n").slice(0, 1500), theme: n === 0 ? 1 : 0, ...(image ? { image } : {}),
    });
  }
  if (!slides.length) slides.push({ id: "s1", layout: "title", title: "", body: "", theme: 1 });
  return { v: 1, slides };
}
