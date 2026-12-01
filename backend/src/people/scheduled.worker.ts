import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { LessThanOrEqual, type EntityManager } from "typeorm";
import type { Attachment } from "../common/contract";
import { AppError, forbidden } from "../common/errors";
import type { Payload } from "../common/util";
import { toUser } from "../database/mappers";
import { PersonalChatEntity, ScheduledMessageEntity, UserEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { FilesService } from "../files/files.service";
import { PushService } from "../push/push.service";
import { ActionsService } from "../state/actions.service";
import { DEFAULT_TZ, nextOccurrence } from "./repeat";
import { ScheduledService } from "./scheduled.service";

/** Look again at least this often (another API instance may have added one; a clock may have jumped). */
const RECHECK_MS = 60_000;
const BATCH = 25;

/** The chat's normal send action and what it gets, for a scheduled message. */
function sendCommand(r: ScheduledMessageEntity, files: Attachment[] = r.attachments): { type: string; payload: Payload } {
  const attachments = files.map((a) => a.id);
  const content = r.e2e ? { e2e: r.e2e } : { text: r.text };
  const viewOnce = r.viewOnce || undefined;
  switch (r.kind) {
    case "pm": return { type: "pm.send", payload: { userId: r.targetId, ...content, attachments, viewOnce } };
    // plain: this message was written knowing it isn't encrypted (the server refuses plain text from old apps in bigger groups)
    case "group": return { type: "group.send", payload: { groupId: r.targetId, ...content, plain: r.e2e ? undefined : true, attachments, viewOnce } };
    case "conv": return { type: "conv.send", payload: { conversationId: r.targetId, audience: r.audience ?? "customer", text: r.text, attachments, viewOnce } };
    default: return { type: "chat.send", payload: { text: r.text, attachments, viewOnce } };
  }
}

/**
 * Sends scheduled messages when they are due. A timer is set for the next one (re-armed on every create / edit / cancel,
 * and at least once a minute); at start-up everything that came due while the server was down goes out at once.
 *
 * Each message is sent in ONE transaction with marking it "sent" (a repeating one: moving it to its next day), using the chat's own send action as its author —
 * so it goes out exactly once (even with two API instances), and blocking, membership, pushes and live updates apply
 * as for any message. If the send is refused (left the group, blocked them, account closed…) it becomes "failed"
 * with the reason, and the author gets a push.
 */
@Injectable()
export class ScheduledWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("ScheduledMessages");
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private again = false;
  private stopped = false;

  constructor(private readonly uow: UnitOfWork, private readonly actions: ActionsService, private readonly scheduled: ScheduledService, private readonly push: PushService, private readonly files: FilesService) {}

  /**
   * The send action's payload. Each send of a repeating message gets its own copy of the files: with one shared file,
   * the first copy's disappearing timer (or view-once) would decide whether the later ones can be opened.
   */
  private async command(tx: Tx, r: ScheduledMessageEntity) {
    const files = r.repeat?.length && r.attachments.length ? await this.files.ownCopies(tx, r.attachments) : r.attachments;
    return sendCommand(r, files);
  }

  onApplicationBootstrap() {
    this.scheduled.onChange(() => this.kick());
    // "Send now": sent inside the user's own action, through the same send action as at its time
    this.scheduled.setSender(async (tx, r) => {
      const { type, payload } = await this.command(tx, r);
      const handler = this.actions.handlerFor(tx.user, type);
      if (!handler) throw forbidden("Not allowed for your role");
      await handler(tx, payload);
    });
    this.kick(); // anything missed while the server was down
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** send what is due now, then wait for the next one */
  kick() {
    if (this.stopped) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    void this.run().finally(() => {
      this.running = false;
      if (this.again) { this.again = false; this.kick(); }
    });
  }

  private async run() {
    try {
      for (;;) {
        const due = await this.uow.manager.find(ScheduledMessageEntity, {
          where: { state: "scheduled", sendAt: LessThanOrEqual(Date.now()) as never }, order: { sendAt: "ASC" }, take: BATCH,
        });
        for (const r of due) await this.deliver(r);
        if (due.length < BATCH || this.stopped) break;
      }
      this.arm(await this.nextAt());
    } catch (e) {
      this.log.warn(`couldn't check scheduled messages: ${(e as Error)?.message ?? e}`);
      this.arm(Date.now() + 15_000); // the database may be waking up — try again soon
    }
  }

  private async nextAt(): Promise<number | null> {
    const next = await this.uow.manager.findOne(ScheduledMessageEntity, { where: { state: "scheduled" }, order: { sendAt: "ASC" }, select: { id: true, sendAt: true } });
    return next?.sendAt ?? null;
  }

  private arm(at: number | null) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const wait = at === null ? RECHECK_MS : Math.max(0, Math.min(at - Date.now(), RECHECK_MS));
    this.timer = setTimeout(() => this.kick(), wait);
    this.timer.unref?.();
  }

  private async deliver(r: ScheduledMessageEntity) {
    const author = await this.uow.manager.findOne(UserEntity, { where: { id: r.authorId } });
    if (!author?.active) return this.fail(r, "Your account is no longer active", false);
    const user = toUser(author);
    const handler = this.actions.handlerFor(user, sendCommand(r).type);
    if (!handler) return this.fail(r, "Not allowed for your role", false);
    try {
      await this.uow.write(user, async (tx) => {
        // read it again inside the transaction (under the write lock): an edit that landed after the due list was read
        // may have moved it later or changed its words — then send those words, or nothing yet
        const now = await tx.em.findOne(ScheduledMessageEntity, { where: { id: r.id, state: "scheduled", sendAt: LessThanOrEqual(Date.now()) as never } });
        if (!now) return; // cancelled, moved later, or another instance sent it
        // claim it in this transaction: if the send is refused, nothing is written and it stays "scheduled" until fail().
        // A repeating one stays "scheduled" with its next time instead — the claim still matches this sendAt only, so
        // each day goes out once; days missed while the server was down are skipped (one send, then the next future day)
        const sentAt = Date.now();
        const after = now.repeat?.length
          ? { state: "scheduled", sendAt: nextOccurrence(now.sendAt, now.repeat, now.tz ?? DEFAULT_TZ, sentAt, now.repeatTime), sentAt }
          : { state: "sent", sentAt };
        const claimed = await tx.em.update(ScheduledMessageEntity, { id: now.id, state: "scheduled", sendAt: now.sendAt }, after);
        if (!claimed.affected) return;
        const { payload } = await this.command(tx, now);
        // no extra scope here: the send action already says who gets the live update (an inbox reply goes to the whole
        // team and the customer; narrowing it to the author would leave them waiting for their next poll)
        await handler(tx, payload);
      });
    } catch (e) {
      const known = e instanceof AppError;
      if (!known) this.log.error(`scheduled message ${r.id} failed: ${(e as Error)?.message ?? e}`);
      const reason = known ? (e.getResponse() as { error?: string }).error : undefined;
      await this.fail(r, reason || "Couldn't send — try again", true);
    }
  }

  /** what a tap on the "not sent" push opens: the chat it was for (the phone app knows pm / group / conv / support) */
  private async openData(em: EntityManager, r: ScheduledMessageEntity): Promise<Record<string, string>> {
    if (r.kind === "group" || r.kind === "conv") return { type: r.kind, id: r.targetId, scheduledId: r.id };
    if (r.kind === "chat") return { type: "support", scheduledId: r.id };
    const [userA, userB] = [r.authorId, r.targetId].sort();
    const chat = await em.findOne(PersonalChatEntity, { where: { userA, userB } });
    return chat ? { type: "pm", id: chat.id, scheduledId: r.id } : { type: "scheduled", id: r.id };
  }

  private async fail(r: ScheduledMessageEntity, error: string, notify: boolean) {
    const author = await this.uow.manager.findOne(UserEntity, { where: { id: r.authorId } });
    if (!author) {
      await this.uow.manager.update(ScheduledMessageEntity, { id: r.id, state: "scheduled" }, { state: "failed", error });
      return;
    }
    await this.uow.write(toUser(author), async (tx) => {
      const res = await tx.em.update(ScheduledMessageEntity, { id: r.id, state: "scheduled", sendAt: r.sendAt }, { state: "failed", error: error.slice(0, 300) });
      tx.onlyUsers(author.id);
      if (res.affected && notify && author.active) {
        this.push.notify(tx, [author.id], { title: "Scheduled message not sent", body: error.slice(0, 120), data: await this.openData(tx.em, r) });
      }
    }).catch((e) => this.log.warn(`couldn't mark ${r.id} failed: ${(e as Error)?.message ?? e}`));
  }
}
