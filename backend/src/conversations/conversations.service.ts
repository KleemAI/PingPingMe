import { Injectable } from "@nestjs/common";
import { PushService, preview } from "../push/push.service";
import type { Attachment } from "../common/contract";
import { badRequest, conflict, forbidden, notFound, AppError } from "../common/errors";
import { MAX_PINS, windowOver } from "../people/people.service";
import { PRIORITIES, Payload, need, newId, oneOf, optStr, str, MAX_MESSAGE } from "../common/util";
import { AuditService } from "../audit/audit.service";
import { FilesService } from "../files/files.service";
import { InboundService } from "../channel/inbound.service";
import { OutboxService } from "../channel/outbox.service";
import { ContactEntity, ConversationEntity, MessageEntity, SettingsEntity, UserEntity } from "../database/entities";
import { ensureConversation } from "../customer/customer-link";
import { expiryFor, setDisappearing, viewOnceFlag } from "./disappearing";
import type { Tx } from "../database/unit-of-work.service";

const STATUSES = ["open", "waiting_customer", "waiting_reseller", "resolved"] as const;

/** The team can't send to a contact it blocked (replies, quotes, order updates alike). */
export function refuseIfBlocked(contact: Pick<ContactEntity, "name" | "blockedAt"> | null | undefined, what = "send a message") {
  if (contact?.blockedAt) throw badRequest(`Unblock ${contact.name} to ${what}`);
}

@Injectable()
export class ConversationsService {
  constructor(
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly inbound: InboundService,
    private readonly outbox: OutboxService,
    private readonly push: PushService,
  ) {}

  /**
   * Queue an outgoing customer-facing message. It is handed to the channel after the transaction commits.
   * Used by replies, quotes and order updates — the only path for anything that reaches a customer.
   */
  async postToCustomer(tx: Tx, conversationId: string, text: string, attachments: Attachment[] = [], chat?: { viewOnce?: boolean; replyTo?: string | null }) {
    const conv = need(await tx.em.findOne(ConversationEntity, { where: { id: conversationId } }), "Conversation");
    refuseIfBlocked(await tx.em.findOne(ContactEntity, { where: { id: conv.contactId } }));
    const now = Date.now();
    const id = newId("m");
    await tx.em.insert(MessageEntity, {
      id, audience: "customer", conversationId, direction: "out", authorId: tx.user.id, authorName: tx.user.name,
      text, attachments, status: "queued", retries: 0, createdAt: now,
      // only real chat messages follow the disappearing timer — quotes and order updates are records and stay
      expiresAt: chat ? expiryFor(conv, now) : null, viewOnce: !!chat?.viewOnce, replyTo: chat?.replyTo ?? null, fromChat: !!chat,
    });
    conv.lastMessageAt = now;
    conv.firstResponseAt ??= now;
    conv.unread = 0;
    await tx.em.save(conv);
    tx.afterCommit(() => this.outbox.dispatch([id]));
    // the customer's phone, if they have the app (their account is linked to this contact)
    const app = await tx.em.findOne(UserEntity, { where: { contactId: conv.contactId, role: "customer", active: true } });
    if (app) this.push.notify(tx, [app.id], { title: await this.push.businessName(tx), body: preview(text, attachments, !!chat?.viewOnce), data: { type: "support" } });
    return id;
  }

  /** conv.send — customer reply or internal note (internal notes are never sent to anyone outside the team). */
  async send(tx: Tx, p: Payload) {
    const audience = oneOf(p.audience, ["customer", "internal"] as const, "audience");
    const attachments = await this.files.attachments(tx, p.attachments);
    // a picture, document or voice note may go without text
    const text = attachments.length ? optStr(p.text, MAX_MESSAGE) ?? "" : str(p.text, "Message", MAX_MESSAGE);
    const conversationId = str(p.conversationId, "conversationId", 40);
    const replyTo = await this.replyTarget(tx, conversationId, p.replyTo, audience);
    if (audience === "internal") {
      need(await tx.em.findOne(ConversationEntity, { where: { id: conversationId } }), "Conversation");
      await tx.em.insert(MessageEntity, {
        id: newId("m"), audience: "internal", conversationId, direction: "out", authorId: tx.user.id, authorName: tx.user.name,
        text, attachments, createdAt: Date.now(), replyTo,
      });
      return null;
    }
    return this.postToCustomer(tx, conversationId, text, attachments, { viewOnce: viewOnceFlag(p.viewOnce, attachments), replyTo });
  }

  /**
   * The message a reply answers: same conversation, one the team can see. A reply to the customer may only quote what
   * the customer can see too (never an internal note).
   */
  private async replyTarget(tx: Tx, conversationId: string, id: unknown, audience: "customer" | "internal") {
    if (id === undefined || id === null || id === "") return null;
    const m = await tx.em.findOne(MessageEntity, { where: { id: str(id, "replyTo", 40), conversationId } });
    const gone = !m || m.hiddenFromTeam || m.audience === "reseller" || (m.expiresAt && m.expiresAt <= Date.now());
    if (gone || (audience === "customer" && m.audience !== "customer")) throw notFound("The message you're replying to");
    return m.id;
  }

  /** msg.edit for the inbox: your own internal note, within 50 minutes. (Customer messages already went out on their channel.) */
  async editNote(tx: Tx, p: Payload) {
    const m = await this.ownNote(tx, p.messageId);
    const what = m.audience === "internal" ? "note" : "message";
    if (m.deletedAt) throw badRequest(`This ${what} was deleted`);
    if (windowOver(m.createdAt)) throw badRequest(`A ${what} can be edited only within 50 minutes of sending`);
    if (!m.text.trim() || m.viewOnce || m.forwarded) throw badRequest(`This ${what} can't be edited`);
    m.text = str(p.text, "Message", MAX_MESSAGE);
    m.editedAt = Date.now();
    await tx.em.save(m);
    await this.audit.log(tx, "conversation", m.conversationId!, m.audience === "internal" ? "Edited an internal note" : "Edited a message to the customer");
    return true;
  }

  /**
   * msg.delete for the inbox: "for me" on any message, or "for everyone" on your own internal note or chat reply to an
   * app customer (any time).
   */
  async deleteNote(tx: Tx, p: Payload) {
    if (p.forEveryone !== true) {
      // "Delete for me": any message the team sees, any time — it leaves only your view of the inbox
      const m = await tx.em.findOne(MessageEntity, { where: { id: str(p.messageId, "messageId", 40) } });
      if (!m || !m.conversationId || m.hiddenFromTeam || m.audience === "reseller") throw notFound("Message");
      await tx.em.query(`INSERT INTO message_hides (user_id, message_id, hidden_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [tx.user.id, m.id, new Date()]);
      await tx.em.query(`DELETE FROM starred_messages WHERE user_id = $1 AND message_id = $2`, [tx.user.id, m.id]);
      tx.onlyUsers(tx.user.id);
      return true;
    }
    const m = await this.ownNote(tx, p.messageId);
    if (m.deletedAt) return true;
    // a business record: the text and files stay on the server for admins (audit), like disappeared messages —
    // everyone else (the team, the customer's app) gets "This message was deleted" (messagesFor, FilesService.canSee)
    m.deletedAt = Date.now();
    await tx.em.save(m);
    await tx.em.query(`UPDATE conversations SET pinned = array_remove(pinned, $2::varchar) WHERE id = $1 AND $2 = ANY(pinned)`, [m.conversationId, m.id]);
    await tx.em.query(`DELETE FROM starred_messages WHERE message_id = $1`, [m.id]);
    await this.audit.log(tx, "conversation", m.conversationId!, m.audience === "internal" ? "Deleted an internal note" : "Deleted a message to the customer");
    return true;
  }

  /**
   * A message of yours in the inbox that may change: an internal note, or a chat reply to an app / web-chat customer
   * (their app shows the change). On WhatsApp or email it already sits on the customer's phone, so it can't.
   */
  private async ownNote(tx: Tx, id: unknown) {
    const m = await tx.em.findOne(MessageEntity, { where: { id: str(id, "messageId", 40) } });
    if (!m || !m.conversationId || m.hiddenFromTeam || m.audience === "reseller") throw notFound("Message");
    if (m.audience === "customer") {
      if (m.direction !== "out") throw badRequest("The customer's messages can't be edited or deleted");
      const conv = need(await tx.em.findOne(ConversationEntity, { where: { id: m.conversationId } }), "Conversation");
      if (conv.channel !== "web") throw badRequest("This message already went to the customer's WhatsApp — it can't be edited or deleted");
      if (!m.fromChat) throw badRequest("Quotes, order updates and notices can't be edited or deleted");
    }
    if (m.authorId !== tx.user.id) throw forbidden("You can only change your own messages");
    return m;
  }

  /** conv.pin { conversationId, messageId, on } — pin / unpin a message for the team (at most 50; the oldest pin drops off). */
  async pin(tx: Tx, p: Payload) {
    const conv = need(await tx.em.findOne(ConversationEntity, { where: { id: str(p.conversationId, "conversationId", 40) } }), "Conversation");
    const m = await tx.em.findOne(MessageEntity, { where: { id: str(p.messageId, "messageId", 40), conversationId: conv.id } });
    if (!m || m.hiddenFromTeam || m.audience === "reseller") throw notFound("Message");
    if (p.on !== false && m.expiresAt && m.expiresAt <= Date.now()) throw notFound("Message");
    const rest = (conv.pinned ?? []).filter((x) => x !== m.id);
    conv.pinned = p.on === false ? rest : [m.id, ...rest].slice(0, MAX_PINS);
    await tx.em.save(conv);
    return conv.pinned;
  }

  /**
   * conv.start { contactId } — open a chat with someone found in the inbox search who has no chat yet.
   * App customers get their app chat (so the message reaches the app); others their WhatsApp chat.
   * Returns the conversation id.
   */
  async start(tx: Tx, p: Payload) {
    const ct = need(await tx.em.findOne(ContactEntity, { where: { id: str(p.contactId, "contactId", 40) } }), "Contact");
    const appUser = await tx.em.findOne(UserEntity, { where: { contactId: ct.id, role: "customer" } });
    if (appUser) return (await ensureConversation(tx.em, ct.id)).id;
    const existing = await tx.em.findOne(ConversationEntity, { where: { contactId: ct.id }, order: { lastMessageAt: "DESC" } });
    if (existing) return existing.id;
    if (!ct.phone) throw badRequest("This contact has no phone number");
    const now = Date.now();
    const conv = tx.em.create(ConversationEntity, {
      id: newId("cv"), contactId: ct.id, channel: "whatsapp", status: "open", priority: "normal", labels: [], unread: 0, lastMessageAt: now, createdAt: now,
    });
    await tx.em.save(conv);
    return conv.id;
  }

  /** conv.disappearing { conversationId, seconds: 0 | 86400 | 604800 | 7776000 } — disappearing messages for this chat. */
  async disappearing(tx: Tx, p: Payload) {
    const conv = need(await tx.em.findOne(ConversationEntity, { where: { id: str(p.conversationId, "conversationId", 40) } }), "Conversation");
    refuseIfBlocked(await tx.em.findOne(ContactEntity, { where: { id: conv.contactId } }), "change disappearing messages");
    return setDisappearing(tx, conv, p.seconds);
  }

  /** conv.retry — re-send a failed message (optionally with corrected text). */
  async retry(tx: Tx, p: Payload) {
    const m = need(await tx.em.findOne(MessageEntity, { where: { id: String(p.messageId ?? ""), audience: "customer" } }), "Message");
    if (m.deletedAt) throw conflict("This message was deleted");
    if (m.status !== "failed") throw conflict("Only failed messages can be retried");
    if ((m.retries ?? 0) >= 5) throw new AppError(429, "Retry limit reached");
    const conv = m.conversationId ? await tx.em.findOne(ConversationEntity, { where: { id: m.conversationId } }) : null;
    if (conv) refuseIfBlocked(await tx.em.findOne(ContactEntity, { where: { id: conv.contactId } }));
    if (p.text) m.text = str(p.text, "Message", MAX_MESSAGE);
    m.status = "queued";
    m.retries = (m.retries ?? 0) + 1;
    m.error = null;
    await tx.em.save(m);
    await this.audit.log(tx, "conversation", m.conversationId!, `Retried failed message (attempt ${m.retries})`);
    tx.afterCommit(() => this.outbox.dispatch([m.id]));
    return m.id;
  }

  /** conv.update — status, priority, assignee, labels. */
  async update(tx: Tx, p: Payload) {
    const c = need(await tx.em.findOne(ConversationEntity, { where: { id: String(p.id ?? "") } }), "Conversation");
    if (p.status) {
      c.status = oneOf(p.status, STATUSES, "status");
      c.resolvedAt = c.status === "resolved" ? Date.now() : null;
      await this.audit.log(tx, "conversation", c.id, `Status → ${c.status.replace("_", " ")}`);
    }
    if (p.priority) c.priority = oneOf(p.priority, PRIORITIES, "priority");
    if ("assigneeId" in p) {
      let name = "nobody";
      if (p.assigneeId) {
        const agent = await tx.em.findOne(UserEntity, { where: { id: String(p.assigneeId) } });
        if (!agent || agent.role === "reseller") throw badRequest("Invalid agent");
        name = agent.name;
      }
      c.assigneeId = p.assigneeId || null;
      await this.audit.log(tx, "conversation", c.id, `Assigned to ${name}`);
    }
    if (Array.isArray(p.labels)) {
      const settings = need(await tx.em.findOne(SettingsEntity, { where: { id: 1 } }), "Settings");
      c.labels = p.labels.map(String).filter((l: string) => settings.labels.some((x) => x.id === l));
    }
    await tx.em.save(c);
  }

  /** conv.read — clear the unread badge. */
  async markRead(tx: Tx, p: Payload) {
    const c = need(await tx.em.findOne(ConversationEntity, { where: { id: String(p.id ?? "") } }), "Conversation");
    c.unread = 0;
    await tx.em.save(c);
  }

  /** inbound.simulate — inbox "simulate incoming message" button (same intake as the real webhook). */
  async simulateInbound(tx: Tx, p: Payload) {
    const r = await this.inbound.ingest(tx.em, {
      eventId: p.eventId || newId("ev"), type: "message", channel: p.channel ?? "whatsapp",
      from: str(p.from, "Phone", 30), name: p.name, text: str(p.text, "Message", MAX_MESSAGE), externalId: p.externalId,
    });
    // from a blocked contact: nobody else on the team gets a live update
    if (r.hidden) tx.onlyUsers(tx.user.id);
    return r;
  }

  /**
   * contact.block { contactId } — block a customer / contact from the team's Customer inbox, team-wide.
   * Their new messages (every channel) are stored hidden from the team for good, nobody is notified, and the team
   * can't send to them. They are never told.
   */
  async block(tx: Tx, p: Payload) {
    const ct = need(await tx.em.findOne(ContactEntity, { where: { id: str(p.contactId, "contactId", 40) } }), "Contact");
    if (ct.blockedAt) return null;
    ct.blockedAt = Date.now();
    ct.blockedBy = tx.user.id;
    await tx.em.save(ct);
    await this.audit.log(tx, "contact", ct.id, `Blocked by ${tx.user.name}`);
    return null;
  }

  /** contact.unblock { contactId } — messages that came in while they were blocked stay hidden (like WhatsApp). */
  async unblock(tx: Tx, p: Payload) {
    const ct = need(await tx.em.findOne(ContactEntity, { where: { id: str(p.contactId, "contactId", 40) } }), "Contact");
    if (!ct.blockedAt) return null;
    ct.blockedAt = null;
    ct.blockedBy = null;
    await tx.em.save(ct);
    await this.audit.log(tx, "contact", ct.id, `Unblocked by ${tx.user.name}`);
    return null;
  }
}
