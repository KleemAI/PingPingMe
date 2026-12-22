import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { User } from "../common/contract";
import type { Payload } from "../common/util";
import { AllowCustomer, CurrentUser, FileLink, Roles } from "../auth/decorators";
import { OfficeService } from "./office.service";

/**
 * Office: your own documents and spreadsheets. The editors themselves are pages served at /office-editor/… (see main.ts);
 * the app loads a file here, hands its content to the editor page, and saves what the page sends back.
 */
@Controller("office") @AllowCustomer() @Roles("admin", "agent", "customer")
export class OfficeController {
  constructor(private readonly office: OfficeService) {}

  /** `[{ id, kind, title, createdAt, updatedAt, size }]`, newest change first */
  @Get()
  list(@CurrentUser() u: User) {
    return this.office.list(u);
  }

  /** `{ kind: "doc" | "sheet", title?, content? }` → the new file */
  @Post()
  create(@CurrentUser() u: User, @Body() b: Payload) {
    return this.office.create(u, b ?? {});
  }

  /** `{ fileId }` of an upload (POST /files): a Word, Excel, CSV, PowerPoint, PDF or text file → a new Office file */
  @Post("import")
  import(@CurrentUser() u: User, @Body() b: Payload) {
    return this.office.import(u, b ?? {});
  }

  /** Download as a real file: .docx / .xlsx / .pptx / .pdf (accepts `?access_token=`, so it works as a link) */
  @Get(":id/export") @FileLink()
  async export(@CurrentUser() u: User, @Param("id") id: string, @Res() res: Response) {
    const f = await this.office.export(u, id);
    const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
    res.set({
      "content-type": f.mime,
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.send(f.data);
  }

  /** `{ fileId, base? }` — save an edited PDF (uploaded through /files) in place of the old one */
  @Post(":id/pdf") @HttpCode(200)
  replacePdf(@CurrentUser() u: User, @Param("id") id: string, @Body() b: Payload) {
    return this.office.replacePdf(u, id, b ?? {});
  }

  /** the file with its `content` */
  @Get(":id")
  get(@CurrentUser() u: User, @Param("id") id: string) {
    return this.office.get(u, id);
  }

  /** `{ title?, content? }` */
  @Put(":id")
  update(@CurrentUser() u: User, @Param("id") id: string, @Body() b: Payload) {
    return this.office.update(u, id, b ?? {});
  }

  @Delete(":id")
  async remove(@CurrentUser() u: User, @Param("id") id: string) {
    await this.office.remove(u, id);
    return { ok: true };
  }
}
