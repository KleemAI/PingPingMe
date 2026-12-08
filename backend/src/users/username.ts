import { randomInt } from "crypto";
import { In, Not, type EntityManager } from "typeorm";
import { UserEntity } from "../database/entities";
import { AppError, badRequest } from "../common/errors";
import type { Payload } from "../common/util";
import type { Tx } from "../database/unit-of-work.service";
import type { UsernameCheck } from "../common/contract";

/**
 * Usernames: 3–30 letters, digits, "_" or "." — starts with a letter or digit, no ".." and no "." at the end.
 * Unique without regard to case: the lower-case copy (`username_key`) has a unique index; `username` keeps the case people typed.
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.]*$/;
const RESERVED = new Set([
  "admin", "administrator", "root", "support", "help", "system", "team", "staff", "official", "moderator", "mod",
  "security", "api", "www", "null", "undefined", "me", "you", "everyone", "here", "settings", "login", "signup",
]);

/** Leading "@" and surrounding spaces don't count: "@Orange " → "Orange". */
export const tidyUsername = (v: unknown) => String(v ?? "").trim().replace(/^@+/, "");
export const usernameKey = (v: string) => v.toLowerCase();

/** Chat search accepts a full handle or a literal fragment of at least two characters. */
export function chatUsernameQuery(raw: unknown): string | null {
  const query = usernameKey(tidyUsername(raw));
  return /^[a-z0-9_.]{2,30}$/.test(query) ? query : null;
}

export function chatUsernameScore(query: string | null, username?: string | null): number {
  if (!query || !username) return 0;
  const key = usernameKey(username);
  if (key === query) return 1;
  if (key.startsWith(query)) return 0.95;
  return key.includes(query) ? 0.85 : 0;
}

/** null when the username is well-formed, else what's wrong (shown under the field). */
export function usernameProblem(u: string): string | null {
  if (u.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters`;
  if (u.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters`;
  if (!USERNAME_RE.test(u)) return /^[_.]/.test(u) ? "Start with a letter or a number" : "Only letters, numbers, _ and .";
  if (u.includes("..")) return "No two dots in a row";
  if (u.endsWith(".")) return "Can't end with a dot";
  if (RESERVED.has(usernameKey(u))) return "That username is reserved";
  return null;
}

// friendly two-word names + digits: "kusamaburrito2422", "mangotiger0815"…
const FIRST = [
  "kusama", "mango", "cosmic", "sunny", "lucky", "turbo", "velvet", "pixel", "misty", "zesty", "breezy", "cozy", "dizzy", "fuzzy",
  "jolly", "mellow", "nimble", "peppy", "quirky", "snazzy", "spicy", "swift", "tiny", "witty", "brave", "calm", "clever", "crispy",
  "golden", "happy", "honey", "icy", "jazzy", "lunar", "magic", "neon", "noble", "ocean", "polar", "rapid", "royal", "silver",
  "solar", "stormy", "sugar", "wild", "amber", "bouncy", "chill", "dreamy", "frosty", "groovy", "humble", "kind", "lazy",
  "lively", "minty", "proud", "rusty", "shiny", "sleepy", "smoky", "sparky", "starry", "sweet", "twinkly", "urban", "vivid",
];
const SECOND = [
  "burrito", "tiger", "panda", "falcon", "otter", "mango", "noodle", "pickle", "waffle", "taco", "dumpling", "samosa", "ladoo",
  "biscuit", "cookie", "muffin", "pretzel", "koala", "lemur", "llama", "penguin", "rabbit", "fox", "owl", "hawk", "whale",
  "dolphin", "turtle", "gecko", "bison", "moose", "sparrow", "parrot", "peacock", "comet", "rocket", "nebula", "meteor", "cactus",
  "lotus", "maple", "pebble", "river", "canyon", "glacier", "thunder", "breeze", "ember", "phoenix", "dragon", "yeti", "jaguar",
  "cheetah", "badger", "beaver", "walrus", "pepper", "chutney", "jalebi", "paneer", "kulfi", "chai", "coconut", "papaya", "guava",
];
const pick = <T,>(xs: T[]) => xs[randomInt(xs.length)];

/** A random friendly username, e.g. "kusamaburrito2422". Not checked against the database. */
export function randomUsername(): string {
  let a = pick(FIRST), b = pick(SECOND);
  while (b === a) b = pick(SECOND);
  return `${a}${b}${String(randomInt(10_000)).padStart(4, "0")}`;
}

/** Of these names, the ones somebody (other than `selfId`) already has — one query. Keys are lower-case. */
async function takenKeys(em: EntityManager, names: string[], selfId?: string): Promise<Set<string>> {
  const keys = [...new Set(names.map(usernameKey))];
  if (!keys.length) return new Set();
  const rows = await em.find(UserEntity, {
    select: { id: true, usernameKey: true },
    where: { usernameKey: In(keys), ...(selfId ? { id: Not(selfId) } : {}) },
  });
  return new Set(rows.map((r) => r.usernameKey!));
}

/** A random username nobody has yet (one query for a handful of tries). */
export async function freeRandomUsername(em: EntityManager): Promise<string> {
  for (let round = 0; round < 3; round++) {
    const tries = Array.from({ length: 6 }, randomUsername);
    const taken = await takenKeys(em, tries);
    const free = tries.find((t) => !taken.has(usernameKey(t)));
    if (free) return free;
  }
  return `${randomUsername()}${randomInt(100)}`;
}

/** Names close to what they typed — "Orange" → Orange1, Orange12, Orange_, Orange_1… — in the order we'd offer them. */
function closeTo(base: string): string[] {
  // keep only allowed characters; fit the longest suffix inside the limit
  let b = base.replace(/[^A-Za-z0-9_.]/g, "").replace(/\.{2,}/g, ".").replace(/^[_.]+/, "").replace(/\.+$/, "");
  if (b.length < 2) b = `${b}${pick(SECOND)}`;
  b = b.slice(0, USERNAME_MAX - 5);
  const r2 = String(randomInt(10, 100)), r3 = String(randomInt(100, 1000)), r4 = String(randomInt(1000, 10_000));
  const year = String(new Date().getFullYear());
  return [
    `${b}1`, `${b}12`, `${b}_`, `${b}_1`, `${b}2`, `${b}.${r2}`, `${b}${r2}`, `${b}_${r3}`, `${b}123`, `${b}${year}`, `the${b}`.slice(0, USERNAME_MAX), `${b}${r4}`,
  ].filter((c) => !usernameProblem(c));
}

/**
 * Is this username free for this person? `available` is true when it's free (or already theirs).
 * When it's taken or not allowed, up to 4 free names close to it — all from a single query.
 */
export async function checkUsername(em: EntityManager, raw: unknown, selfId?: string): Promise<UsernameCheck> {
  const username = tidyUsername(raw);
  const problem = usernameProblem(username);
  const near = closeTo(username || "user");
  const taken = await takenKeys(em, problem ? near : [username, ...near], selfId);
  const suggestions = near.filter((n) => !taken.has(usernameKey(n))).slice(0, 4);
  if (problem) return { username, available: false, error: problem, suggestions };
  if (taken.has(usernameKey(username))) return { username, available: false, error: `@${username} is taken`, suggestions };
  return { username, available: true, suggestions: [] };
}

/** username.claim `{ username }` — sets your username (keeps the random one when it's the same). */
export async function claimUsername(tx: Tx, p: Payload) {
  const username = tidyUsername(p.username);
  const problem = usernameProblem(username);
  if (problem) throw badRequest(problem);
  const me = await tx.em.findOne(UserEntity, { where: { id: tx.user.id } });
  if (!me) throw badRequest("Account not found");
  if (me.username !== username) {
    const clash = await tx.em.count(UserEntity, { where: { usernameKey: usernameKey(username), id: Not(me.id) } });
    if (clash) throw new AppError(409, `@${username} is taken`, { code: "username_taken", suggestions: (await checkUsername(tx.em, username, me.id)).suggestions });
  }
  await tx.em.update(UserEntity, { id: me.id }, { username, usernameKey: usernameKey(username), usernameClaimed: true });
  return { username };
}

/** Postgres "unique_violation": two people claimed the same name at the same moment. */
export const isUniqueViolation = (e: unknown) => (e as { code?: string; driverError?: { code?: string } })?.code === "23505"
  || (e as { driverError?: { code?: string } })?.driverError?.code === "23505";
