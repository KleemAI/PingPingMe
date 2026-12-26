import { In } from "typeorm";
import type { TaskChatCard } from "../common/contract";
import { newId } from "../common/util";
import { expiryFor } from "../conversations/disappearing";
import { PersonalChatEntity, PersonalMessageEntity, TaskEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";
import { pair } from "../people/people.service";

// Task assignments are made outside the chat. Bringing it to the top must not mark unrelated messages read.
export async function assignmentChats(tx: Tx, sender: string, recipients: string[], now: number) {
  const chats = new Map<string, PersonalChatEntity>();
  if (!recipients.length) return chats;
  const existing = await tx.em.find(PersonalChatEntity, { where: [
    { userA: sender, userB: In(recipients) }, { userA: In(recipients), userB: sender },
  ] });
  for (const c of existing) chats.set(c.userA === sender ? c.userB : c.userA, c);
  const created: PersonalChatEntity[] = [];
  for (const id of recipients) {
    if (chats.has(id)) continue;
    const c = tx.em.create(PersonalChatEntity, {
      id: newId("pc"), ...pair(sender, id), createdAt: now, lastMessageAt: now,
    });
    created.push(c);
    chats.set(id, c);
  }
  if (created.length) await tx.em.insert(PersonalChatEntity, created);
  return chats;
}

export const acceptsTasks = (chat: PersonalChatEntity, recipient: string) =>
  !!(chat.userA === recipient ? chat.autoTasksA : chat.autoTasksB);

// Stable key gives updates an indexed lookup, including after the task is removed from the list.
const cardId = (taskId: string) => `pm_${taskId}`;
const preview = (c: TaskChatCard) =>
  [`To-do · ${c.title}`, c.dueDate && [c.dueDate, c.dueTime].filter(Boolean).join(" "), c.status].filter(Boolean).join(" · ");

export function assignmentMessage(chat: PersonalChatEntity, t: TaskEntity) {
  const taskCard: TaskChatCard = {
    id: t.id, title: t.title, dueDate: t.dueDate ?? undefined, dueTime: t.dueTime ?? undefined, tzOffset: t.tzOffset,
    status: t.status as TaskChatCard["status"], automatic: t.status === "accepted" || undefined,
  };
  return {
    id: cardId(t.id), authorId: t.assignedBy!, chatId: chat.id, taskCard, text: preview(taskCard),
    attachments: [], createdAt: t.createdAt, expiresAt: expiryFor(chat, t.createdAt),
  };
}

export async function recordResponse(tx: Tx, t: TaskEntity, status: "accepted" | "declined" | "withdrawn") {
  if (!t.assignedBy) return;
  const id = cardId(t.id);
  const message = await tx.em.findOneBy(PersonalMessageEntity, { id, authorId: t.assignedBy });
  let chatId = message?.chatId;
  if (message?.taskCard && !message.deletedAt) {
    const taskCard = { ...message.taskCard, status };
    await tx.em.update(PersonalMessageEntity, id, { taskCard, text: preview(taskCard) });
  } else if (!message && status !== "withdrawn") {
    // A request created before chat cards existed can still be answered from the to-do list.
    const chats = await assignmentChats(tx, t.assignedBy, [t.ownerId], t.createdAt);
    const chat = chats.get(t.ownerId)!;
    const entry = assignmentMessage(chat, t);
    delete entry.taskCard.automatic;
    await tx.em.insert(PersonalMessageEntity, entry);
    chatId = chat.id;
  }
  if (status === "accepted" && chatId) {
    const ownerIsA = t.ownerId < t.assignedBy;
    await tx.em.update(PersonalChatEntity, { id: chatId, ...pair(t.ownerId, t.assignedBy) },
      ownerIsA ? { autoTasksA: true } : { autoTasksB: true });
  }
  tx.onlyUsers(t.ownerId, t.assignedBy);
}
