import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import type Redis from "ioredis";
import { AppError } from "../common/errors";
import { RedisService } from "../redis/redis.service";

type Rule = { limit: number; windowMs: number };
type Window = { start: number; count: number };

const wait = (ms: number) => {
  const m = Math.ceil(ms / 60_000);
  return m <= 1 ? "a minute" : m < 60 ? `${m} minutes` : `${Math.ceil(m / 60)} hour${m > 60 ? "s" : ""}`;
};
export const tooMany = (what: string, retryMs: number) => new AppError(429, `${what} — please try again in ${wait(retryMs)}.`);

/** Parallel-work slots of one key are forgotten this long after the first was taken (a crashed server's never come back). */
const SLOT_TTL_MS = 10 * 60_000;

/**
 * Rate limits, login locks and parallel-work slots.
 *
 * With Redis (REDIS_URL) the counters are shared by every API server and survive restarts; each operation is one
 * Lua script, so it is atomic across servers. Without Redis — or for any call while Redis is unreachable — the same
 * rules run on this server's memory (fine for one server). A limit never takes the API down: Redis trouble falls back,
 * it doesn't refuse requests.
 */
@Injectable()
export class RateLimiter implements OnModuleDestroy {
  private readonly log = new Logger("RateLimiter");
  private readonly mem = new MemoryLimits();
  private warnedAt = 0;

  constructor(private readonly redis: RedisService) {
    if (redis.client) defineScripts(redis.client);
  }

  onModuleDestroy() { this.mem.stop(); }

  /** Redis, when it is answering right now. */
  private get r(): Scripts | null { return this.redis.ready ? (this.redis.client as unknown as Scripts) : null; }
  private k(key: string) { return this.redis.key(`rl:${key}`); }

  /** Runs `viaRedis`; while Redis is unavailable (or it fails) `viaMemory` answers instead. */
  private async either<T>(viaRedis: (r: Scripts) => Promise<T>, viaMemory: () => T): Promise<T> {
    const r = this.r;
    if (!r) return viaMemory();
    try { return await viaRedis(r); } catch (e) {
      if (Date.now() - this.warnedAt > 60_000) { this.warnedAt = Date.now(); this.log.warn(`Redis failed — using memory for limits: ${(e as Error).message}`); }
      return viaMemory();
    }
  }

  /** Counts one hit; resolves to how long to wait in ms (0 = allowed). Fixed window per key. */
  hit(key: string, rule: Rule): Promise<number> {
    return this.either(async (r) => {
      const [count, ttl] = await r.rlHit(this.k(key), String(rule.windowMs));
      return Number(count) > rule.limit ? Math.max(1, Number(ttl)) : 0;
    }, () => this.mem.hit(key, rule));
  }

  /** Like hit(), but throws 429 with a friendly message. */
  async take(key: string, rule: Rule, what = "Too many requests") {
    const retry = await this.hit(key, rule);
    if (retry > 0) throw tooMany(what, retry);
  }

  /** Takes back one hit (e.g. a call that was answered doesn't count as ringing someone again and again). */
  refund(key: string): Promise<void> {
    return this.either(async (r) => { await r.rlRefund(this.k(key)); }, () => this.mem.refund(key));
  }

  /** Login: how long this account is still locked after too many wrong passwords (0 = not locked). */
  lockedFor(key: string): Promise<number> {
    return this.either(async (r) => {
      const ttl = await r.pttl(this.k(`lock:${key}`));
      return ttl > 0 ? ttl : 0;
    }, () => this.mem.lockedFor(key));
  }

  /** A wrong password: after `max` in a row the account is locked for `lockMs`. Resolves to the tries left. */
  failure(key: string, max: number, lockMs: number): Promise<number> {
    return this.either(
      async (r) => Number(await r.rlFailure(this.k(`fails:${key}`), this.k(`lock:${key}`), String(max), String(lockMs))),
      () => this.mem.failure(key, max, lockMs),
    );
  }

  /** The right password: wrong tries and any lock are forgotten. */
  success(key: string): Promise<void> {
    return this.either(async (r) => { await r.del(this.k(`fails:${key}`), this.k(`lock:${key}`)); }, () => this.mem.success(key));
  }

  /** Parallel work per key (e.g. uploads at the same time). Resolves to a release function, or null when full. */
  begin(key: string, max: number): Promise<(() => void) | null> {
    return this.either<(() => void) | null>(async (r) => {
      const k = this.k(`run:${key}`);
      if (!Number(await r.rlBegin(k, String(max), String(SLOT_TTL_MS)))) return null;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        // if Redis is gone by now, the slot frees itself after SLOT_TTL_MS
        r.rlRelease(k).catch(() => undefined);
      };
    }, () => this.mem.begin(key, max));
  }

  /** Forgets every counter (dev reset / tests). */
  async reset() {
    this.mem.clear();
    await this.redis.delMatching("rl:*");
  }
}

// ─── Redis scripts (each one atomic) ────────────────────────────────────────────────────────────────────────────

type Scripts = Redis & {
  rlHit(key: string, windowMs: string): Promise<[number, number]>;
  rlRefund(key: string): Promise<number>;
  rlFailure(failsKey: string, lockKey: string, max: string, lockMs: string): Promise<number>;
  rlBegin(key: string, max: string, ttlMs: string): Promise<number>;
  rlRelease(key: string): Promise<number>;
};

function defineScripts(c: Redis) {
  // count one; the window starts with the first hit → { count, ms left in the window }
  c.defineCommand("rlHit", { numberOfKeys: 1, lua: `
    local n = redis.call('INCR', KEYS[1])
    local t = redis.call('PTTL', KEYS[1])
    if n == 1 or t < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); t = tonumber(ARGV[1]) end
    return { n, t }` });
  // take one back — never brings back a window that has already ended
  c.defineCommand("rlRefund", { numberOfKeys: 1, lua: `
    local n = tonumber(redis.call('GET', KEYS[1]) or '0')
    if n > 0 then redis.call('DECR', KEYS[1]) end
    return 0` });
  // a wrong password: counted from the last one; at max → locked for lockMs → tries left (0 = locked now)
  c.defineCommand("rlFailure", { numberOfKeys: 2, lua: `
    local n = redis.call('INCR', KEYS[1])
    redis.call('PEXPIRE', KEYS[1], ARGV[2])
    if n >= tonumber(ARGV[1]) then
      redis.call('DEL', KEYS[1])
      redis.call('SET', KEYS[2], '1', 'PX', ARGV[2])
      return 0
    end
    return tonumber(ARGV[1]) - n` });
  // take a slot if one is free → 1 taken, 0 full. The key's life starts with its first slot and nothing extends it,
  // so a slot a crashed server never gave back is gone after ttlMs at the latest (refused tries don't keep it alive)
  c.defineCommand("rlBegin", { numberOfKeys: 1, lua: `
    local n = redis.call('INCR', KEYS[1])
    if n == 1 or redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
    if n > tonumber(ARGV[1]) then redis.call('DECR', KEYS[1]); return 0 end
    return 1` });
  c.defineCommand("rlRelease", { numberOfKeys: 1, lua: `
    local n = redis.call('DECR', KEYS[1])
    if n <= 0 then redis.call('DEL', KEYS[1]) end
    return 0` });
}

// ─── The same rules in this server's memory ─────────────────────────────────────────────────────────────────────

class MemoryLimits {
  private readonly windows = new Map<string, Window>();
  private readonly locks = new Map<string, number>(); // key → locked until
  private readonly fails = new Map<string, { count: number; at: number }>();
  private readonly running = new Map<string, number>();
  private readonly sweep = setInterval(() => this.cleanup(), 60_000);

  stop() { clearInterval(this.sweep); }
  clear() { this.windows.clear(); this.locks.clear(); this.fails.clear(); this.running.clear(); }

  hit(key: string, rule: Rule, now = Date.now()) {
    let w = this.windows.get(key);
    if (!w || now - w.start >= rule.windowMs) { w = { start: now, count: 0 }; this.windows.set(key, w); }
    w.count++;
    return w.count > rule.limit ? w.start + rule.windowMs - now : 0;
  }
  refund(key: string) {
    const w = this.windows.get(key);
    if (w && w.count > 0) w.count--;
  }
  lockedFor(key: string, now = Date.now()) {
    const until = this.locks.get(key) ?? 0;
    return until > now ? until - now : 0;
  }
  failure(key: string, max: number, lockMs: number, now = Date.now()) {
    const f = this.fails.get(key);
    const count = f && now - f.at < lockMs ? f.count + 1 : 1;
    if (count >= max) { this.fails.delete(key); this.locks.set(key, now + lockMs); return 0; }
    this.fails.set(key, { count, at: now });
    return max - count;
  }
  success(key: string) { this.fails.delete(key); this.locks.delete(key); }
  begin(key: string, max: number) {
    const n = this.running.get(key) ?? 0;
    if (n >= max) return null;
    this.running.set(key, n + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (this.running.get(key) ?? 1) - 1;
      if (left > 0) this.running.set(key, left); else this.running.delete(key);
    };
  }
  private cleanup(now = Date.now()) {
    for (const [k, w] of this.windows) if (now - w.start > 24 * 3_600_000) this.windows.delete(k);
    for (const [k, until] of this.locks) if (until <= now) this.locks.delete(k);
    for (const [k, f] of this.fails) if (now - f.at > 3_600_000) this.fails.delete(k);
  }
}
