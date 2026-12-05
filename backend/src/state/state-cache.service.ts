import { Injectable } from "@nestjs/common";
import type { User } from "../common/contract";
import { RedisService } from "../redis/redis.service";

/** Longest a copy is kept (also covers changes that don't bump the version, e.g. SQL run by hand). */
const MAX_TTL_S = 60;

/**
 * Redis copies of GET /state, one per person and data version.
 *
 * - Every committed write bumps the version (UnitOfWork), so a copy is only ever served for the exact data it was
 *   made from; the next write makes a new key and the old one simply expires.
 * - Per person (the key has the user id and role): what someone sees depends on who they are (deleted-for-me,
 *   disappearing messages for admins, their tasks and chat folders…), so copies are never shared between people.
 * - Disappearing messages leave at a time, not with a write: a copy expires no later than the next one goes.
 *
 * Without Redis (or while it's down) get() finds nothing and set() does nothing — GET /state works as before.
 */
@Injectable()
export class StateCache {
  constructor(private readonly redis: RedisService) {}

  private key(version: number, user: User) { return `state:${version}:${user.role}:${user.id}`; }

  get<T>(version: number, user: User) { return this.redis.getJson<T>(this.key(version, user)); }

  /** `state` is GET /state's state for `user` at exactly `version`, put together from `builtAt` on. */
  async set(version: number, user: User, payload: { state: unknown }, builtAt: number) {
    const now = Date.now();
    // a disappearing message left while the state was being put together: it may still be in it — no copy
    if (expiresBetween(payload.state, builtAt, now)) return;
    const next = nextExpiry(payload.state, now);
    const ttl = next ? Math.min(MAX_TTL_S, Math.floor((next - now) / 1000)) : MAX_TTL_S;
    if (ttl < 1) return; // something leaves within a second — not worth a copy
    await this.redis.setJson(this.key(version, user), payload, ttl);
  }

  /** Forget every copy (the database was set up again from scratch, or reset). */
  clear() { return this.redis.delMatching("state:*"); }
}

/** The disappearing-message times in this state (team: db.messages · reseller / customer: messages). */
function* expiries(state: unknown): Generator<number> {
  const s = state as { db?: { messages?: { expiresAt?: number }[] }; messages?: { expiresAt?: number }[] } | null;
  for (const list of [s?.db?.messages, s?.messages]) {
    if (!Array.isArray(list)) continue;
    for (const m of list) if (typeof m?.expiresAt === "number") yield m.expiresAt;
  }
}

/** The soonest a disappearing message in this state leaves after `now`. */
function nextExpiry(state: unknown, now: number): number | undefined {
  let soonest: number | undefined;
  for (const at of expiries(state)) if (at > now && (soonest === undefined || at < soonest)) soonest = at;
  return soonest;
}

function expiresBetween(state: unknown, from: number, to: number) {
  for (const at of expiries(state)) if (at > from && at <= to) return true;
  return false;
}
