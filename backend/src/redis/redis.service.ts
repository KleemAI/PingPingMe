import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { env } from "../config/env";

/**
 * One shared Redis connection (REDIS_URL). Optional: without REDIS_URL — or while Redis is down — `ready` is false and
 * every caller falls back to what it did before (in-memory counters, straight database reads), so the API never stops
 * because of Redis.
 *
 * Keys all start with REDIS_PREFIX (default "bm:") so one Redis can serve several apps / environments.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly log = new Logger("Redis");
  readonly client: Redis | null;
  readonly prefix = env.redisPrefix;
  private warned = false;

  constructor() {
    const url = env.redisUrl;
    if (!url) { this.client = null; this.log.log("REDIS_URL not set — rate limits and caches stay in this server's memory"); return; }
    this.client = new Redis(url, {
      // a command while Redis is unreachable fails at once (callers fall back) instead of waiting in a queue
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      commandTimeout: 1000, // a slow Redis must not hold up requests (or writes waiting on a limit) — callers fall back
      retryStrategy: (n) => Math.min(n * 500, 10_000), // keep trying to reconnect, at most every 10 s
      lazyConnect: false,
    });
    this.client.on("ready", () => { this.warned = false; this.log.log(`connected (${redactUrl(url)})`); });
    this.client.on("error", (e) => {
      // one line per outage, not one per retry
      if (!this.warned) { this.warned = true; this.log.warn(`unavailable — falling back to memory / database: ${e.message}`); }
    });
  }

  /** Connected and answering commands right now. */
  get ready() { return this.client?.status === "ready"; }

  /** The full key (with the prefix). */
  key(k: string) { return this.prefix + k; }

  /** A JSON value, or undefined when it isn't there (or Redis is unavailable). */
  async getJson<T>(k: string): Promise<T | undefined> {
    if (!this.ready) return undefined;
    try {
      const raw = await this.client!.get(this.key(k));
      return raw == null ? undefined : (JSON.parse(raw) as T);
    } catch { return undefined; }
  }

  /** Stores a JSON value for `ttlSeconds`. Failures are ignored (it is only a cache). */
  async setJson(k: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.ready) return;
    try { await this.client!.set(this.key(k), JSON.stringify(value), "EX", Math.max(1, Math.round(ttlSeconds))); } catch { /* cache only */ }
  }

  async del(...keys: string[]): Promise<void> {
    if (!this.ready || !keys.length) return;
    try { await this.client!.del(...keys.map((k) => this.key(k))); } catch { /* cache only */ }
  }

  /** Deletes every key matching `pattern` (after the prefix, e.g. "state:*"). Resolves to how many went. */
  async delMatching(pattern: string): Promise<number> {
    if (!this.ready) return 0;
    let n = 0, cursor = "0";
    try {
      do {
        const [next, keys] = await this.client!.scan(cursor, "MATCH", this.key(pattern), "COUNT", 500);
        cursor = next;
        if (keys.length) n += await this.client!.del(...keys);
      } while (cursor !== "0");
    } catch (e) { this.log.warn(`couldn't clear ${pattern}: ${(e as Error).message}`); }
    return n;
  }

  async onModuleDestroy() {
    if (!this.client) return;
    try { await this.client.quit(); } catch { this.client.disconnect(); }
  }
}

/** redis://user:password@host → redis://user:***@host (for the log) */
export function redactUrl(url: string) {
  return url.replace(/(\/\/[^:/@]*:)[^@]*@/, "$1***@");
}
