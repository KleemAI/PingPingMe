import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import { TS, TS_NULL } from "../transformers";

/**
 * Chat folders (like Telegram): your own named folders of chats. Only you see them; they sync between your devices.
 * At most MAX_FOLDERS each, names up to FOLDER_NAME_MAX characters (see people/chat-prefs.service.ts).
 */
@Entity("chat_folders")
@Index(["userId", "position"])
export class ChatFolderEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @Column({ type: "varchar", length: 40 }) name: string;
  /** tab order (lowest first) */
  @Column({ type: "int", default: 0 }) position: number;
  @Column({ name: "created_at", ...TS }) createdAt: number;
}

/**
 * One person's settings for one chat in their chat list: pinned to the top, in folders, marked unread, history cleared.
 * kind: pm (personal chat id) | group (group id) | conv (team inbox conversation id). A row with nothing set is deleted.
 */
@Entity("chat_prefs")
export class ChatPrefEntity {
  @Column({ name: "muted_until", ...TS_NULL }) mutedUntil: number | null;
  @Column({ type: "boolean", default: false }) archived: boolean;
  @PrimaryColumn({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @PrimaryColumn({ type: "varchar", length: 10 }) kind: string;
  @PrimaryColumn({ name: "chat_id", type: "varchar", length: 40 }) chatId: string;
  /** pinned to the top of your list (newest pin first); null = not pinned */
  @Column({ name: "pinned_at", ...TS_NULL }) pinnedAt: number | null;
  /** folder ids this chat is in (yours only) */
  @Column({ type: "text", array: true, default: () => "'{}'" }) folders: string[];
  /** "Mark as unread": shows an unread dot until you open the chat again */
  @Column({ name: "marked_unread", default: false }) markedUnread: boolean;
  /** "Clear history" (personal chats and groups, only for you): messages up to this moment no longer show */
  @Column({ name: "deleted_at", ...TS_NULL }) deletedAt: number | null;
  @Column({ name: "cleared_at", ...TS_NULL }) clearedAt: number | null;
}
