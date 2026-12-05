import type { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import type Redis from "ioredis";
import type { Server, ServerOptions } from "socket.io";

/**
 * Socket.IO across several API servers: an emit to a room (a user, a session) on one server reaches the sockets in
 * that room on every server, through Redis pub/sub. Used only when REDIS_URL is set (main.ts).
 *
 * Load balancer note: the web app may fall back to HTTP long-polling, which needs sticky sessions (the phones use
 * WebSocket only).
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly ctor: ReturnType<typeof createAdapter>;

  constructor(app: INestApplicationContext, client: Redis, prefix: string) {
    super(app);
    // two connections of their own: one subscribes (a subscribed connection can't send other commands), one publishes
    const pub = client.duplicate({ enableOfflineQueue: true });
    // the adapter subscribes once, without waiting: no retry cap / command timeout, so that subscribe waits for Redis
    // (down at start-up) instead of failing for good — ioredis re-subscribes by itself after later outages
    const sub = client.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null, commandTimeout: undefined });
    // the adapter doesn't wait for or catch its publishes: while Redis is down they would be unhandled rejections
    // (and stop the server). Swallow them — that emit just doesn't reach the other servers.
    const publish = pub.publish.bind(pub) as (channel: string, message: string | Buffer) => Promise<number>;
    (pub as unknown as { publish: typeof publish }).publish = (channel, message) => publish(channel, message).catch(() => 0);
    for (const c of [pub, sub]) c.on("error", () => undefined); // RedisService already reports outages
    this.ctor = createAdapter(pub, sub, { key: `${prefix}socket.io` }); // channels: <REDIS_PREFIX>socket.io#…
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    server.adapter(this.ctor);
    return server;
  }
}
