import { Body, Controller, Delete, Get, Param, Post, Put } from "@nestjs/common";
import type { User } from "../common/contract";
import type { Payload } from "../common/util";
import { CurrentUser, TeamOnly } from "../auth/decorators";
import { OfficeService } from "./office.service";

/**
 * Office: your own documents and spreadsheets (team). The editors themselves are pages served at /office/… (see main.ts);
 * the app loads a file here, hands its content to the editor page, and saves what the page sends back.
 */
@Controller("office") @TeamOnly()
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
