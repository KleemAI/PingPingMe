import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { Attachment, E2EEnvelope } from "../../common/contract";
import { TS, TS_NULL } from "../transformers";

/**
 * Scheduled messages ("schedule send", like WhatsApp / Telegram): written now, sent by the server at `send_at` through the
 * normal send action of the chat (pm.send, group.send, conv.send, chat.send) as the author — so pushes, live updates and
 * blocking work as for any message. Only the author sees the row until it goes out.
 *
 * state: scheduled → sent (in the same transaction as the message itself, so it goes out exactly once); a repeating one
 *        stays "scheduled" instead, with send_at moved to its next day (same transaction)
 *        scheduled → failed (the send was refused, e.g. you left the group; `error` says why) → scheduled again after an edit
 *        scheduled | failed → cancelled
 */
@Entity("scheduled_messages")
@Index(["state", "sendAt"]) // the worker: what is due next
@Index(["authorId", "state"]) // your list
export class ScheduledMessageEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ name: "author_id", type: "varchar", length: 40 }) authorId: string;
  /** pm | group | conv | chat */
  @Column({ type: "varchar", length: 10 }) kind: string;
  /** pm: the other person's user id · group: group id · conv: conversation id · chat: "" (the customer's own chat) */
  @Column({ name: "target_id", type: "varchar", length: 40, default: "" }) targetId: string;
  @Column({ type: "text", default: "" }) text: string;
  /** end-to-end encrypted (sealed in the app when it was scheduled; text is then empty) */
  @Column({ type: "jsonb", nullable: true }) e2e: E2EEnvelope | null;
  @Column({ type: "jsonb", default: () => "'[]'" }) attachments: Attachment[];
  @Column({ name: "view_once", default: false }) viewOnce: boolean;
  /** conv only: customer | internal (an internal note) */
  @Column({ type: "varchar", length: 10, nullable: true }) audience: string | null;
  @Column({ name: "send_at", ...TS }) sendAt: number;
  @Column({ type: "varchar", length: 12, default: "scheduled" }) state: string;
  @Column({ type: "text", nullable: true }) error: string | null;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Column({ name: "edited_at", ...TS_NULL }) editedAt: number | null;
  /** last time it went out (a repeating one keeps going: this is its latest send) */
  @Column({ name: "sent_at", ...TS_NULL }) sentAt: number | null;
  /** repeats on these weekdays (0 = Sun … 6 = Sat, in `tz`) at the time of day of send_at; null = sends once */
  @Column({ name: "repeat_days", type: "jsonb", nullable: true }) repeat: number[] | null;
  /** the IANA time zone the repeat follows (the author's, when they scheduled it) */
  @Column({ type: "varchar", length: 64, nullable: true }) tz: string | null;
  /** the picked time of day it repeats at (ms after midnight in `tz`), kept apart from send_at so a send moved by a
   *  daylight-saving gap doesn't shift the later ones; null = take it from send_at (rows from before this column) */
  @Column({ name: "repeat_time", type: "int", nullable: true }) repeatTime: number | null;
}
