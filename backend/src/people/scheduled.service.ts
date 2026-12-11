import { Injectable } from "@nestjs/common";
import { In } from "typeorm";
import type { ScheduledKind, ScheduledMessage, User } from "../common/contract";
import { readEnvelope } from "../common/e2e";
import { badRequest, forbidden, notFound } from "../common/errors";
import { DAY, MAX_MESSAGE, newId, oneOf, optStr, str, type Payload } from "../common/util";
import { isTeam } from "../auth/decorators";
import { ConversationEntity, GroupMemberEntity, ScheduledMessageEntity, UserEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { FilesService } from "../files/files.service";
import { LIMITS } from "../security/limits";
import { RateLimiter } from "../security/rate-limiter.service";
import { noPreview } from "../conversations/disappearing";
import { blockedBy, canChat, canContact, isActiveContact } from "./people.service";
import { DEFAULT_TZ, nextOccurrence, timeOfDayIn, validTz } from "./repeat";

export const SCHEDULED_KINDS = ["pm", "group", "conv", "chat"] as const;
/** a scheduled time must be at least this far ahead (anything sooner: just send it) */
export const MIN_AHEAD_MS = 10_000;
/** up to 14 days ahead (the apps offer today + the next 13 days; an hour's slack covers a clock change) */
export const MAX_AHEAD_MS = 14 * DAY + 3_600_000;
const OPEN = ["scheduled", "failed"];

const view = (r: ScheduledMessageEntity): ScheduledMessage => ({
  id: r.id, kind: r.kind as ScheduledKind, targetId: r.targetId, text: r.text, e2e: r.e2e ?? undefined, attachments: r.attachments,
  viewOnce: r.viewOnce || undefined, audience: (r.audience as ScheduledMessage["audience"]) ?? undefined, sendAt: r.sendAt,
  state: r.state as ScheduledMessage["state"], error: r.error ?? undefined, createdAt: r.createdAt, editedAt: r.editedAt ?? undefined,
  repeat: r.repeat?.length ? r.repeat : undefined, tz: r.repeat?.length ? (r.tz ?? DEFAULT_TZ) : undefined,
});

/** repeat: weekdays 0 = Sun … 6 = Sat → sorted, without doubles; null / [] = sends once */
function readRepeat(v: unknown): number[] | null {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v) || v.length > 7 || v.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw badRequest("Pick the days it repeats on");
  const days = [...new Set(v as number[])].sort((a, b) => a - b);
  return days.length ? days : null;
}

/** the app sends its own time zone; anything we don't know → India (this app is India-first) */
const readTz = (v: unknown, fallback?: string | null) => (validTz(v) ? v : fallback && validTz(fallback) ? fallback : DEFAULT_TZ);

/**
 * What can't repeat. An encrypted message is sealed once, for the devices the chat had when it was scheduled: replayed
 * every week it would never open on a new phone or for a new group member (and keep naming removed ones). A view-once
 * file would be the same file every time, so the first one opened would close all the later ones.
 */
function checkRepeatable(e2e: unknown, viewOnce: boolean) {
  if (e2e) throw badRequest("Repeating messages aren't end-to-end encrypted — turn off repeat to schedule it");
  if (viewOnce) throw badRequest("View-once photos and videos can't repeat");
}

/**
 * Scheduled messages: create / list / edit / cancel. The sending itself is ScheduledWorker, which runs the chat's normal
 * send action as the author when the time comes (so blocking, membership, pushes and live updates all apply then).
 */
@Injectable()
export class ScheduledService {
  constructor(private readonly uow: UnitOfWork, private readonly files: FilesService, private readonly limiter: RateLimiter) {}

  /** Set by the worker: sends one of these through the chat's own send action, inside the given transaction. */
  private sender: ((tx: Tx, r: ScheduledMessageEntity) => Promise<void>) | null = null;
  setSender(fn: (tx: Tx, r: ScheduledMessageEntity) => Promise<void>) { this.sender = fn; }

  /** The worker listens here to re-arm its timer when something is added, moved or cancelled. */
  private listeners: (() => void)[] = [];
  onChange(fn: () => void) { this.listeners.push(fn); }
  private changed(tx: Tx) {
    tx.onlyUsers(tx.user.id); // only you see your scheduled messages
    this.rearm(tx);
  }
  private rearm(tx: Tx) { tx.afterCommit(async () => { for (const fn of this.listeners) fn(); }); }

  /** GET /scheduled?kind=&target= — your messages waiting to be sent (and the ones that failed), soonest first. */
  async list(user: User, kind?: unknown, target?: unknown): Promise<ScheduledMessage[]> {
    const where: Record<string, unknown> = { authorId: user.id, state: In(OPEN) };
    if (kind !== undefined && kind !== "") where.kind = oneOf(kind, SCHEDULED_KINDS, "kind");
    if (target !== undefined && target !== "") where.targetId = String(target).slice(0, 40);
    const rows = await this.uow.manager.find(ScheduledMessageEntity, { where, order: { sendAt: "ASC" }, take: 200 });
    return rows.map(view);
  }

  /**
   * scheduled.create { kind, targetId, sendAt, text? | e2e?, attachments?: fileId[], viewOnce?, audience? (conv), repeat?: weekday[], tz? }
   * A repeating one first goes out at sendAt, then on its days at the same time (see nextOccurrence).
   */
  async create(tx: Tx, p: Payload) {
    const me = tx.user;
    await this.limiter.take(`schedule:${me.id}`, LIMITS.scheduleWrites, "Too many scheduled messages — try again in a minute");
    const kind = oneOf(p.kind, SCHEDULED_KINDS, "kind");
    const targetId = kind === "chat" ? "" : str(p.targetId, "targetId", 40);
    await this.checkTarget(tx, kind, targetId);
    const sendAt = this.sendAt(p.sendAt);
    const pending = await tx.em.count(ScheduledMessageEntity, { where: { authorId: me.id, state: In(OPEN) } });
    if (pending >= LIMITS.scheduledPending) throw badRequest(`You can have up to ${LIMITS.scheduledPending} scheduled messages — send or cancel some first`);
    const inChat = await tx.em.count(ScheduledMessageEntity, { where: { authorId: me.id, kind, targetId, state: In(OPEN) } });
    if (inChat >= LIMITS.scheduledPerChat) throw badRequest(`You can schedule up to ${LIMITS.scheduledPerChat} messages in one chat`);
    const e2e = readEnvelope(p.e2e);
    if (e2e && (kind === "conv" || kind === "chat")) throw badRequest("This chat isn't end-to-end encrypted — send it normally");
    const attachments = await this.files.attachments(tx, p.attachments);
    const text = e2e ? "" : optStr(p.text, MAX_MESSAGE) ?? "";
    if (!e2e && !text && !attachments.length) throw badRequest("Type a message or attach a file");
    const audience = kind === "conv" ? oneOf(p.audience ?? "customer", ["customer", "internal"] as const, "audience") : null;
    const viewOnce = p.viewOnce === true && attachments.length > 0 && audience !== "internal";
    if (viewOnce) noPreview(attachments);
    const repeat = readRepeat(p.repeat);
    if (repeat) checkRepeatable(e2e, viewOnce);
    const tz = repeat ? readTz(p.tz) : null;
    const id = newId("sm");
    await tx.em.insert(ScheduledMessageEntity, {
      id, authorId: me.id, kind, targetId, text, e2e, attachments, viewOnce,
      audience, sendAt, state: "scheduled", error: null, createdAt: Date.now(), editedAt: null, sentAt: null, repeat, tz,
      repeatTime: repeat && tz ? timeOfDayIn(sendAt, tz) : null,
    });
    this.changed(tx);
    return id;
  }

  /**
   * scheduled.edit { id, text? | e2e?, sendAt?, repeat?: weekday[] | null, tz? } — change the words, the time or the
   * repeat (null or [] = stop repeating; left out = as it was). A failed one is scheduled again.
   */
  async edit(tx: Tx, p: Payload) {
    await this.limiter.take(`schedule:${tx.user.id}`, LIMITS.scheduleWrites, "Too many changes — try again in a minute");
    const r = await this.mine(tx, p.id);
    if (p.sendAt !== undefined) r.sendAt = this.sendAt(p.sendAt);
    else if (r.state === "failed" || r.sendAt < Date.now() + MIN_AHEAD_MS) throw badRequest("Pick a new time");
    if (p.text !== undefined || p.e2e !== undefined) {
      const e2e = readEnvelope(p.e2e);
      // like msg.edit: an encrypted one stays encrypted, a plain one stays plain (its files are of that kind)
      if (r.e2e && !e2e) throw badRequest("Couldn't encrypt this message — try again");
      if (!r.e2e && e2e) throw badRequest("This message wasn't encrypted — update the app and try again");
      const text = e2e ? "" : optStr(p.text, MAX_MESSAGE) ?? "";
      if (!e2e && !text && !r.attachments.length) throw badRequest("Type a message");
      r.text = text; r.e2e = e2e;
    }
    if (p.repeat !== undefined) {
      r.repeat = readRepeat(p.repeat);
      r.tz = r.repeat ? readTz(p.tz, r.tz) : null;
    } else if (r.repeat && p.tz !== undefined) r.tz = readTz(p.tz, r.tz);
    if (r.repeat) checkRepeatable(r.e2e, r.viewOnce);
    // the time of day it repeats at follows the (maybe new) picked time and zone
    r.repeatTime = r.repeat ? timeOfDayIn(r.sendAt, r.tz ?? DEFAULT_TZ) : null;
    // a failed one gets another try: the target is checked again now
    if (r.state === "failed") await this.checkTarget(tx, r.kind as ScheduledKind, r.targetId);
    r.state = "scheduled"; r.error = null; r.editedAt = Date.now();
    await tx.em.save(r);
    this.changed(tx);
    return r.id;
  }

  /**
   * scheduled.sendNow { id } — send it right away instead of waiting. Sent here, in this same transaction (not handed
   * to the worker): one round of database work instead of two, and if the chat refuses it (blocked, left the group…)
   * you get the reason at once and it stays as it was.
   * A repeating one sends a copy now and keeps going: its next time stays as it was if that is still ahead, otherwise it
   * moves to the next of its days.
   */
  async sendNow(tx: Tx, p: Payload) {
    // a repeating one stays open after "Send now", so this is the only thing stopping a loop of copies
    await this.limiter.take(`schedule:${tx.user.id}`, LIMITS.scheduleWrites, "Too many messages — try again in a minute");
    const r = await this.mine(tx, p.id);
    if (this.sender) {
      const now = Date.now();
      if (r.repeat?.length) {
        const sendAt = r.sendAt > now ? r.sendAt : nextOccurrence(r.sendAt, r.repeat, r.tz ?? DEFAULT_TZ, now, r.repeatTime);
        await tx.em.update(ScheduledMessageEntity, { id: r.id }, { state: "scheduled", sendAt, sentAt: now, error: null });
        this.rearm(tx); // its time may have moved
      } else await tx.em.update(ScheduledMessageEntity, { id: r.id }, { state: "sent", sentAt: now, error: null });
      // no onlyUsers here: the send action decides who gets the live update (the chat's people, you included — so your
      // scheduled list refreshes too); narrowing it would hide the message from an inbox's team
      await this.sender(tx, r);
      return r.id;
    }
    if (r.state === "failed") await this.checkTarget(tx, r.kind as ScheduledKind, r.targetId);
    r.sendAt = Date.now(); r.state = "scheduled"; r.error = null;
    await tx.em.save(r);
    this.changed(tx);
    return r.id;
  }

  /** scheduled.cancel { id } — it won't be sent. Its files stay with you (they're deleted with your other unused uploads). */
  async cancel(tx: Tx, p: Payload) {
    const r = await this.mine(tx, p.id);
    r.state = "cancelled";
    await tx.em.save(r);
    this.changed(tx);
    return true;
  }

  /** one of your scheduled messages that hasn't gone out */
  private async mine(tx: Tx, id: unknown) {
    const r = await tx.em.findOne(ScheduledMessageEntity, { where: { id: str(id, "id", 40), authorId: tx.user.id } });
    if (!r || !OPEN.includes(r.state)) throw notFound("Scheduled message");
    return r;
  }

  private sendAt(v: unknown) {
    const t = Number(v);
    const now = Date.now();
    if (!Number.isFinite(t)) throw badRequest("Pick a date and time");
    if (t < now + MIN_AHEAD_MS) throw badRequest("Pick a time in the future");
    if (t > now + MAX_AHEAD_MS) throw badRequest("You can schedule up to 14 days ahead");
    return Math.round(t);
  }

  /**
   * Can you send to this chat right now? The same rules run again at send time (the send action), so this is for a
   * clear answer while scheduling — not a promise.
   */
  private async checkTarget(tx: Tx, kind: ScheduledKind, targetId: string) {
    const me = tx.user;
    if (kind === "pm" || kind === "group") {
      if (kind === "group") {
        if (!canChat(me)) throw forbidden("Group chats are unavailable for your account");
        if (!(await tx.em.count(GroupMemberEntity, { where: { groupId: targetId, userId: me.id } }))) throw notFound("Group");
        return;
      }
      const to = await tx.em.findOne(UserEntity, { where: { id: targetId } });
      if (!to || !canContact(me, to) || !(await isActiveContact(tx.em, to))) throw notFound("Person");
      if (to.id === me.id) throw badRequest("You can't message yourself");
      if (await blockedBy(tx.em, me.id, to.id)) throw badRequest(`Unblock ${to.name} to send a message`);
      return;
    }
    if (kind === "conv") {
      if (!isTeam(me)) throw forbidden("Not allowed for your role");
      if (!(await tx.em.count(ConversationEntity, { where: { id: targetId } }))) throw notFound("Conversation");
      return;
    }
    if (me.role !== "customer") throw forbidden("Not allowed for your role");
  }
}
