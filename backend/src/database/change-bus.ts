import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { Subject } from "rxjs";
import { RedisService } from "../redis/redis.service";

/**
 * Who a write matters to: the members of these group chats and / or these people (a group message, a read, a view-once open).
 * No scope = anyone (every ordinary write).
 */
export type ChangeScope = { groups: string[]; users: string[] };
type Change = { version: number; scope?: ChangeScope };

/**
 * Emits after every committed write; the Socket.IO gateway relays it to connected apps.
 *
 * With Redis (REDIS_URL) a write on one API server is also announced to every other server (pub/sub), so each one
 * tells its own connected apps — `changes` carries the writes of all servers. Without Redis it is this server's only.
 */
@Injectable()
export class ChangeBus implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("ChangeBus");
  readonly changes = new Subject<Change>();
  /** this server, so it can skip its own announcements (it has already passed them on) */
  private readonly origin = randomUUID();
  private sub?: Redis;

  constructor(@Optional() private readonly redis?: RedisService) {}

  private get channel() { return this.redis!.key("changes"); }

  onModuleInit() {
    const client = this.redis?.client;
    if (!client) return;
    // a subscribed connection can do nothing else — its own one. ioredis subscribes again by itself after a reconnect.
    // (no retry cap / command timeout: a SUBSCRIBE sent while Redis is down waits for it instead of failing for good)
    this.sub = client.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null, commandTimeout: undefined });
    this.sub.on("error", () => undefined); // RedisService already reports outages
    this.sub.on("message", (channel: string, raw: string) => {
      if (channel !== this.channel) return;
      try {
        const m = JSON.parse(raw) as Change & { origin?: string };
        if (m.origin === this.origin || !Number.isFinite(m.version)) return;
        this.changes.next({ version: m.version, scope: m.scope });
      } catch { /* not ours */ }
    });
    this.sub.subscribe(this.channel).catch((e) => this.log.warn(`couldn't listen for other servers' changes: ${e?.message ?? e}`));
  }

  async onModuleDestroy() {
    if (!this.sub) return;
    try { await this.sub.quit(); } catch { this.sub.disconnect(); }
  }

  emit(version: number, scope?: ChangeScope) {
    const change: Change = { version, scope: scope && (scope.groups.length || scope.users.length) ? scope : undefined };
    this.changes.next(change);
    // the other servers (a lost announcement only means their apps refresh at the next change)
    if (this.redis?.ready) this.redis.client!.publish(this.channel, JSON.stringify({ ...change, origin: this.origin })).catch(() => undefined);
  }
}
