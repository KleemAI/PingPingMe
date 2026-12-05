import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentSession, CurrentUser } from "../auth/decorators";
import { AppError, badRequest } from "../common/errors";
import { env } from "../config/env";
import { RateLimiter } from "../security/rate-limiter.service";
import { CallsService } from "./calls.service";
import { livekitClientUrl, roomToken } from "./livekit";

/**
 * Voice and video calls in personal chats and groups, on our own open-source LiveKit server (docs/calls-plan.md).
 * Ringing reaches open apps as Socket.IO "call:incoming" / "call:update" / "call:ended" and closed phones as a push.
 */
@Controller("calls") @AllowCustomer()
export class CallsController {
  constructor(private readonly limiter: RateLimiter, private readonly calls: CallsService) {}

  /** `{ target: { type: "personal", userId } | { type: "group", groupId }, media }` → `{ call, join }`. */
  @Post() @HttpCode(200)
  start(@CurrentUser() u: User, @CurrentSession() sid: string, @Body() b: Record<string, unknown>, @Req() req: Request) {
    return this.calls.start(u, sid, b ?? {}, req.hostname);
  }

  /** Calls ringing for you, and calls going on in your groups. Declared before :id so "active" isn't taken for an id. */
  @Get("active")
  active(@CurrentUser() u: User) { return this.calls.active(u); }

  @Get(":id")
  get(@CurrentUser() u: User, @Param("id") id: string) { return this.calls.get(u, id); }

  @Post(":id/accept") @HttpCode(200)
  accept(@CurrentUser() u: User, @CurrentSession() sid: string, @Param("id") id: string, @Req() req: Request) {
    return this.calls.accept(u, sid, id, req.hostname);
  }

  @Post(":id/join") @HttpCode(200)
  join(@CurrentUser() u: User, @CurrentSession() sid: string, @Param("id") id: string, @Req() req: Request) {
    return this.calls.join(u, sid, id, req.hostname);
  }

  @Post(":id/decline") @HttpCode(200)
  decline(@CurrentUser() u: User, @Param("id") id: string) { return this.calls.decline(u, id); }

  @Post(":id/leave") @HttpCode(200)
  leave(@CurrentUser() u: User, @Param("id") id: string) { return this.calls.leave(u, id); }

  @Post(":id/end") @HttpCode(200)
  end(@CurrentUser() u: User, @Param("id") id: string) { return this.calls.end(u, id); }

  /**
   * P0 test, kept for trying LiveKit on new phone builds: `{ room? }` → `{ url, token, room, identity }` for any signed-in
   * user in a named test room. Outside production only.
   */
  @Post("test-token") @HttpCode(200)
  async testToken(@CurrentUser() u: User, @CurrentSession() sid: string, @Body() b: { room?: string }, @Req() req: Request) {
    if (env.isProd) throw new AppError(404, "Not found");
    await this.limiter.take(`call-test:${u.id}`, { limit: 30, windowMs: 60_000 }, "Too many call tests");
    const room = (b?.room ?? "p0-test").trim().toLowerCase();
    if (!/^[a-z0-9-]{1,40}$/.test(room)) throw badRequest("Room name: letters, numbers and - only");
    return { url: livekitClientUrl(req.hostname), room, ...(await roomToken(u, sid, room, "10m")) };
  }
}
