/**
 * Locked to-do lists share the web app's format. Everything happens on the device:
 *  - a random 32-byte key K locks the lists; K is stored on the server only wrapped (secretbox) with a key derived from
 *    the user's To-Do password: PBKDF2-HMAC-SHA256(password, salt, iterations) → 32 bytes.
 *  - each locked list name and each to-do in it (title + note) is sealed with K: "v1." + base64(nonce ‖ secretbox).
 * The server never gets the To-Do password, K or the derived key. Changing the password (old password + email code)
 * wraps the same K again; a forgotten password can be reset by email code, but then the locked lists are deleted.
 */
import nacl from "tweetnacl";
import { fromB64, fromUtf8, toB64, utf8 } from "./e2eCore";
import type { TodoVault } from "./types";

export const TODO_ITERATIONS = 210_000;
export const TODO_MIN_PASSWORD = 6;
/** what the server shows for a to-do in a locked list (reminders ring with this text) */
export const LOCKED_TITLE = "🔒 To-Do reminder";
/** What a to-do in a locked list holds. */
export type LockedTask = { title: string; note?: string; noteHtml?: string };

// ---- SHA-256 + PBKDF2 (pure JS, for phones without WebCrypto; the web uses WebCrypto — same result)
// Keep working words signed so JS engines can use signed 32-bit arithmetic in the SHA-256 rounds.
const K256 = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV256 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const W = new Int32Array(64);
/** one SHA-256 block (16 words in w[0..15]) into state h */
function block(h: Int32Array, w: Int32Array) {
  for (let i = 16; i < 64; i++) {
    const a = w[i - 15], b = w[i - 2];
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
  for (let i = 0; i < 64; i += 2) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (k + s1 + (g ^ (e & (f ^ g))) + K256[i] + w[i]) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) | (c & (a | b)))) | 0;
    const nextA = (t1 + t2) | 0;
    const nextE = (d + t1) | 0;

    // Run the next round directly on the rotated registers.
    const nextS1 = ((nextE >>> 6) | (nextE << 26)) ^ ((nextE >>> 11) | (nextE << 21)) ^ ((nextE >>> 25) | (nextE << 7));
    const nextT1 = (g + nextS1 + (f ^ (nextE & (e ^ f))) + K256[i + 1] + w[i + 1]) | 0;
    const nextS0 = ((nextA >>> 2) | (nextA << 30)) ^ ((nextA >>> 13) | (nextA << 19)) ^ ((nextA >>> 22) | (nextA << 10));
    const nextT2 = (nextS0 + ((nextA & a) | (b & (nextA | a)))) | 0;

    k = f; g = e; f = nextE; e = (c + nextT1) | 0;
    d = b; c = a; b = nextA; a = (nextT1 + nextT2) | 0;
  }
  h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
  h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + k) | 0;
}
/** SHA-256 of any bytes */
export function sha256(msg: Uint8Array): Uint8Array {
  const len = msg.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  const bits = len * 8;
  buf[total - 4] = bits >>> 24; buf[total - 3] = bits >>> 16; buf[total - 2] = bits >>> 8; buf[total - 1] = bits;
  buf[total - 5] = Math.floor(bits / 2 ** 32);
  const h = new Int32Array(IV256);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = (buf[o + i * 4] << 24) | (buf[o + i * 4 + 1] << 16) | (buf[o + i * 4 + 2] << 8) | buf[o + i * 4 + 3];
    block(h, W);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) { out[i * 4] = h[i] >>> 24; out[i * 4 + 1] = h[i] >>> 16; out[i * 4 + 2] = h[i] >>> 8; out[i * 4 + 3] = h[i]; }
  return out;
}

/**
 * PBKDF2-HMAC-SHA256, one 32-byte block. The HMAC inner/outer states are computed once, so each round is 2 SHA blocks.
 * Every `yieldEvery` rounds it waits a moment (`pause`), so a phone's screen keeps responding while it works.
 */
export async function pbkdf2Js(password: Uint8Array, salt: Uint8Array, iterations: number, yieldEvery = 0, pause?: () => Promise<void>): Promise<Uint8Array> {
  const key = password.length > 64 ? sha256(password) : password;
  const pad = new Uint8Array(64); pad.set(key);
  const state = (x: number) => {
    const h = new Int32Array(IV256);
    for (let i = 0; i < 16; i++) W[i] = ((pad[i * 4] ^ x) << 24) | ((pad[i * 4 + 1] ^ x) << 16) | ((pad[i * 4 + 2] ^ x) << 8) | (pad[i * 4 + 3] ^ x);
    block(h, W);
    return h;
  };
  const inner = state(0x36), outer = state(0x5c);
  // the first round: HMAC(salt ‖ INT(1)) — done the plain way
  const ipad = new Uint8Array(64 + salt.length + 4);
  for (let i = 0; i < 64; i++) ipad[i] = pad[i] ^ 0x36;
  ipad.set(salt, 64); ipad[ipad.length - 1] = 1;
  const opad = new Uint8Array(96);
  for (let i = 0; i < 64; i++) opad[i] = pad[i] ^ 0x5c;
  opad.set(sha256(ipad), 64);
  const u = sha256(opad);
  // Each remaining HMAC hashes a 32-byte message after the 64-byte key block.
  // Compression leaves the first 16 schedule words intact, so the padding is set once.
  const words = new Int32Array(64);
  words[8] = 0x80000000;
  words[15] = 768;
  const acc = new Int32Array(8);
  const h = new Int32Array(8);
  for (let i = 0; i < 8; i++) {
    acc[i] = words[i] = (u[i * 4] << 24) | (u[i * 4 + 1] << 16) | (u[i * 4 + 2] << 8) | u[i * 4 + 3];
  }

  const batchSize = pause && yieldEvery > 0 ? yieldEvery : iterations;
  let round = 1;
  while (round < iterations) {
    const end = Math.min(round + batchSize, iterations);
    for (; round < end; round++) {
      h.set(inner);
      block(h, words);
      words.set(h);
      h.set(outer);
      block(h, words);
      words.set(h);
      for (let i = 0; i < 8; i++) acc[i] ^= h[i];
    }
    if (pause && round < iterations) await pause();
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) { out[i * 4] = acc[i] >>> 24; out[i * 4 + 1] = acc[i] >>> 16; out[i * 4 + 2] = acc[i] >>> 8; out[i * 4 + 3] = acc[i]; }
  pad.fill(0); ipad.fill(0); opad.fill(0);
  return out;
}

const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

/** Use Web Crypto where available and keep the same PBKDF2 parameters on native clients. */
async function derive(password: Uint8Array, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.importKey !== "function" || typeof subtle.deriveBits !== "function") {
    return pbkdf2Js(password, salt, iterations, 4000, breathe);
  }
  try {
    const base = await subtle.importKey("raw", password as BufferSource, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, 256));
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "NotSupportedError") throw error;
    return pbkdf2Js(password, salt, iterations, 4000, breathe);
  }
}

/** fingerprint of K that the server keeps (it can't be turned back into K) */
export const keyIdOf = (k: Uint8Array) => toB64(sha256(k).slice(0, 16));
/** the unlocked key still matches the To-Do password on the server (not replaced by a reset on another device) */
export const keyFits = (k: Uint8Array | null, v: TodoVault | undefined): k is Uint8Array => !!k && !!v && keyIdOf(k) === v.keyId;

/** Make a new lock key K and wrap it with the password. Returns what the server keeps (+ K for this session). */
export async function newVault(password: string): Promise<{ vault: TodoVault; key: Uint8Array }> {
  const key = nacl.randomBytes(32);
  return { vault: await wrapKey(key, password), key };
}

/** Wrap K with (another) password — changing the To-Do password keeps the same K. */
export async function wrapKey(key: Uint8Array, password: string): Promise<TodoVault> {
  const salt = nacl.randomBytes(16);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const kek = await derive(utf8(password), salt, TODO_ITERATIONS);
  const wrapped = nacl.secretbox(key, nonce, kek);
  kek.fill(0);
  return { salt: toB64(salt), iterations: TODO_ITERATIONS, nonce: toB64(nonce), wrapped: toB64(wrapped), keyId: keyIdOf(key) };
}

export type NotesPasswordDeriver = (password: Uint8Array, salt: Uint8Array, iterations: number) => Promise<Uint8Array | null>;

/** Open the lock key with the password. null = wrong password. */
export async function openVault(v: TodoVault, password: string, fastDerive?: NotesPasswordDeriver): Promise<Uint8Array | null> {
  const passwordBytes = utf8(password);
  const salt = fromB64(v.salt);
  let kek: Uint8Array | null = null;
  try {
    kek = await fastDerive?.(passwordBytes, salt, v.iterations) ?? await derive(passwordBytes, salt, v.iterations);
    const key = nacl.secretbox.open(fromB64(v.wrapped), fromB64(v.nonce), kek);
    return key && keyIdOf(key) === v.keyId ? key : null;
  } finally {
    passwordBytes.fill(0);
    kek?.fill(0);
  }
}

/** Seal any JSON value with K → "v1.<base64>". */
export function seal(key: Uint8Array, value: unknown): string {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const box = nacl.secretbox(utf8(JSON.stringify(value)), nonce, key);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce); out.set(box, nonce.length);
  return `v1.${toB64(out)}`;
}
/** Open a sealed value. null = not ours / damaged. */
export function unseal<T>(key: Uint8Array, s: string | undefined): T | null {
  if (!s || !s.startsWith("v1.")) return null;
  const b = fromB64(s.slice(3));
  const n = nacl.secretbox.nonceLength;
  const plain = b.length > n ? nacl.secretbox.open(b.subarray(n), b.subarray(0, n), key) : null;
  if (!plain) return null;
  try { return JSON.parse(fromUtf8(plain)) as T; } catch { return null; }
}

// ---- the unlocked key, kept only in memory (closing the app / tab locks again)
let current: { userId: string; key: Uint8Array } | null = null;
const listeners = new Set<() => void>();
export const todoKey = (userId: string) => (current?.userId === userId ? current.key : null);
export function setTodoKey(userId: string, key: Uint8Array | null) {
  if (current && current.key !== key) current.key.fill(0);
  current = key ? { userId, key } : null;
  listeners.forEach((f) => f());
}
export const onTodoKey = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

type TaskLike = { id: string; title: string; note?: string; noteHtml?: string; enc?: string; listId?: string };
type ListLike = { id: string; name: string; enc?: string };
/**
 * Tasks and lists as the user sees them: with the key, locked ones are opened (title, note, name); without it they stay
 * locked (`locked: true`) — screens hide those to-dos and show the list as "🔒 Locked list".
 */
export function openTodos<T extends TaskLike, L extends ListLike>(key: Uint8Array | null, tasks: T[], lists: L[]) {
  const outLists = lists.map((l) => {
    if (!l.enc) return { ...l, locked: false, secret: false };
    const name = key ? unseal<string>(key, l.enc) : null;
    return { ...l, name: name ?? "Locked list", locked: name === null, secret: true }; // screens add the 🔒
  });
  const outTasks = tasks.map((t) => {
    if (!t.enc) return { ...t, locked: false };
    const x = key ? unseal<LockedTask>(key, t.enc) : null;
    return x ? { ...t, title: x.title, note: x.note, noteHtml: x.noteHtml, locked: false } : { ...t, locked: true };
  });
  return { tasks: outTasks, lists: outLists };
}

/** Lock a list: its name + every to-do in it sealed (for list.lock). */
export function lockPayload(key: Uint8Array, list: { id: string; name: string }, tasks: TaskLike[]) {
  return {
    id: list.id, enc: seal(key, list.name),
    tasks: tasks.filter((t) => t.listId === list.id).map((t) => ({ id: t.id, enc: seal(key, { title: t.title, note: t.note, noteHtml: t.noteHtml } satisfies LockedTask) })),
  };
}
/** Remove a list's lock (for list.unlock) — `tasks` already opened. */
export function unlockPayload(list: { id: string; name: string }, tasks: TaskLike[]) {
  return { id: list.id, name: list.name, tasks: tasks.filter((t) => t.listId === list.id).map((t) => ({ id: t.id, title: t.title, note: t.note, noteHtml: t.noteHtml })) };
}

/** "2 locked lists and 1 locked to-do" — what a password reset deletes ("" when nothing is locked) */
export function lockedText(lists: number, todos: number, notes = 0) {
  const parts = [notes ? `${notes} locked note${notes > 1 ? "s" : ""}` : "", lists ? `${lists} locked list${lists > 1 ? "s" : ""} (with their to-dos)` : "", todos ? `${todos} locked to-do${todos > 1 ? "s" : ""}` : ""].filter(Boolean);
  return parts.join(" and ");
}
