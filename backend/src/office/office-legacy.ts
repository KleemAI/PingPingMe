import { join } from "node:path";
import { fork } from "node:child_process";
import * as CFB from "cfb";
import WordExtractor from "word-extractor";
import * as XLSX from "xlsx";

/**
 * Old Office files (Word 97–2003 .doc, Excel .xls, PowerPoint .ppt): what can be read without Office / LibreOffice.
 * .xls → values, formulas, merged cells, column widths · .doc → the text, paragraph by paragraph ·
 * .ppt → each slide's title and text. (Formatting and pictures of .doc / .ppt are not kept.)
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A Word 97–2003 file as editor HTML (paragraphs; a short line in capitals or ending without a full stop stays a line). */
export async function docToHtml(data: Buffer) {
  const doc = await new WordExtractor().extract(data);
  const text = doc.getBody().replace(/\r\n?/g, "\n").replace(/[\u0007\u000b\u000c]/g, "\n");
  const lines = text.split("\n").map((l) => l.trim());
  // squash runs of empty lines to one
  const out: string[] = [];
  for (const l of lines) if (l || out[out.length - 1] !== "") out.push(l);
  return out.map((l) => `<div>${l ? esc(l) : "<br>"}</div>`).join("") || "<div><br></div>";
}

type Cell = { v?: string | number | boolean; f?: string };

/** An Excel 97–2003 file (.xls) as a Univer workbook (values, formulas, merged cells, column widths). */
export function xlsToWorkbook(data: Buffer, name: string) {
  const wb = XLSX.read(data, { type: "buffer", cellFormula: true, cellDates: true, cellNF: false, cellStyles: false });
  const sheets = wb.SheetNames.slice(0, 20).map((sheetName, i) => {
    const ws = wb.Sheets[sheetName];
    const cellData: Record<number, Record<number, Cell>> = {};
    const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
    let maxR = 0, maxC = 0;
    if (range) {
      for (let r = range.s.r; r <= Math.min(range.e.r, 4999); r++) {
        for (let c = range.s.c; c <= Math.min(range.e.c, 199); c++) {
          const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
          if (!cell || (cell.v === undefined && !cell.f)) continue;
          const out: Cell = {};
          if (cell.f) out.f = `=${cell.f}`;
          // dates and times: as Excel shows them (a time alone isn't a date in 1899)
          if (cell.v instanceof Date) out.v = cell.w ?? cell.v.toISOString().slice(0, 16).replace("T", " ");
          else if (typeof cell.v === "number" || typeof cell.v === "string" || typeof cell.v === "boolean") out.v = cell.v;
          (cellData[r] ??= {})[c] = out;
          maxR = Math.max(maxR, r + 1);
          maxC = Math.max(maxC, c + 1);
        }
      }
    }
    const mergeData = (ws["!merges"] ?? []).map((m) => ({ startRow: m.s.r, endRow: m.e.r, startColumn: m.s.c, endColumn: m.e.c }));
    const columnData: Record<number, { w: number }> = {};
    (ws["!cols"] ?? []).forEach((col, ci) => {
      const w = col?.wpx ?? (col?.wch ? col.wch * 7 + 5 : col?.width ? col.width * 7 + 5 : 0);
      if (w) columnData[ci] = { w: Math.round(w) };
    });
    const id = `sheet${i + 1}`;
    return [id, { id, name: sheetName.slice(0, 31) || `Sheet${i + 1}`, rowCount: Math.max(100, maxR + 20), columnCount: Math.max(26, maxC + 5), cellData, mergeData, columnData }] as const;
  });
  if (!sheets.length) sheets.push(["sheet1", { id: "sheet1", name: "Sheet1", rowCount: 100, columnCount: 26, cellData: {}, mergeData: [], columnData: {} }]);
  return { id: `wb${Date.now().toString(36)}`, name, sheetOrder: sheets.map(([id]) => id), sheets: Object.fromEntries(sheets) };
}

// ── PowerPoint 97–2003 (.ppt): records of the "PowerPoint Document" stream ([MS-PPT]) ─────────────────────────────
const RT = {
  Slide: 0x03ee, SlideListWithText: 0x0ff0, SlidePersistAtom: 0x03f3, TextHeaderAtom: 0x0f9f,
  TextCharsAtom: 0x0fa0, TextBytesAtom: 0x0fa8,
} as const;
/** TextHeaderAtom types: 0 title, 6 centered title; 1 body, 5 centered body (subtitle), 7/8 half / quarter body; 4 other */
const TITLE_TYPES = new Set([0, 6]);
type SlideText = { title: string; lines: string[]; centered: boolean };

function textOf(buf: Buffer, type: number, start: number, len: number) {
  const raw = type === RT.TextCharsAtom ? buf.toString("utf16le", start, start + len) : buf.toString("latin1", start, start + len);
  return raw.replace(/\u000b/g, "\r").split("\r").map((l) => l.replace(/[\u0000-\u0008\u000e-\u001f]/g, "").trim()).filter(Boolean);
}

/** Walk the records between start and end; `on` gets every atom, `enter` every container (return false to skip it). */
function walk(buf: Buffer, start: number, end: number, on: (type: number, inst: number, at: number, len: number) => void, enter: (type: number, inst: number) => boolean | void = () => true, depth = 0) {
  let p = start;
  while (p + 8 <= end) {
    const verInst = buf.readUInt16LE(p);
    const type = buf.readUInt16LE(p + 2);
    const len = buf.readUInt32LE(p + 4);
    const body = p + 8;
    if (body + len > end || len > end) break;
    if ((verInst & 0x0f) === 0x0f && depth < 12) {
      if (enter(type, verInst >> 4) !== false) walk(buf, body, body + len, on, enter, depth + 1);
    } else on(type, verInst >> 4, body, len);
    p = body + len;
  }
}

/** A PowerPoint 97–2003 file (.ppt) as an Office presentation: each slide's title and its other text as points. */
export function pptToDeck(data: Buffer) {
  const file = CFB.read(data, { type: "buffer" });
  const entry = CFB.find(file, "PowerPoint Document");
  if (!entry?.content) throw new Error("not a PowerPoint file");
  const buf = Buffer.from(entry.content as Uint8Array);

  // 1) the slide list with its text (most files): SlidePersistAtom starts a slide, then TextHeaderAtom + text
  let fromList: SlideText[] = [];
  {
    const slides: SlideText[] = [];
    let cur: SlideText | null = null;
    let textType = 1;
    let inList = false;
    walk(buf, 0, buf.length, (type, _inst, at, len) => {
      if (!inList) return;
      if (type === RT.SlidePersistAtom) { cur = { title: "", lines: [], centered: false }; slides.push(cur); }
      else if (type === RT.TextHeaderAtom && len >= 4) textType = buf.readUInt32LE(at);
      else if ((type === RT.TextCharsAtom || type === RT.TextBytesAtom) && cur) {
        const lines = textOf(buf, type, at, len);
        if (TITLE_TYPES.has(textType) && !cur.title) { cur.title = lines.join(" "); cur.centered ||= textType === 6; }
        else { cur.lines.push(...lines); cur.centered ||= textType === 5; }
      }
    }, (type, inst) => {
      if (type === RT.SlideListWithText) { inList = inst === 0; if (!inList) return false; }
      return true;
    });
    fromList = slides.filter((s) => s.title || s.lines.length);
  }

  // 2) files that keep the text inside each slide's drawing instead
  let fromSlides: SlideText[] = [];
  if (!fromList.length) {
    let cur: SlideText | null = null;
    let textType = 1;
    walk(buf, 0, buf.length, (type, _inst, at, len) => {
      if (!cur) return;
      if (type === RT.TextHeaderAtom && len >= 4) textType = buf.readUInt32LE(at);
      else if (type === RT.TextCharsAtom || type === RT.TextBytesAtom) {
        const lines = textOf(buf, type, at, len);
        if (TITLE_TYPES.has(textType) && !cur.title) { cur.title = lines.join(" "); cur.centered ||= textType === 6; }
        else cur.lines.push(...lines);
      }
    }, (type) => {
      if (type === RT.Slide) { cur = { title: "", lines: [], centered: false }; fromSlides.push(cur); }
      return true;
    });
    fromSlides = fromSlides.filter((s) => s.title || s.lines.length);
  }

  const found = (fromList.length ? fromList : fromSlides).slice(0, 100);
  const slides = found.map((s, n) => {
    let title = s.title;
    const lines = [...s.lines];
    if (!title && lines.length) title = lines.shift() ?? "";
    const isTitle = s.centered || (n === 0 && lines.length <= 2);
    return { id: `s${n + 1}`, layout: isTitle ? "title" : "content", title: title.slice(0, 120), body: lines.join("\n").slice(0, 1500), theme: isTitle ? 1 : 0 };
  });
  if (!slides.length) slides.push({ id: "s1", layout: "title", title: "", body: "", theme: 1 });
  return { v: 1, slides };
}

/**
 * Read an old file in a child process with a time and memory limit: a crafted file can't hang the API or run it out
 * of memory (a worker thread is not enough — V8 running out of memory there can still end the whole process).
 * Returns the content of the new Office file (HTML for a document, JSON for a spreadsheet / presentation).
 */
export function runLegacy(kind: "doc" | "sheet" | "slides", data: Buffer, name: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = fork(join(__dirname, "legacy-worker.js"), [], {
      serialization: "advanced", // the file goes over as bytes
      execArgv: ["--max-old-space-size=384"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); if (child.exitCode === null) child.kill("SIGKILL"); fn(); };
    const timer = setTimeout(() => finish(() => reject(new Error("took too long to read"))), timeoutMs);
    child.once("message", (m: { ok: boolean; out?: string; error?: string }) => finish(() => (m.ok && typeof m.out === "string" ? resolve(m.out) : reject(new Error(m.error ?? "unreadable")))));
    child.once("error", (e) => finish(() => reject(e)));
    child.once("exit", (code) => finish(() => reject(new Error(`stopped (${code})`))));
    child.send({ kind, data: new Uint8Array(data), name });
  });
}
