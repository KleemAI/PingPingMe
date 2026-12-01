import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentUser } from "../auth/decorators";
import { ActionsService } from "../state/actions.service";
import { ScheduledService } from "./scheduled.service";

/**
 * Scheduled messages ("schedule send"). The apps write through POST /actions (scheduled.create, scheduled.edit,
 * scheduled.sendNow, scheduled.cancel); these REST routes run the same commands.
 */
@Controller("scheduled") @AllowCustomer()
export class ScheduledController {
  constructor(private readonly scheduled: ScheduledService, private readonly actions: ActionsService) {}

  /** GET /scheduled?kind=pm|group|conv|chat&target=<id> — your messages waiting to go out (and failed ones), soonest first. */
  @Get() async list(@CurrentUser() u: User, @Query("kind") kind?: string, @Query("target") target?: string) {
    return { scheduled: await this.scheduled.list(u, kind, target) };
  }

  @Post() @HttpCode(201)
  async create(@CurrentUser() u: User, @Body() b: Record<string, unknown>) { return { id: await this.actions.run(u, "scheduled.create", b ?? {}) }; }

  @Patch(":id")
  async edit(@CurrentUser() u: User, @Param("id") id: string, @Body() b: Record<string, unknown>) { return { id: await this.actions.run(u, "scheduled.edit", { ...(b ?? {}), id }) }; }

  @Post(":id/send") @HttpCode(200)
  async sendNow(@CurrentUser() u: User, @Param("id") id: string) { return { id: await this.actions.run(u, "scheduled.sendNow", { id }) }; }

  @Delete(":id")
  async cancel(@CurrentUser() u: User, @Param("id") id: string) { await this.actions.run(u, "scheduled.cancel", { id }); return { ok: true }; }
}
