import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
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

  @Get("meetings")
  meetings(@CurrentUser() u:User) { return this.calls.meetings(u); }

  @Post("meetings") @HttpCode(200)
  createMeeting(@CurrentUser() u:User,@CurrentSession() sid:string,@Body() body:Record<string,unknown>) {
    return this.calls.createMeeting(u,sid,body??{});
  }

  @Get("meetings/:code")
  details(@CurrentUser() u:User,@Param("code") code:string) { return this.calls.meetingDetails(u,code); }

  @Post("meetings/:code/remind") @HttpCode(200)
  remind(@CurrentUser() u:User,@Param("code") code:string) { return this.calls.remind(u,code); }

  @Post("meetings/:code/test-reminder") @HttpCode(200)
  async testReminder(@CurrentUser() user:User,@Param("code") code:string) {
    if(env.isProd || process.env.NODE_ENV!=="development" || !process.env.EXPO_PUSH_URL?.startsWith("http://127.0.0.1:44199/push/")) throw new AppError(404,"Not found");
    await this.limiter.take("meeting-test:"+user.id,{limit:1,windowMs:60000},"Try again in a minute");
    return this.calls.testReminder(user,code);
  }

  @Post("meetings/:code/revoke") @HttpCode(200)
  revoke(@CurrentUser() u:User,@Param("code") code:string) { return this.calls.revoke(u,code); }

  @Post("meetings/:code/join") @HttpCode(200)
  joinMeeting(@CurrentUser() u:User,@CurrentSession() sid:string,@Param("code") code:string,@Req() req:Request) {
    return this.calls.joinMeeting(u,sid,code,req.hostname);
  }

  @Post(":id/moderate") @HttpCode(200)
  moderate(@CurrentUser() u:User,@CurrentSession() sid:string,@Param("id") id:string,@Body() body:Record<string,unknown>) {
    return this.calls.moderate(u,sid,id,body??{});
  }

  @Get(":id")
  get(@CurrentUser() u: User, @Param("id") id: string) { return this.calls.get(u, id); }

  @Post(":id/keys") @HttpCode(200)
  keys(@CurrentUser() u: User, @CurrentSession() sid: string, @Param("id") id: string, @Body() b: Record<string, unknown>) {
    return this.calls.keyExchange(u, sid, id, b);
  }

  @Get(":id/invitees")
  invitees(@CurrentUser() u: User, @CurrentSession() sid: string, @Param("id") id: string, @Query("q") q?: string) {
    return this.calls.invitees(u, sid, id, q);
  }

  @Post(":id/invite") @HttpCode(200)
  invite(@CurrentUser() u: User, @CurrentSession() sid: string, @Param("id") id: string, @Body() b: { userId?: string }) {
    return this.calls.invite(u, sid, id, b?.userId);
  }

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
