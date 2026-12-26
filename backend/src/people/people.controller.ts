import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentSession, CurrentUser } from "../auth/decorators";
import { PeopleService } from "./people.service";
import { StateService } from "../state/state.service";
import { GroupsService } from "./groups.service";
import { CommunitiesService } from "./communities.service";

/** Personal chats. Reads here; writes through POST /actions (pm.send, pm.read, pm.block, pm.unblock). */
@Controller("people") @AllowCustomer()
export class PeopleController {
  constructor(private readonly people: PeopleService, private readonly groups: GroupsService, private readonly communities: CommunitiesService, private readonly state: StateService) {}

  /** Your personal chats, your groups and communities, and the people you blocked (only your own list). */
  @Get() @Header("Cache-Control", "no-store")
  async list(@CurrentUser() u: User, @CurrentSession() sid?: string) {
    // Sample before reading so a concurrent write still triggers another sync.
    const version = await this.state.version();
    const [{ chats, blocked }, groups, communities, starred, shopChats] = await Promise.all([this.people.list(u), this.groups.list(u, sid), this.communities.list(u), this.people.starred(u), this.people.shopChats(u)]);
    return { chats, shopChats, groups, communities, blocked, starred, version };
  }

  // Reuse the same visibility rules as /people. Never return another device's key box.
  @Get("preview") @Header("Cache-Control", "no-store")
  async preview(@CurrentUser() user: User, @CurrentSession() session: string,
    @Query("type") type: string, @Query("id") id: string, @Query("at") at: string) {
    if (!session || !["pm","group"].includes(type) || !id || !/^\d{13}$/.test(at)) return {};
    const thread = type === "pm"
      ? (await this.people.list(user)).chats.find(c => c.id === id && !c.blocked)
      : (await this.groups.list(user,session)).find(g => g.id === id);
    const m = thread?.messages.at(-1);
    if (!thread?.unread || !m || m.authorId === user.id || m.createdAt !== Number(at) ||
        m.deleted || m.viewOnce || (m.expiresAt && m.expiresAt <= Date.now())) return {};
    const e = m.e2e;
    if (!e?.keys[session]) return {};
    const prefix = "authorName" in m && m.authorName ? m.authorName + ": " : "";
    return {session, box:e.keys[session], fromKey:e.fromKey, nonce:e.nonce, ct:e.ct, prefix};
  }

  @Get("directory") directory(@CurrentUser() u: User, @Query("offset") offset?: string) {
    return this.people.directory(u, offset);
  }

  @Get("search") search(@CurrentUser() u: User, @Query("q") q?: string, @Query("shops") shops?: string) { return this.people.search(u, q, shops === "1"); }

  /** GET /people/groups/:id/members?q=&offset= — find members of a big group (50 at a time, admins first). */
  @Get("groups/:id/members") members(@CurrentUser() u: User, @Param("id") id: string, @Query("q") q?: string, @Query("offset") offset?: string) {
    return this.groups.members(u, id, q, offset);
  }
}
