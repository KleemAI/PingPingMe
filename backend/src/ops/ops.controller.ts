import { Controller, Get, HttpCode, Post } from "@nestjs/common";
import { AdminOnly, Public } from "../auth/decorators";
import { forbidden } from "../common/errors";
import { env } from "../config/env";
import { SeedService } from "../database/seed/seed.service";
import { UnitOfWork } from "../database/unit-of-work.service";
import { RedisService } from "../redis/redis.service";
import { RateLimiter } from "../security/rate-limiter.service";

@Controller()
export class OpsController {
  constructor(private readonly uow: UnitOfWork, private readonly seed: SeedService, private readonly redis: RedisService, private readonly limiter: RateLimiter) {}

  /** Liveness + database check. */
  @Public() @Get("health")
  async health() {
    const started = Date.now();
    const version = await this.uow.version(); // also verifies the database is reachable
    const dbLatencyMs = Date.now() - started;
    // redis: "off" (no REDIS_URL — memory is used), "up", or "down" (memory is used until it is back)
    const redis = !this.redis.client ? "off" : this.redis.ready ? "up" : "down";
    return { ok: true, db: "up", dbLatencyMs, redis, version, time: new Date().toISOString() };
  }

  /** Admin only: wipe and restore the demo data (needs ALLOW_RESET=true). */
  @Post("dev/reset") @AdminOnly() @HttpCode(200)
  async reset() {
    if (!env.allowReset) throw forbidden("Demo reset is disabled (ALLOW_RESET=false)");
    await this.seed.reset();
    await this.limiter.reset(); // a fresh start: rate limits and login locks too (they live in Redis across restarts)
    return { ok: true };
  }
}
