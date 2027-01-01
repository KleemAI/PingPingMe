import { createHash, randomBytes } from "node:crypto";
import { toQR } from "toqr";
import { MoreThan, LessThanOrEqual } from "typeorm";
import { CallMeetingEntity } from "../database/entities";
import { readEnvelope } from "../common/e2e";
import { SessionEntity } from "../database/entities";
import type { E2EEnvelope } from "../common/contract";
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { In, type EntityManager } from "typeorm";
import type { CallEndReason, CallJoin, CallLog, CallMedia, CallView, User } from "../common/contract";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { SYSTEM_USER } from "../common/system-user";
import { newId, oneOf, str, type Payload } from "../common/util";
import { env } from "../config/env";
import { expiryFor } from "../conversations/disappearing";
import {
  CallEntity, CallParticipantEntity, GroupChatEntity, GroupMemberEntity, GroupMessageEntity, PersonalChatEntity,
  PersonalMessageEntity, UserEntity,
} from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { memberCounts } from "../people/groups.service";
import { blockedBy, canChat, canContact, canUsePersonalChats, isActiveContact, personalPeerRoles, whoBlocked } from "../people/people.service";
import { PushService } from "../push/push.service";
import { AlertBus } from "../realtime/alerts.service";
import { LIMITS } from "../security/limits";
import { RateLimiter } from "../security/rate-limiter.service";
import { LiveKitRooms, callsUnavailable, livekitClientUrl, roomToken } from "./livekit";

/** How often the server asks LiveKit who is really in each call (no webhooks in v1, see docs/calls-plan.md). */
const RECONCILE_MS = 20_000;
/** A device that just accepted gets this long to connect before the reconcile loop may count it as gone. */
const GRACE_MS = 30_000;
/** Checks in a row someone must be missing from the room before they count as having left (one blip is not a hang-up). */
const ABSENT_CHECKS = 2;
// A private call keeps its original chat for logging even after it expands.
const expanded = (call: CallEntity) => call.kind === "meeting" || (call.kind === "personal" && call.maxParticipants > 2);
const CALL_UNAVAILABLE = "This person is unavailable for calls";

type Part = CallParticipantEntity;
/** One POST /calls: the id its room was made for, whether a ringing call took that room, and the target-limit key taken. */
type Start = { id: string; used: boolean; taken?: string };
const pair = (a: string, b: string) => (a < b ? { userA: a, userB: b } : { userA: b, userB: a });
/**
 * "no_answer" (the callee blocked the caller and was never rung) is kept in the calls table for our own records, but
 * everyone else sees "missed": the caller must never be able to tell a block from a phone nobody picked up.
 */
const shown = (r: string | null) => (r === "no_answer" ? "missed" : r ?? undefined) as CallEndReason | undefined;
const clock = (ms: number) => {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
/** The words of a call log line (also the chat's preview text for apps that don't know call logs; no emoji). */
function logText(media: string, outcome: CallEndReason, durationMs: number, people: number) {
  const kind = media === "video" ? "video call" : "voice call";
  if (outcome !== "completed") return `Missed ${kind}`;
  return `${kind[0].toUpperCase()}${kind.slice(1)} · ${people > 2 ? `${people} people · ` : ""}${clock(durationMs)}`;
}

/**
 * Voice and video calls in personal chats and groups, on our own LiveKit server.
 *
 * State lives in `chat_calls` / `chat_call_participants` and changes only through REST (inside UnitOfWork.write); people's apps
 * hear about it through AlertBus ("call:incoming", "call:update", "call:ended") and, when closed, a push. What really
 * happens in a room comes from the apps plus three safety nets: a ring timer per call, a reconcile loop that asks
 * LiveKit who is in each active room, and a sweep at boot for calls a restart left behind.
 *
 * Blocks stay private: when the callee blocked the caller the call is created but never rung (rung=false — no event,
 * no push, no call log for them); the caller just sees it ring out like any unanswered call.
 */
@Injectable()
export class CallsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("Calls");
  // Session-specific sealed envelopes only. Never persist a media secret.
  private readonly packets = new Map<string, Map<string, E2EEnvelope>>();
  private readonly rooms = new LiveKitRooms();
  /** ring timers by call id (in memory: the boot sweep and the reconcile loop cover a restart) */
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** `callId:userId` → reconcile checks in a row that person wasn't in the room */
  private readonly absent = new Map<string, number>();
  private loop?: NodeJS.Timeout;
  private reconciling = false;

  constructor(private readonly uow: UnitOfWork, private readonly alerts: AlertBus, private readonly push: PushService, private readonly limiter: RateLimiter) {}

  onModuleInit() {
    void this.sweepRinging(true);
    this.loop = setInterval(() => { void this.reconcile(); void this.meetingReminders().catch(()=>this.log.warn("Reminder delivery failed")); }, RECONCILE_MS);
    this.loop.unref?.();
  }

  onModuleDestroy() {
    if (this.loop) clearInterval(this.loop);
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  // ------------------------------------------------------------------ REST

  /** POST /calls { target, media } — ring someone (or a group). The caller joins the room at once and hears ringback. */
  async start(user: User, sid: string, body: Payload, host: string): Promise<{ call: CallView; join?: CallJoin }> {
    if (!canUsePersonalChats(user)) throw forbidden("Calls aren't available");
    const media = oneOf(body?.media, ["audio", "video"] as const, "media");
    const target = body?.target as Payload | undefined;
    if (target?.type !== "personal" && target?.type !== "group") throw badRequest("Pick who to call");
    if (target.type === "group" && !canChat(user)) throw forbidden("Group calls aren't available");
    if (!env.callsEnabled) throw callsUnavailable();
    await this.limiter.take(`call-start:${user.id}`, LIMITS.callStart, "Too many calls");
    const toId = target.type === "personal" ? str(target.userId, "userId", 40) : str(target.groupId, "groupId", 40);
    if (target.type === "personal" && toId === user.id) throw badRequest("You can't call yourself");
    // The LiveKit room is made before the write, not inside it: every write in the API waits on one lock, and a slow or
    // unreachable LiveKit must not hold it (up to the 5 s timeout). A 503 here writes nothing and costs no target limit.
    const id = newId("call");
    await this.rooms.create(id, Math.max(2, media === "video" ? env.callMaxVideo : env.callMaxVoice));
    const run: Start = { id, used: false };
    try {
      return await (target.type === "personal"
        ? this.uow.write(user, (tx) => this.startPersonal(tx, sid, run, toId, media, host))
        : this.uow.write(user, (tx) => this.startGroup(tx, sid, run, toId, media, host)));
    } catch (e) {
      // rolled back: the ring that never happened doesn't count towards the per-person limit
      if (run.taken) await this.limiter.refund(run.taken);
      run.used = false;
      throw e;
    } finally {
      // the room wasn't needed (joined a call already going on, the callee was busy, or the write failed)
      if (!run.used) void this.rooms.remove(id);
    }
  }

  async meetings(user: User) {
    if (!canUsePersonalChats(user)) throw forbidden();
    const links = await this.uow.manager.createQueryBuilder(CallMeetingEntity,"m")
      .where("(m.owner = :id OR m.subscribers @> CAST(:list AS jsonb)) AND m.expires > now()", {id:user.id,list:JSON.stringify([user.id])})
      .orderBy("m.starts","ASC").getMany();
    return {meetings: links.map(m=>this.describe(m))};
  }

  // A notification can identify a meeting without disclosing its bearer link.
  private reminderRef(code:string) {
    return createHash("sha256").update(code).digest("hex").slice(0,32);
  }

  private describe(m: CallMeetingEntity) {
    const url = (process.env.WEB_ORIGIN || "http://127.0.0.1:3000").replace(/\/$/, "") + "/meet#" + m.code;
    return {code:m.code, reminderRef:this.reminderRef(m.code), media:m.media, starts:m.starts, expires:m.expires, url, title:m.title};
  }

  private async meeting(em: EntityManager, code: string) {
    const m = await em.findOneBy(CallMeetingEntity, {code:str(code,"code",48), expires:MoreThan(Date.now())});
    if (!m) throw notFound("Meeting");
    return m;
  }

  async createMeeting(user: User, sid: string, body: Payload) {
    if (!canUsePersonalChats(user)) throw forbidden();
    await this.limiter.take("meeting:"+user.id, {limit:20,windowMs:600000}, "Too many meetings");
    return this.uow.write(user,async tx=>{
      const now = Date.now();
      const starts = body.starts == null ? now : Number(body.starts);
      if (!Number.isSafeInteger(starts) || starts < now-60000 || starts>now+365*86400000) throw badRequest("Choose a time within a year");
      const call = body.callId ? (await this.inviting(tx.em,user,sid,str(body.callId,"call",40))).call : null;
      if (call && call.createdBy !== user.id) throw forbidden("Only the host can create links");
      const media = call?.media ?? oneOf(body.media,["audio","video"] as const,"media");
      const m = tx.em.create(CallMeetingEntity,{code:randomBytes(24).toString("hex"),owner:user.id,
        starts,expires:starts+86400000,callId:call?.id??null,title:body.title?str(body.title,"title",70):"Group call",
        media,reminded:starts<=now+30000});
      await tx.em.save(m);
      tx.onlyUsers(user.id);
      return this.describe(m);
    });
  }

  async meetingDetails(user: User, code: string) {
    if (!canUsePersonalChats(user)) throw forbidden();
    const m = await this.meeting(this.uow.manager,code);
    const result = this.describe(m);
    return {...result,host:m.owner===user.id,subscribed:m.subscribers.includes(user.id),qr:Array.from(toQR(result.url)).join("")};
  }

  async remind(user:User,code:string) {
    if(!canUsePersonalChats(user)) throw forbidden();
    return this.uow.write(user,async tx=>{
      const m=await tx.em.findOne(CallMeetingEntity,{
        where:{code:str(code,"code",48),expires:MoreThan(Date.now())},lock:{mode:"pessimistic_write"},
      });
      if(!m) throw notFound("Meeting");
      if(m.owner===user.id || m.starts<=Date.now()) throw conflict("Reminder unavailable");
      if(m.subscribers.includes(user.id)) m.subscribers=m.subscribers.filter(id=>id!==user.id);
      else {
        if(m.subscribers.length>=200) throw conflict("Meeting reminder list is full");
        m.subscribers.push(user.id);
        // The regular five-minute sweep has already notified the other participants.
        if(m.reminded) tx.afterCommit(()=>this.sendMeetingReminder(m,[user.id]));
      }
      await tx.em.save(m);
      tx.onlyUsers(user.id);
      return {subscribed:m.subscribers.includes(user.id)};
    });
  }

  async revoke(user: User, code: string) {
    return this.uow.write(user,async tx=>{
      const m = await this.meeting(tx.em,code);
      if(m.owner!==user.id) throw forbidden();
      await tx.em.remove(m);
      tx.onlyUsers(user.id);
      return {revoked:true};
    });
  }

  async joinMeeting(user: User, sid: string, code: string, host: string) {
    if(!canUsePersonalChats(user)) throw forbidden();
    const planned = await this.meeting(this.uow.manager,code);
    if (planned.starts>Date.now()) throw conflict("This meeting has not started yet");
    if (!planned.callId && planned.owner!==user.id) throw conflict("Waiting for the host to start");
    await this.limiter.take("meeting-join:"+user.id,LIMITS.callStart,"Too many join attempts");
    const room = planned.callId ? null : newId("call");
    const max = planned.media==="video"?env.callMaxVideo:env.callMaxVoice;
    if(room) await this.rooms.create(room,max);
    let used = false;
    try {
      const result = await this.uow.write(user,async tx=>{
        const m = await this.meeting(tx.em,code);
        if (await this.inCall(tx.em,user.id)) throw conflict("Already in a call");
        if (!m.callId) {
          if (!room || m.owner!==user.id) throw forbidden();
          const now = Date.now();
          const call = tx.em.create(CallEntity,{id:room,kind:"meeting",groupId:null,personalChatId:null,media:m.media,
            state:"active",createdBy:user.id,createdAt:now,answeredAt:now,participantMinutes:0,maxParticipants:max});
          await tx.em.insert(CallEntity,call);
          m.callId = room;
          await tx.em.save(m);
          return this.enter(tx,call,sid,host);
        }
        const call = await tx.em.findOneBy(CallEntity,{id:m.callId});
        if (!call || call.state!=="active") throw conflict("Meeting ended");
        if (call.groupId && (!canChat(user) || !await this.isMember(tx.em,call.groupId,user.id))) throw forbidden("Members only");
        const parts = await this.parts(tx.em,call.id);
        const row = parts.find(p=>p.userId===user.id);
        if (row?.state==="removed") throw forbidden();
        const ids = [...new Set([call.createdBy,...parts.filter(p=>p.state==="accepted").map(p=>p.userId)])].filter(id=>id!==user.id);
        const peers = await tx.em.findBy(UserEntity,{id:In(ids)});
        if (peers.some(p=>!canContact(p,user)||!canContact(user,p))) throw forbidden(CALL_UNAVAILABLE);
        const blocked = await tx.em.query("SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=ANY($2::text[])) OR (blocked_id=$1 AND blocker_id=ANY($2::text[])) LIMIT 1",[user.id,ids]);
        if(blocked.length) throw forbidden(CALL_UNAVAILABLE);
        if (call.kind==="personal") {
          if (max<=2) throw conflict("Call is full");
          call.maxParticipants=max;
          await tx.em.save(call);
          await tx.em.save(tx.em.create(CallParticipantEntity,{...row,id:row?.id??newId("cp"),userId:user.id,callId:call.id,
            state:"ringing",rung:true,enteredAt:Date.now()}));
        }
        return this.enter(tx,call,sid,host,true);
      });
      used = result.call.id===room;
      return result;
    } finally { if(room && !used) void this.rooms.remove(room); }
  }

  async testReminder(user:User,code:string) {
    const em=this.uow.manager;
    const meeting=await this.meeting(em,code);
    if(meeting.owner!==user.id && !meeting.subscribers.includes(user.id)) throw forbidden("Set a reminder first");
    if(meeting.starts<=Date.now()+30000) throw conflict("Choose a later meeting");
    const registered=await em.query("SELECT 1 FROM push_tokens WHERE user_id=$1 AND platform <> 'p2p-only' LIMIT 1",[user.id]);
    if(!registered.length) throw conflict("No phone registered for notifications. Open the app and check notification permissions.");
    setTimeout(async()=>{
      try {
        const current=await em.findOneBy(CallMeetingEntity,{code:meeting.code});
        if(current && (current.owner===user.id || current.subscribers.includes(user.id))) {
          await this.sendMeetingReminder(current,[user.id]);
        }
      } catch { this.log.warn("Test reminder delivery failed"); }
    },30000).unref();
    return {scheduled:true};
  }

  private async sendMeetingReminder(m:CallMeetingEntity, recipients:string[]) {
    const remaining=Math.ceil((m.starts-Date.now())/1000);
    if(remaining<=0) return;
    await this.push.send(recipients,{
      title:"Upcoming call", body:"Your scheduled meeting starts soon",
      data:{type:"meeting",id:this.reminderRef(m.code)}, channelId:"reminders",ttl:Math.min(300,remaining),
    });
  }

  private async meetingReminders() {
    const em = this.uow.manager;
    const now=Date.now();
    const due=await em.findBy(CallMeetingEntity,{reminded:false,starts:LessThanOrEqual(now+300000),expires:MoreThan(now)});
    for (const m of due) {
      // Claim and read the latest subscriber list atomically with respect to reminder toggles.
      const claim=await em.createQueryBuilder().update(CallMeetingEntity).set({reminded:true})
        .where({code:m.code,reminded:false}).returning(["subscribers"]).execute();
      if(claim.affected) await this.sendMeetingReminder(m,[m.owner,...claim.raw[0].subscribers]);
    }
    await em.query("DELETE FROM call_meetings WHERE expires <= $1", [new Date(now)]);
  }

  async moderate(user:User,sid:string,id:string,body:Payload) {
    return this.uow.write(user, async tx=>{
      const {call,parts}=await this.inviting(tx.em,user,sid,id);
      if (!expanded(call) && call.kind!=="group") throw forbidden();
      if (user.id!==call.createdBy && !(call.groupId && await tx.em.countBy(GroupMemberEntity,{groupId:call.groupId,userId:user.id,role:"admin"}))) throw forbidden();
      const p=parts.find(p=>p.userId===body.userId && p.state==="accepted");
      if (!p || p.userId===user.id || p.userId===call.createdBy) throw forbidden();
      const action=oneOf(body.action,["mute","remove"] as const,"action");
      if(action==="mute") {
        tx.afterCommit(()=>this.rooms.mute(id,p.userId));
      } else {
        p.state="removed"; p.leftAt=Date.now();
        await tx.em.save(p);
        tx.afterCommit(()=>this.rooms.kick(id,[p.userId]));
        await this.changed(tx,call,"call:update");
      }
      return {ok:true};
    });
  }

  async keyExchange(user: User, sid: string, id: string, body: Payload) {
    const em = this.uow.manager;
    const { call, parts } = await this.visibleWithParts(em, user, id, true);
    const members = parts.filter(p => p.state === "accepted" && p.sessionId);
    if (call.state === "ended" || !members.some(p => p.userId === user.id && p.sessionId === sid)) throw forbidden();
    const group = call.groupId ? await this.memberSet(em, call.groupId, members.map(p => p.userId)) : null;
    const sessions = members.flatMap(p => p.device ? [p.device] : []);
    const devices = sessions.filter(d => d.e2eKey && !d.revokedAt && d.expiresAt > Date.now() &&
      (!group || group.has(d.userId)) && members.some(p => p.sessionId === d.id && p.userId === d.userId))
      .map(d => ({ id: d.id, key: d.e2eKey! }));
    const me = devices.find(d => d.id === sid);
    if (!me) throw forbidden("Register this device before calling");
    const packets = this.packets.get(id) ?? new Map<string, E2EEnvelope>();
    const envelope = readEnvelope(body?.envelope);
    if (envelope) {
      if (envelope.from !== sid || envelope.fromKey !== me.key || envelope.ct.length > 512 ||
          (!packets.has(sid) && (packets.size || user.id !== call.createdBy))) throw forbidden();
      for (const target of Object.keys(envelope.keys)) {
        if (!devices.some(d => d.id === target)) throw conflict("Participants changed");
      }
      for (const target of Object.keys(envelope.keys)) if (!packets.has(target)) packets.set(target, envelope);
      this.packets.set(id, packets);
    }
    const seed = !packets.size && user.id === call.createdBy;
    return { seed, packet: packets.get(sid),
      waiting: seed || packets.has(sid) ? devices.filter(d => !packets.has(d.id)) : [] };
  }

  private async inviting(em: EntityManager, user: User, sid: string, id: string, preview = false) {
    const call = await this.visible(em, user, id);
    const parts = await this.parts(em, call.id);
    const canPreview = preview && call.state === "ringing" && call.createdBy === user.id;
    if ((!canPreview && call.state !== "active") || !parts.some(p => p.userId === user.id && p.sessionId === sid && p.state === "accepted"))
      throw forbidden("Join the call before inviting people");
    return { call, parts };
  }

  async invitees(user: User, sid: string, id: string, q?: string) {
    const { call, parts } = await this.inviting(this.uow.manager, user, sid, id, true);
    await this.limiter.take("call-search:" + user.id, { limit: 60, windowMs: 60000 }, "Too many searches");
    const term = typeof q === "string" ? q.trim().replace(/^@/, "").toLowerCase().slice(0, 80) : "";
    const excluded = parts.filter(p => ["accepted", "ringing", "removed"].includes(p.state)).map(p => p.userId);
    const people: { id: string; name: string; username?: string }[] = await this.uow.manager.query(
      "SELECT u.id, u.name, u.username FROM users u WHERE u.active AND u.role = ANY($1) AND NOT (u.id = ANY($2::text[])) " +
      "AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id=$3 AND m.user_id=u.id)) " +
      "AND (strpos(lower(u.name), $4)>0 OR strpos(u.username_key,$4)>0) " +
      "AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id=$5 AND b.blocked_id=u.id) " +
      "AND (u.role <> 'reseller' OR EXISTS (SELECT 1 FROM resellers r WHERE r.id=u.reseller_id AND r.status='active')) " +
      "ORDER BY (u.username_key=$4) DESC NULLS LAST, (lower(u.name)=$4) DESC, lower(u.name), u.id LIMIT 100",
      [personalPeerRoles(user), excluded, call.groupId, term, user.id]);
    return { people, canInvite: call.state === "active" };
  }

  async invite(user: User, sid: string, id: string, target?: string) {
    const userId = str(target, "userId", 40);
    await this.limiter.take("call-start:" + user.id, LIMITS.callStart, "Too many calls");
    return this.uow.write(user, async tx => {
      const { call, parts } = await this.inviting(tx.em, user, sid, id);
      const prior = parts.find(p => p.userId === userId);
      if (prior?.state === "removed") throw forbidden();
      if (prior?.state === "accepted" || prior?.state === "ringing") throw conflict("Already in the call or ringing");
      const max = call.kind === "personal" ? (call.media === "video" ? env.callMaxVideo : env.callMaxVoice) : call.maxParticipants;
      const active = parts.filter(p => p.state === "accepted" || (p.rung && p.state === "ringing"));
      if (active.length >= max) throw conflict("Call is full");
      const to = await tx.em.findOneBy(UserEntity, { id: userId });
      if (!to || !canContact(user, to) || !(await isActiveContact(tx.em, to)) ||
          (call.groupId && !(await this.isMember(tx.em, call.groupId, userId)))) throw forbidden(CALL_UNAVAILABLE);
      const ids = [...new Set([call.createdBy, ...active.map(p => p.userId)])];
      if (!call.groupId) {
        const peers = await tx.em.find(UserEntity, { where: { id: In(ids) }, select: { role: true } });
        if (peers.some(peer => !canContact(peer, to))) throw conflict(CALL_UNAVAILABLE);
      }
      const blocked = await tx.em.query("SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=ANY($2::text[])) OR (blocked_id=$1 AND blocker_id=ANY($2::text[])) LIMIT 1", [userId, ids]);
      if (blocked.length || await this.inCall(tx.em, userId)) throw conflict(CALL_UNAVAILABLE);
      await this.limiter.take("call-target:" + user.id + ":" + userId, LIMITS.callTarget, "Too many invitations");
      if (call.kind === "personal" && !expanded(call)) {
        call.maxParticipants = max;
        await tx.em.save(call);
      }
      // While ringing, enteredAt is the invitation time. Accept replaces it with the actual connection time.
      const row = prior ?? tx.em.create(CallParticipantEntity, { id: newId("cp"), callId: call.id, userId, joinedAt: null });
      Object.assign(row, { state: "ringing", rung: true, sessionId: null, enteredAt: Date.now(), leftAt: null });
      await tx.em.save(row);
      tx.afterCommit(async () => { if (!this.timers.has(call.id)) this.schedule(call.id, env.callRingSeconds * 1000); });
      await this.changed(tx, call, "call:update");
      this.tell(tx, call.id, "call:incoming", [userId]);
      this.ringPush(tx, [userId], call, user.name + " · Group call");
      return { invited: true };
    });
  }

  /** POST /calls/:id/accept — answer on this device (only this device gets a room token). */
  accept(user: User, sid: string, id: string, host: string) {
    return this.uow.write(user, async (tx) => {
      const { call, parts } = await this.visibleWithParts(tx.em, user, id);
      return this.enter(tx, call, sid, host, false, parts);
    });
  }

  /** POST /calls/:id/join — join a group call that is going on (or ringing), or get back into a call after a drop. */
  join(user: User, sid: string, id: string, host: string) {
    return this.uow.write(user, async (tx) => {
      const { call, parts } = await this.visibleWithParts(tx.em, user, id);
      return this.enter(tx, call, sid, host, false, parts);
    });
  }

  /** POST /calls/:id/decline — personal: the call ends for both; group: only you stop ringing. */
  decline(user: User, id: string) {
    return this.uow.write(user, async (tx) => {
      const call = await this.visible(tx.em, user, id);
      const parts = await this.parts(tx.em, call.id);
      const me = parts.find((p) => p.userId === user.id);
      if (call.state !== "ended" && me?.state === "ringing") {
        me.state = "declined";
        await tx.em.save(me);
        this.stopPush(tx, call, [user.id]);
        if (call.kind === "personal" && !expanded(call)) await this.finish(tx, call, "declined");
        else await this.settleGroup(tx, call, parts);
      }
      return { call: await this.viewFor(tx.em, call, user.id) };
    });
  }

  /** POST /calls/:id/leave — hang up yourself. A personal call ends; a group call ends when the last person leaves. */
  leave(user: User, id: string) {
    return this.uow.write(user, async (tx) => {
      const call = await this.visible(tx.em, user, id);
      if (call.state !== "ended") await this.hangUp(tx, call, user.id);
      return { call: await this.viewFor(tx.em, call, user.id) };
    });
  }

  /** POST /calls/:id/end — personal: either person; group: whoever started it or a group admin ends it for everyone. */
  end(user: User, id: string) {
    return this.uow.write(user, async (tx) => {
      const call = await this.visible(tx.em, user, id);
      if (call.state === "ended") return { call: await this.viewFor(tx.em, call, user.id) };
      if (expanded(call) && call.createdBy === user.id) {
        const creator = await tx.em.findOne(CallParticipantEntity, { where: { callId: call.id, userId: user.id } });
        if (creator?.state !== "accepted") throw forbidden("Join the call before ending it");
      }
      if (call.kind === "personal" && (!expanded(call) || call.createdBy !== user.id)) await this.hangUp(tx, call, user.id);
      else {
        const admin = call.groupId && await tx.em.count(GroupMemberEntity, { where: { groupId: call.groupId!, userId: user.id, role: "admin" } });
        if (call.createdBy !== user.id && !admin) throw forbidden("Only the person who started the call or a group admin can end it for everyone");
        await this.finish(tx, call, call.answeredAt ? "completed" : "cancelled");
      }
      return { call: await this.viewFor(tx.em, call, user.id) };
    });
  }

  /** GET /calls/:id — for the people in the call and the members of its group only. */
  async get(user: User, id: string) {
    const em = this.uow.manager;
    return this.viewFor(em, await this.visible(em, user, id), user.id);
  }

  /** GET /calls/active — calls ringing for you right now, and calls going on in your groups (the "Join call" banner). */
  async active(user: User): Promise<{ incoming: CallView[]; groups: CallView[] }> {
    if (!canUsePersonalChats(user)) return { incoming: [], groups: [] };
    const em = this.uow.manager;
    const ringing: { id: string }[] = await em.query(
      `SELECT c.id FROM chat_call_participants p JOIN chat_calls c ON c.id = p.call_id
        WHERE p.user_id = $1 AND p.state = 'ringing' AND p.rung AND c.state <> 'ended'
          AND (c.kind <> 'group' OR ($2 AND EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = c.group_id AND m.user_id = $1)))
        ORDER BY c.created_at`, [user.id, canChat(user)]);
    const inGroups: { id: string }[] = canChat(user) ? await em.query(
      `SELECT c.id FROM chat_calls c JOIN group_members m ON m.group_id = c.group_id AND m.user_id = $1
        WHERE c.kind = 'group' AND c.state <> 'ended' ORDER BY c.created_at`, [user.id]) : [];
    const load = async (ids: string[]) => {
      const calls = ids.length ? await em.find(CallEntity, { where: { id: In(ids) }, order: { createdAt: "ASC" } }) : [];
      return Promise.all(calls.map((c) => this.viewFor(em, c, user.id)));
    };
    return { incoming: await load(ringing.map((r) => r.id)), groups: await load(inGroups.map((r) => r.id)) };
  }

  // ------------------------------------------------------------------ starting

  private async startPersonal(tx: Tx, sid: string, run: Start, toId: string, media: CallMedia, host: string) {
    const me = tx.user;
    const to = await tx.em.findOne(UserEntity, { where: { id: toId } });
    if (!to || !canContact(me, to) || !(await isActiveContact(tx.em, to))) throw forbidden(CALL_UNAVAILABLE);
    if (await blockedBy(tx.em, me.id, to.id)) throw badRequest("Unblock to call");
    const chat = await tx.em.findOne(PersonalChatEntity, { where: pair(me.id, to.id) });
    // already a call between the two of you (both pressed call at once, or a second tap): use that one, never two
    const [existing]: { id: string }[] = await tx.em.query(
      `SELECT c.id FROM chat_calls c
         JOIN chat_call_participants a ON a.call_id = c.id AND a.user_id = $1
         JOIN chat_call_participants b ON b.call_id = c.id AND b.user_id = $2
        WHERE c.kind = 'personal' AND c.max_participants = 2 AND c.state <> 'ended' LIMIT 1`, [me.id, to.id]);
    if (existing) {
      const call = await tx.em.findOneOrFail(CallEntity, { where: { id: existing.id } });
      const mine = await tx.em.findOne(CallParticipantEntity, { where: { callId: call.id, userId: me.id } });
      if (mine?.rung) return this.enter(tx, call, sid, host);
    }

    await this.limiter.take(`call-target:${me.id}:${to.id}`, LIMITS.callTarget, "Too many calls to this person");
    run.taken = `call-target:${me.id}:${to.id}`;
    // they blocked you: the call exists for you only (it rings out); they never hear of it
    const silent = await blockedBy(tx.em, to.id, me.id);
    const busy = !silent && await this.inCall(tx.em, to.id);
    const now = Date.now();
    const call = tx.em.create(CallEntity, {
      id: run.id, kind: "personal", personalChatId: chat?.id ?? null, groupId: null, media, createdBy: me.id, state: "ringing",
      endReason: null, maxParticipants: 2, createdAt: now, answeredAt: null, endedAt: null, participantMinutes: 0,
    });
    await tx.em.insert(CallEntity, call);
    await tx.em.insert(CallParticipantEntity, [
      { id: newId("cp"), callId: call.id, userId: me.id, state: "accepted", rung: true, sessionId: sid, joinedAt: now, enteredAt: now, leftAt: null },
      { id: newId("cp"), callId: call.id, userId: to.id, state: busy ? "busy" : "ringing", rung: !silent, sessionId: null, joinedAt: null, leftAt: null },
    ]);
    if (busy) {
      // already on another call: ends at once (no room, no token); both get the missed-call line in the chat
      await this.finish(tx, call, "busy");
      return { call: await this.viewFor(tx.em, call, me.id) };
    }
    run.used = true; // the room made in start() is this call's
    tx.afterCommit(async () => this.schedule(call.id, env.callRingSeconds * 1000));
    tx.onlyUsers(me.id, ...(silent ? [] : [to.id]));
    if (!silent) {
      this.tell(tx, call.id, "call:incoming", [to.id]);
      this.ringPush(tx, [to.id], call, `${me.name} is calling`);
    }
    return { call: await this.viewFor(tx.em, call, me.id), join: await this.joinFor(tx.user, sid, call.id, host) };
  }

  private async startGroup(tx: Tx, sid: string, run: Start, groupId: string, media: CallMedia, host: string) {
    const me = tx.user;
    const g = await tx.em.findOne(GroupChatEntity, { where: { id: groupId } });
    if (!g || !(await this.isMember(tx.em, g.id, me.id))) throw notFound("Group");
    if (g.announcement) throw forbidden("Calls are unavailable in community announcements");
    // one call per group: a second "call" joins the one going on
    const live = await tx.em.findOne(CallEntity, { where: { groupId: g.id, state: In(["ringing", "active"]) } });
    if (live) return this.enter(tx, live, sid, host);

    await this.limiter.take(`call-target:${me.id}:${g.id}`, LIMITS.callTarget, "Too many calls in this group");
    run.taken = `call-target:${me.id}:${g.id}`;
    const max = media === "video" ? env.callMaxVideo : env.callMaxVoice;
    const now = Date.now();
    const call = tx.em.create(CallEntity, {
      id: run.id, kind: "group", personalChatId: null, groupId: g.id, media, createdBy: me.id, state: "ringing",
      endReason: null, maxParticipants: max, createdAt: now, answeredAt: null, endedAt: null, participantMinutes: 0,
    });
    await tx.em.insert(CallEntity, call);
    const rows: Partial<Part>[] = [{ id: newId("cp"), callId: call.id, userId: me.id, state: "accepted", rung: true, sessionId: sid, joinedAt: now, enteredAt: now, leftAt: null }];
    let ring: string[] = [];
    const size = (await memberCounts(tx.em, [g])).get(g.id) ?? 0;
    if (size <= env.callRingGroupMax) {
      const others = (await tx.em.find(GroupMemberEntity, { where: { groupId: g.id }, select: { userId: true } })).map((m) => m.userId).filter((id) => id !== me.id);
      const blockers = await whoBlocked(tx.em, me.id, others);
      const busy = await this.busySet(tx.em, others);
      for (const id of others) {
        const silent = blockers.has(id);
        const state = !silent && busy.has(id) ? "busy" : "ringing";
        rows.push({ id: newId("cp"), callId: call.id, userId: id, state, rung: !silent, sessionId: null, joinedAt: null, leftAt: null });
        if (!silent && state === "ringing") ring.push(id);
      }
    } else {
      // too many people to ring: the group gets a line and the apps show "Join call" (GET /calls/active)
      await tx.em.insert(GroupMessageEntity, {
        id: newId("gm"), groupId: g.id, authorId: me.id, text: `${me.name} started a ${media === "video" ? "video" : "voice"} call`, attachments: [],
        system: true, createdAt: now, expiresAt: expiryFor(g, now), viewOnce: false, views: {},
      });
      await tx.em.update(GroupChatEntity, { id: g.id }, { lastMessageAt: now });
      ring = [];
    }
    await tx.em.insert(CallParticipantEntity, rows);
    run.used = true; // the room made in start() is this call's
    tx.afterCommit(async () => this.schedule(call.id, env.callRingSeconds * 1000));
    tx.onlyGroup(g.id); // members' apps refetch GET /calls/active for the banner
    this.tell(tx, call.id, "call:incoming", ring);
    this.ringPush(tx, ring, call, `${me.name} · ${g.name}`);
    return { call: await this.viewFor(tx.em, call, me.id), join: await this.joinFor(me, sid, call.id, host) };
  }

  // ------------------------------------------------------------------ state changes

  /** Accept / join / rejoin on this device: you become "accepted", the call becomes active, and you get a token. */
  private async enter(tx: Tx, call: CallEntity, sid: string, host: string, viaLink = false, loadedParts?: Part[]) {
    const me = tx.user;
    if (call.state === "ended") throw conflict("This call has ended");
    // keys removed while calls were open: a clear 503, not a 500 from signing the token
    if (!env.callsEnabled) throw callsUnavailable();
    // The write lock keeps this snapshot valid until commit.
    const parts = loadedParts ?? await this.parts(tx.em, call.id);
    let row = parts.find(p => p.userId === me.id);
    if (call.kind === "personal" && !row?.rung) throw notFound("Call");
    if (row?.state === "removed") throw forbidden();
    if (!viaLink && expanded(call) && !(call.kind==="meeting" && !row && me.id===call.createdBy) && row?.state !== "accepted" && row?.state !== "ringing") throw conflict("Ask for a new invitation");
    if (row?.state === "ringing" && row.enteredAt && Date.now() >= row.enteredAt + env.callRingSeconds * 1000) throw conflict("Invitation expired");
    if (row?.state !== "accepted") {
      const inCall = parts.filter(p => p.state === "accepted").length;
      if (inCall >= call.maxParticipants) throw conflict("Call is full");
    }
    const now = Date.now();
    // answered here: my other phones stop ringing (their call notification goes away)
    if (row?.state === "ringing") this.stopPush(tx, call, [me.id]);
    if (row) {
      row.state = "accepted"; row.sessionId = sid; row.joinedAt ??= now; row.enteredAt = now; row.leftAt = null;
      row.rung = true; // joining a group call you weren't rung for: from now on you hear about it
      await tx.em.update(CallParticipantEntity, row.id, {
        state: row.state, sessionId: sid, joinedAt: row.joinedAt, enteredAt: now, leftAt: null, rung: true,
      });
    } else {
      row = tx.em.create(CallParticipantEntity, { id: newId("cp"), callId: call.id, userId: me.id, state: "accepted", rung: true, sessionId: sid, joinedAt: now, enteredAt: now, leftAt: null });
      await tx.em.insert(CallParticipantEntity, row);
      parts.push(row);
    }
    // a rejoin starts the reconcile count afresh (misses counted before the drop don't carry over)
    tx.afterCommit(async () => this.absent.delete(`${call.id}:${me.id}`));
    if (call.state === "ringing" && me.id !== call.createdBy) {
      call.state = "active";
      call.answeredAt = now;
      await tx.em.update(CallEntity, call.id, { state: call.state, answeredAt: now });
      // an answered call wasn't ringing someone for nothing: it doesn't count towards the 3-calls-per-10-minutes limit
      // (after the commit: an answer that rolls back gives nothing back)
      const key = `call-target:${call.createdBy}:${call.kind === "personal" ? me.id : call.groupId}`;
      tx.afterCommit(() => this.limiter.refund(key));
    }
    // Reuse the response projection for the post-commit notification. Each
    // device still receives its own filtered view, never the answerer's view.
    const view = await this.views(tx.em, call, parts);
    const ids = parts.filter(p => p.rung).map(p => p.userId);
    if (call.kind === "group") tx.onlyGroup(call.groupId!);
    tx.onlyUsers(...ids);
    tx.afterCommit(async () => {
      for (const id of ids) this.alerts.emit(id, "call:update", { call: view(id) });
    });
    return { call: view(me.id), join: await this.joinFor(me, sid, call.id, host) };
  }

  /** Leaving (or ending a personal call): who hung up and when decides how the call ends. */
  private async hangUp(tx: Tx, call: CallEntity, userId: string) {
    const parts = await this.parts(tx.em, call.id);
    const me = parts.find((p) => p.userId === userId);
    if (call.kind === "personal" && !expanded(call)) {
      if (call.state === "active") return this.finish(tx, call, "completed");
      // still ringing: the caller hanging up cancels it, the callee hanging up declines it
      if (userId === call.createdBy) return this.finish(tx, call, "cancelled");
      if (me) { me.state = "declined"; await tx.em.save(me); }
      this.stopPush(tx, call, [userId]);
      return this.finish(tx, call, "declined");
    }
    if (!me) return;
    if (me.state === "accepted") { me.state = "left"; me.leftAt = Date.now(); }
    else if (me.state === "ringing") { me.state = "declined"; this.stopPush(tx, call, [userId]); }
    else return;
    await tx.em.save(me);
    await this.settleGroup(tx, call, parts);
  }

  /**
   * After a group row changed: the call ends when nobody is left in it, or when it never got going (only whoever started
   * it is there and nobody is still being rung). Otherwise everyone hears about the change.
   */
  private async settleGroup(tx: Tx, call: CallEntity, parts: Part[]) {
    const accepted = parts.filter((p) => p.state === "accepted");
    // silent rows (they blocked the caller) are never answered: they mustn't keep a call nobody picked up ringing
    const ringing = parts.some((p) => p.state === "ringing" && p.rung);
    if (!accepted.length) return this.finish(tx, call, call.answeredAt ? "completed" : "cancelled");
    if (!call.answeredAt && !ringing) {
      const others = parts.filter((p) => p.userId !== call.createdBy && p.rung);
      return this.finish(tx, call, others.length && others.every((p) => p.state === "declined") ? "declined" : "missed");
    }
    await this.changed(tx, call, "call:update");
  }

  /** The ring timer went off: whoever is still ringing missed it; a call nobody answered ends. */
  private async ringOut(tx: Tx, callId: string) {
    const call = await tx.em.findOne(CallEntity, { where: { id: callId } });
    if (!call || call.state === "ended") return;
    const parts = await this.parts(tx.em, call.id);
    const pending = parts.filter(p => p.state === "ringing");
    const now = Date.now();
    const due = (p: Part) => (p.enteredAt ?? call.createdAt) + env.callRingSeconds * 1000;
    const ringing = pending.filter(p => due(p) <= now);
    const later = pending.filter(p => due(p) > now);
    if (later.length) tx.afterCommit(async () => this.schedule(call.id, Math.min(...later.map(due)) - Date.now()));
    if (!call.answeredAt && later.length) return;
    if (call.kind === "personal" && !expanded(call)) {
      if (call.state !== "ringing") return;
      // the callee who blocked the caller was never rung: recorded as no_answer (shown to the caller as "missed")
      return this.finish(tx, call, ringing.some((p) => !p.rung) ? "no_answer" : "missed");
    }
    if (!call.answeredAt) return this.finish(tx, call, "missed");
    if (!ringing.length) return;
    for (const p of ringing) p.state = "missed";
    await tx.em.save(ringing);
    this.missedPush(tx, call, ringing.filter((p) => p.rung).map((p) => p.userId));
    await this.changed(tx, call, "call:update");
  }

  /**
   * Ends a call (same transaction): ringing rows become missed, everyone in it leaves, the call log goes into the chat.
   * After the commit notify the clients before closing the room so they can disconnect cleanly.
   */
  private async finish(tx: Tx, call: CallEntity, reason: CallEndReason) {
    const now = Date.now();
    const parts = await this.parts(tx.em, call.id);
    const missed: string[] = [];
    let ms = 0;
    for (const p of parts) {
      if (p.state === "ringing") { p.state = "missed"; if (p.rung) missed.push(p.userId); }
      if (p.state === "accepted") { p.state = "left"; p.leftAt = now; }
      if (p.joinedAt && call.answeredAt) ms += Math.max(0, (p.leftAt ?? now) - Math.max(p.joinedAt, call.answeredAt));
    }
    await tx.em.save(parts);
    call.state = "ended";
    call.endReason = reason;
    call.endedAt = now;
    call.participantMinutes = Math.round(ms / 60_000);
    if (call.kind !== "meeting") await this.writeLog(tx, call, parts);
    await tx.em.delete(CallMeetingEntity, {callId:call.id});
    await tx.em.save(call);
    this.tell(tx, call.id, "call:ended", parts.filter((p) => p.rung).map((p) => p.userId));
    tx.afterCommit(async () => {
      this.packets.delete(call.id);
      this.unschedule(call.id);
      for (const k of this.absent.keys()) if (k.startsWith(`${call.id}:`)) this.absent.delete(k);
      // The socket event is queued, not acknowledged. Give connected peers a
      // short window to close SCTP themselves, without blocking the end request.
      // Expulsions still use the immediate kick path.
      if (reason === "completed" && call.answeredAt) {
        setTimeout(() => void this.rooms.remove(call.id), 300).unref();
      } else {
        void this.rooms.remove(call.id);
      }
    });
    this.missedPush(tx, call, missed.filter((id) => id !== call.createdBy));
  }

  /** The call log line ("Missed voice call", "Video call · 4 people · 12:03") in the personal chat or the group. */
  private async writeLog(tx: Tx, call: CallEntity, parts: Part[]) {
    const now = call.endedAt ?? Date.now();
    const durationMs = call.answeredAt ? now - call.answeredAt : 0;
    const people = parts.filter((p) => p.joinedAt).length;
    const outcome = shown(call.endReason) ?? "completed";
    const log: CallLog = { callId: call.id, media: call.media as CallMedia, outcome, durationMs, participants: people };
    const text = logText(call.media, outcome, durationMs, people);
    if (call.kind === "group") {
      const g = await tx.em.findOne(GroupChatEntity, { where: { id: call.groupId! } });
      if (!g) return;
      await tx.em.insert(GroupMessageEntity, {
        id: newId("gm"), groupId: g.id, authorId: call.createdBy, text, attachments: [], system: true, createdAt: now,
        expiresAt: expiryFor(g, now), viewOnce: false, views: {}, call: log,
      });
      await tx.em.update(GroupChatEntity, { id: g.id }, { lastMessageAt: now });
      tx.onlyGroup(g.id);
      return;
    }
    const other = parts.find((p) => p.userId !== call.createdBy && (!expanded(call) || p.joinedAt === call.answeredAt));
    if (!other) return;
    const silent = !other.rung;
    let chat = await tx.em.findOne(PersonalChatEntity, { where: pair(call.createdBy, other.userId) });
    if (!chat) {
      // When the call was their first contact, the chat starts with the call log.
      chat = tx.em.create(PersonalChatEntity, { id: newId("pc"), ...pair(call.createdBy, other.userId), createdAt: now, lastMessageAt: now, readA: null, readB: null });
      await tx.em.save(chat);
    }
    call.personalChatId = chat.id;
    // a silent ring follows the caller's own disappearing pick, like their other messages the callee never gets
    const seconds = silent && chat.hiddenDisappearBy === call.createdBy ? chat.hiddenDisappearSeconds ?? 0 : chat.disappearSeconds;
    await tx.em.insert(PersonalMessageEntity, {
      id: newId("pm"), chatId: chat.id, authorId: call.createdBy, text, attachments: [], createdAt: now,
      expiresAt: expiryFor({ disappearSeconds: seconds }, now), viewOnce: false, hiddenForRecipient: silent, call: log,
    });
    chat.lastMessageAt = now;
    if (chat.userA === call.createdBy) chat.readA = now; else chat.readB = now;
    await tx.em.save(chat);
    tx.onlyUsers(call.createdBy, ...(silent ? [] : [other.userId]));
  }

  // ------------------------------------------------------------------ timers and the reconcile loop

  private schedule(callId: string, ms: number) {
    this.unschedule(callId);
    const t = setTimeout(() => {
      this.timers.delete(callId);
      this.uow.write(SYSTEM_USER, (tx) => this.ringOut(tx, callId)).catch((e) => this.log.warn(`ring timeout ${callId}: ${e?.message ?? e}`));
    }, Math.max(0, ms));
    t.unref?.();
    this.timers.set(callId, t);
  }

  private unschedule(callId: string) {
    const t = this.timers.get(callId);
    if (t) { clearTimeout(t); this.timers.delete(callId); }
  }

  /**
   * Ringing calls whose timer isn't running in this server (after a restart, or started by another API instance): time
   * out the overdue ones, and at boot schedule the rest.
   */
  private async sweepRinging(boot: boolean) {
    try {
      const ringMs = env.callRingSeconds * 1000;
      const now = Date.now();
      const ringing = await this.uow.manager.find(CallEntity, { where: { state: "ringing" }, select: { id: true, createdAt: true } });
      const pending: { callId: string }[] = await this.uow.manager.query(
        "SELECT DISTINCT p.call_id AS \"callId\" FROM chat_call_participants p JOIN chat_calls c ON c.id=p.call_id WHERE p.state='ringing' AND c.state='active'");
      for (const { callId } of pending) {
        if (!this.timers.has(callId)) this.schedule(callId, 0);
      }
      for (const c of ringing) {
        if (this.timers.has(c.id)) continue;
        const due = c.createdAt + ringMs - now;
        // outside boot, only calls well past their ring time (the server that started them would have handled them)
        if (boot || due < -RECONCILE_MS) this.schedule(c.id, due);
      }
    } catch (e) {
      this.log.warn(`ringing sweep: ${(e as Error).message}`);
    }
  }

  /**
   * Every RECONCILE_MS: ask LiveKit who is in each active call. Someone missing ABSENT_CHECKS times in a row has left
   * (their app crashed, the phone died…); a call with nobody left in it ends. LiveKit not answering changes nothing.
   */
  private async reconcile() {
    if (this.reconciling || !env.callsEnabled) return;
    this.reconciling = true;
    try {
      await this.sweepRinging(false);
      const em = this.uow.manager;
      const active = await em.find(CallEntity, { where: { state: "active" } });
      const now = Date.now();
      for (const call of active) {
        if (call.answeredAt && now - call.answeredAt < GRACE_MS) continue;
        const present = await this.rooms.userIds(call.id);
        if (!present) continue;
        const accepted = await em.find(CallParticipantEntity, { where: { callId: call.id, state: "accepted" } });
        // a group call: whoever was taken out of the group (or left it) is out of its call too
        const members = call.kind === "group" ? await this.memberSet(em, call.groupId!, accepted.map((p) => p.userId)) : null;
        const gone: string[] = [];
        const removed: string[] = [];
        for (const p of accepted) {
          const key = `${call.id}:${p.userId}`;
          if (members && !members.has(p.userId)) { removed.push(p.userId); continue; }
          // grace from the last accept / rejoin, so a phone that just came back isn't counted out while it connects
          const since = Math.max(p.joinedAt ?? 0, p.enteredAt ?? 0);
          if (present.has(p.userId) || (since && now - since < GRACE_MS)) { this.absent.delete(key); continue; }
          const n = (this.absent.get(key) ?? 0) + 1;
          this.absent.set(key, n);
          if (n >= ABSENT_CHECKS) gone.push(p.userId);
        }
        if (gone.length || removed.length || !accepted.length) await this.uow.write(SYSTEM_USER, (tx) => this.dropAbsent(tx, call.id, gone, removed));
      }
    } catch (e) {
      this.log.warn(`reconcile: ${(e as Error).message}`);
    } finally {
      this.reconciling = false;
    }
  }

  /**
   * `gone` was worked out before this write took the lock, so each row is checked again here: someone who rejoined in
   * the meantime (fresh enteredAt, or their miss count was reset) stays in.
   */
  private async dropAbsent(tx: Tx, callId: string, gone: string[], removed: string[]) {
    const call = await tx.em.findOne(CallEntity, { where: { id: callId } });
    if (!call || call.state === "ended") return;
    const parts = await this.parts(tx.em, call.id);
    const now = Date.now();
    const dropped: string[] = [];
    for (const p of parts) {
      if (p.state !== "accepted") continue;
      const key = `${call.id}:${p.userId}`;
      const out = removed.includes(p.userId) && !(await this.isMember(tx.em, call.groupId!, p.userId));
      const lost = gone.includes(p.userId) && (this.absent.get(key) ?? 0) >= ABSENT_CHECKS && !(p.enteredAt && now - p.enteredAt < GRACE_MS);
      if (!out && !lost) continue;
      p.state = "left"; p.leftAt = now;
      await tx.em.save(p);
      this.absent.delete(key);
      dropped.push(p.userId);
    }
    const kick = dropped.filter((id) => removed.includes(id));
    if (kick.length) tx.afterCommit(async () => this.rooms.kick(call.id, kick));
    if (!parts.some((p) => p.state === "accepted")) return this.finish(tx, call, "completed");
    if (!dropped.length) return;
    // a personal call is over once either side is gone
    if (call.kind === "personal" && !expanded(call)) return this.finish(tx, call, "completed");
    await this.changed(tx, call, "call:update");
  }

  // ------------------------------------------------------------------ helpers

  /**
   * A call you may see: personal — you were rung for it / are in it; group — you are a member of its group now (a row
   * from before you were taken out of the group gives no way back in). Else 404.
   */
  // Read a consistent snapshot in one trip, including only the device fields
  // needed for key delivery when requested. Never cache session eligibility.
  private async visibleWithParts(em: EntityManager, user: User, id: string, devices = false) {
    const query = em.createQueryBuilder(CallEntity, "c")
      .leftJoinAndMapMany("c.parts", CallParticipantEntity, "p", "p.callId = c.id")
      .where("c.id = :id", { id: str(id, "id", 40) })
      .orderBy("p.joinedAt", "ASC");
    if (devices) {
      query.leftJoinAndMapOne("p.device", SessionEntity, "d", "d.id = p.sessionId AND d.userId = p.userId")
        .select(["c", "p", "d.id", "d.userId", "d.e2eKey", "d.revokedAt", "d.expiresAt"]);
    }
    const snapshot = await query.getOne() as (CallEntity & { parts: (Part & { device?: SessionEntity })[] }) | null;
    if (!snapshot) throw notFound("Call");
    const { parts, ...call } = snapshot;
    await this.checkVisibility(em, user, call, parts);
    return { call, parts };
  }

  private async visible(em: EntityManager, user: User, id: string) {
    const call = await em.findOne(CallEntity, { where: { id: str(id, "id", 40) } });
    if (!call) throw notFound("Call");
    await this.checkVisibility(em, user, call);
    return call;
  }

  private async checkVisibility(em: EntityManager, user: User, call: CallEntity, parts?: Part[]) {
    if (!(call.kind !== "group" ? canUsePersonalChats(user) : canChat(user))) throw notFound("Call");
    const ok = call.kind !== "group"
      ? parts ? parts.some(p => p.userId === user.id && p.rung)
        : !!(await em.findOne(CallParticipantEntity, { where: { callId: call.id, userId: user.id } }))?.rung
      : await this.isMember(em, call.groupId!, user.id);
    if (!ok) throw notFound("Call");
  }

  private isMember = async (em: EntityManager, groupId: string, userId: string) =>
    (await em.count(GroupMemberEntity, { where: { groupId, userId } })) > 0;

  private async memberSet(em: EntityManager, groupId: string, userIds: string[]) {
    if (!userIds.length) return new Set<string>();
    const rows = await em.find(GroupMemberEntity, { where: { groupId, userId: In(userIds) }, select: { userId: true } });
    return new Set(rows.map((m) => m.userId));
  }

  private parts = (em: EntityManager, callId: string) => em.find(CallParticipantEntity, { where: { callId }, order: { joinedAt: "ASC" } });

  /** Already in a call (accepted, and that call isn't over). */
  private async inCall(em: EntityManager, userId: string) {
    return (await this.busySet(em, [userId])).has(userId);
  }

  private async busySet(em: EntityManager, userIds: string[]) {
    if (!userIds.length) return new Set<string>();
    const rows: { user_id: string }[] = await em.query(
      `SELECT DISTINCT p.user_id FROM chat_call_participants p JOIN chat_calls c ON c.id = p.call_id
        WHERE p.user_id = ANY($1::text[]) AND p.state = 'accepted' AND c.state <> 'ended'`, [userIds]);
    return new Set(rows.map((r) => r.user_id));
  }

  private async joinFor(user: User, sid: string, room: string, host: string): Promise<CallJoin> {
    try {
      return { url: livekitClientUrl(host), room, ...(await roomToken(user, sid, room)) };
    } catch (e) {
      this.log.warn(`room token: ${(e as Error).message}`);
      throw callsUnavailable();
    }
  }

  /** Everyone who knows about the call hears about the change (live "changed" goes only to them / the group). */
  private async changed(tx: Tx, call: CallEntity, event: string) {
    const ids = (await this.parts(tx.em, call.id)).filter((p) => p.rung).map((p) => p.userId);
    if (call.kind === "group") tx.onlyGroup(call.groupId!);
    tx.onlyUsers(...ids);
    this.tell(tx, call.id, event, ids);
  }

  /** After the commit: the call as each of these people sees it, to their open apps. */
  private tell(tx: Tx, callId: string, event: string, userIds: string[]) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return;
    tx.afterCommit(async () => {
      const em = this.uow.manager;
      const call = await em.findOne(CallEntity, { where: { id: callId } });
      if (!call) return;
      const view = await this.views(em, call);
      for (const id of ids) this.alerts.emit(id, event, { call: view(id) });
    });
  }

  private ringPush(tx: Tx, userIds: string[], call: CallEntity, body: string) {
    this.push.notify(tx, userIds, {
      title: call.media === "video" ? "Incoming video call" : "Incoming voice call", body,
      // calls_v2 (long ringtone) exists only in app builds from 2026-11-29 on: switch with CALLS_PUSH_CHANNEL=calls_v2 once every phone has one
      // from / ring: newer apps show the call like a phone call (caller's name, rings for this long); older ones ignore them
      data: { type: "call", callId: call.id, media: call.media, from: body.replace(/ is calling$/, ""), ring: String(env.callRingSeconds) }, channelId: process.env.CALLS_PUSH_CHANNEL || "calls_v1", ttl: env.callRingSeconds,
    });
  }

  /** Silent: the phone-style call notification on these people's phones stops ringing (newer apps; nothing is shown). */
  private stopPush(tx: Tx, call: CallEntity, userIds: string[]) {
    if (!userIds.length) return;
    tx.afterCommit(async () => {
      void this.push.send(userIds, { title: "", body: "", silent: true, data: { type: "call_stop", callId: call.id }, ttl: env.callRingSeconds })
        .catch((e) => this.log.warn(`call-stop push: ${e?.message ?? e}`));
    });
  }

  private missedPush(tx: Tx, call: CallEntity, userIds: string[]) {
    if (!userIds.length) return;
    tx.afterCommit(async () => {
      const from = await this.uow.manager.findOne(UserEntity, { where: { id: call.createdBy }, select: { id: true, name: true } });
      void this.push.send(userIds, {
        title: call.media === "video" ? "Missed video call" : "Missed voice call", body: `from ${from?.name ?? "someone"}`,
        data: { type: "call_missed", callId: call.id },
      }).catch((e) => this.log.warn(`missed-call push: ${e?.message ?? e}`));
    });
  }

  private async viewFor(em: EntityManager, call: CallEntity, viewerId: string) {
    return (await this.views(em, call))(viewerId);
  }

  /** CallView builder: names are read once, `peer` depends on who is looking. */
  private async views(em: EntityManager, call: CallEntity, loadedParts?: Part[]) {
    const parts = loadedParts ?? await this.parts(em, call.id);
    const ids = [...new Set([call.createdBy, ...parts.map((p) => p.userId)])];
    const users = await em.find(UserEntity, { where: { id: In(ids) }, select: { id: true, name: true } });
    const name = (id: string) => users.find((u) => u.id === id)?.name ?? "Deleted account";
    const group = call.groupId ? await em.findOne(GroupChatEntity, { where: { id: call.groupId }, select: { id: true, name: true } }) : null;
    // whoever started the call first, then in the order people joined
    const ordered = [...parts].sort((a, b) => Number(b.userId === call.createdBy) - Number(a.userId === call.createdBy));
    return (viewerId: string): CallView => {
      const conference = expanded(call);
      // A declined invite must not become a window into subsequent participants.
      const viewer = parts.find(p => p.userId === viewerId);
      const visibleParts = !conference ? ordered : ordered.filter(p =>
        p.userId === viewerId || (viewer?.state === "accepted" && (p.state === "accepted" || p.state === "ringing")));
      const peerId = !conference && call.kind === "personal" ? parts.find((p) => p.userId !== viewerId)?.userId : undefined;
      return {
        id: call.id, kind: conference ? "group" : call.kind as CallView["kind"], media: call.media as CallMedia, state: call.state as CallView["state"],
        endReason: shown(call.endReason),
        createdBy: { id: call.createdBy, name: name(call.createdBy) },
        personalChatId: conference ? undefined : call.personalChatId ?? undefined,
        ringSeconds: env.callRingSeconds,
        ringStartedAt: viewer?.state === "ringing" ? viewer.enteredAt ?? undefined : undefined,
        peer: peerId ? { id: peerId, name: name(peerId) } : undefined,
        groupId: call.groupId ?? undefined, groupName: conference ? "Group call" : group?.name,
        participants: visibleParts.map((p) => ({ userId: p.userId, name: name(p.userId), state: (p.state === "removed" ? "left" : p.state) as CallView["participants"][number]["state"] })),
        createdAt: call.createdAt, answeredAt: call.answeredAt ?? undefined, endedAt: call.endedAt ?? undefined,
        durationMs: call.answeredAt && call.endedAt ? call.endedAt - call.answeredAt : undefined,
      };
    };
  }
}
