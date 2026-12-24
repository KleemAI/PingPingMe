import type { P2PState } from "../common/contract";
import { P2PCancellationLimitEntity, UserEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";
import { AppError } from "../common/errors";

const LIMIT = 6;
const HOURS = [24, 48, 168];
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" });

export async function requireMarketAccess(em: Tx["em"], userId: string) {
  // Recheck inside the write lock, even when the session was loaded before the suspension.
  const [account, row] = await Promise.all([
    em.findOne(UserEntity, { where: { id: userId }, select: { active: true, p2pSuspended: true } }),
    em.findOneBy(P2PCancellationLimitEntity, { userId }),
  ]);
  if (!account?.active) throw new AppError(401, "Account disabled");
  if (account.p2pSuspended) {
    throw new AppError(403, "An admin has suspended your P2P access.", { code: "p2p_suspended" });
  }
  if (row?.blockedUntil && row.blockedUntil > Date.now()) {
    throw new AppError(403, "P2P access paused after six cancellations in one day", {
      code: "p2p_paused", blockedUntil: row.blockedUntil,
    });
  }
  return row;
}

export function cancellationState(row: P2PCancellationLimitEntity | null, now = Date.now()): P2PState["cancellations"] {
  return {
    today: row?.day === day.format(now) ? row.count : 0,
    limit: LIMIT,
    nextBlockHours: HOURS[Math.min(row?.strikes ?? 0, HOURS.length - 1)],
  };
}

/** Count the initiator's first confirmed action under the order write lock. */
export async function recordCancellation(tx: Tx, now: number) {
  const userId = tx.user.id;
  const row = await requireMarketAccess(tx.em, userId);
  const state = cancellationState(row, now);
  const count = state.today + 1;
  const pause = count === LIMIT;
  await tx.em.save(P2PCancellationLimitEntity, {
    userId, day: day.format(now), count,
    strikes: (row?.strikes ?? 0) + Number(pause),
    blockedUntil: pause ? now + state.nextBlockHours * 3_600_000 : null,
  });
  return pause ? state.nextBlockHours : undefined;
}
