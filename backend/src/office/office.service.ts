import { Injectable } from "@nestjs/common";
import type { User } from "../common/contract";
import { AppError, badRequest, conflict, notFound } from "../common/errors";
import { newId, oneOf, str, type Payload } from "../common/util";
import { OfficeDocEntity } from "../database/entities";
import { UnitOfWork } from "../database/unit-of-work.service";

export const OFFICE_KINDS = ["doc", "sheet"] as const;
export type OfficeKind = (typeof OFFICE_KINDS)[number];
/** files per person, title length, size of one file's content */
export const MAX_OFFICE_DOCS = 500;
export const OFFICE_TITLE_MAX = 80;
export const MAX_DOC_BYTES = 1024 * 1024; // a document's HTML (photos are separate files, linked by id)
export const MAX_SHEET_BYTES = 4 * 1024 * 1024; // a workbook snapshot (JSON)

export type OfficeDocInfo = { id: string; kind: OfficeKind; title: string; createdAt: number; updatedAt: number; size: number };
export type OfficeDoc = OfficeDocInfo & { content: string };

const info = (d: OfficeDocEntity): OfficeDocInfo => ({
  id: d.id, kind: d.kind as OfficeKind, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt, size: Buffer.byteLength(d.content),
});
const untitled = (k: OfficeKind) => (k === "doc" ? "Untitled document" : "Untitled spreadsheet");

/**
 * Office: documents and spreadsheets made inside the app. Each person's own files (nobody else sees them).
 * A spreadsheet's content is a Univer workbook snapshot (JSON); a document's is HTML from the app's rich text editor.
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
    if (typeof v !== "string") throw badRequest("content must be text");
    const max = kind === "doc" ? MAX_DOC_BYTES : MAX_SHEET_BYTES;
    if (Buffer.byteLength(v) > max) throw new AppError(413, `This ${kind === "doc" ? "document" : "spreadsheet"} is too big (max ${max / 1024 / 1024} MB)`);
    if (kind === "sheet" && v) {
      try { const j = JSON.parse(v); if (!j || typeof j !== "object" || Array.isArray(j)) throw 0; } catch { throw badRequest("Not a spreadsheet"); }
    }
    return v;
  }

  private title(v: unknown, kind: OfficeKind) {
    if (v === undefined || v === null) return untitled(kind);
    const t = str(v, "Title", OFFICE_TITLE_MAX).replace(/\s+/g, " ").trim();
    return t || untitled(kind);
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

  /** { kind: "doc" | "sheet", title?, content? } */
  async create(user: User, p: Payload): Promise<OfficeDoc> {
    const kind = oneOf(p.kind, OFFICE_KINDS, "kind");
    if ((await this.em.count(OfficeDocEntity, { where: { ownerId: user.id } })) >= MAX_OFFICE_DOCS) {
      throw conflict(`You can keep at most ${MAX_OFFICE_DOCS} files — delete some first`);
    }
    const now = Date.now();
    const d = this.em.create(OfficeDocEntity, {
      id: newId("od"), ownerId: user.id, kind, title: this.title(p.title, kind),
      content: p.content === undefined ? "" : this.content(kind, p.content), createdAt: now, updatedAt: now,
    });
    await this.em.save(d);
    return { ...info(d), content: d.content };
  }

  /** { title?, content? } — rename and/or save the latest copy. */
  async update(user: User, id: string, p: Payload): Promise<OfficeDocInfo> {
    const d = await this.mine(user, id);
    const kind = d.kind as OfficeKind;
    if (p.title !== undefined) d.title = this.title(p.title, kind);
    // "edited" means the content changed; a new name alone doesn't count
    if (p.content !== undefined) { d.content = this.content(kind, p.content); d.updatedAt = Math.max(Date.now(), d.updatedAt + 1); }
    await this.em.save(d);
    return info(d);
  }

  async remove(user: User, id: string) {
    const d = await this.mine(user, id);
    await this.em.delete(OfficeDocEntity, { id: d.id });
  }
}
