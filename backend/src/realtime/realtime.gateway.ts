import { Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import type { Subscription } from "rxjs";
import { AuthService } from "../auth/auth.service";
import { ChangeBus } from "../database/change-bus";
import { AlertBus } from "./alerts.service";
import { UnitOfWork } from "../database/unit-of-work.service";
import { env } from "../config/env";
import { tokenFrom } from "../auth/session-cookie";
import { clientIp } from "../security/client-ip";
import { LIMITS } from "../security/limits";
import { RateLimiter } from "../security/rate-limiter.service";

/**
 * Real-time updates over Socket.IO (same port as the API).
 *
 *   const socket = io(API_URL, { auth: { token } });          // mobile / API clients
 *   const socket = io(API_URL, { withCredentials: true });    // web app (session cookie)
 *   socket.on("ready",   ({ user, version }) => …);
 *   socket.on("changed", ({ version }) => refetch GET /api/v1/state?v=<your version>);
 *   socket.on("p2p_order", (o) => …)  // someone ordered from your ad (only the ad owner gets it)
 *   socket.on("auth_error", …)  // bad/expired token → sign in again
 *   socket.emit("typing", { kind: "pm" | "group", id, on });   // I'm typing in this chat (on) / stopped (off)
 *   socket.on("typing", ({ kind, id, userId, name, on }) => …) // someone else in one of my chats is typing
 *
 * "changed" carries only a version number; the data itself always comes through the role-scoped API,
 * so the socket can never leak records to the wrong user.
 */
@WebSocketGateway({
  cors: { origin: (origin: string | undefined, cb: (e: Error | null, ok?: boolean) => void) => cb(null, env.allowOrigin(origin)), credentials: true },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy {
  @WebSocketServer() server: Server;
  private readonly log = new Logger("Realtime");
  private sub?: Subscription;
  private revokedSub?: Subscription;
  private alertSub?: Subscription;
  private pending?: NodeJS.Timeout;
  private latest = 0;
  /** what changed since the last push: everything (any ordinary write), or only things of these groups / people */
  private pendingAll = false;
  private pendingGroups = new Set<string>();
  private pendingUsers = new Set<string>();
  /** "typing…": who may hear it per chat (looked up once, kept ~30 s) and when each user last said "typing" there */
  private typingAudience = new Map<string, { at: number; members: string[] }>();
  private typingAt = new Map<string, number>();

  constructor(private readonly auth: AuthService, private readonly bus: ChangeBus, private readonly uow: UnitOfWork, private readonly limiter: RateLimiter, private readonly alerts: AlertBus) {}

  onModuleInit() {
    // a device was signed out (Linked devices / sign-out / over the 50-device limit) → drop its live connection now
    this.revokedSub = this.auth.revoked$.subscribe((ids) => {
      for (const id of ids) {
        this.server?.to(`session:${id}`).emit("auth_error", { message: "This device was signed out — please sign in again" });
        this.server?.in(`session:${id}`).disconnectSockets(true);
      }
    });
    // personal alerts (e.g. a new P2P order) go only to that user's sockets, one by one — never coalesced
    this.alertSub = this.alerts.alerts.subscribe(({ userId, event, payload }) => {
      this.server?.to(`user:${userId}`).emit(event, payload);
    });
    // Coalesce bursts of writes into one push every ~150 ms.
    this.sub = this.bus.changes.subscribe(({ version, scope }) => {
      this.latest = Math.max(this.latest, version);
      if (!scope) this.pendingAll = true;
      else {
        for (const g of scope.groups) this.pendingGroups.add(g);
        for (const u of scope.users) this.pendingUsers.add(u);
      }
      if (this.pending) return;
      this.pending = setTimeout(() => {
        this.pending = undefined;
        void this.flush().catch((e) => this.log.warn(`live update failed: ${e?.message ?? e}`));
      }, 150);
    });
  }

  /**
   * A scoped write (a message in a group of up to 200,000, a read) reaches only the people it matters to who are online
   * here (this server's sockets): one query per push, instead of every connected user refetching GET /people.
   */
  private async flush() {
    const version = this.latest, all = this.pendingAll, groups = [...this.pendingGroups], users = new Set(this.pendingUsers);
    this.pendingAll = false;
    this.pendingGroups.clear();
    this.pendingUsers.clear();
    if (!this.server) return;
    // every server hears every write (ChangeBus, through Redis) and tells only its own sockets — `local`, so with the
    // Redis adapter an app connected elsewhere doesn't get the same "changed" once per server
    const here = this.server.local;
    if (all) { here.to("users").emit("changed", { version }); return; }
    if (groups.length) {
      const online = [...new Set([...this.server.sockets.sockets.values()].map((s) => (s.data?.user as { id?: string } | undefined)?.id).filter((x): x is string => !!x))];
      const rows: { user_id: string }[] = online.length
        ? await this.uow.manager.query(
          `SELECT DISTINCT user_id FROM group_members WHERE group_id = ANY($1::text[]) AND user_id = ANY($2::text[])`, [groups, online])
        : [];
      for (const r of rows) users.add(r.user_id);
    }
    if (users.size) here.to([...users].map((u) => `user:${u}`)).emit("changed", { version });
  }

  onModuleDestroy() {
    this.sub?.unsubscribe();
    this.revokedSub?.unsubscribe();
    this.alertSub?.unsubscribe();
    if (this.pending) clearTimeout(this.pending);
  }

  async handleConnection(socket: Socket) {
    if (await this.limiter.hit(`ws:${clientIp(socket.request)}`, LIMITS.socketPerIp)) {
      socket.emit("busy", { message: "Too many connections — try again in a minute" }); // not auth_error: that would sign the user out
      socket.disconnect(true);
      return;
    }
    try {
      // mobile/API: auth.token or Bearer header · web app: the httpOnly session cookie
      const raw = (socket.handshake.auth?.token as string | undefined) || tokenFrom({ headers: socket.handshake.headers });
      const { user, sid } = await this.auth.verifySession(raw);
      socket.data.user = user;
      await socket.join("users");
      await socket.join(`session:${sid}`); // closed at once when this device is signed out
      await socket.join(`user:${user.id}`); // personal alerts (AlertBus)
      await socket.join(user.role === "reseller" ? `reseller:${user.resellerId}` : user.role === "customer" ? `customer:${user.id}` : "team");
      socket.emit("ready", { user: { id: user.id, name: user.name, role: user.role }, version: await this.uow.version() });
    } catch (e) {
      socket.emit("auth_error", { message: (e as Error).message });
      socket.disconnect(true);
    }
  }

  handleDisconnect() { /* nothing to clean up — rooms are released automatically */ }

  /** Stop the same alert on this account's other devices. Never relay to a trading partner. */
  @SubscribeMessage("p2p_order_viewed")
  orderViewed(@ConnectedSocket() socket: Socket, @MessageBody() id: unknown) {
    const userId = socket.data?.user?.id;
    if (!userId || typeof id !== "string" || !/^po_[a-f0-9]{12}$/.test(id)) return;
    socket.to(`user:${userId}`).emit("p2p_order_viewed", id);
  }

  /**
   * "typing…" (like WhatsApp). Ephemeral: never stored, only relayed to the chat's other members (never back to you).
   * At most one "on" per ~2.5 s per user per chat (the apps send one every 3 s while you type) and an "off" only after
   * an "on"; a socket sending more than 40 of these in 10 s is ignored for the rest of that window.
   */
  @SubscribeMessage("typing")
  async typing(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const user = socket.data?.user as { id: string; name: string } | undefined;
    if (!user || !body || typeof body !== "object") return;
    const { kind, id, on } = body as { kind?: unknown; id?: unknown; on?: unknown };
    if ((kind !== "pm" && kind !== "group") || typeof id !== "string" || !id || id.length > 40) return;
    const now = Date.now();
    const flood = (socket.data.typingFlood as { start: number; n: number } | undefined) ?? { start: now, n: 0 };
    if (now - flood.start > 10_000) { flood.start = now; flood.n = 0; }
    socket.data.typingFlood = flood;
    if (++flood.n > 40) return;

    const chat = `${kind}:${id}`, key = `${user.id}|${chat}`;
    const last = this.typingAt.get(key);
    if (on === true) {
      if (last !== undefined && now - last < 2500) return;
      this.typingAt.set(key, now);
    } else {
      if (last === undefined) return; // never said "typing" here (or already stopped)
      this.typingAt.delete(key);
    }
    if (this.typingAt.size > 20_000) for (const [k, t] of this.typingAt) if (now - t > 10_000) this.typingAt.delete(k);

    let members: string[];
    try { members = await this.typingMembers(kind, id, user.id); } catch { return; }
    if (!members.includes(user.id)) return; // not your chat
    const to = members.filter((m) => m !== user.id).map((m) => `user:${m}`);
    if (to.length) this.server.to(to).emit("typing", { kind, id, userId: user.id, name: user.name, on: on === true });
  }

  /** Who is in this chat and may see "typing…" — [] when nobody should (blocked, announcement group, very large group). */
  private async typingMembers(kind: "pm" | "group", id: string, me: string): Promise<string[]> {
    const now = Date.now(), ck = `${kind}:${id}:${kind === "group" ? me : ""}`;
    const hit = this.typingAudience.get(ck);
    if (hit && now - hit.at < 30_000) return hit.members;
    let members: string[] = [];
    if (kind === "pm") {
      const rows: { user_a: string; user_b: string; blocked: boolean }[] = await this.uow.manager.query(
        `SELECT c.user_a, c.user_b, EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = c.user_a AND b.blocked_id = c.user_b)
            OR (b.blocker_id = c.user_b AND b.blocked_id = c.user_a)) AS blocked
         FROM personal_chats c WHERE c.id = $1`, [id]);
      const r = rows[0];
      if (r && !r.blocked) members = [r.user_a, r.user_b];
    } else {
      // a group: only small ones (an "is typing" for 200,000 people is noise), and in an announcement group only its admins write
      const rows: { ok: boolean }[] = await this.uow.manager.query(
        `SELECT (COALESCE(g.member_count, 0) <= 256 AND (NOT g.announcement
            OR EXISTS (SELECT 1 FROM communities c WHERE c.id = g.community_id AND $2 = ANY(c.admins)))) AS ok
         FROM group_chats g JOIN group_members m ON m.group_id = g.id AND m.user_id = $2 WHERE g.id = $1`, [id, me]);
      if (rows[0]?.ok) {
        const list: { user_id: string }[] = await this.uow.manager.query(`SELECT user_id FROM group_members WHERE group_id = $1 LIMIT 300`, [id]);
        members = list.map((x) => x.user_id);
      }
    }
    if (this.typingAudience.size > 5000) this.typingAudience.clear();
    this.typingAudience.set(ck, { at: now, members });
    return members;
  }
}
