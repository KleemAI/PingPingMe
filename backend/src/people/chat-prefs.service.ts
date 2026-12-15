import { restrictedIds } from "../contacts/visibility";
import { Injectable } from "@nestjs/common";
import type { ChatKind, ChatPrefs, User } from "../common/contract";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { newId, oneOf, str, type Payload } from "../common/util";
import { isTeam } from "../auth/decorators";
import { ChatFolderEntity, ChatPrefEntity, ConversationEntity, GroupMemberEntity, PersonalChatEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { canChat, canUsePersonalChats } from "./people.service";

export const CHAT_KINDS = ["pm", "group", "conv"] as const;
/** pinned chats per person  */
export const MAX_PINNED_CHATS = 15;
/** folders per person, folder name length, chats per folder */
export const MAX_FOLDERS = 50;
export const FOLDER_NAME_MAX = 24;
export const MAX_FOLDER_CHATS = 200;

const empty = (r: ChatPrefEntity) => !r.archived && !r.mutedUntil && !r.pinnedAt && !r.folders.length && !r.markedUnread && !r.clearedAt && !r.deletedAt;

/**
 * Your chat list, your way: pin chats to the top, sort them into folders, mark one unread, clear a chat's history for
 * yourself. All per person (nobody else sees it) and saved on the server, so the phone and the web show the same.
 * kind: pm = personal chat id · group = group id · conv = team inbox conversation id (team only).
 */
@Injectable()
export class ChatPrefsService {
  constructor(private readonly uow: UnitOfWork) {}

  /** Sent with the app state (GET /state) to customers and the team. */
  async forUser(user: User): Promise<{ chatPrefs?: ChatPrefs }> {
    if (!canUsePersonalChats(user)) return {};
    const em = this.uow.manager;
    const [folders, rows] = await Promise.all([
      em.find(ChatFolderEntity, { where: { userId: user.id }, order: { position: "ASC", createdAt: "ASC" } }),
      em.find(ChatPrefEntity, { where: { userId: user.id } }),
    ]);
    return {
      chatPrefs: {
        folders: folders.map((f) => ({ id: f.id, name: f.name })),
        chats: rows.filter((r) => r.archived || r.mutedUntil || r.pinnedAt || r.folders.length || r.markedUnread || r.deletedAt || r.clearedAt).map((r) => ({
          archived: r.archived || undefined, mutedUntil: r.mutedUntil ?? undefined, kind: r.kind as ChatKind, id: r.chatId, deletedAt: r.deletedAt ?? undefined, clearedAt: r.clearedAt ?? undefined, pinnedAt: r.pinnedAt ?? undefined,
          folders: r.folders.length ? r.folders : undefined, unread: r.markedUnread || undefined,
        })),
      },
    };
  }

  /** Is this chat in `user`'s list? (personal chat of theirs, group they're in, an inbox conversation for the team) */
  private async owns(tx: Tx, kind: ChatKind, id: string) {
    const me = tx.user;
    if (kind === "pm") {
      const c = await tx.em.findOne(PersonalChatEntity, { where: { id }, select: { id: true, userA: true, userB: true } });
      return !!c && (c.userA === me.id || c.userB === me.id);
    }
    if (kind === "group") return canChat(me) && (await tx.em.count(GroupMemberEntity, { where: { groupId: id, userId: me.id } })) > 0;
    // Customer support aggregates the customer’s channels. Only a per-user preference is writable.
    if (me.role === "customer") return id === "support";
    return isTeam(me) && (await tx.em.count(ConversationEntity, { where: { id } })) > 0;
  }

  /** The row of a chat you own (created if new). */
  private async row(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Chat lists are unavailable for your account");
    const kind = oneOf(p.kind, CHAT_KINDS, "chat kind");
    const id = str(p.id, "Chat id", 40);
    if (!(await this.owns(tx, kind, id))) throw notFound("Chat");
    tx.onlyUsers(tx.user.id); // only your own devices change
    return (await tx.em.findOne(ChatPrefEntity, { where: { userId: tx.user.id, kind, chatId: id } }))
      ?? tx.em.create(ChatPrefEntity, { userId: tx.user.id, kind, chatId: id, pinnedAt: null, folders: [], markedUnread: false, clearedAt: null });
  }

  private async put(tx: Tx, r: ChatPrefEntity) {
    if (empty(r)) await tx.em.delete(ChatPrefEntity, { userId: r.userId, kind: r.kind, chatId: r.chatId });
    else await tx.em.save(r);
  }

  async mute(tx: Tx, p: Payload) {
    const r = await this.row(tx, p);
    const duration = oneOf(p.duration, ["off", "8h", "week", "always"] as const, "mute duration");
    r.mutedUntil = duration === "off" ? null : duration === "always" ? 253402300799999
      : Date.now() + (duration === "8h" ? 8 : 168) * 3600000;
    await this.put(tx, r);
  }

  async archive(tx: Tx, p: Payload) {
    const r = await this.row(tx, p);
    if (typeof p.on !== "boolean") throw badRequest("Choose archive or unarchive");
    r.archived = p.on;
    if (p.on) r.pinnedAt = null;
    await this.put(tx, r);
  }

  /** chat.pin { kind, id, on } — pin to the top of your list (at most MAX_PINNED_CHATS) or unpin. */
  async pin(tx: Tx, p: Payload) {
    const r = await this.row(tx, p);
    if (p.on === false) { r.pinnedAt = null; return this.put(tx, r); }
    if (r.pinnedAt) return;
    // pins of chats you're no longer in (a group you left) don't count
    const pinned = await tx.em.createQueryBuilder(ChatPrefEntity, "c").where("c.user_id = :u AND c.pinned_at IS NOT NULL", { u: tx.user.id }).getMany();
    let live = pinned.length;
    // only at the limit is it worth checking each one
    if (live >= MAX_PINNED_CHATS) {
      for (const x of pinned) {
        if (await this.owns(tx, x.kind as ChatKind, x.chatId)) continue;
        live--;
        x.pinnedAt = null;
        await this.put(tx, x);
      }
    }
    if (live >= MAX_PINNED_CHATS) throw conflict(`You can pin up to ${MAX_PINNED_CHATS} chats — unpin one first`);
    r.archived = false;
    r.pinnedAt = Date.now();
    await this.put(tx, r);
  }

  /** chat.unread { kind, id, on } — "Mark as unread" (on) / clear the mark (off: the apps send it when you open the chat). */
  async markUnread(tx: Tx, p: Payload) {
    const r = await this.row(tx, p);
    r.markedUnread = p.on !== false;
    await this.put(tx, r);
  }

  async clearSelected(tx: Tx, p: Payload) {
    if (!Array.isArray(p.chats) || !p.chats.length || p.chats.length > 50) throw badRequest("Select 1 to 50 chats");
    const hidden = await restrictedIds(tx.em, tx.user.id);
    for (const chat of p.chats) {
      if (typeof chat?.id !== "string" || !chat.id.trim()) throw badRequest("Invalid chat");
      const id = chat.id.trim();
      if (hidden.has(id)) throw notFound("Chat");
      await this.clear(tx, { kind: chat.kind, id });
    }
  }

  /** chat.clear { kind, id } — clear a personal chat's or group's history for you only (the others keep theirs). */
  async clear(tx: Tx, p: Payload) {
    const r = await this.row(tx, p);
    r.clearedAt = Date.now();
    if (p.remove === true) {
      r.deletedAt = r.clearedAt;
      r.pinnedAt = null;
      r.folders = [];
      r.archived = false;
      r.mutedUntil = null;
    }
    r.markedUnread = false;
    await this.put(tx, r);
  }

  /** chat.folder { kind, id, folderId, on } — add a chat to one of your folders (on) or take it out (off). */
  async setFolder(tx: Tx, p: Payload) {
    const folder = await this.ownFolder(tx, p.folderId);
    const r = await this.row(tx, p);
    if (p.on === false) r.folders = r.folders.filter((f) => f !== folder.id);
    else if (!r.folders.includes(folder.id)) {
      const n: { n: string }[] = await tx.em.query(`SELECT count(*) AS n FROM chat_prefs WHERE user_id = $1 AND $2 = ANY(folders)`, [tx.user.id, folder.id]);
      if (Number(n[0]?.n ?? 0) >= MAX_FOLDER_CHATS) throw conflict(`A folder holds up to ${MAX_FOLDER_CHATS} chats`);
      r.folders = [...r.folders, folder.id];
    }
    await this.put(tx, r);
  }

  private async ownFolder(tx: Tx, id: unknown) {
    const f = await tx.em.findOne(ChatFolderEntity, { where: { id: str(id, "Folder", 40), userId: tx.user.id } });
    if (!f) throw notFound("Folder");
    return f;
  }

  private folderName(v: unknown) {
    const name = str(v, "Folder name", 200).replace(/\s+/g, " ");
    if ([...name].length > FOLDER_NAME_MAX) throw badRequest(`Folder names can be up to ${FOLDER_NAME_MAX} characters`);
    if (name.toLowerCase() === "all") throw badRequest(`"All" is taken — pick another name`);
    return name;
  }

  /** folder.save { id?, name } — make a folder (at most MAX_FOLDERS) or rename one. Returns its id. */
  async saveFolder(tx: Tx, p: Payload) {
    if (!canUsePersonalChats(tx.user)) throw forbidden("Chat lists are unavailable for your account");
    const name = this.folderName(p.name);
    const mine = await tx.em.find(ChatFolderEntity, { where: { userId: tx.user.id } });
    if (mine.some((f) => f.id !== p.id && f.name.toLowerCase() === name.toLowerCase())) throw conflict("You already have a folder with this name");
    tx.onlyUsers(tx.user.id);
    if (p.id) {
      const f = await this.ownFolder(tx, p.id);
      f.name = name;
      await tx.em.save(f);
      return f.id;
    }
    if (mine.length >= MAX_FOLDERS) throw conflict(`You can have up to ${MAX_FOLDERS} folders`);
    const id = newId("fld");
    await tx.em.insert(ChatFolderEntity, { id, userId: tx.user.id, name, position: Math.max(0, ...mine.map((f) => f.position + 1)), createdAt: Date.now() });
    return id;
  }

  /** folder.delete { id } — the folder goes; its chats stay in your list. */
  async deleteFolder(tx: Tx, p: Payload) {
    const f = await this.ownFolder(tx, p.id);
    tx.onlyUsers(tx.user.id);
    await tx.em.delete(ChatFolderEntity, { id: f.id });
    await tx.em.query(`UPDATE chat_prefs SET folders = array_remove(folders, $2) WHERE user_id = $1 AND $2 = ANY(folders)`, [tx.user.id, f.id]);
    await tx.em.query(`DELETE FROM chat_prefs WHERE user_id = $1 AND pinned_at IS NULL AND cardinality(folders) = 0 AND NOT marked_unread AND cleared_at IS NULL AND deleted_at IS NULL AND NOT archived AND muted_until IS NULL`, [tx.user.id]);
  }
}
