import { Global, Module } from "@nestjs/common";
import { RedisService } from "./redis.service";

/** The shared Redis connection (optional — see RedisService). */
@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
