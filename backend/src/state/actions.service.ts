import { checkContactAccess } from "../contacts/visibility";
import { Injectable } from "@nestjs/common";
import type { User } from "../common/contract";
import { AppError } from "../common/errors";
import type { Payload } from "../common/util";
import { isTeam } from "../auth/decorators";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { LIMITS } from "../security/limits";
import { RateLimiter } from "../security/rate-limiter.service";
import { CasesService } from "../cases/cases.service";
import { ContactsService } from "../contacts/contacts.service";
import { ConversationsService } from "../conversations/conversations.service";
import { OrdersService } from "../orders/orders.service";
import { QuotesService } from "../orders/quotes.service";
import { PortalService } from "../portal/portal.service";
import { RequestsService } from "../requests/requests.service";
import { ResellersService } from "../resellers/resellers.service";
import { SettingsService } from "../settings/settings.service";
import { UsersService } from "../users/users.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { P2PService } from "../p2p/p2p.service";
import { requireMarketAccess } from "../p2p/cancellation-limits";
import { faceCameraEnabled, faceSimulationEnabled, simulateFace } from "../p2p/face-simulation";
import { cameraCheck } from "../p2p/face-camera";
import { PeopleService } from "../people/people.service";
import { GroupsService } from "../people/groups.service";
import { CommunitiesService } from "../people/communities.service";
import { openViewOnce } from "../conversations/disappearing";
import { CatalogService } from "../catalog/catalog.service";
import { CustomerService } from "../customer/customer.service";
import { BroadcastsService } from "../broadcasts/broadcasts.service";
import { TasksService } from "../tasks/tasks.service";
import { ScheduledService } from "../people/scheduled.service";
import { ChatPrefsService } from "../people/chat-prefs.service";
import { checkUsername, claimUsername, isUniqueViolation } from "../users/username";

type Handler = (tx: Tx, p: Payload) => Promise<unknown>;

/**
 * Command endpoint used by the web and mobile apps: POST /actions { type, payload }.
 * Each command runs in one database transaction and is permission-checked on the server.
 * The REST routes in each module call these same commands.
 */
@Injectable()
export class ActionsService {
  readonly team: Record<string, Handler>;
  readonly reseller: Record<string, Handler>;
  readonly customer: Record<string, Handler>;

  constructor(
    private readonly uow: UnitOfWork,
    private readonly limiter: RateLimiter,
    conversations: ConversationsService,
    contacts: ContactsService,
    requests: RequestsService,
    resellers: ResellersService,
    quotes: QuotesService,
    orders: OrdersService,
    cases: CasesService,
    workspace: WorkspaceService,
    settings: SettingsService,
    users: UsersService,
    portal: PortalService,
    p2p: P2PService,
    catalog: CatalogService,
    customer: CustomerService,
    broadcasts: BroadcastsService,
    private readonly tasks: TasksService,
    people: PeopleService,
    groups: GroupsService,
    communities: CommunitiesService,
    scheduled: ScheduledService,
    chatPrefs: ChatPrefsService,
  ) {
    // to-do tasks — everyone has their own (sharing with everyone is checked inside: team only)
    const todo: Record<string, Handler> = {
      "task.save": (t, p) => tasks.save(t, p),
      "note.save": (t, p) => tasks.saveNote(t, p),
      "note.delete": (t, p) => tasks.deleteNote(t, p),
      "task.batch": (t, p) => tasks.batch(t, p),
      "task.done": (t, p) => tasks.done(t, p),
      "task.respond": (t, p) => tasks.respond(t, p),
      "task.revoke": (t, p) => people.revokeTasks(t, p),
      "task.mute": (t, p) => tasks.mute(t, p),
      "task.delete": (t, p) => tasks.remove(t, p),
      "task.clearDone": (t) => tasks.clearDone(t),
      "list.save": (t, p) => tasks.saveList(t, p),
      "list.delete": (t, p) => tasks.deleteList(t, p),
      // locked lists: encrypted on the device with a key from the To-Do password (the server can't read them)
      "todo.password.create": (t, p) => tasks.createVault(t, p),
      "todo.password.code": async () => undefined, // handled in run(), outside the write transaction
      "todo.password.backup": (t, p) => tasks.backupVault(t, p),
      "todo.password.recover": async () => undefined, // handled in run(), outside the write transaction
      "todo.password.rewrap": (t, p) => tasks.rewrapVault(t, p),
      "todo.password.reset": (t, p) => tasks.resetVault(t, p),
      "list.lock": (t, p) => tasks.lockList(t, p),
      "list.unlock": (t, p) => tasks.unlockList(t, p),
    };
    // scheduled messages (personal chats, groups, the inbox / the customer's chat with our team) — sent later by ScheduledWorker
    const schedule: Record<string, Handler> = {
      "scheduled.create": (t, p) => scheduled.create(t, p),
      "scheduled.edit": (t, p) => scheduled.edit(t, p),
      "scheduled.sendNow": (t, p) => scheduled.sendNow(t, p),
      "scheduled.cancel": (t, p) => scheduled.cancel(t, p),
    };
    // your chat list: pinned chats, folders, mark as unread, clear history (only for you)
    const chatList: Record<string, Handler> = {
      "chat.mute": (t, p) => chatPrefs.mute(t, p),
      "chat.archive": (t, p) => chatPrefs.archive(t, p),
      "chat.pin": (t, p) => chatPrefs.pin(t, p),
      "chat.unread": (t, p) => chatPrefs.markUnread(t, p),
      "chat.clearSelected": (t, p) => chatPrefs.clearSelected(t, p),
      "chat.clear": (t, p) => chatPrefs.clear(t, p),
      "chat.folder": (t, p) => chatPrefs.setFolder(t, p),
      "folder.save": (t, p) => chatPrefs.saveFolder(t, p),
      "folder.delete": (t, p) => chatPrefs.deleteFolder(t, p),
    };
    // your @username — everyone (check runs in run(), outside the write transaction)
    const usernames: Record<string, Handler> = {
      "username.check": async () => undefined,
      "profile.photo": (t, p) => people.profilePhoto(t, p),
      "username.claim": (t, p) => claimUsername(t, p),
    };
    // P2P market — the same commands for everyone who trades (team, resellers, customers)
    const market: Record<string, Handler> = {
      "p2p.order": (t, p) => p2p.placeOrder(t, p),
      "p2p.shop.message": (t, p) => p2p.shopMessage(t, p),
      "p2p.shop.turn": (t, p) => p2p.shopTurn(t, p),
      "p2p.shop.toggle": (t, p) => p2p.toggleShop(t, p),
      "p2p.chat.order": (t, p) => p2p.chatOrder(t, p),
      "p2p.cart.set": (t, p) => p2p.setCartItem(t, p),
      "p2p.extendPayment": (t, p) => p2p.extendPayment(t, p),
      "p2p.paid": (t, p) => p2p.markPaid(t, p),
      "p2p.release": (t, p) => p2p.release(t, p),
      "p2p.cancel": (t, p) => p2p.cancel(t, p),
      "p2p.appeal": (t, p) => p2p.appeal(t, p),
      "p2p.rate": (t, p) => p2p.rate(t, p),
      "p2p.message": (t, p) => p2p.message(t, p),
      "p2p.ad.create": (t, p) => p2p.createAd(t, p),
      "p2p.ad.toggle": (t, p) => p2p.toggleAd(t, p),
      "p2p.ad.options": (t, p) => p2p.updateAdOptions(t, p),
      "p2p.payTo": (t, p) => p2p.setPayTo(t, p),
    };
    this.team = {
      // inbox
      "conv.send": (t, p) => conversations.send(t, p),
      "conv.retry": (t, p) => conversations.retry(t, p),
      "conv.update": (t, p) => conversations.update(t, p),
      "conv.read": (t, p) => conversations.markRead(t, p),
      "conv.disappearing": (t, p) => conversations.disappearing(t, p),
      "conv.pin": (t, p) => conversations.pin(t, p),
      // edit / delete: personal and group messages, else your own internal note in the inbox
      "msg.edit": async (t, p) => (await people.edit(t, p)) ?? conversations.editNote(t, p),
      "msg.delete": async (t, p) => (await people.remove(t, p)) ?? conversations.deleteNote(t, p),
      "conv.start": (t, p) => conversations.start(t, p),
      "contact.block": (t, p) => conversations.block(t, p),
      "contact.unblock": (t, p) => conversations.unblock(t, p),
      // personal chats
      "pm.send": (t, p) => people.send(t, p),
      "pm.read": (t, p) => people.read(t, p),
      "pm.disappearing": (t, p) => people.disappearing(t, p),
      "pm.open": (t, p) => people.open(t, p),
      "pm.pin": (t, p) => people.pin(t, p),
      "msg.star": (t, p) => people.star(t, p),
      "file.forward": (t, p) => people.forwardFiles(t, p),
      "pm.block": (t, p) => people.block(t, p),
      "pm.unblock": (t, p) => people.unblock(t, p),
      "group.create": (t, p) => groups.create(t, p),
      "group.send": (t, p) => groups.send(t, p),
      "group.read": (t, p) => groups.read(t, p),
      "group.photo": (t, p) => groups.photo(t, p),
      "group.posting": (t, p) => groups.posting(t, p),
      "group.rename": (t, p) => groups.rename(t, p),
      "group.addMembers": (t, p) => groups.addMembers(t, p),
      "group.removeMember": (t, p) => groups.removeMember(t, p),
      "group.setAdmin": (t, p) => groups.setAdmin(t, p),
      "group.leave": (t, p) => groups.leave(t, p),
      "group.disappearing": (t, p) => groups.disappearing(t, p),
      "group.open": (t, p) => groups.open(t, p),
      "group.pin": (t, p) => groups.pin(t, p),
      "community.create": (t, p) => communities.create(t, p),
      "community.update": (t, p) => communities.update(t, p),
      "community.addGroup": (t, p) => communities.addGroup(t, p),
      "community.removeGroup": (t, p) => communities.removeGroup(t, p),
      "community.setAdmin": (t, p) => communities.setAdmin(t, p),
      "community.leave": (t, p) => communities.leave(t, p),
      "request.disappearing": (t, p) => requests.disappearing(t, p),
      "message.open": (t, p) => openViewOnce(t, p),
      "inbound.simulate": (t, p) => conversations.simulateInbound(t, p),
      "contact.resendInvitation": (t, p) => contacts.resendInvitation(t, p),
      "contact.create": (t, p) => contacts.create(t, p),
      "contact.update": (t, p) => contacts.update(t, p),
      "company.create": (t, p) => contacts.createCompany(t, p),
      // requests
      "request.create": (t, p) => requests.create(t, p),
      "request.update": (t, p) => requests.update(t, p),
      "request.assignReseller": (t, p) => requests.assignReseller(t, p),
      "request.send": (t, p) => requests.send(t, p),
      "request.setStatus": (t, p) => requests.setStatus(t, p),
      "request.feedback": (t, p) => requests.feedback(t, p),
      // quotes & orders
      "quote.sendToCustomer": (t, p) => quotes.sendToCustomer(t, p),
      "quote.recordApproval": (t, p) => quotes.recordApproval(t, p),
      "quote.reject": (t, p) => quotes.reject(t, p),
      "order.setStatus": (t, p) => orders.setStatus(t, p),
      // resellers
      "reseller.create": (t, p) => resellers.create(t, p),
      "reseller.update": (t, p) => resellers.update(t, p),
      // mediation
      "case.create": (t, p) => cases.create(t, p),
      "case.update": (t, p) => cases.update(t, p),
      "case.approveRemedy": (t, p) => cases.approveRemedy(t, p),
      "case.evidence": (t, p) => cases.addEvidence(t, p),
      "case.reopen": (t, p) => cases.reopen(t, p),
      // productivity
      "reminder.create": (t, p) => workspace.createReminder(t, p),
      "reminder.done": (t, p) => workspace.completeReminder(t, p),
      "savedReply.create": (t, p) => workspace.createSavedReply(t, p),
      "savedReply.delete": (t, p) => workspace.deleteSavedReply(t, p),
      // admin
      "settings.update": (t, p) => settings.update(t, p),
      "user.create": (t, p) => users.create(t, p),
      "user.update": (t, p) => users.update(t, p),
      "me.password": (t, p) => users.changeOwnPassword(t, p),
      ...usernames,
      "customer.verify": (t, p) => users.verifyCustomer(t, p),
      "customer.access": (t, p) => users.setCustomerAccess(t, p),
      "customer.chat": (t, p) => customer.openChat(t, p),
      ...market,
      "p2p.resolveAppeal": (t, p) => p2p.resolveAppeal(t, p),
      ...todo,
      ...schedule,
      ...chatList,
      // catalogue
      "product.save": (t, p) => catalog.save(t, p),
      "product.review": (t, p) => catalog.review(t, p),
      // reminders for everyone
      "broadcast.create": (t, p) => broadcasts.create(t, p),
      "broadcast.cancel": (t, p) => broadcasts.cancel(t, p),
    };
    const personalChat: Record<string, Handler> = {
      "pm.send": (t, p) => people.send(t, p),
      "pm.read": (t, p) => people.read(t, p),
      "pm.disappearing": (t, p) => people.disappearing(t, p),
      "pm.open": (t, p) => people.open(t, p),
      "pm.pin": (t, p) => people.pin(t, p),
      "msg.star": (t, p) => people.star(t, p),
      "msg.edit": async (t, p) => { const r = await people.edit(t, p); if (r === undefined) throw new AppError(404, "Message not found"); return r; },
      "msg.delete": async (t, p) => { const r = await people.remove(t, p); if (r === undefined) throw new AppError(404, "Message not found"); return r; },
      "file.forward": (t, p) => people.forwardFiles(t, p),
      "pm.block": (t, p) => people.block(t, p),
      "pm.unblock": (t, p) => people.unblock(t, p),
    };
    this.reseller = {
      ...(faceCameraEnabled() && { "p2p.face.camera": cameraCheck }),
      ...(faceSimulationEnabled() && { "p2p.face.simulate": simulateFace }),
      ...personalChat,
      ...chatList,
      ...schedule,
      "portal.respond": (t, p) => portal.respond(t, p),
      "portal.message": (t, p) => portal.message(t, p),
      "portal.disappearing": (t, p) => portal.disappearing(t, p),
      "message.open": (t, p) => openViewOnce(t, p),
      "portal.quote": async (t, p) => quotes.submitByReseller(t, await portal.ownRequest(t, p.requestId), p),
      "portal.fulfil": (t, p) => orders.fulfilByReseller(t, p),
      "portal.availability": (t, p) => resellers.setOwnAvailability(t, p),
      "me.password": (t, p) => users.changeOwnPassword(t, p),
      "portal.product": (t, p) => catalog.propose(t, p),
      ...usernames,
      ...todo,
      ...market,
    };
    this.customer = {
      ...(faceCameraEnabled() && { "p2p.face.camera": cameraCheck }),
      ...(faceSimulationEnabled() && { "p2p.face.simulate": simulateFace }),
      "chat.send": (t, p) => customer.sendMessage(t, p),
      "price.request": (t, p) => customer.requestPrice(t, p),
      "chat.disappearing": (t, p) => customer.disappearing(t, p),
      ...personalChat,
      "group.create": (t, p) => groups.create(t, p),
      "group.send": (t, p) => groups.send(t, p),
      "group.read": (t, p) => groups.read(t, p),
      "group.photo": (t, p) => groups.photo(t, p),
      "group.posting": (t, p) => groups.posting(t, p),
      "group.rename": (t, p) => groups.rename(t, p),
      "group.addMembers": (t, p) => groups.addMembers(t, p),
      "group.removeMember": (t, p) => groups.removeMember(t, p),
      "group.setAdmin": (t, p) => groups.setAdmin(t, p),
      "group.leave": (t, p) => groups.leave(t, p),
      "group.disappearing": (t, p) => groups.disappearing(t, p),
      "group.open": (t, p) => groups.open(t, p),
      "group.pin": (t, p) => groups.pin(t, p),
      "community.create": (t, p) => communities.create(t, p),
      "community.update": (t, p) => communities.update(t, p),
      "community.addGroup": (t, p) => communities.addGroup(t, p),
      "community.removeGroup": (t, p) => communities.removeGroup(t, p),
      "community.setAdmin": (t, p) => communities.setAdmin(t, p),
      "community.leave": (t, p) => communities.leave(t, p),
      "message.open": (t, p) => openViewOnce(t, p),
      ...todo,
      ...schedule,
      ...chatList,
      "me.password": (t, p) => users.changeOwnPassword(t, p),
      ...usernames,
      ...market,
    };
  }

  private mapFor(user: User) {
    return isTeam(user) ? this.team : user.role === "reseller" ? this.reseller : this.customer;
  }

  /** The handler of `type` for this user's role, or undefined (the scheduled-message worker runs it in its own transaction). */
  handlerFor(user: User, type: string): Handler | undefined {
    const handler = this.mapFor(user)[type];
    const market = type.startsWith("p2p.");
    if (!handler || (!isTeam(user) && !market)) return handler;
    return async (tx, p) => {
      if (market) await requireMarketAccess(tx.em, user.id);
      if (isTeam(user)) await checkContactAccess(tx, type, p);
      return handler(tx, p);
    };
  }

  catalog(user: User) {
    return Object.keys(this.mapFor(user));
  }

  async run(user: User, type: string, payload: Payload = {}) {
    return (await this.runWithVersion(user, type, payload)).result;
  }

  async runWithVersion(user: User, type: string, payload: Payload = {}): Promise<{ result: unknown; version?: number }> {
    const handler = this.handlerFor(user, type);
    if (!handler) {
      const exists = type in this.team || type in this.reseller || type in this.customer;
      throw new AppError(exists ? 403 : 400, exists ? "Not allowed for your role" : `Unknown action: ${type}`);
    }
    const rule = LIMITS.userActions;
    await this.limiter.take(`act:${user.id}`, isTeam(user) ? { ...rule, limit: rule.limit * 5 } : rule, "You're doing that too fast");
    const p = payload && typeof payload === "object" ? payload : {};
    // To-Do password: the email work (send / check a code) runs before — and outside — the write transaction
    if (type === "todo.password.code") return { result: await this.tasks.sendCode(user) };
    if (type === "todo.password.recover") return { result: await this.tasks.recoverKey(user, p) };
    if (type === "todo.password.reset") await this.tasks.checkCode(user, type, p);
    // a read: one query, no transaction, no "changed" for everyone
    if (type === "username.check") return { result: await checkUsername(this.uow.manager, p.username, user.id) };
    try {
      const { result, version } = await this.uow.writeWithVersion(user, (tx) => handler(tx, p));
      return { result: result ?? null, version };
    } catch (e) {
      // someone took the same @username at the same moment
      if (type === "username.claim" && isUniqueViolation(e)) {
        const c = await checkUsername(this.uow.manager, p.username, user.id);
        throw new AppError(409, c.error ?? "That username was just taken", { code: "username_taken", suggestions: c.suggestions });
      }
      throw e;
    }
  }
}
