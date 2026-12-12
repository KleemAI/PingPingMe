import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { TS, TS_NULL } from "../transformers";

/**
 * A to-do task. Everyone (team, resellers, customers) keeps their own; team members can also share a task with everyone,
 * which then rings on every phone like a reminder. Dates/times are the creator's wall-clock values (+ their UTC offset).
 */
@Entity("tasks")
export class TaskEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "owner_id", type: "varchar", length: 40 }) ownerId: string;
  @Column({ name: "owner_name", type: "varchar", length: 200 }) ownerName: string;
  /** me | everyone */
  @Index() @Column({ type: "varchar", length: 10, default: "me" }) audience: string;
  @Column({ type: "varchar", length: 200 }) title: string;
  @Column({ type: "text", default: "" }) note: string;
  /** formatted note (safe HTML subset, see common/richtext.ts); `note` is its plain text */
  @Column({ name: "note_html", type: "text", default: "" }) noteHtml: string;
  /**
   * In a locked list: the title, note and formatted note encrypted on the owner's device ("v1.<base64>", see lib/todoLock.ts).
   * Then `title` is only a placeholder and `note` / `noteHtml` are empty — the server can't read the to-do.
   */
  @Column({ type: "text", nullable: true }) enc: string | null;
  @Index() @Column({ name: "list_id", type: "varchar", length: 40, nullable: true }) listId: string | null;
  /** "YYYY-MM-DD" or null (no date) */
  @Column({ name: "due_date", type: "varchar", length: 10, nullable: true }) dueDate: string | null;
  /** "HH:MM" or null (all day → day summary at 8:00) */
  @Column({ name: "due_time", type: "varchar", length: 5, nullable: true }) dueTime: string | null;
  /** creator's getTimezoneOffset() in minutes (India = -330) */
  @Column({ name: "tz_offset", type: "int", default: -330 }) tzOffset: number;
  /** none | daily | weekdays | weekly | monthly | yearly | custom */
  @Column({ type: "varchar", length: 10, default: "none" }) repeat: string;
  @Column({ name: "repeat_every", type: "int", default: 1 }) repeatEvery: number;
  /** day | week | month | year (for "custom") */
  @Column({ name: "repeat_unit", type: "varchar", length: 5, default: "day" }) repeatUnit: string;
  /** day of month the repeating series started on (monthly / yearly keep it, e.g. the 31st → month end) */
  @Column({ name: "anchor_day", type: "smallint", nullable: true }) anchorDay: number | null;
  /** given by someone else: who gave it (the owner must accept it first) */
  @Index() @Column({ name: "assigned_by", type: "varchar", length: 40, nullable: true }) assignedBy: string | null;
  @Column({ name: "assigned_by_name", type: "varchar", length: 200, nullable: true }) assignedByName: string | null;
  /** pending | accepted | declined — own tasks are "accepted" */
  @Column({ type: "varchar", length: 10, default: "accepted" }) status: string;
  @Column({ name: "responded_at", ...TS_NULL }) respondedAt: number | null;
  /** the owner turned this to-do's notifications off (it stays in the list) */
  @Column({ default: false }) muted: boolean;
  /** last time it was marked done (repeating tasks move on instead of closing) — tells the giver */
  @Column({ name: "last_done_at", ...TS_NULL }) lastDoneAt: number | null;
  @Index() @Column({ default: false }) done: boolean;
  @Column({ name: "done_at", ...TS_NULL }) doneAt: number | null;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Column({ name: "updated_at", ...TS }) updatedAt: number;
}

/** A private note, optionally linked to a task. Its lifetime is independent of the task's. */
@Entity("todo_notes")
export class TodoNoteEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "owner_id", type: "varchar", length: 40 }) ownerId: string;
  @Column({ type: "varchar", length: 200 }) title: string;
  @Column({ type: "text", default: "" }) note: string;
  @Column({ name: "note_html", type: "text", default: "" }) noteHtml: string;
  @Column({ type: "text", nullable: true }) enc: string | null;
  @Index() @Column({ name: "task_id", type: "varchar", length: 40, nullable: true }) taskId: string | null;
  @ManyToOne(() => TaskEntity, { onDelete: "SET NULL" })
  @JoinColumn({ name: "task_id" }) task: TaskEntity | null;
  @Column({ name: "updated_at", ...TS }) updatedAt: number;
}

/** A user's own task list ("Work", "Shopping"…). Tasks without a list are in "Default". */
@Entity("task_lists")
export class TaskListEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "owner_id", type: "varchar", length: 40 }) ownerId: string;
  @Column({ type: "varchar", length: 60 }) name: string;
  /** a locked list: its name encrypted on the owner's device (`name` is a placeholder); its to-dos are encrypted too */
  @Column({ type: "text", nullable: true }) enc: string | null;
  @Column({ name: "created_at", ...TS }) createdAt: number;
}

/**
 * The key that locks a user's to-do lists. A random key K is made on the device and kept here only wrapped (encrypted)
 * with a key derived from the user's To-Do password (PBKDF2-SHA256, `iterations`, `salt`). The server never gets the
 * password, K or the derived key: a forgotten To-Do password can be reset by email code, but the locked lists are lost.
 */
@Entity("todo_vaults")
export class TodoVaultEntity {
  @PrimaryColumn({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @Column({ type: "varchar", length: 64 }) salt: string;
  @Column({ type: "int" }) iterations: number;
  @Column({ type: "varchar", length: 64 }) nonce: string;
  @Column({ type: "varchar", length: 200 }) wrapped: string;
  /** a short fingerprint of K: changing the password must keep the same K (the locked lists use it) */
  @Column({ name: "key_id", type: "varchar", length: 64 }) keyId: string;
  /** a backup of K, sealed with the server's key: "forgot password" gets K back with an email code, so nothing is lost */
  @Column({ type: "text", nullable: true }) escrow: string | null;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Column({ name: "updated_at", ...TS }) updatedAt: number;
}
