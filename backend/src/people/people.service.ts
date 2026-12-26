import { thumbnail } from "./photo";
import { Injectable } from "@nestjs/common";
import { lockedPreview, readEnvelope } from "../common/e2e";
import { chatUsernameQuery } from "../users/username";
import { PushService, preview } from "../push/push.service";
import { In, type EntityManager } from "typeorm";
import type { Person, PersonalChat, ShopCard, StarredMessage, User } from "../common/contract";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { DISAPPEAR_CHOICES } from "../database/mappers";
import { disappearLabel, expiryFor, viewOnceFlag } from "../conversations/disappearing";
import { MAX_MESSAGE, newId, optStr, str, type Payload } from "../common/util";
import { BlockEntity, ChatPrefEntity, GroupMemberEntity, GroupMessageEntity, HiddenMessageEntity, MessageEntity, P2POrderEntity, P2PShopMessageEntity, PersonalChatEntity, PersonalMessageEntity, ResellerEntity, StarredMessageEntity, UserEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { FilesService } from "../files/files.service";
import { RateLimiter } from "../security/rate-limiter.service";
import { publicAd } from "../p2p/visibility";
import { receiptFields, receiptUpdate, type WithPurchase } from "./shop-receipts";

/** Roles with access to group chats and communities. */
const ROLES = ["customer", "admin", "agent"];
/** pinned messages per chat (the oldest pin drops off past this) */
export const MAX_PINS = 50;
/** Edit works for 50 minutes after sending ("Delete for everyone" has no time limit). */
export const EDIT_WINDOW_MS = 50 * 60_000;
export const windowOver = (createdAt: number) => Date.now() - createdAt > EDIT_WINDOW_MS;
const MAX_STARRED = 2000;
export const canChat = (u: { role: string }) => ROLES.includes(u.role);

export const personalPeerRoles = (u: { role: string }): string[] => {
  if (u.role === "customer") return [...ROLES, "reseller"];
  if (u.role === "reseller") return ["customer"];
  return canChat(u) ? ROLES : [];
};
export const canUsePersonalChats = (u: { role: string }) => canChat(u) || u.role === "reseller";
export const canContact = (from: { role: string }, to: { role: string }) => personalPeerRoles(from).includes(to.role);

export const isActiveContact = async (em: EntityManager, user: UserEntity) =>
  user.active && (user.role !== "reseller" || !!(user.resellerId && await em.existsBy(ResellerEntity, { id: user.resellerId, status: "active" })));

// The same visibility check as checkout, without returning any listing or payment data in chat.
const catalogColumn = (viewer: "$1" | "$2") => `(
  NOT EXISTS (SELECT 1 FROM users v WHERE v.id = ${viewer} AND v.p2p_suspended)
  AND NOT EXISTS (SELECT 1 FROM p2p_cancellation_limits lim WHERE lim.user_id = ${viewer} AND lim.blocked_until > now())
  AND EXISTS (SELECT 1 FROM p2p_profiles shop WHERE shop.user_id = u.id AND shop.shop_bot)
  AND EXISTS (
    SELECT 1 FROM p2p_ads ad WHERE ad.merchant_id = u.id AND ad.side = 'sell' AND ${publicAd}
  )
) AS "hasCatalog"`;

const person = (u: { photo?: string | null; id: string; name: string; role: string; username?: string | null; hasCatalog?: boolean; shopOnly?: boolean }): Person => ({
  ...(u.hasCatalog && { hasCatalog: true }),
  ...(u.shopOnly && { shopOnly: true }),
  photo: u.photo ?? undefined, id: u.id, name: u.name, role: u.role === "customer" || u.role === "reseller" ? u.role : "team",
  ...(u.username ? { username: u.username, hint: `@${u.username}` } : {}),
});
export const pair = (a: string, b: string) => (a < b ? { userA: a, userB: b } : { userA: b, userB: a });
/** The disappearing timer `userId` sees: their own pick while the other person has them blocked, else the shared one. */
const timerFor = (chat: PersonalChatEntity, userId: string, blockedByOther: boolean) =>
  blockedByOther && chat.hiddenDisappearBy === userId ? chat.hiddenDisappearSeconds ?? 0 : chat.disappearSeconds;

/** Has `blockerId` blocked `blockedId` in personal chats? */
export const blockedBy = async (em: EntityManager, blockerId: string, blockedId: string) =>
  (await em.count(BlockEntity, { where: { blockerId, blockedId } })) > 0;
/** Which of `ids` have blocked `me` (to refuse adding them to a group / giving them a to-do, neutrally). */
export const whoBlocked = async (em: EntityManager, me: string, ids: string[]): Promise<Set<string>> => {
  if (!ids.length) return new Set();
  const rows: { blocker_id: string }[] = await em.query(`SELECT blocker_id FROM blocks WHERE blocked_id = $1 AND blocker_id = ANY($2::text[])`, [me, ids]);
  return new Set(rows.map((r) => r.blocker_id));
};

/**
 * Personal chats, WhatsApp style: type a username, pick the person, chat one-to-one.
 * Plain server-side messages (no PIN or keys); attachments open only for the two people in the chat.
 */
@Injectable()
export class PeopleService {
  constructor(private readonly uow: UnitOfWork, private readonly files: FilesService, private readonly limiter: RateLimiter, private readonly push: PushService) {}

  async profilePhoto(tx: Tx, p: Payload) {
    await tx.em.update(UserEntity, { id: tx.user.id }, { photo: thumbnail(p.photo) });
  }

  private get em() { return this.uow.manager; }

  /** Customer contact picker. Only expose public chat identities. */
  async directory(user: User, offset = "0") {
    if (user.role !== "customer") throw forbidden("Customer account required");
    if (!/^\d{1,9}$/.test(offset)) throw badRequest("Invalid offset");
    await this.limiter.take(`people-directory:${user.id}`, { limit: 60, windowMs: 60_000 }, "Try again in a minute");
    const size = 200;
    const rows: Parameters<typeof person>[0][] = await this.em.query(
      `SELECT u.id, u.name, u.role, u.username, ${catalogColumn("$1")}
         FROM users u
        WHERE u.active AND u.id <> $1 AND u.role = ANY($2)
          AND (u.role <> 'reseller' OR EXISTS (SELECT 1 FROM resellers r WHERE r.id = u.reseller_id AND r.status = 'active'))
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                                                   OR (b.blocker_id = u.id AND b.blocked_id = $1))
        ORDER BY lower(u.name), u.id LIMIT $3 OFFSET $4`,
      [user.id, personalPeerRoles(user), size + 1, Number(offset)],
    );
    return { people: rows.slice(0, size).map(person), nextOffset: rows.length > size ? Number(offset) + size : null };
  }

  /** Only the two marketplace participants see a shop thread. Keep it out of
   * the personal contacts list, calls, forwarding and group membership. */
  async shopChats(user: User) {
    if (!canUsePersonalChats(user)) return [];
    const rows = await this.em.createQueryBuilder(P2PShopMessageEntity, "m")
      .innerJoinAndMapOne("m.peer", UserEntity, "peer",
        "peer.id = CASE WHEN m.seller_id = :me THEN m.buyer_id ELSE m.seller_id END AND peer.active")
      .leftJoinAndMapOne("m.purchase", P2POrderEntity, "purchase",
        "purchase.id = m.receipt->>'orderId' AND purchase.buyer_id = m.buyer_id AND purchase.seller_id = m.seller_id")
      .select(["m", "peer.id", "peer.name", ...receiptFields])
      .where("(m.buyer_id = :me OR m.seller_id = :me)", { me: user.id })
      .andWhere(`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = :me AND b.blocked_id = peer.id)
                        OR (b.blocker_id = peer.id AND b.blocked_id = :me))`)
      .orderBy("m.seq", "ASC").getMany() as (P2PShopMessageEntity & WithPurchase & { peer: UserEntity })[];
    type Bubble = Pick<P2PShopMessageEntity, "id" | "text" | "createdAt" | "attachments"> &
      { shopCard: ShopCard | null; direction: "in" | "out" };
    const threads = new Map<string, { buyerId: string; sellerId: string; asSeller: boolean; name: string; messages: Bubble[] }>();
    for (const row of rows) {
      const { id, text, createdAt, attachments, receipt, buyerId, sellerId, peer } = row;
      const key = buyerId + "/" + sellerId;
      const asSeller = sellerId === user.id;
      const thread = threads.get(key) ?? { buyerId, sellerId, asSeller, name: peer.name, messages: [] as Bubble[] };
      const release = receiptUpdate(receipt, row.purchase, buyerId, sellerId);
      thread.messages.push({ id, text, createdAt, attachments, shopCard: receipt, direction: row.authorId === user.id ? "out" : "in" });
      if (release) thread.messages.push({ ...release, attachments: [], direction: asSeller ? "out" : "in" });
      threads.set(key, thread);
    }
    for (const thread of threads.values()) thread.messages.sort((a, b) => a.createdAt - b.createdAt);
    return [...threads.values()].sort((a, b) => b.messages.at(-1)!.createdAt - a.messages.at(-1)!.createdAt);
  }

  /** Chat search can also show a public shop without adding the seller to
   * personal contacts, forwards, group pickers or calls. */
  async search(user: User, q: unknown, includeShops = false) {
    if (!canUsePersonalChats(user)) throw forbidden("Personal chats are unavailable for your account");
    const query = chatUsernameQuery(q);
    const text = typeof q === "string" ? q.trim().toLowerCase() : "";
    const name = !text.startsWith("@") && text.length >= 2 && text.length <= 80 ? text : null;
    if (!query && !name) return { people: [] as Person[] };
    await this.limiter.take(`people-search:${user.id}`, { limit: 60, windowMs: 60_000 }, "Too many searches — try again in a minute");
    const rows: Parameters<typeof person>[0][] = await this.em.query(
      `SELECT u.id, u.name, u.role, u.username, u."hasCatalog", u."shopOnly"
         FROM (
           SELECT u.id, u.name, u.role, u.username, u.username_key, ${catalogColumn("$1")},
                  NOT (u.role = ANY($2)) AS "shopOnly"
           FROM users u
           WHERE u.active AND u.id <> $1 AND (strpos(u.username_key, $3) > 0 OR strpos(lower(u.name), $4) > 0)
          AND (u.role <> 'reseller' OR EXISTS (SELECT 1 FROM resellers r WHERE r.id = u.reseller_id AND r.status = 'active'))
         ) u
        WHERE NOT u."shopOnly" OR ($5::boolean AND u."hasCatalog" AND NOT EXISTS (
          SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
                                 OR (b.blocker_id = u.id AND b.blocked_id = $1)))
        ORDER BY (u.username_key = $3) DESC NULLS LAST, (lower(u.name) = $4) DESC NULLS LAST, NULLIF(strpos(u.username_key, $3), 0), lower(u.name), u.id
        LIMIT 20`,
      [user.id, personalPeerRoles(user), query, name, includeShops],
    );
    const top = rows.map(person);
    const mine = top.length ? new Set((await this.em.find(BlockEntity, { where: { blockerId: user.id, blockedId: In(top.map((x) => x.id)) } })).map((b) => b.blockedId)) : new Set<string>();
    return { people: top.map((x) => (mine.has(x.id) ? { ...x, blocked: true } : x)) };
  }

  /** People you blocked (only ever sent to you — nobody is told who blocked them). */
  private async blockedList(user: User): Promise<Person[]> {
    // one round trip (blocks + who they are)
    const rows: (Omit<Parameters<typeof person>[0], "id"> & { blocked_id: string; id: string | null })[] = await this.em.query(
      `SELECT b.blocked_id, u.id, u.name, u.role, u.username FROM blocks b
         LEFT JOIN users u ON u.id = b.blocked_id
        WHERE b.blocker_id = $1 ORDER BY b.created_at DESC`, [user.id]);
    return rows.map((r): Person => (r.id ? person({ ...r, id: r.id }) : { id: r.blocked_id, name: "Deleted account", role: "customer" }));
  }

  /** GET /people — your chats with their messages, newest chat first, and the people you blocked. */
  async list(user: User): Promise<{ chats: PersonalChat[]; blocked: Person[] }> {
    if (!canUsePersonalChats(user)) return { chats: [], blocked: [] };
    // everything that only needs your id at once (each round trip to the database can be ~250 ms)
    const [chats, blocked, blockedMe, hiddenRows, clearedRows] = await Promise.all([
      this.em.find(PersonalChatEntity, { where: [{ userA: user.id }, { userB: user.id }], order: { lastMessageAt: "DESC" } }),
      this.blockedList(user),
      this.em.find(BlockEntity, { where: { blockedId: user.id } }),
      // "Delete for me"
      this.em.find(HiddenMessageEntity, { where: { userId: user.id } }),
      // "Clear history" (only for you): messages up to then no longer show
      this.em.createQueryBuilder(ChatPrefEntity, "c").where("c.user_id = :u AND c.kind = 'pm' AND c.cleared_at IS NOT NULL", { u: user.id }).getMany(),
    ]);
    if (!chats.length) return { chats: [], blocked };
    const iBlocked = new Set(blocked.map((p) => p.id));
    const theyBlocked = new Map(blockedMe.map((b) => [b.blockerId, b]));
    const otherIds = chats.map((c) => (c.userA === user.id ? c.userB : c.userA));
    const [people, messages] = await Promise.all([
      this.em.query(`SELECT u.id, u.name, u.role, u.username, u.photo, ${catalogColumn("$2")} FROM users u WHERE u.id = ANY($1)`, [otherIds, user.id]),
      this.em.createQueryBuilder(PersonalMessageEntity, "m")
        .leftJoinAndMapOne("m.purchase", P2POrderEntity, "purchase", "purchase.id = m.shop_card->>'orderId' AND purchase.buyer_id = m.author_id")
        .select(["m", ...receiptFields])
        .where("m.chatId IN (:...ids)", { ids: chats.map(c => c.id) })
        .orderBy("m.createdAt", "ASC").addOrderBy("m.seq", "ASC").getMany() as Promise<(PersonalMessageEntity & WithPurchase)[]>,
    ]);
    const byChat = new Map<string, typeof messages>();
    for (const message of messages) {
      const bucket = byChat.get(message.chatId);
      if (bucket) bucket.push(message);
      else byChat.set(message.chatId, [message]);
    }
    const hidden = new Set(hiddenRows.map((h) => h.messageId));
    const cleared = new Map(clearedRows.map((r) => [r.chatId, r.clearedAt!]));
    for (const p of people) if (theyBlocked.has(p.id) || iBlocked.has(p.id)) delete p.photo;
    const tasksOnly = new Set((people as { id: string; role: string }[]).filter((p) => !canContact(user, p)).map((p) => p.id));
    const byId = new Map<string, Person>((people as Parameters<typeof person>[0][]).map((p) => [p.id, person(p)]));
    const now = Date.now();
    const out: PersonalChat[] = [];
    for (const c of chats) {
      const mine = c.userA === user.id;
      const other = mine ? c.userB : c.userA;
      const myRead = (mine ? c.readA : c.readB) ?? 0;
      const all = byChat.get(c.id) ?? [];
      // sent to me while I had them blocked: never shown to me (not even after unblocking)
      const visible = all.filter((m) => !(m.hiddenForRecipient && m.authorId !== user.id) && !hidden.has(m.id));
      // a chat they started while blocked doesn't exist for me
      if (all.length && !visible.length) continue;
      // disappeared messages leave the chat for both people (the rows stay on the server)
      const clearedAt = cleared.get(c.id) ?? 0;
      const msgs = visible.filter((m) => (!m.expiresAt || m.expiresAt > now) && m.createdAt > clearedAt);
      // Only visible receipts can generate a release. Respect the same clearing,
      // expiration and blocking rules as the underlying conversation.
      const count = msgs.length;
      for (let i = 0; i < count; i++) {
        const m = msgs[i];
        if (m.deletedAt || !m.purchase) continue;
        const seller = m.authorId === user.id ? other : user.id;
        const release = receiptUpdate(m.shopCard, m.purchase, m.authorId, seller);
        if (release && !iBlocked.has(other) && !theyBlocked.has(other)) {
          msgs.push({ ...m, ...release, authorId: seller });
        }
      }
      if (msgs.length > count) msgs.sort((a, b) => a.createdAt - b.createdAt);
      // their hidden messages don't move the chat up my list
      const last = Math.max(visible.at(-1)?.createdAt ?? c.lastMessageAt, msgs.at(-1)?.createdAt ?? 0);
      out.push({
        id: c.id, with: byId.get(other) ?? { id: other, name: "Deleted account", role: "customer" }, lastMessageAt: last,
        unread: msgs.filter((m) => m.authorId !== user.id && m.createdAt > myRead).length,
        // someone who blocked you stops sending you read receipts: frozen at the block, so older blue ticks stay
        theirReadAt: (theyBlocked.has(other) ? theyBlocked.get(other)!.readAt : mine ? c.readB : c.readA) ?? undefined,
        disappearSeconds: timerFor(c, user.id, theyBlocked.has(other)) || undefined,
        blocked: iBlocked.has(other) || undefined,
        autoAcceptTasks: (mine ? c.autoTasksA : c.autoTasksB) || undefined,
        tasksOnly: tasksOnly.has(other) || undefined,
        pinned: c.pinned?.length ? c.pinned.filter((id) => msgs.some((m) => m.id === id)) : undefined,
        messages: msgs.map((m) => ({
          id: m.id, chatId: m.chatId, authorId: m.authorId, text: m.text, createdAt: m.createdAt,
          // view once: the sender never gets the file back, and after the other person opened it nobody does
          attachments: m.viewOnce && (m.viewedAt || m.authorId === user.id) ? [] : m.attachments,
          expiresAt: m.expiresAt ?? undefined, viewOnce: m.viewOnce || undefined, viewedAt: m.viewedAt ?? undefined,
          e2e: m.e2e ?? undefined,
          replyTo: m.replyTo ?? undefined, forwarded: m.forwarded || undefined,
          editedAt: m.editedAt ?? undefined, deleted: m.deletedAt ? true : undefined,
          undelivered: m.hiddenForRecipient || undefined, // only ever your own message here: a single tick
          call: m.call ?? undefined, taskCard: m.taskCard ?? undefined, shopCard: m.shopCard ?? undefined,
        })),
      });
    }
    return { chats: out.sort((a, b) => b.lastMessageAt - a.lastMessageAt), blocked };
  }

  /** pm.send { userId | chatId, text?, attachments?: fileId[] } — message someone (the chat is created on the first message). */
  async send(tx: Tx, p: Payload) {
    const me = tx.user;
    if (!canUsePersonalChats(me)) throw forbidden("Personal chats are unavailable for your account");
    // One snapshot for membership, recipient status and both block directions. Look
    // up by pair when starting a conversation, or by chat id for subsequent sends.
    const chatId = p.chatId ? str(p.chatId, "chatId", 40) : null;
    const target = chatId ? null : str(p.userId, "userId", 40);
    const members = target && pair(me.id, target);
    const query = tx.em.createQueryBuilder(UserEntity, "peer")
      .select(["peer.id", "peer.name", "peer.role", "peer.active", "peer.resellerId"])
      .addSelect("EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = :me AND b.blocked_id = peer.id)", "blocked")
      .addSelect("EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = peer.id AND b.blocked_id = :me)", "hidden")
      .addSelect("EXISTS (SELECT 1 FROM resellers r WHERE r.id = peer.reseller_id AND r.status = 'active')", "partner")
      .setParameter("me", me.id);
    if (members) {
      query.leftJoinAndMapOne("peer.chat", PersonalChatEntity, "chat",
        "chat.userA = :userA AND chat.userB = :userB", members).where("peer.id = :target", { target });
    } else {
      query.innerJoinAndMapOne("peer.chat", PersonalChatEntity, "chat",
        "chat.id = :chatId AND ((chat.userA = :me AND chat.userB = peer.id) OR (chat.userB = :me AND chat.userA = peer.id))", { chatId });
    }
    const { entities, raw } = await query.getRawAndEntities();
    const other = entities[0] as (UserEntity & { chat?: PersonalChatEntity }) | undefined;
    if (!other || (target && (!other.active || !canContact(me, other)))) throw notFound(chatId ? "Chat" : "Person");
    if (other.id === me.id) throw badRequest("You can't message yourself");
    if (!other.active || (other.role === "reseller" && !raw[0].partner)) throw badRequest("This account is no longer active");
    if (!canContact(me, other)) throw notFound("Person");
    if (raw[0].blocked) throw badRequest(`Unblock ${other.name} to send a message`);
    const hidden: boolean = raw[0].hidden;
    let chat = other.chat;
    if (!chat) {
      chat = tx.em.create(PersonalChatEntity, { id: newId("pc"), ...pair(me.id, other.id), createdAt: Date.now(), lastMessageAt: Date.now(), readA: null, readB: null });
      await tx.em.insert(PersonalChatEntity, chat);
    }
    const forwarded = p.forwarded === true;
    // forwarded files were copied first (file.forward), so they are attached like new uploads
    const attachments = await this.files.attachments(tx, p.attachments);
    const replyTo = await this.replyTarget(tx, chat.id, p.replyTo);
    // end-to-end encrypted: the server keeps only what it can't read
    const e2e = readEnvelope(p.e2e);
    const text = e2e ? "" : optStr(p.text, MAX_MESSAGE) ?? "";
    if (!e2e && !text && !attachments.length) throw badRequest("Type a message or attach a file");
    const now = Date.now();
    const viewOnce = !forwarded && viewOnceFlag(p.viewOnce, attachments, !!e2e);
    await tx.em.insert(PersonalMessageEntity, {
      id: newId("pm"), chatId: chat.id, authorId: me.id, text, attachments, createdAt: now,
      expiresAt: expiryFor({ disappearSeconds: timerFor(chat, me.id, hidden) }, now), viewOnce, e2e, hiddenForRecipient: hidden,
      replyTo, forwarded,
    });
    await tx.em.update(PersonalChatEntity, chat.id, {
      lastMessageAt: now, ...(chat.userA === me.id ? { readA: now } : { readB: now }),
    });
    if (hidden) { tx.onlyUsers(me.id); return chat.id; } // no push, no live ping for them
    tx.onlyUsers(me.id, other.id);
    this.push.notify(tx, [other.id], { title: me.name, body: e2e && !viewOnce ? lockedPreview(attachments.length) : preview(text, attachments, viewOnce), previewAt: e2e && !viewOnce ? now : undefined, data: { type: "pm", id: chat.id } });
    return chat.id;
  }

  /** the message a reply answers: must be in the same chat and visible to you */
  private async replyTarget(tx: Tx, chatId: string, id: unknown) {
    if (id === undefined || id === null || id === "") return null;
    const m = await tx.em.findOne(PersonalMessageEntity, { where: { id: str(id, "replyTo", 40), chatId } });
    if (!m || (m.hiddenForRecipient && m.authorId !== tx.user.id) || (m.expiresAt && m.expiresAt <= Date.now())) throw notFound("The message you're replying to");
    return m.id;
  }

  /** pm.pin { chatId, messageId, on } — pin / unpin a message for both people (at most 50; the oldest pin drops off). */
  async pin(tx: Tx, p: Payload) {
    const chat = await this.myChat(tx, p.chatId);
    const otherId = chat.userA === tx.user.id ? chat.userB : chat.userA;
    const m = await tx.em.findOne(PersonalMessageEntity, { where: { id: str(p.messageId, "messageId", 40), chatId: chat.id } });
    if (!m || (m.hiddenForRecipient && m.authorId !== tx.user.id)) throw notFound("Message");
    if (await blockedBy(tx.em, tx.user.id, otherId)) throw badRequest("Unblock this person to pin messages");
    if (m.hiddenForRecipient) throw badRequest("This message wasn't delivered, so it can't be pinned");
    const rest = (chat.pinned ?? []).filter((x) => x !== m.id);
    chat.pinned = p.on === false ? rest : [m.id, ...rest].slice(0, MAX_PINS);
    await tx.em.save(chat);
    tx.onlyUsers(tx.user.id, ...((await blockedBy(tx.em, otherId, tx.user.id)) ? [] : [otherId]));
    return chat.pinned;
  }

  /** msg.star { messageId, on } — star / unstar a personal, group or customer-chat message, only for you. */
  async star(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Personal chats are unavailable for your account");
    const id = str(p.messageId, "messageId", 40);
    let kind: "pm" | "group" | "conv", chatId: string;
    const pm = await tx.em.findOne(PersonalMessageEntity, { where: { id } });
    // customer inbox: the team only (a reply or an internal note the team can see)
    const cm = !pm && (tx.user.role === "admin" || tx.user.role === "agent") ? await tx.em.findOne(MessageEntity, { where: { id } }) : null;
    if (cm) {
      if (!cm.conversationId || cm.audience === "reseller" || cm.hiddenFromTeam) throw notFound("Message");
      if (cm.expiresAt && cm.expiresAt <= Date.now() && tx.user.role !== "admin") throw notFound("Message");
      kind = "conv"; chatId = cm.conversationId;
    } else if (pm) {
      await this.myChat(tx, pm.chatId);
      if (pm.hiddenForRecipient && pm.authorId !== tx.user.id) throw notFound("Message");
      kind = "pm"; chatId = pm.chatId;
    } else {
      const gm = await tx.em.findOne(GroupMessageEntity, { where: { id } });
      const member = gm && await tx.em.findOne(GroupMemberEntity, { where: { groupId: gm.groupId, userId: tx.user.id } });
      if (!gm || !member || gm.createdAt < member.joinedAt || gm.system) throw notFound("Message");
      kind = "group"; chatId = gm.groupId;
    }
    if (p.on === false) await tx.em.delete(StarredMessageEntity, { userId: tx.user.id, messageId: id });
    else {
      if ((await tx.em.count(StarredMessageEntity, { where: { userId: tx.user.id } })) >= MAX_STARRED) throw badRequest(`You can star up to ${MAX_STARRED.toLocaleString("en-IN")} messages — unstar some first`);
      await tx.em.query(`INSERT INTO starred_messages (user_id, message_id, kind, chat_id, starred_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [tx.user.id, id, kind, chatId, new Date()]);
    }
    tx.onlyUsers(tx.user.id);
    return p.on !== false;
  }

  /**
   * msg.edit { messageId, text | e2e } — change the text of your own personal / group message within 50 minutes
   * (its files stay). An encrypted message gets a new envelope. Returns undefined for a message that isn't one of these
   * (the inbox handles its internal notes).
   */
  async edit(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Personal chats are unavailable for your account");
    const found = await this.findMessage(tx, str(p.messageId, "messageId", 40));
    if (!found) return undefined;
    const { m } = found;
    if (m.authorId !== tx.user.id) throw forbidden("You can only edit your own messages");
    if (m.deletedAt) throw badRequest("This message was deleted");
    if (("taskCard" in m && (m.taskCard || m.shopCard)) || m.viewOnce || m.forwarded || ("system" in m && m.system)) throw badRequest("This message can't be edited");
    if (windowOver(m.createdAt)) throw badRequest("Messages can be edited only within 50 minutes of sending");
    if (!m.e2e && !m.text.trim()) throw badRequest("Only messages with text can be edited");
    const e2e = readEnvelope(p.e2e);
    // an edit keeps the message's kind: an encrypted one stays encrypted, a plain one stays plain (its files are plain)
    if (m.e2e && !e2e) throw badRequest("Couldn't encrypt this message — try again");
    if (!m.e2e && e2e) throw badRequest("This message wasn't encrypted — update the app and try again");
    const text = e2e ? "" : str(p.text, "Message", MAX_MESSAGE);
    if (found.kind === "pm") {
      const otherId = found.chat.userA === tx.user.id ? found.chat.userB : found.chat.userA;
      if (await blockedBy(tx.em, tx.user.id, otherId)) throw badRequest("Unblock this person to edit messages");
      // they blocked you: you can't put new text in front of them (same neutral answer as any message that can't change)
      if (!found.m.hiddenForRecipient && await blockedBy(tx.em, otherId, tx.user.id)) throw badRequest("This message can't be edited");
    }
    m.text = text; m.e2e = e2e; m.editedAt = Date.now();
    if (found.kind === "pm") await tx.em.save(PersonalMessageEntity, found.m);
    else await tx.em.save(GroupMessageEntity, found.m);
    await this.notifyChat(tx, found);
    return true;
  }

  /**
   * msg.delete { messageId, forEveryone } — "Delete for me" (any message you can see, any time) or "Delete for everyone"
   * (your own, any time: the content and files are wiped, everyone sees "This message was deleted").
   * Returns undefined for a message that isn't a personal / group one (the inbox handles its internal notes).
   */
  async remove(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Personal chats are unavailable for your account");
    if (p.callLogIds !== undefined) {
      if (p.forEveryone !== false || !Array.isArray(p.callLogIds) || !p.callLogIds.length || p.callLogIds.length > 10) {
        throw badRequest("Select up to 10 calls to delete for yourself");
      }
      const ids = [...new Set(p.callLogIds.map(id => str(id, "messageId", 40)))];
      // Only hide call rows visible to this account. Reject the whole batch
      // on a mismatch so the client can roll back the selection as a unit.
      const hidden: unknown[] = await tx.em.query(`
        INSERT INTO message_hides (user_id, message_id, hidden_at)
        SELECT $1, visible.id, NOW() FROM (
          SELECT m.id FROM personal_messages m JOIN personal_chats c ON c.id = m.chat_id
          WHERE m.id = ANY($2::varchar[]) AND m.call IS NOT NULL
            AND (c.user_a = $1 OR c.user_b = $1) AND (NOT m.hidden_for_recipient OR m.author_id = $1)
          UNION ALL
          SELECT m.id FROM group_messages m JOIN group_members g ON g.group_id = m.group_id
          WHERE m.id = ANY($2::varchar[]) AND m.call IS NOT NULL
            AND g.user_id = $1 AND m.created_at >= g.joined_at
        ) visible
        ON CONFLICT (user_id, message_id) DO UPDATE SET hidden_at = EXCLUDED.hidden_at
        RETURNING message_id`, [tx.user.id, ids]);
      if (hidden.length !== ids.length) throw notFound("Call entry");
      await tx.em.delete(StarredMessageEntity, { userId: tx.user.id, messageId: In(ids) });
      tx.onlyUsers(tx.user.id);
      return true;
    }
    const found = await this.findMessage(tx, str(p.messageId, "messageId", 40));
    if (!found) return undefined;
    const { m } = found;
    if (p.forEveryone !== true) {
      await tx.em.query(`INSERT INTO message_hides (user_id, message_id, hidden_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [tx.user.id, m.id, new Date()]);
      await tx.em.delete(StarredMessageEntity, { userId: tx.user.id, messageId: m.id });
      tx.onlyUsers(tx.user.id);
      return true;
    }
    if (m.authorId !== tx.user.id) throw forbidden("You can only delete your own messages for everyone");
    if ("taskCard" in m && m.taskCard) throw badRequest("Manage this assignment in To-Do");
    if ("shopCard" in m && m.shopCard) throw badRequest("This shop message can’t be deleted for everyone.");
    if ("system" in m && m.system) throw notFound("Message");
    if (m.deletedAt) return true;
    const fileIds = m.attachments.map((a) => a.id);
    m.text = ""; m.e2e = null; m.attachments = []; m.viewOnce = false; m.replyTo = null; m.forwarded = false;
    m.editedAt = null; m.deletedAt = Date.now();
    if (found.kind === "pm") {
      await tx.em.save(PersonalMessageEntity, found.m);
      if (found.chat.pinned?.includes(m.id)) { found.chat.pinned = found.chat.pinned.filter((x) => x !== m.id); await tx.em.save(found.chat); }
    } else {
      found.m.opened = 0;
      await tx.em.save(GroupMessageEntity, found.m);
      await tx.em.query(`DELETE FROM group_message_views WHERE message_id = $1`, [m.id]);
      await tx.em.query(`UPDATE group_chats SET pinned = array_remove(pinned, $2::varchar) WHERE id = $1 AND $2 = ANY(pinned)`, [found.m.groupId, m.id]);
    }
    await tx.em.query(`DELETE FROM starred_messages WHERE message_id = $1`, [m.id]);
    // the files go too, unless another message still uses the same upload
    await this.files.deleteUnused(tx, fileIds, tx.user.id);
    await this.notifyChat(tx, found);
    return true;
  }

  /** A personal or group message you can see, with its chat (null: neither kind). */
  private async findMessage(tx: Tx, id: string): Promise<
    { kind: "pm"; m: PersonalMessageEntity; chat: PersonalChatEntity } | { kind: "group"; m: GroupMessageEntity } | null> {
    const pm = await tx.em.findOne(PersonalMessageEntity, { where: { id } });
    if (pm) {
      const chat = await this.myChat(tx, pm.chatId);
      if (pm.hiddenForRecipient && pm.authorId !== tx.user.id) throw notFound("Message");
      return { kind: "pm", m: pm, chat };
    }
    const gm = await tx.em.findOne(GroupMessageEntity, { where: { id } });
    if (!gm) return null;
    const member = await tx.em.findOne(GroupMemberEntity, { where: { groupId: gm.groupId, userId: tx.user.id } });
    if (!member || gm.createdAt < member.joinedAt) throw notFound("Message");
    return { kind: "group", m: gm };
  }

  /** Live update for the people of the chat (someone who blocked you isn't pinged, like a send). */
  private async notifyChat(tx: Tx, found: { kind: "pm"; chat: PersonalChatEntity } | { kind: "group"; m: GroupMessageEntity }) {
    if (found.kind === "group") { tx.onlyGroup(found.m.groupId); return; }
    const otherId = found.chat.userA === tx.user.id ? found.chat.userB : found.chat.userA;
    tx.onlyUsers(tx.user.id, ...((await blockedBy(tx.em, otherId, tx.user.id)) ? [] : [otherId]));
  }

  /** file.forward { ids } — copies of files you can open, to attach to a forwarded message (encrypted files stay encrypted). */
  async forwardFiles(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Personal chats are unavailable for your account");
    await this.limiter.take(`forward:${tx.user.id}`, { limit: 60, windowMs: 60_000 }, "Too many forwards — try again in a minute");
    return this.files.forwardCopies(tx, p.ids);
  }

  /** Your starred messages, newest first (the apps find the message in the chat it belongs to). */
  async starred(user: User): Promise<StarredMessage[]> {
    if (!canUsePersonalChats(user)) return [];
    const rows = await this.em.find(StarredMessageEntity, { where: { userId: user.id }, order: { starredAt: "DESC" }, take: MAX_STARRED });
    return rows.map((r) => ({ messageId: r.messageId, kind: r.kind as StarredMessage["kind"], chatId: r.chatId, starredAt: r.starredAt }));
  }

  private async myChat(tx: Tx, chatId: unknown) {
    const chat = await tx.em.findOne(PersonalChatEntity, { where: { id: str(chatId, "chatId", 40) } });
    if (!chat || (chat.userA !== tx.user.id && chat.userB !== tx.user.id)) throw notFound("Chat");
    return chat;
  }

  /** Never grant permission here. Only accepting an incoming task grants it. */
  async revokeTasks(tx: Tx, p: Payload) {
    const id = str(p.chatId, "chatId", 40);
    // Check membership and switch off only the caller's permission in the same statement.
    const result = await tx.em.createQueryBuilder().update(PersonalChatEntity).set({
      autoTasksA: () => "CASE WHEN user_a = :me THEN false ELSE auto_tasks_a END",
      autoTasksB: () => "CASE WHEN user_b = :me THEN false ELSE auto_tasks_b END",
    }).where("id = :id AND (user_a = :me OR user_b = :me)", { id, me: tx.user.id }).execute();
    if (!result.affected) throw notFound("Chat");
    tx.onlyUsers(tx.user.id);
  }

  /** pm.disappearing { chatId, seconds } — either person turns disappearing messages on/off; both see a notice. */
  async disappearing(tx: Tx, p: Payload) {
    const chat = await this.myChat(tx, p.chatId);
    const otherId = chat.userA === tx.user.id ? chat.userB : chat.userA;
    if (await blockedBy(tx.em, tx.user.id, otherId)) {
      const o = await tx.em.findOne(UserEntity, { where: { id: otherId } });
      throw badRequest(`Unblock ${o?.name ?? "this person"} to change disappearing messages`);
    }
    // they blocked you: the notice stays with you only
    const hidden = await blockedBy(tx.em, otherId, tx.user.id);
    const s = Number(p.seconds);
    if (!DISAPPEAR_CHOICES.includes(s)) throw badRequest("Pick off, 24 hours, 7 days or 90 days");
    if (timerFor(chat, tx.user.id, hidden) === s) return s;
    // blocked: your pick applies to your side only and never reaches their chat (dropped once they unblock)
    if (hidden) { chat.hiddenDisappearBy = tx.user.id; chat.hiddenDisappearSeconds = s; }
    else { chat.disappearSeconds = s; chat.hiddenDisappearBy = null; chat.hiddenDisappearSeconds = null; }
    const now = Date.now();
    chat.lastMessageAt = now;
    if (chat.userA === tx.user.id) chat.readA = now; else chat.readB = now;
    await tx.em.save(chat);
    await tx.em.insert(PersonalMessageEntity, {
      id: newId("pm"), chatId: chat.id, authorId: tx.user.id, attachments: [], createdAt: now, expiresAt: null, viewOnce: false, hiddenForRecipient: hidden,
      text: s
        ? `⏱️ ${tx.user.name} turned on disappearing messages. New messages will disappear from this chat ${disappearLabel(s)} after they're sent.`
        : `⏱️ ${tx.user.name} turned off disappearing messages.`,
    });
    tx.onlyUsers(tx.user.id, ...(hidden ? [] : [otherId]));
    return s;
  }

  /** pm.open { messageId } — the other person opens a view-once photo / video (one time). Returns its attachments. */
  async open(tx: Tx, p: Payload) {
    const m = await tx.em.findOne(PersonalMessageEntity, { where: { id: str(p.messageId, "messageId", 40) } });
    if (!m || !m.viewOnce || (m.hiddenForRecipient && m.authorId !== tx.user.id)) throw notFound("Message");
    await this.myChat(tx, m.chatId);
    if (m.expiresAt && m.expiresAt <= Date.now()) throw notFound("Message");
    if (m.authorId === tx.user.id) throw forbidden("You sent this view-once message — it can't be opened again");
    if (m.viewedAt) throw conflict("This view-once message was already opened");
    m.viewedAt = Date.now();
    m.viewedBy = tx.user.id;
    await tx.em.save(m);
    return { attachments: m.attachments, viewedAt: m.viewedAt };
  }

  /** pm.read { chatId } — mark a chat as read. */
  async read(tx: Tx, p: Payload) {
    const chat = await this.myChat(tx, p.chatId);
    await tx.em.update(PersonalChatEntity, chat.id, chat.userA === tx.user.id ? { readA: Date.now() } : { readB: Date.now() });
    const other = chat.userA === tx.user.id ? chat.userB : chat.userA;
    // someone who blocked you doesn't get your read receipt
    tx.onlyUsers(tx.user.id, ...((await blockedBy(tx.em, other, tx.user.id)) ? [] : [other]));
  }

  /** pm.block { userId } — they can't message you any more (what they send stays with them, undelivered). They aren't told. */
  async block(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Personal chats are unavailable for your account");
    const id = str(p.userId, "userId", 40);
    if (id === tx.user.id) throw badRequest("You can't block yourself");
    const u = await tx.em.findOne(UserEntity, { where: { id } });
    const chat = await tx.em.findOne(PersonalChatEntity, { where: pair(tx.user.id, id) });
    if (!u || (!chat && !canContact(tx.user, u))) throw notFound("Person");
    if (!(await blockedBy(tx.em, tx.user.id, u.id))) {
      // keep my read receipt as it was, so their older blue ticks don't change
      const readAt = chat ? (chat.userA === tx.user.id ? chat.readA : chat.readB) : null;
      if (chat) await tx.em.update(PersonalChatEntity, chat.id, chat.userA === tx.user.id ? { autoTasksA: false } : { autoTasksB: false });
      await tx.em.insert(BlockEntity, { id: newId("blk"), blockerId: tx.user.id, blockedId: u.id, createdAt: Date.now(), readAt });
    }
    tx.onlyUsers(tx.user.id); // never ping them
  }

  /** pm.unblock { userId } — what they sent while blocked stays hidden. */
  async unblock(tx: Tx, p: Payload) {
    await tx.em.delete(BlockEntity, { blockerId: tx.user.id, blockedId: str(p.userId, "userId", 40) });
    tx.onlyUsers(tx.user.id);
  }
}
