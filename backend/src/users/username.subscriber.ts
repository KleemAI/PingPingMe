import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EventSubscriber, IsNull, type EntitySubscriberInterface, type InsertEvent } from "typeorm";
import { UserEntity } from "../database/entities";
import { randomUsername, usernameKey } from "./username";

/**
 * Every new account gets a username, however it is made (sign-up, a team member or reseller login, demo data):
 * a random friendly one unless the code creating it set one. `username_key` always follows `username`.
 */
@EventSubscriber()
export class UsernameSubscriber implements EntitySubscriberInterface<UserEntity> {
  listenTo() { return UserEntity; }

  beforeInsert(event: InsertEvent<UserEntity>) {
    const u = event.entity as Partial<UserEntity> | undefined;
    if (!u) return;
    if (!u.username) u.username = randomUsername();
    u.usernameKey = usernameKey(u.username);
  }
}

/** Accounts from before usernames existed get a random one at start-up (they aren't asked to claim it). */
@Injectable()
export class UsernameBackfill implements OnApplicationBootstrap {
  private readonly log = new Logger("Usernames");
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async onApplicationBootstrap() {
    try {
      const rows = await this.ds.getRepository(UserEntity).find({ where: { usernameKey: IsNull() }, select: { id: true } });
      if (!rows.length) return;
      const names = new Set<string>();
      const values = rows.map((r) => {
        let n = randomUsername();
        while (names.has(n)) n = randomUsername();
        names.add(n);
        return [r.id, n];
      });
      // one statement for all of them (the database is far away); a clash with an existing name only skips that row until the next start
      const params = values.flat();
      const list = values.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(", ");
      await this.ds.query(
        `UPDATE users u SET username = v.n, username_key = lower(v.n)
           FROM (VALUES ${list}) AS v(id, n)
          WHERE u.id = v.id AND u.username_key IS NULL
            AND NOT EXISTS (SELECT 1 FROM users x WHERE x.username_key = lower(v.n))`,
        params,
      );
      // a new data version, so the apps (and copies of GET /state in Redis) show the new names
      await this.ds.query(`INSERT INTO counters(key, value) VALUES ('version', 1) ON CONFLICT (key) DO UPDATE SET value = counters.value + 1`);
      this.log.log(`Gave ${rows.length} existing account(s) a random username`);
    } catch (e) {
      this.log.error(`Username backfill failed: ${(e as Error).message}`);
    }
  }
}
