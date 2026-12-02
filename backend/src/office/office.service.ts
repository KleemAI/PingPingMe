import { Injectable } from "@nestjs/common";
import type { User } from "../common/contract";
import { AppError, badRequest, conflict, notFound } from "../common/errors";
import { newId, oneOf, str, type Payload } from "../common/util";
import { FileEntity, OfficeDocEntity } from "../database/entities";
import { UnitOfWork } from "../database/unit-of-work.service";
import { env } from "../config/env";
import { FILE_USED_IN } from "../files/files.service";
import { csvToWorkbook, docxToHtml, IMPORT_MIME, pptxToDeck, textToHtml, xlsxToWorkbook, type ImportKind } from "./office-import";
import { runLegacy } from "./office-legacy";
import { deckToPptx, htmlToDocx, MIME, workbookToXlsx } from "./office-export";

export const OFFICE_KINDS = ["doc", "sheet", "slides", "pdf"] as const;
export type OfficeKind = (typeof OFFICE_KINDS)[number];
/** files per person, title length, size of one file's content */
export const MAX_OFFICE_DOCS = 500;
export const OFFICE_TITLE_MAX = 80;
export const MAX_DOC_BYTES = 1024 * 1024; // a document's HTML (photos are separate files, linked by id)
export const MAX_SHEET_BYTES = 4 * 1024 * 1024; // a workbook snapshot (JSON)
export const MAX_SLIDES_BYTES = 1024 * 1024; // a presentation (JSON; photos are separate files, linked by id)

const MAX_BYTES: Record<Exclude<OfficeKind, "pdf">, number> = { doc: MAX_DOC_BYTES, sheet: MAX_SHEET_BYTES, slides: MAX_SLIDES_BYTES };
const NOUN: Record<OfficeKind, string> = { doc: "document", sheet: "spreadsheet", slides: "presentation", pdf: "PDF" };
const UNTITLED: Record<OfficeKind, string> = { doc: "Untitled document", sheet: "Untitled spreadsheet", slides: "Untitled presentation", pdf: "Untitled PDF" };

export type OfficeDocInfo = { id: string; kind: OfficeKind; title: string; createdAt: number; updatedAt: number; size: number };
export type OfficeDoc = OfficeDocInfo & { content: string };
/** a PDF's content: the uploaded file it shows */
type PdfRef = { fileId: string; size: number };

const pdfRef = (content: string): PdfRef | null => {
  try { const j = JSON.parse(content); return typeof j?.fileId === "string" ? { fileId: j.fileId, size: Number(j.size) || 0 } : null; } catch { return null; }
};
const info = (d: OfficeDocEntity): OfficeDocInfo => ({
  id: d.id, kind: d.kind as OfficeKind, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt,
  size: d.kind === "pdf" ? pdfRef(d.content)?.size ?? 0 : Buffer.byteLength(d.content),
});
const jsonObject = (v: string) => {
  try { const j = JSON.parse(v); return !!j && typeof j === "object" && !Array.isArray(j); } catch { return false; }
};

/**
 * Office: documents, spreadsheets, presentations and PDFs. Each person's own files (nobody else sees them).
 * doc: HTML from the app's rich text editor · sheet: a Univer workbook snapshot (JSON) · slides: the app's own
 * presentation JSON ({ slides: [...] }) · pdf: { fileId, size } of a PDF uploaded through /files (shown, not edited).
 */
@Injectable()
export class OfficeService {
  constructor(private readonly uow: UnitOfWork) {}

  private get em() { return this.uow.manager; }

  private async mine(user: User, id: string) {
    const d = await this.em.findOne(OfficeDocEntity, { where: { id: str(id, "File id", 40), ownerId: user.id } });
    if (!d) throw notFound("File");
    return d;
  }

  private content(kind: OfficeKind, v: unknown) {
    if (kind === "pdf") throw badRequest("A PDF can't be edited here");
    if (typeof v !== "string") throw badRequest("content must be text");
    const max = MAX_BYTES[kind];
    if (Buffer.byteLength(v) > max) throw new AppError(413, `This ${NOUN[kind]} is too big (max ${max / 1024 / 1024} MB)`);
    if ((kind === "sheet" || kind === "slides") && v && !jsonObject(v)) throw badRequest(`Not a ${NOUN[kind]}`);
    return v;
  }

  private title(v: unknown, kind: OfficeKind) {
    if (v === undefined || v === null) return UNTITLED[kind];
    const t = str(v, "Title", OFFICE_TITLE_MAX).replace(/\s+/g, " ").trim();
    return t || UNTITLED[kind];
  }

  /** a PDF you uploaded (POST /files) and haven't put in Office yet */
  private async pdfFile(user: User, fileId: unknown): Promise<{ ref: PdfRef; name: string }> {
    const f = await this.em.findOne(FileEntity, { where: { id: str(fileId, "fileId", 40), uploadedBy: user.id }, select: { id: true, name: true, size: true, mime: true } });
    if (!f) throw notFound("File");
    if (f.mime !== "application/pdf") throw badRequest("That file is not a PDF");
    const taken = await this.em.query(`SELECT 1 FROM office_docs WHERE owner_id = $1 AND kind = 'pdf' AND content::jsonb->>'fileId' = $2 LIMIT 1`, [user.id, f.id]);
    if (taken.length) throw conflict("This PDF is already in Office");
    return { ref: { fileId: f.id, size: f.size }, name: f.name.replace(/\.pdf$/i, "") };
  }

  /** Your files, newest change first (without their content). */
  async list(user: User): Promise<OfficeDocInfo[]> {
    const rows = await this.em.find(OfficeDocEntity, { where: { ownerId: user.id }, order: { updatedAt: "DESC" } });
    return rows.map(info);
  }

  async get(user: User, id: string): Promise<OfficeDoc> {
    const d = await this.mine(user, id);
    return { ...info(d), content: d.content };
  }

  /** { kind: "doc" | "sheet" | "slides", title?, content? } · { kind: "pdf", fileId, title? } */
  async create(user: User, p: Payload): Promise<OfficeDoc> {
    const kind = oneOf(p.kind, OFFICE_KINDS, "kind");
    if ((await this.em.count(OfficeDocEntity, { where: { ownerId: user.id } })) >= MAX_OFFICE_DOCS) {
      throw conflict(`You can keep at most ${MAX_OFFICE_DOCS} files — delete some first`);
    }
    let content = "";
    let title = p.title;
    if (kind === "pdf") {
      const pdf = await this.pdfFile(user, p.fileId);
      content = JSON.stringify(pdf.ref);
      title ??= pdf.name;
    } else if (p.content !== undefined) content = this.content(kind, p.content);
    const now = Date.now();
    const d = this.em.create(OfficeDocEntity, { id: newId("od"), ownerId: user.id, kind, title: this.title(title, kind), content, createdAt: now, updatedAt: now });
    await this.em.save(d);
    return { ...info(d), content: d.content };
  }

  /** { title?, content?, base? } — rename and/or save the latest copy (a PDF can only be renamed). */
  async update(user: User, id: string, p: Payload): Promise<OfficeDocInfo> {
    const d = await this.mine(user, id);
    const kind = d.kind as OfficeKind;
    if (p.title !== undefined) d.title = this.title(p.title, kind);
    // "edited" means the content changed; a new name alone doesn't count
    if (p.content !== undefined) {
      // `base` = the updatedAt of the copy the editor opened: never save over a newer copy (another phone or tab)
      if (p.base !== undefined && p.base !== null && Number(p.base) !== d.updatedAt) {
        throw conflict("This file was changed on another device — open it again to get the latest copy");
      }
      d.content = this.content(kind, p.content);
      d.updatedAt = Math.max(Date.now(), d.updatedAt + 1);
    }
    await this.em.save(d);
    return info(d);
  }

  /**
   * { fileId } — open a file you uploaded (POST /files): Word (.docx) → document, Excel (.xlsx) / CSV → spreadsheet,
   * PowerPoint (.pptx) → presentation, text → document, PDF → PDF. The upload itself is removed afterwards (a PDF keeps it).
   */
  async import(user: User, p: Payload): Promise<OfficeDoc> {
    const fileId = str(p.fileId, "fileId", 40);
    const f = await this.em.createQueryBuilder(FileEntity, "f").addSelect("f.data")
      .where("f.id = :id AND f.uploaded_by = :u", { id: fileId, u: user.id }).getOne();
    if (!f || !f.data) throw notFound("File");
    const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toLowerCase() ?? "";
    const BY_EXT: Record<string, ImportKind> = { docx: "doc", doc: "doc", txt: "doc", xlsx: "sheet", xls: "sheet", csv: "sheet", pptx: "slides", ppt: "slides", pdf: "pdf" };
    const kind = IMPORT_MIME[f.mime] ?? BY_EXT[ext];
    if (!kind) throw badRequest("Office opens Word (.docx, .doc), Excel (.xlsx, .xls, .csv), PowerPoint (.pptx, .ppt), PDF and text files");
    if (kind === "pdf") return this.create(user, { kind: "pdf", fileId });
    if ((await this.em.count(OfficeDocEntity, { where: { ownerId: user.id } })) >= MAX_OFFICE_DOCS) {
      throw conflict(`You can keep at most ${MAX_OFFICE_DOCS} files — delete some first`);
    }
    const title = this.title(f.name.replace(/\.[a-z0-9]+$/i, ""), kind);
    // pictures inside the file are saved as uploads of their own (at most 25 MB from one file, and only while they fit
    // in your storage space — beyond that the file opens without them)
    let pictureBytes = 0;
    const saved: string[] = [];
    const quota = env.teamStorageQuotaBytes;
    const [{ used }] = quota ? await this.em.query(`SELECT coalesce(sum(size), 0)::bigint AS used FROM files WHERE uploaded_by = $1`, [user.id]) : [{ used: 0 }];
    const saveImage = async (data: Buffer, mime: string, name: string) => {
      if (pictureBytes + data.length > 25 * 1024 * 1024) return null;
      if (quota && Number(used) + pictureBytes + data.length > quota) return null;
      pictureBytes += data.length;
      const id = newId("f");
      await this.em.insert(FileEntity, { id, name, size: data.length, mime, data, uploadedBy: user.id, at: Date.now() });
      saved.push(id);
      return id;
    };
    let content: string;
    try {
      // old 97–2003 files (an OLE compound file, not a zip)
      const old = f.data.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1";
      // .xls in any of its forms (old Excel, a renamed .xlsx, or a text / HTML table): SheetJS reads them all
      // (in a worker thread with a time and memory limit: these parsers trust the file)
      if (kind === "sheet" && (old || ext === "xls")) content = await runLegacy("sheet", f.data, title);
      else if (old && kind === "slides") content = await runLegacy("slides", f.data, title);
      else if (old && kind === "doc") content = await runLegacy("doc", f.data, title);
      else if (f.mime === "text/csv" || ext === "csv") content = JSON.stringify(csvToWorkbook(f.data, title));
      else if (kind === "sheet") content = JSON.stringify(await xlsxToWorkbook(f.data, title));
      else if (kind === "slides") content = JSON.stringify(await pptxToDeck(f.data, saveImage));
      else if (f.mime === "text/plain" || ext === "txt") content = textToHtml(f.data);
      else content = await docxToHtml(f.data, saveImage);
    } catch {
      if (saved.length) await this.em.query(`DELETE FROM files WHERE id = ANY($1::text[])`, [saved]);
      // the upload was only made to be opened here: unreadable, it would just take up space
      const unusedUp = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
      await this.em.query(`DELETE FROM files f WHERE f.id = $1 AND f.uploaded_by = $2 AND ${unusedUp}
        AND NOT EXISTS (SELECT 1 FROM office_docs o WHERE position(f.id in o.content) > 0)`, [f.id, user.id]);
      throw badRequest(`Couldn't read “${f.name}” — is it a real ${kind === "doc" ? "Word" : kind === "sheet" ? "Excel" : "PowerPoint"} file?`);
    }
    let doc: OfficeDoc;
    try {
      doc = await this.create(user, { kind, title, content });
    } catch (e) {
      if (saved.length) await this.em.query(`DELETE FROM files WHERE id = ANY($1::text[])`, [saved]);
      throw e;
    }
    // the original upload isn't needed any more (unless a chat message uses it too)
    const unused = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
    await this.em.query(`DELETE FROM files f WHERE f.id = $1 AND f.uploaded_by = $2 AND ${unused}`, [f.id, user.id]);
    return doc;
  }

  /** one of your uploads with its bytes (null: not yours / gone) */
  private async upload(user: User, fileId: string) {
    return this.em.createQueryBuilder(FileEntity, "f").addSelect("f.data")
      .where("f.id = :id AND f.uploaded_by = :u", { id: fileId, u: user.id }).getOne();
  }

  /** Download: a document as .docx, a spreadsheet as .xlsx, a presentation as .pptx, a PDF as itself. */
  async export(user: User, id: string): Promise<{ data: Buffer; mime: string; name: string }> {
    const d = await this.mine(user, id);
    const base = d.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "file";
    const loadImage = async (fid: string) => {
      const f = await this.upload(user, fid);
      return f?.data && f.mime.startsWith("image/") ? { data: f.data, mime: f.mime } : null;
    };
    switch (d.kind as OfficeKind) {
      case "doc": return { data: await htmlToDocx(d.content, d.title, loadImage), mime: MIME.docx, name: `${base}.docx` };
      case "sheet": return { data: await workbookToXlsx(d.content, d.title), mime: MIME.xlsx, name: `${base}.xlsx` };
      case "slides": return { data: await deckToPptx(d.content, d.title, loadImage), mime: MIME.pptx, name: `${base}.pptx` };
      default: {
        const ref = pdfRef(d.content);
        const f = ref ? await this.upload(user, ref.fileId) : null;
        if (!f?.data) throw notFound("PDF");
        return { data: f.data, mime: "application/pdf", name: `${base}.pdf` };
      }
    }
  }

  /** { fileId } — an edited PDF (uploaded through /files) takes the place of the old one, which is removed. */
  async replacePdf(user: User, id: string, p: Payload): Promise<OfficeDocInfo> {
    const d = await this.mine(user, id);
    if (d.kind !== "pdf") throw badRequest("Not a PDF");
    const f = await this.em.findOne(FileEntity, { where: { id: str(p.fileId, "fileId", 40), uploadedBy: user.id }, select: { id: true, size: true, mime: true } });
    if (!f) throw notFound("File");
    const unusedNew = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
    // refused: the upload made for this save would be left over — remove it (unless something else uses it)
    const dropNew = () => this.em.query(`DELETE FROM files f WHERE f.id = $1 AND f.uploaded_by = $2 AND ${unusedNew}
      AND NOT EXISTS (SELECT 1 FROM office_docs o WHERE position(f.id in o.content) > 0)`, [f.id, user.id]);
    if (p.base !== undefined && p.base !== null && Number(p.base) !== d.updatedAt) {
      await dropNew();
      throw conflict("This PDF was changed on another device — open it again to get the latest copy");
    }
    if (f.mime !== "application/pdf") { await dropNew(); throw badRequest("That file is not a PDF"); }
    const old = pdfRef(d.content);
    d.content = JSON.stringify({ fileId: f.id, size: f.size });
    d.updatedAt = Math.max(Date.now(), d.updatedAt + 1);
    await this.em.save(d);
    if (old && old.fileId !== f.id) {
      const unused = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
      await this.em.query(`DELETE FROM files f WHERE f.id = $1 AND f.uploaded_by = $2 AND ${unused}`, [old.fileId, user.id]);
    }
    return info(d);
  }

  async remove(user: User, id: string) {
    const d = await this.mine(user, id);
    await this.em.delete(OfficeDocEntity, { id: d.id });
    // its uploads go too (frees the storage): a PDF's file, the pictures in a document or presentation — but only
    // your own, and only when nothing else uses them (a chat message, a to-do note, another Office file)
    const ids = d.kind === "pdf" ? [pdfRef(d.content)?.fileId]
      : d.kind === "doc" ? [...d.content.matchAll(/data-file="([\w-]{1,40})"/g)].map((m) => m[1])
      : d.kind === "slides" ? [...d.content.matchAll(/"image":"([\w-]{1,40})"/g)].map((m) => m[1]) : [];
    const files = [...new Set(ids.filter((x): x is string => !!x))];
    if (files.length) {
      const unused = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
      await this.em.query(
        `DELETE FROM files f WHERE f.id = ANY($1::text[]) AND f.uploaded_by = $2 AND ${unused}
           AND NOT EXISTS (SELECT 1 FROM tasks t WHERE position('data-file="' || f.id || '"' in t.note_html) > 0)
           AND NOT EXISTS (SELECT 1 FROM office_docs o WHERE position(f.id in o.content) > 0)`,
        [files, user.id],
      );
    }
  }
}
