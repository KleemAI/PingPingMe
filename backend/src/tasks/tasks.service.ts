import { Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "../config/env";
import { MAX_NOTE_HTML, noteText, sanitizeNoteHtml } from "../common/richtext";
import { In, IsNull, Not } from "typeorm";
import type { Broadcast, Task, TaskList, TaskPerson, TodoNote, TodoVault, User } from "../common/contract";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { clean, Payload, newId, oneOf, optStr, str } from "../common/util";
import { isTeam } from "../auth/decorators";
import { BlockEntity, PersonalChatEntity, PersonalMessageEntity, TaskEntity, TaskListEntity, TodoNoteEntity, TodoVaultEntity, UserEntity } from "../database/entities";
import { EmailVerification } from "../auth/email-verification.service";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { blockedBy } from "../people/people.service";
import { acceptsTasks, assignmentChats, assignmentMessage, recordResponse } from "./task-chat";
import { REPEATS, UNITS, epochOf, isDate, isTime, nextDate, occurrences, todayIn, type RepeatRule } from "./recurrence";

const MAX_OPEN = 500; // open tasks per user
const MAX_LISTS = 30;
const DONE_SHOWN = 100; // completed tasks kept in the app's "Completed" section
const DAY_SUMMARY = "08:00"; // all-day tasks ring at 8:00 on their day
const MAX_ASSIGNEES = 50;
const TEAM_ROLES = ["admin", "agent"];
/** a to-do in a locked list: what the server (and reminders, and spoken titles) show instead of its title */
export const LOCKED_TITLE = "🔒 To-Do reminder";
const LOCKED_LIST = "🔒 Locked list";
const MAX_ENC = 600_000; // base64 of JSON { title, note ≤ 2000, noteHtml ≤ 100 000 chars }: up to 3 UTF-8 bytes a char + escapes, × 4/3
/** "v1." + base64 (nonce + secretbox), made on the owner's device */
const encOf = (v: unknown, max = MAX_ENC): string => {
  if (typeof v !== "string" || v.length > max || !/^v1\.[A-Za-z0-9+/]+={0,2}$/.test(v)) throw badRequest("This to-do couldn't be locked — try again");
  return v;
};
const b64 = (v: unknown, field: string, max: number) => {
  if (typeof v !== "string" || !v || v.length > max || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) throw badRequest(`Invalid ${field}`);
  return v;
};

// ---- To-Do key backup: K sealed with a server key (from JWT_SECRET, or TODO_BACKUP_SECRET), so a forgotten To-Do
// password can be replaced with an email code without losing the locked to-dos
const backupKey = () => createHash("sha256").update(`${process.env.TODO_BACKUP_SECRET || env.jwtSecret}:todo-key-backup`).digest();
/** the same fingerprint the apps make (lib/todoLock.ts keyIdOf) */
const keyIdOfRaw = (k: Buffer) => createHash("sha256").update(k).digest().subarray(0, 16).toString("base64");
function sealBackup(k: Buffer) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", backupKey(), iv);
  const ct = Buffer.concat([c.update(k), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64")}`;
}
function openBackup(s: string | null | undefined): Buffer | null {
  if (!s?.startsWith("v1.")) return null;
  try {
    const b = Buffer.from(s.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", backupKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  } catch { return null; }
}
const kindOf = (role: string): TaskPerson["kind"] => (TEAM_ROLES.includes(role) ? "team" : role === "reseller" ? "reseller" : "customer");

const ruleOf = (t: TaskEntity): RepeatRule => ({ repeat: t.repeat as RepeatRule["repeat"], repeatEvery: t.repeatEvery, repeatUnit: t.repeatUnit as RepeatRule["repeatUnit"], anchorDay: t.anchorDay ?? undefined });

/** `own`: the viewer owns it, so they see whether they muted it (the giver never does). */
const toTask = (t: TaskEntity, own = false): Task => clean({
  id: t.id, ownerId: t.ownerId, ownerName: t.ownerName, audience: t.audience as Task["audience"], title: t.title, note: t.note || undefined, noteHtml: t.noteHtml || undefined, enc: t.enc ?? undefined,
  listId: t.listId ?? undefined, dueDate: t.dueDate ?? undefined, dueTime: t.dueTime ?? undefined, tzOffset: t.tzOffset,
  repeat: t.repeat as Task["repeat"], repeatEvery: t.repeatEvery, repeatUnit: t.repeatUnit as Task["repeatUnit"], anchorDay: t.anchorDay ?? undefined,
  assignedBy: t.assignedBy ?? undefined, assignedByName: t.assignedByName ?? undefined, status: (t.status || "accepted") as Task["status"],
  respondedAt: t.respondedAt ?? undefined, lastDoneAt: t.lastDoneAt ?? undefined, muted: own && t.muted ? true : undefined,
  done: t.done, doneAt: t.doneAt ?? undefined, createdAt: t.createdAt, updatedAt: t.updatedAt,
}) as Task;

const toNote = (n: Pick<TodoNoteEntity, "id" | "title" | "note" | "noteHtml" | "enc" | "taskId" | "updatedAt">): TodoNote => ({
  id: n.id, title: n.title, note: n.note || undefined, noteHtml: n.enc ? undefined : n.noteHtml || undefined,
  enc: n.enc ?? undefined, taskId: n.taskId ?? undefined, updatedAt: n.updatedAt,
});

/**
 * To-do tasks like a phone to-do app: title, due date and time, repeat, lists, batch add.
 * Your own tasks are private; a team member can share a task with everyone (it shows for every user and rings on every phone).
 */
@Injectable()
export class TasksService {
  constructor(private readonly uow: UnitOfWork, private readonly codes: EmailVerification) {}

  /**
   * Your tasks (open + recent completed, incl. ones given to you that wait for your OK), tasks shared with everyone by the team,
   * your lists, the to-dos you gave to others, and who you can give one to.
   */
  async forUser(user: User): Promise<{ tasks: Task[]; taskLists: TaskList[]; assignedTasks: Task[]; taskPeople: TaskPerson[]; todoNotes: TodoNote[]; todoVault?: TodoVault }> {
    const em = this.uow.manager;
    const notDeclined = Not("declined");
    const [open, done, shared, lists, given, people, vault, notes] = await Promise.all([
      em.find(TaskEntity, { where: { ownerId: user.id, done: false, status: notDeclined }, order: { createdAt: "ASC" } }),
      em.find(TaskEntity, { where: { ownerId: user.id, done: true, status: notDeclined }, order: { doneAt: "DESC" }, take: DONE_SHOWN }),
      em.find(TaskEntity, { where: { audience: "everyone", done: false, ownerId: Not(user.id) }, order: { createdAt: "ASC" }, take: 200 }),
      em.find(TaskListEntity, { where: { ownerId: user.id }, order: { createdAt: "ASC" } }),
      em.find(TaskEntity, { where: { assignedBy: user.id, ownerId: Not(user.id) }, order: { updatedAt: "DESC" }, take: 200 }),
      em.find(UserEntity, {
        select: { id: true, name: true, role: true },
        where: { active: true, id: Not(user.id) },
        order: { name: "ASC" }, take: 1000,
      }),
      em.findOne(TodoVaultEntity, { where: { userId: user.id } }),
      em.find(TodoNoteEntity, { where: { ownerId: user.id }, order: { updatedAt: "DESC" } }),
    ]);
    return {
      tasks: [...open.map((t) => toTask(t, true)), ...done.map((t) => toTask(t, true)), ...shared.map((t) => toTask(t))],
      taskLists: lists.map((l) => clean({ id: l.id, name: l.name, enc: l.enc ?? undefined, createdAt: l.createdAt }) as TaskList),
      assignedTasks: given.map((t) => toTask(t)),
      taskPeople: people.map((u) => ({ id: u.id, name: u.name, kind: kindOf(u.role) })),
      todoNotes: notes.map(toNote),
      ...(vault ? { todoVault: { salt: vault.salt, iterations: vault.iterations, nonce: vault.nonce, wrapped: vault.wrapped, keyId: vault.keyId, backup: !!vault.escrow } } : {}),
    };
  }

  /**
   * Shared tasks with a time also appear as "reminders for everyone" (the web panel and older app versions use those):
   * the next occurrence of each, from a week ago on. All-day ones use 8:00.
   */
  async sharedAsBroadcasts(): Promise<Broadcast[]> {
    const rows = await this.uow.manager.find(TaskEntity, { where: { audience: "everyone", done: false, dueDate: Not(IsNull()) }, take: 200 });
    const now = Date.now();
    const out: Broadcast[] = [];
    for (const t of rows) {
      if (!t.dueDate) continue;
      const from = todayIn(t.tzOffset, now - 7 * 86_400_000);
      for (const date of occurrences(t.dueDate, ruleOf(t), from, 400)) {
        const at = epochOf(date, t.dueTime ?? DAY_SUMMARY, t.tzOffset);
        if (at < now - 7 * 86_400_000) continue;
        if (t.repeat !== "none" && at < now) continue; // repeating: show the next one
        out.push({ id: `task:${t.id}`, title: t.title, message: t.note || undefined, dueAt: at, createdBy: t.ownerId, createdByName: t.ownerName, createdAt: t.createdAt });
        break;
      }
    }
    return out;
  }

  private async own(tx: Tx, id: unknown) {
    const t = await tx.em.findOne(TaskEntity, { where: { id: String(id ?? "") } });
    if (!t) throw notFound("Task");
    if (t.ownerId === tx.user.id) return t;
    if (t.audience === "everyone" && tx.user.role === "admin") return t; // admins can tidy up shared tasks
    throw t.audience === "everyone" ? forbidden("Only the person who shared it (or an admin) can change it") : notFound("Task");
  }

  private async listOf(tx: Tx, listId: unknown) {
    if (!listId) return null;
    const l = await tx.em.findOne(TaskListEntity, { where: { id: String(listId), ownerId: tx.user.id } });
    if (!l) throw notFound("List");
    return l;
  }

  /** Date, time and repeat fields (shared by save and batch). */
  private when(p: Payload) {
    const dueDate = p.dueDate ? String(p.dueDate) : null;
    if (dueDate && !isDate(dueDate)) throw badRequest("Pick a valid date");
    const dueTime = p.dueTime ? String(p.dueTime) : null;
    if (dueTime && !isTime(dueTime)) throw badRequest("Pick a valid time");
    if (dueTime && !dueDate) throw badRequest("Pick a date for the time");
    const repeat = p.repeat ? oneOf(p.repeat, REPEATS, "repeat") : "none";
    if (repeat !== "none" && !dueDate) throw badRequest("Pick a start date for a repeating task");
    const repeatEvery = repeat === "custom" ? Math.floor(Number(p.repeatEvery ?? 1)) : 1;
    if (repeat === "custom" && !(repeatEvery >= 1 && repeatEvery <= 365)) throw badRequest("Repeat every 1–365");
    const repeatUnit = repeat === "custom" ? oneOf(p.repeatUnit ?? "day", UNITS, "repeat unit") : "day";
    const tz = Number(p.tzOffset ?? -330);
    const tzOffset = Number.isInteger(tz) && tz >= -840 && tz <= 840 ? tz : -330;
    const anchorDay = dueDate && repeat !== "none" ? Number(dueDate.slice(8, 10)) : null;
    return { dueDate, dueTime, repeat, repeatEvery, repeatUnit, tzOffset, anchorDay };
  }

  /** task.save { id?, title, note?, dueDate?, dueTime?, repeat?, repeatEvery?, repeatUnit?, listId?, audience?, tzOffset } */
  async save(tx: Tx, p: Payload) {
    const audience = p.audience ? oneOf(p.audience, ["me", "everyone"] as const, "who it's for") : "me";
    if (audience === "everyone" && !isTeam(tx.user)) throw forbidden("Only our team can share tasks with everyone");
    const list = audience === "everyone" ? null : await this.listOf(tx, p.listId);
    const giving = !p.id && Array.isArray(p.assignees) && p.assignees.length > 0;
    // a locked list holds only the owner's own to-dos, encrypted on their device; any other own to-do can be locked by itself
    const giveOthers = giving && (p.assignees as unknown[]).some((x) => String(x) !== tx.user.id);
    if (list?.enc && giveOthers) throw badRequest("A to-do you give to others can't go in a locked list");
    if (p.enc !== undefined && (giveOthers || audience === "everyone")) throw badRequest("Only your own to-dos can be locked");
    if (p.enc !== undefined && !(await tx.em.count(TodoVaultEntity, { where: { userId: tx.user.id } }))) throw badRequest("Create a To-Do password first");
    const enc = list?.enc || p.enc !== undefined ? encOf(p.enc) : null;
    // a formatted note comes as HTML: keep only the safe subset, and its plain text as `note`
    const noteHtml = enc ? "" : p.noteHtml !== undefined ? sanitizeNoteHtml(p.noteHtml) : undefined;
    if (!enc && typeof p.noteHtml === "string" && p.noteHtml.length > MAX_NOTE_HTML) throw badRequest("The note is too long");
    const fields = {
      title: enc ? LOCKED_TITLE : str(p.title, "What is to be done?", 200),
      note: enc ? "" : noteHtml !== undefined ? noteText(noteHtml).slice(0, 2000) : optStr(p.note, 2000) ?? "",
      noteHtml: noteHtml ?? "", enc,
      listId: list?.id ?? null, audience, ...this.when(p),
    };
    const now = Date.now();
    if (giving) return this.give(tx, p, fields, now);
    if (p.id) {
      const t = await this.own(tx, p.id);
      if (t.ownerId !== tx.user.id && (enc || t.enc)) throw badRequest("Only the owner can change a to-do in a locked list");
      if (t.ownerId !== tx.user.id) fields.listId = t.listId; // an admin editing someone's shared task keeps their list
      if (enc && t.assignedBy) throw badRequest("A to-do someone gave you can't be locked");
      // the web edits the plain note: an unchanged note keeps its formatting (and photos)
      if (!enc && noteHtml === undefined && t.noteHtml && fields.note === t.note) Object.assign(fields, { noteHtml: t.noteHtml });
      Object.assign(t, fields, { updatedAt: now });
      await tx.em.save(t);
      return t.id;
    }
    if ((await tx.em.count(TaskEntity, { where: { ownerId: tx.user.id, done: false } })) >= MAX_OPEN) throw conflict(`You have ${MAX_OPEN} open tasks — finish or delete some first`);
    const id = newId("tk");
    await tx.em.insert(TaskEntity, { id, ownerId: tx.user.id, ownerName: tx.user.name, ...fields, done: false, doneAt: null, createdAt: now, updatedAt: now });
    return id;
  }

  /**
   * task.save { …, assignees: [userId…] } — give the to-do to one or more people (you can include yourself).
   * Each assignee gets their own copy and a chat card. Only the recipient can opt into automatic acceptance.
   */
  private async give(tx: Tx, p: Payload, fields: Record<string, unknown>, now: number) {
    if (fields.audience === "everyone") throw badRequest("Pick people or everyone, not both");
    const ids = [...new Set((p.assignees as unknown[]).map(String))];
    if (ids.length > MAX_ASSIGNEES) throw badRequest(`Up to ${MAX_ASSIGNEES} people at a time`);
    const others = ids.filter((id) => id !== tx.user.id);
    const users = others.length ? await tx.em.find(UserEntity, { where: { id: In(others), active: true } }) : [];
    if (users.length !== others.length) throw notFound("Person");
    // someone who blocked you in chats can't get your to-dos (neutral: they aren't named as blocking)
    const blocks = others.length ? await tx.em.find(BlockEntity, {
      select: { blockerId: true, blockedId: true },
      where: [{ blockerId: In(others), blockedId: tx.user.id }, { blockerId: tx.user.id, blockedId: In(others) }],
    }) : [];
    const refused = users.find(u => blocks.some(b => b.blockerId === u.id));
    if (refused) throw forbidden(`${refused.name} can't get this to-do`);
    if (blocks.length) throw forbidden("Unblock this person before sending a to-do");
    const out: string[] = [];
    if (ids.includes(tx.user.id)) {
      const id = newId("tk");
      await tx.em.insert(TaskEntity, { id, ownerId: tx.user.id, ownerName: tx.user.name, ...fields, done: false, doneAt: null, createdAt: now, updatedAt: now });
      out.push(id);
    }
    if (!users.length) return out;
    const full = await tx.em.createQueryBuilder(TaskEntity, "t").select("t.ownerId", "owner")
      .where("t.ownerId IN (:...others) AND t.done = false AND t.status != 'declined'", { others })
      .groupBy("t.ownerId").having("COUNT(*) >= :limit", { limit: MAX_OPEN }).getRawOne<{ owner: string }>();
    if (full) throw conflict(`${users.find(u => u.id === full.owner)?.name ?? "This person"} has too many open tasks`);

    const chats = await assignmentChats(tx, tx.user.id, others, now);
    const copies = users.map((u) => {
      const automatic = acceptsTasks(chats.get(u.id)!, u.id);
      return tx.em.create(TaskEntity, {
        id: newId("tk"), ownerId: u.id, ownerName: u.name, ...fields, listId: null, audience: "me",
        assignedBy: tx.user.id, assignedByName: tx.user.name, status: automatic ? "accepted" : "pending",
        respondedAt: automatic ? now : null, done: false, doneAt: null, createdAt: now, updatedAt: now,
      });
    });
    await tx.em.insert(TaskEntity, copies);
    await tx.em.insert(PersonalMessageEntity, copies.map(t => assignmentMessage(chats.get(t.ownerId)!, t)));
    const existingIds = [...chats.values()].filter(c => c.lastMessageAt < now).map(c => c.id);
    if (existingIds.length) await tx.em.update(PersonalChatEntity, { id: In(existingIds) }, { lastMessageAt: now });
    tx.onlyUsers(tx.user.id, ...others);
    return [...out, ...copies.map(t => t.id)];
  }

  /** task.respond { id, accept } — accept or decline a to-do someone gave you. */
  async respond(tx: Tx, p: Payload) {
    const t = await tx.em.findOne(TaskEntity, { where: { id: String(p.id ?? ""), ownerId: tx.user.id } });
    if (!t) throw notFound("Task");
    if (t.status !== "pending") throw conflict(t.status === "accepted" ? "Already accepted" : "Already declined");
    if (!t.assignedBy || typeof p.accept !== "boolean") throw badRequest("Choose Accept or Decline");
    if (p.accept && await blockedBy(tx.em, tx.user.id, t.assignedBy)) throw forbidden("Unblock this person before accepting their to-do");
    const status = p.accept ? "accepted" : "declined";
    t.status = status;
    const now = Date.now();
    await tx.em.update(TaskEntity, t.id, { status, respondedAt: now, updatedAt: now });
    await recordResponse(tx, t, status);
    return status;
  }

  /** task.mute { id, muted } — turn a to-do's notifications off or back on. It stays in your list; the giver sees no change. */
  async mute(tx: Tx, p: Payload) {
    const t = await tx.em.findOne(TaskEntity, { where: { id: String(p.id ?? ""), ownerId: tx.user.id } });
    if (!t) throw notFound("Task");
    if (t.status === "pending") throw conflict("Accept this to-do first");
    t.muted = p.muted !== false;
    await tx.em.save(t); // updatedAt stays: muting is not a change the giver should see
    return t.muted;
  }

  /** task.batch { titles: string[] | "line 1\nline 2", dueDate?, listId?, tzOffset } — "Add in batch mode" (own tasks). */
  async batch(tx: Tx, p: Payload) {
    const list = await this.listOf(tx, p.listId);
    const listId = list?.id ?? null;
    // a locked list: { encs: ["v1.…"] } — each line encrypted on the device
    const encs = list?.enc ? (Array.isArray(p.encs) ? p.encs.map((e) => encOf(e, 4000)) : []) : null;
    if (!list?.enc && p.encs !== undefined) throw badRequest("Only to-dos in a locked list are encrypted");
    const raw = encs ? [] : Array.isArray(p.titles) ? p.titles.map(String) : String(p.titles ?? "").split(/\r?\n/);
    const titles = encs ? encs.map(() => LOCKED_TITLE) : raw.map((s) => s.trim()).filter(Boolean);
    if (!titles.length) throw badRequest("Write one task per line");
    if (titles.length > 50) throw badRequest("Up to 50 tasks at a time");
    if (titles.some((t) => t.length > 200)) throw badRequest("Keep each task under 200 characters");
    const { dueDate, tzOffset } = this.when({ dueDate: p.dueDate, tzOffset: p.tzOffset });
    const open = await tx.em.count(TaskEntity, { where: { ownerId: tx.user.id, done: false } });
    if (open + titles.length > MAX_OPEN) throw conflict(`You can have up to ${MAX_OPEN} open tasks`);
    const now = Date.now();
    const ids: string[] = [];
    for (const [i, title] of titles.entries()) {
      const id = newId("tk");
      ids.push(id);
      await tx.em.insert(TaskEntity, {
        id, ownerId: tx.user.id, ownerName: tx.user.name, audience: "me", title, note: "", enc: encs?.[i] ?? null, listId, dueDate, dueTime: null, tzOffset, anchorDay: null,
        repeat: "none", repeatEvery: 1, repeatUnit: "day", done: false, doneAt: null, createdAt: now + i, updatedAt: now + i,
      });
    }
    return ids;
  }

  /** task.done { id, done } — a repeating task moves to its next date instead of closing. */
  async done(tx: Tx, p: Payload) {
    const t = await this.own(tx, p.id);
    const done = p.done !== false;
    const now = Date.now();
    if (t.status === "pending") throw conflict("Accept this to-do first");
    if (done) t.lastDoneAt = now;
    if (done && t.repeat !== "none" && t.dueDate) {
      t.dueDate = nextDate(t.dueDate, ruleOf(t)) ?? t.dueDate;
      t.updatedAt = now;
      await tx.em.save(t);
      return { next: t.dueDate };
    }
    t.done = done;
    t.doneAt = done ? now : null;
    t.updatedAt = now;
    await tx.em.save(t);
    return { next: null };
  }

  /** task.delete { id } */
  async remove(tx: Tx, p: Payload) {
    const given = await tx.em.findOne(TaskEntity, { where: { id: String(p.id ?? ""), assignedBy: tx.user.id } });
    const t = given && given.ownerId !== tx.user.id ? given : await this.own(tx, p.id); // the giver can take it back
    if (t.assignedBy && t.status !== "declined") await recordResponse(tx, t, "withdrawn");
    await tx.em.delete(TaskEntity, { id: t.id });
  }

  /** task.clearDone — delete your completed tasks. */
  async clearDone(tx: Tx) {
    await tx.em.delete(TaskEntity, { ownerId: tx.user.id, done: true, enc: IsNull() });
  }

  async saveNote(tx: Tx, p: Payload) {
    const ownerId = tx.user.id;
    const existing = p.id ? await tx.em.findOne(TodoNoteEntity, { where: { id: String(p.id), ownerId } }) : null;
    if (p.id && !existing) throw notFound("Note");
    if (existing && p.updatedAt !== existing.updatedAt) throw conflict("This note changed on another device. Reopen it and try again.");
    if (!existing && await tx.em.count(TodoNoteEntity, { where: { ownerId } }) >= MAX_OPEN) throw badRequest("You have reached the note limit");
    const enc = p.enc == null ? null : encOf(p.enc);
    if (enc) {
      const vault = await tx.em.findOne(TodoVaultEntity, { where: { userId: ownerId } });
      if (!vault || vault.keyId !== p.keyId) throw conflict("Unlock with your current To-Do password and save again");
    }
    const taskId = existing ? existing.taskId : optStr(p.taskId, 40);
    if (taskId && !existing && !await tx.em.exists(TaskEntity, { where: { id: taskId, ownerId, enc: IsNull() } })) throw notFound("Task");
    const title = enc ? "Locked note" : optStr(p.title, 200) ?? "";
    const note = enc ? "" : optStr(p.note, 2000) ?? "";
    if (!title && !note) throw badRequest("Enter a title or some note text");
    let noteHtml = "";
    if (!enc && typeof p.noteHtml === "string") {
      if (p.noteHtml.length > MAX_NOTE_HTML) throw badRequest("The formatted note is too long");
      noteHtml = sanitizeNoteHtml(p.noteHtml);
      if (p.noteHtml.trim() && !noteHtml) throw badRequest("The formatted note couldn't be saved");
    } else if (!enc && existing?.note === note) {
      // Older clients can update the title without stripping the existing formatting.
      noteHtml = existing.noteHtml;
    }
    const fields = {
      title,
      note,
      noteHtml,
      enc,
      updatedAt: Date.now(),
    };
    const id = existing?.id ?? newId("tn");
    if (existing) await tx.em.update(TodoNoteEntity, { id, ownerId }, fields);
    else await tx.em.insert(TodoNoteEntity, { id, ownerId, taskId, ...fields });
    tx.onlyUsers(ownerId);
    return toNote({ id, taskId, ...fields });
  }

  async deleteNote(tx: Tx, p: Payload) {
    const result = await tx.em.delete(TodoNoteEntity, { id: String(p.id ?? ""), ownerId: tx.user.id });
    if (!result.affected) throw notFound("Note");
    tx.onlyUsers(tx.user.id);
  }

  /** list.save { id?, name } — a locked list is renamed with { id, enc } (its name encrypted on the device). */
  async saveList(tx: Tx, p: Payload) {
    if (p.id) {
      const l = await tx.em.findOne(TaskListEntity, { where: { id: String(p.id), ownerId: tx.user.id } });
      if (l?.enc) {
        l.enc = encOf(p.enc, 1000);
        await tx.em.save(l);
        return l.id;
      }
    }
    const name = str(p.name, "List name", 60);
    const taken = await tx.em.findOne(TaskListEntity, { where: { ownerId: tx.user.id, name } });
    if (taken && taken.id !== p.id) throw conflict("You already have a list with this name");
    if (p.id) {
      const l = await tx.em.findOne(TaskListEntity, { where: { id: String(p.id), ownerId: tx.user.id } });
      if (!l) throw notFound("List");
      l.name = name;
      await tx.em.save(l);
      return l.id;
    }
    if ((await tx.em.count(TaskListEntity, { where: { ownerId: tx.user.id } })) >= MAX_LISTS) throw conflict(`Up to ${MAX_LISTS} lists`);
    const id = newId("tl");
    await tx.em.insert(TaskListEntity, { id, ownerId: tx.user.id, name, createdAt: Date.now() });
    return id;
  }

  /** list.delete { id } — its tasks move to Default; a locked list's to-dos are deleted with it (they stay encrypted). */
  async deleteList(tx: Tx, p: Payload) {
    const l = await tx.em.findOne(TaskListEntity, { where: { id: String(p.id ?? ""), ownerId: tx.user.id } });
    if (!l) throw notFound("List");
    if (l.enc) await tx.em.delete(TaskEntity, { ownerId: tx.user.id, listId: l.id });
    else await tx.em.update(TaskEntity, { ownerId: tx.user.id, listId: l.id }, { listId: null });
    await tx.em.delete(TaskListEntity, { id: l.id });
  }

  /** The wrapped key the device sent (made and wrapped there — the To-Do password never comes here). */
  private vaultFields(p: Payload) {
    const v = (p.vault ?? {}) as Payload;
    const iterations = Math.floor(Number(v.iterations));
    if (!(iterations >= 100_000 && iterations <= 5_000_000)) throw badRequest("Invalid iterations");
    return { salt: b64(v.salt, "salt", 64), iterations, nonce: b64(v.nonce, "nonce", 64), wrapped: b64(v.wrapped, "key", 200), keyId: b64(v.keyId, "key id", 64) };
  }

  /** The raw key K the device sent for the backup: it must be the key of this vault (its fingerprint). */
  private rawKey(p: Payload, keyId: string) {
    const k = Buffer.from(b64(p.key, "key", 64), "base64");
    if (k.length !== 32 || keyIdOfRaw(k) !== keyId) throw badRequest("This key doesn't match your To-Do password");
    return k;
  }

  /** todo.password.create { vault, key } — the first To-Do password (no email code needed: nothing is locked yet). */
  async createVault(tx: Tx, p: Payload) {
    const fields = this.vaultFields(p);
    if (await tx.em.count(TodoVaultEntity, { where: { userId: tx.user.id } })) throw conflict("You already have a To-Do password");
    const escrow = p.key !== undefined ? sealBackup(this.rawKey(p, fields.keyId)) : null;
    const now = Date.now();
    await tx.em.insert(TodoVaultEntity, { userId: tx.user.id, ...fields, escrow, createdAt: now, updatedAt: now });
    return true;
  }

  /** todo.password.backup { key } — back up the key of a password made before backups existed (sent after an unlock). */
  async backupVault(tx: Tx, p: Payload) {
    const vault = await tx.em.findOne(TodoVaultEntity, { where: { userId: tx.user.id } });
    if (!vault) throw badRequest("Create a To-Do password first");
    vault.escrow = sealBackup(this.rawKey(p, vault.keyId));
    vault.updatedAt = Date.now();
    await tx.em.save(vault);
    return true;
  }

  /**
   * todo.password.recover { code } — forgot the To-Do password: the email code gets the key back from the backup (outside
   * the write transaction). No backup (an old password) = { backup: false }, checked before the code so it isn't used up.
   */
  async recoverKey(user: User, p: Payload) {
    const em = this.uow.manager;
    const vault = await em.findOne(TodoVaultEntity, { where: { userId: user.id } });
    if (!vault) throw badRequest("Create a To-Do password first");
    const k = openBackup(vault.escrow);
    if (!k || keyIdOfRaw(k) !== vault.keyId) return { backup: false };
    const u = await em.findOne(UserEntity, { where: { id: user.id } });
    if (!u) throw notFound("User");
    await this.codes.check(u, p.code, "todo");
    return { backup: true, key: k.toString("base64") };
  }

  /** todo.password.rewrap { key, vault } — the recovered key wrapped with a new password: same key, nothing deleted. */
  async rewrapVault(tx: Tx, p: Payload) {
    const fields = this.vaultFields(p);
    const old = await tx.em.findOne(TodoVaultEntity, { where: { userId: tx.user.id } });
    if (!old) throw badRequest("Create a To-Do password first");
    const k = this.rawKey(p, old.keyId); // only someone holding the key (from recover) can do this
    if (fields.keyId !== old.keyId) throw badRequest("This key doesn't match your To-Do password");
    Object.assign(old, fields, { escrow: sealBackup(k), updatedAt: Date.now() });
    await tx.em.save(old);
    return true;
  }

  /**
   * todo.password.code — email a 6-digit code to change or reset the To-Do password. Runs outside the write transaction
   * (ActionsService), so sending the email doesn't hold up everyone else's writes.
   */
  async sendCode(user: User) {
    const em = this.uow.manager;
    const u = await em.findOne(UserEntity, { where: { id: user.id } });
    if (!u) throw notFound("User");
    if (!(await em.count(TodoVaultEntity, { where: { userId: u.id } }))) throw badRequest("Create a To-Do password first");
    const r = await this.codes.send(u, "todo");
    return { email: u.email, ...r };
  }

  /**
   * Before todo.password.change / .reset (outside the write transaction): the payload is checked first, then the email
   * code — so a wrong current password doesn't use the code up.
   */
  async checkCode(user: User, type: string, p: Payload) {
    const em = this.uow.manager;
    const fields = this.vaultFields(p);
    const vault = await em.findOne(TodoVaultEntity, { where: { userId: user.id } });
    if (!vault) throw badRequest("Create a To-Do password first");
    const u = await em.findOne(UserEntity, { where: { id: user.id } });
    if (!u) throw notFound("User");
    await this.codes.check(u, p.code, "todo");
  }

  /**
   * todo.password.reset { code, vault } — forgot the To-Do password: a new key and password after the email code
   * (checkCode). The old key is gone, so every locked list and its to-dos are deleted (nobody can open them any more).
   */
  async resetVault(tx: Tx, p: Payload) {
    const fields = this.vaultFields(p);
    const old = await tx.em.findOne(TodoVaultEntity, { where: { userId: tx.user.id } });
    if (!old) throw badRequest("Create a To-Do password first");
    const locked = await tx.em.find(TaskListEntity, { where: { ownerId: tx.user.id, enc: Not(IsNull()) } });
    const lockedNotes = { ownerId: tx.user.id, enc: Not(IsNull()) };
    if (p.deleteLockedNotes !== true && await tx.em.exists(TodoNoteEntity, { where: lockedNotes }))
      throw badRequest("Setting a new password deletes your locked notes. Confirm in the updated app first.");
    // locked data can't be opened with a new password, so it goes — only when the person agreed to that in the app
    if (p.deleteLocked !== true && (locked.length || (await tx.em.count(TaskEntity, { where: { ownerId: tx.user.id, enc: Not(IsNull()) } }))))
      throw badRequest("Setting a new password deletes your locked to-dos — confirm that first");
    if (locked.length) {
      await tx.em.delete(TaskEntity, { ownerId: tx.user.id, listId: In(locked.map((l) => l.id)) });
      await tx.em.delete(TaskListEntity, { id: In(locked.map((l) => l.id)) });
    }
    await tx.em.delete(TaskEntity, { ownerId: tx.user.id, enc: Not(IsNull()) }); // any left over
    if (p.deleteLockedNotes === true) await tx.em.delete(TodoNoteEntity, lockedNotes);
    Object.assign(old, fields, { escrow: p.key !== undefined ? sealBackup(this.rawKey(p, fields.keyId)) : null, updatedAt: Date.now() });
    await tx.em.save(old);
    return { deletedLists: locked.length };
  }

  /**
   * The list's to-dos (own) and what the device sent for each: every open one must be there. Old completed ones the app
   * no longer has (beyond the last DONE_SHOWN) can't be converted on the device, so they're deleted.
   */
  private async listTasks(tx: Tx, listId: string, items: unknown) {
    if (!Array.isArray(items) || items.length > 5_000) throw badRequest("Invalid to-dos");
    const all = await tx.em.find(TaskEntity, { where: { ownerId: tx.user.id, listId } });
    const sent = new Map((items as Record<string, unknown>[]).map((x) => [String(x?.id ?? ""), x ?? {}]));
    const rows = all.filter((t) => sent.has(t.id));
    if (rows.length !== sent.size || all.some((t) => !t.done && !sent.has(t.id))) throw conflict("This list just changed — try again");
    const old = all.filter((t) => !sent.has(t.id)).map((t) => t.id);
    if (old.length) await tx.em.delete(TaskEntity, { id: In(old) });
    return { rows, sent };
  }

  /**
   * list.lock { id, enc, tasks: [{ id, enc }] } — lock a list: its name and every to-do in it, encrypted on the device,
   * replace the readable ones (title → placeholder, note emptied). Needs a To-Do password first (todo.password.create). A to-do can also be locked by itself: task.save with `enc`.
   */
  async lockList(tx: Tx, p: Payload) {
    const l = await this.listOf(tx, p.id);
    if (!l) throw notFound("List");
    if (l.enc) throw conflict("This list is already locked");
    if (!(await tx.em.count(TodoVaultEntity, { where: { userId: tx.user.id } }))) throw badRequest("Create a To-Do password first");
    const { rows, sent } = await this.listTasks(tx, l.id, p.tasks);
    if (rows.some((t) => t.assignedBy)) throw badRequest("Move the to-dos given to you out of this list first");
    const encs = rows.map((t) => encOf(sent.get(t.id)!.enc));
    Object.assign(l, { enc: encOf(p.enc, 1000), name: LOCKED_LIST });
    await tx.em.save(l);
    for (const [i, t] of rows.entries()) {
      Object.assign(t, { enc: encs[i], title: LOCKED_TITLE, note: "", noteHtml: "" });
      await tx.em.save(t);
    }
    return l.id;
  }

  /** list.unlock { id, name, tasks: [{ id, title, note?, noteHtml? }] } — remove a list's lock: everything readable again. */
  async unlockList(tx: Tx, p: Payload) {
    const l = await this.listOf(tx, p.id);
    if (!l) throw notFound("List");
    if (!l.enc) throw conflict("This list isn't locked");
    const name = str(p.name, "List name", 60);
    const taken = await tx.em.findOne(TaskListEntity, { where: { ownerId: tx.user.id, name } });
    const { rows, sent } = await this.listTasks(tx, l.id, p.tasks);
    const plain = rows.map((t) => {
      const x = sent.get(t.id)!;
      if (typeof x.noteHtml === "string" && x.noteHtml.length > MAX_NOTE_HTML) throw badRequest("A note is too long");
      const noteHtml = typeof x.noteHtml === "string" && x.noteHtml ? sanitizeNoteHtml(x.noteHtml) : "";
      return { enc: null, title: str(x.title, "What is to be done?", 200), note: noteHtml ? noteText(noteHtml).slice(0, 2000) : optStr(x.note, 2000) ?? "", noteHtml };
    });
    if (rows.some((t) => t.enc && String(sent.get(t.id)!.title ?? "").trim() === LOCKED_TITLE)) throw badRequest("A to-do in this list couldn't be opened — the lock wasn't removed");
    let free = name;
    for (let n = 2; taken && taken.id !== l.id; n++) {
      free = `${name.slice(0, 50)} (${n})`;
      const clash = await tx.em.findOne(TaskListEntity, { where: { ownerId: tx.user.id, name: free } });
      if (!clash || clash.id === l.id) break;
    }
    Object.assign(l, { enc: null, name: free });
    await tx.em.save(l);
    for (const [i, t] of rows.entries()) {
      Object.assign(t, plain[i]);
      await tx.em.save(t);
    }
    return l.id;
  }
}

