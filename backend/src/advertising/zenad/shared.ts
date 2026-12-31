// SPDX-License-Identifier: Apache-2.0
// Modified for Business Messaging. See README.md for changes from ZenAd.
import { randomUUID } from "node:crypto";

export type ZenAdIdPrefix =
  | "app"
  | "slot"
  | "camp"
  | "crt"
  | "adv"
  | "imp"
  | "evt"
  | "req"
  | "vast"
  | "bid";

export function createZenAdId(prefix: ZenAdIdPrefix): string {
  return `${prefix}_${randomUUID()}`;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date()
};

export function toIsoDate(date: Date): string {
  return date.toISOString();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function pickHighestBy<T>(items: readonly T[], score: (item: T) => number): T | undefined {
  let winner: T | undefined;
  let winnerScore = Number.NEGATIVE_INFINITY;

  for (const item of items) {
    const itemScore = score(item);
    if (itemScore > winnerScore) {
      winner = item;
      winnerScore = itemScore;
    }
  }

  return winner;
}
