import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync,
  CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { mark } from "./startupTiming";
import { storage } from "./storage";
import type { PeopleSnapshot } from "./peopleFeed";

const keyName = "bm_inbox_aes_v1";
const file = () => new File(Paths.cache, "inbox-v1.bin");
const maxBytes = 4 * 1024 * 1024;
const lifetime = 12 * 60 * 60 * 1000;
let generation = 0;
let queue = Promise.resolve();

async function owner(server: string, token: string) {
  return digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([server, token]));
}

// Only the API snapshot is stored. Decrypted previews, credentials and account
// state never enter the cache. The key stays in the platform secure store.
export async function readInbox(server: string, token: string) {
  if (Platform.OS === "web") return;
  try {
    const source = file();
    if (!source.exists || !source.size || source.size > maxBytes) return;
    const [secret, id, bytes] = await Promise.all([storage.get(keyName), owner(server, token), source.bytes()]);
    if (!secret) return;
    const key = await AESEncryptionKey.import(secret, "base64");
    const content = await aesDecryptAsync(AESSealedData.fromCombined(bytes), key);
    const data = JSON.parse(new TextDecoder().decode(content));
    const age = Date.now() - data.time;
    if (id !== data.id || !(age >= 0 && age < lifetime) || !Number.isSafeInteger(data.version)) return;
    const snapshot: PeopleSnapshot = { ...data.snapshot, starred: new Set<string>(data.snapshot.starred) };
    return { version: data.version as number, snapshot };
  } catch { /* A missing, invalid or evicted cache is a normal cold start. */ }
}

export function saveInbox(server: string, token: string, version: number, snapshot: PeopleSnapshot) {
  if (Platform.OS === "web" || version < 0) return;
  const current = generation;
  queue = queue.then(async () => {
    if (generation !== current) return;
    const id = await owner(server, token);
    const payload = JSON.stringify({ id, version, time: Date.now(),
      snapshot: { ...snapshot, starred: [...snapshot.starred] } });
    if (payload.length >= maxBytes) return;
    const secret = await storage.get(keyName);
    const key = secret ? await AESEncryptionKey.import(secret, "base64") : await AESEncryptionKey.generate();
    if (!secret) await storage.set(keyName, await key.encoded("base64"));
    const sealed = await aesEncryptAsync(new TextEncoder().encode(payload), key);
    const bytes = await sealed.combined();
    if (generation !== current || bytes.length > maxBytes) return;
    file().write(bytes);
    mark("cacheSaved");
  }).catch(() => { /* Storage trouble must not interrupt live chat. */ });
}

export function clearInbox() {
  if (Platform.OS === "web") return;
  generation++;
  queue = queue.then(async () => {
    await storage.remove(keyName).catch(() => {});
    const source = file();
    if (source.exists) source.delete();
  }).catch(() => {});
}
