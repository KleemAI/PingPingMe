/**
 * End-to-end encryption in the app (personal chats and groups). This phone's key pair stays in the Keystore /
 * Keychain (SecureStore), one per signed-in person; its public key is registered on the session. A new phone (or the
 * app installed again) gets a new key, so older encrypted messages can't be opened there — like WhatsApp without a backup.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { CallNotify } from "../../modules/call-notify";
import { storage } from "./storage";
import { useStore } from "./store";
import { formFile, photoPreview, readBytes, shrinkPhoto } from "./media";
import { E2E_GROUP_LIMIT } from "./people";
import type { Attachment } from "./types";
import {
  E2E_MIME, decryptFile, decryptMessage, encryptFile, encryptMessage, newDevice, publicKeyOf, setRandom, warmSharedKey,
  type DeviceKey, type E2EBody, type E2EEnvelope, type MyDevice,
} from "./e2eCore";

setRandom((n) => Crypto.getRandomBytes(n)); // the phone's secure random source

type Api = (path: string, init?: RequestInit) => Promise<Response>;
type DeviceEntry = { promise: Promise<MyDevice | null>; ready?: MyDevice };
const devices = new Map<string, DeviceEntry>();

/** This phone's device for `userId` (creates and registers its key the first time). null = not available. */
export function myDevice(userId: string, api: Api, session = ""): Promise<MyDevice | null> {
  // per sign-in: after signing out and in again this phone is a new device (same key, new session)
  const cacheKey = `${userId}:${session}`;
  let p = devices.get(cacheKey)?.promise;
  if (!p) {
    p = (async () => {
      const slot = `bm_e2e_${userId}`;
      let secretKey = await storage.get(slot).catch(() => null);
      if (!secretKey) {
        secretKey = newDevice().secretKey;
        await storage.set(slot, secretKey);
      }
      const publicKey = publicKeyOf(secretKey);
      const now = await api("/api/v1/e2e/me").then((x) => (x.ok ? x.json() : null)).catch(() => null) as { deviceId?: string; publicKey?: string } | null;
      if (!now?.deviceId) return null;
      if (now.publicKey !== publicKey) {
        const r = await api("/api/v1/e2e/device", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ publicKey }) }).catch(() => null);
        if (!r?.ok) return null;
      }
      // Older builds still receive the generic notification.
      if (Platform.OS === "android" && CallNotify?.enableMessagePreview) {
        await CallNotify.enableMessagePreview(now.deviceId, secretKey).catch(() => false);
      }
      return { id: now.deviceId, publicKey, secretKey };
    })().catch(() => null);
    const entry: DeviceEntry = { promise: p };
    devices.set(cacheKey, entry);
    p.then(d => {
      if (devices.get(cacheKey) !== entry) return;
      if (d) entry.ready = d;
      else devices.delete(cacheKey);
    });
  }
  return p;
}
/** Forget the cached device (after signing out the session changes). */
export const resetE2E = () => devices.clear();

/** The server answers up to 300 people per call (and keeps the address short), so bigger groups ask in chunks. */
const KEYS_PER_CALL = 300;
const MAX_E2E_DEVICES = 5_000;

export async function devicesOf(userIds: string[], api: Api): Promise<Record<string, DeviceKey[]> | null> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return {};
  if (ids.length > E2E_GROUP_LIMIT) return null; // a large group (you + others over the limit): not encrypted
  // the server takes an envelope sealed for up to 5,000 devices: a big group asks for fewer per person (most recent first)
  const per = Math.max(1, Math.floor(MAX_E2E_DEVICES / ids.length));
  const out: Record<string, DeviceKey[]> = {};
  for (let i = 0; i < ids.length; i += KEYS_PER_CALL) {
    const part = ids.slice(i, i + KEYS_PER_CALL);
    const r = await api(`/api/v1/e2e/keys?users=${encodeURIComponent(part.join(","))}&per=${per}`).catch(() => null);
    if (!r?.ok) return null; // all or nothing: a missing chunk would leave people out
    Object.assign(out, (await r.json().catch(() => ({}))).keys ?? {});
  }
  return out;
}

const opened = new Map<string, E2EBody | null>();
export function openMessage(id: string, e: E2EEnvelope, me: MyDevice | null): E2EBody | null {
  if (!me) return null;
  const k = `${me.id}:${id}:${e.nonce}`; // an edited message has a new envelope (new nonce)
  if (!opened.has(k)) opened.set(k, decryptMessage(e, me));
  return opened.get(k) ?? null;
}
/** The photo preview fields (blurred stand-in + real size) of a file, only those that are set. */
export function looks(f: { preview?: string; w?: number; h?: number }): { preview?: string; w?: number; h?: number } {
  return {
    ...(typeof f.preview === "string" && f.preview.length <= 1500 && f.preview.startsWith("data:image/jpeg;base64,") ? { preview: f.preview } : {}),
    ...(typeof f.w === "number" && typeof f.h === "number" && f.w > 0 && f.h > 0 ? { w: f.w, h: f.h } : {}),
  };
}
export function filesOf(body: E2EBody | null, server: Attachment[]): Attachment[] {
  if (!body) return [];
  return server.flatMap((a) => {
    const f = body.files.find((x) => x.id === a.id);
    return f ? [{ id: a.id, name: f.name, mime: f.mime, size: f.size, ...looks(f), e2e: { key: f.key, nonce: f.nonce } }] : [];
  });
}
export const LOCKED_TEXT = "🔒 Waiting for this message. It was encrypted before this phone was set up, so it can't be opened here.";
/** Text of a chat message for lists and bubbles — encrypted ones are opened on this phone. */
export function msgText(m: { id: string; text: string; e2e?: E2EEnvelope; deleted?: boolean }, dev: MyDevice | null) {
  if (m.deleted) return "🚫 This message was deleted";
  if (!m.e2e) return m.text;
  const b = openMessage(m.id, m.e2e, dev);
  return b ? b.text : dev ? LOCKED_TEXT : "🔒 Encrypted message";
}

type Picked = { uri: string; name: string; mimeType?: string; size?: number; file?: Blob };
const safe = (s: string) => s.replace(/[^\w.\-]+/g, "_").slice(-80);

/** Encrypt a file on the phone and upload it (photos are made small first). */
export async function uploadEncrypted(picked: Picked, api: Api): Promise<Attachment> {
  const f = await shrinkPhoto(picked);
  const pv = await photoPreview(f); // stays on this phone and inside the encrypted message — never sent to the server
  let bytes: Uint8Array;
  try {
    bytes = Platform.OS === "web" && f.file ? new Uint8Array(await f.file.arrayBuffer()) : await readBytes(f.uri);
  } catch {
    throw new Error("Couldn’t read this file. Save it to Downloads and select it again.");
  }
  const { data, key, nonce } = encryptFile(bytes);
  const fd = new FormData();
  if (Platform.OS === "web") fd.append("file", new Blob([data as BlobPart], { type: E2E_MIME }), "encrypted.bin");
  else fd.append("file", formFile({ data }, "encrypted.bin", E2E_MIME));
  const res = await api("/api/v1/files", { method: "POST", body: fd });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? "Upload failed");
  return { id: out.id, name: f.name, size: bytes.length, mime: f.mimeType ?? "application/octet-stream", ...(pv ? looks(pv) : {}), e2e: { key, nonce } };
}

const local = new Map<string, Promise<string | null>>();
/** A local file (or, in the web preview, a blob address) holding the decrypted content. */
export function decryptedUri(a: Attachment, server: string, token: string | null, report?: (percent: number) => void): Promise<string | null> {
  if (!a.e2e) return Promise.resolve(null);
  let p = local.get(a.id);
  if (!p) {
    p = (async () => {
      const url = `${server.replace(/\/$/, "")}/api/v1/files/${a.id}`;
      let data: Uint8Array;
      if (Platform.OS === "web") {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token ?? ""}` } });
        if (!r.ok) return null;
        data = new Uint8Array(await r.arrayBuffer());
      } else {
        const enc = new File(Paths.cache, `enc-${a.id}.bin`);
        if (enc.exists) enc.delete();
        const got = await File.createDownloadTask(url, enc, {
          headers: { Authorization: `Bearer ${token ?? ""}` },
          onProgress: report && (({ bytesWritten, totalBytes }) => {
            if (totalBytes > 0) report(Math.min(99, Math.floor(bytesWritten * 100 / totalBytes)));
          }),
        }).downloadAsync();
        if (!got) return null;
        data = await enc.bytes();
        enc.delete();
      }
      const plain = decryptFile(data, a.e2e!.key, a.e2e!.nonce);
      if (!plain) return null;
      if (Platform.OS === "web") return URL.createObjectURL(new Blob([plain as BlobPart], { type: a.mime }));
      const out = new File(Paths.cache, `e2e-${a.id}-${safe(a.name)}`);
      if (out.exists) out.delete();
      await out.write(plain);
      return out.uri;
    })().catch(() => null);
    local.set(a.id, p);
    p.then((u) => { if (!u) local.delete(a.id); });
  }
  return p;
}
/** undefined while opening, null if it can't be opened, else a local uri. */
export function useDecryptedUri(a: Attachment, report?: (percent: number) => void): string | null | undefined {
  const { server, token } = useStore();
  const key = JSON.stringify([server, token, a.id, a.e2e?.key]);
  const [opened, setOpened] = useState<{ key: string; uri: string | null }>();
  useEffect(() => {
    let live = true;
    decryptedUri(a, server, token, report && (percent => { if (live) report(percent); }))
      .then((u) => { if (live) setOpened({ key, uri: u }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return opened?.key === key ? opened.uri : undefined;
}

/** The bytes of a file on the server, as stored (still encrypted for an encrypted file). */
async function serverBytes(id: string, server: string, token: string | null): Promise<Uint8Array | null> {
  const url = `${server.replace(/\/$/, "")}/api/v1/files/${id}`;
  if (Platform.OS === "web") {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token ?? ""}` } });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  }
  const tmp = new File(Paths.cache, `fwd-${id}.bin`);
  if (tmp.exists) tmp.delete();
  const got = await File.createDownloadTask(url, tmp, { headers: { Authorization: `Bearer ${token ?? ""}` } }).downloadAsync();
  if (!got) return null;
  const bytes = await tmp.bytes();
  tmp.delete();
  return bytes;
}

async function uploadBytes(bytes: Uint8Array, name: string, type: string, api: Api, pv?: { preview?: string; w?: number; h?: number }): Promise<string> {
  const fd = new FormData();
  // plain uploads only: the server keeps the photo preview for the receivers
  if (pv?.preview) fd.append("preview", pv.preview);
  if (pv?.w && pv?.h) { fd.append("w", String(pv.w)); fd.append("h", String(pv.h)); }
  if (Platform.OS === "web") fd.append("file", new Blob([bytes as BlobPart], { type }), name);
  else fd.append("file", formFile({ data: bytes }, name, type));
  const res = await api("/api/v1/files", { method: "POST", body: fd });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? "Upload failed");
  return out.id as string;
}

/**
 * Forwarding a file into a chat of the other kind: a plain file going into an encrypted chat is encrypted on this phone
 * (a new upload), and an encrypted file going into a chat that isn't encrypted (a large group) is opened here and sent plain.
 */
export async function convertForForward(a: Attachment, encrypt: boolean, api: Api, server: string, token: string | null): Promise<Attachment> {
  const stored = await serverBytes(a.id, server, token);
  if (!stored) throw new Error(`Couldn't open ${a.name}`);
  if (encrypt) {
    const { data, key, nonce } = encryptFile(stored);
    return { id: await uploadBytes(data, "encrypted.bin", E2E_MIME, api), name: a.name, size: stored.length, mime: a.mime, ...looks(a), e2e: { key, nonce } };
  }
  const plain = a.e2e ? decryptFile(stored, a.e2e.key, a.e2e.nonce) : stored;
  if (!plain) throw new Error(`Couldn't open ${a.name}`);
  return { id: await uploadBytes(plain, a.name, a.mime, api, looks(a)), name: a.name, size: plain.length, mime: a.mime, ...looks(a) };
}

/** Seal a message for these people now (forwarding into another chat). null = not all of them can get encrypted messages. */
export async function sealTo(meId: string, people: string[], body: E2EBody, api: Api, session = ""): Promise<E2EEnvelope | null> {
  const others = [...new Set(people)].filter((x) => x && x !== meId);
  if (!others.length || others.length > E2E_GROUP_LIMIT) return null;
  const me = await myDevice(meId, api, session);
  if (!me) return null;
  const k = await devicesOf([meId, ...others], api);
  if (!k || !others.every((id) => (k[id]?.length ?? 0) > 0)) return null;
  return encryptMessage(body, me, Object.values(k).flat());
}

/** Encryption for one chat — see the web version (lib/client/e2e.ts). Pass [] for a large group (not encrypted, no key fetch). */
export function useE2E(meId: string | undefined, people: string[]) {
  const { api, token } = useStore();
  // Opening a thread after the inbox should use the already resolved key on frame one.
  const scope = meId ? meId + ":" + (token ?? "") : undefined;
  const [device, setDevice] = useState<{scope:string; value:MyDevice|null} | undefined>(() => {
    const cached = scope ? devices.get(scope) : undefined;
    return scope && cached?.ready ? {scope,value:cached.ready} : undefined;
  });
  const loadingDevice = !!scope && device?.scope !== scope;
  const me = device && device.scope === scope ? device.value : null;
  const [keys, setKeys] = useState<Record<string, DeviceKey[]> | null>(null);
  const recipients = JSON.stringify([...new Set(people)].filter((x) => x && x !== meId).sort());
  const others = useMemo<string[]>(() => JSON.parse(recipients), [recipients]);
  useEffect(() => {
    if (!meId || !scope) return;
    let active = true;
    const finish = (value:MyDevice|null) => { if (active) setDevice({scope,value}); };
    void myDevice(meId, api, token ?? "").then(finish, () => finish(null));
    return () => { active = false; };
  }, [meId, scope, api, token]);
  const load = useCallback(async () => {
    if (!meId || !others.length) return null;
    const k = await devicesOf([meId, ...others], api);
    setKeys(k);
    if (k) fresh.current = { at: Date.now(), k, who: others.join(",") };
    return k;
  }, [meId, others, api]);
  // the device list fetched in the last minute: a send uses it (one server call less, about a second) and refreshes it
  // in the background — a phone added that very minute picks up the next message
  const fresh = useRef<{ at: number; k: Record<string, DeviceKey[]>; who: string } | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) return load(); });
    return () => { active = false; };
  }, [load]);
  // work out the per-device secrets now, one at a time between frames, so pressing Send doesn't have to (slow on a phone)
  useEffect(() => {
    if (!me || !keys) return;
    const all = Object.values(keys).flat();
    let timer: ReturnType<typeof setTimeout>;
    const step = () => { if (warmSharedKey(me, all) > 0) timer = setTimeout(step, 30); };
    timer = setTimeout(step, 300);
    return () => clearTimeout(timer);
  }, [me, keys]);
  const enabled = !!me && !!keys && others.length > 0 && others.every((id) => (keys[id]?.length ?? 0) > 0);
  const seal = useCallback(async (body: E2EBody): Promise<E2EEnvelope | null> => {
    if (!me) return null;
    const recent = fresh.current && fresh.current.who === others.join(",") && Date.now() - fresh.current.at < 60_000 ? fresh.current.k : null;
    const k = recent ?? (await load());
    if (recent) void load();
    if (!k || !others.every((id) => (k[id]?.length ?? 0) > 0)) return null;
    return encryptMessage(body, me, Object.values(k).flat());
  }, [me, load, others]);
  /** what to send: { e2e } when the chat is encrypted, else { text } */
  const sealFor = useCallback(async (text: string, attachments: Attachment[]): Promise<{ text: string } | { e2e: E2EEnvelope }> => {
    const files = attachments.filter((a) => a.e2e).map((a) => ({ id: a.id, key: a.e2e!.key, nonce: a.e2e!.nonce, name: a.name, mime: a.mime, size: a.size, ...looks(a) }));
    if (!enabled && !files.length) return { text };
    const env = await seal({ text, files });
    if (env) return { e2e: env };
    if (files.length) throw new Error("Couldn't encrypt this message — try again");
    return { text };
  }, [enabled, seal]);
  return { me, loadingDevice, enabled, seal, sealFor };
}
