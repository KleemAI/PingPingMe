import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { In } from "typeorm";
import type { Subscription } from "rxjs";
import type { Attachment, User } from "../common/contract";
import { badRequest } from "../common/errors";
import { E2E_MIME } from "../common/e2e";
import { PushTokenEntity, SettingsEntity, UserEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { AuthService } from "../auth/auth.service";
import { AlertBus } from "../realtime/alerts.service";

const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;
const SEND_URL = () => process.env.EXPO_PUSH_URL ?? "https://exp.host/--/api/v2/push/send";
// Expo reports what FCM / APNs did with a message only in its receipt (a bad FCM V1 key → "ok" ticket, receipt InvalidCredentials).
// A custom EXPO_PUSH_URL (a test's fake Expo) gets receipts only when EXPO_RECEIPTS_URL says where.
const RECEIPTS_URL = () => process.env.EXPO_RECEIPTS_URL ?? (/\/push\/send$/.test(SEND_URL()) ? SEND_URL().replace(/\/send$/, "/getReceipts") : "");
const RECEIPT_DELAY = 20_000; // Expo: receipts are ready a little after the send
const RECEIPT_BATCH = 1_000; // ids per getReceipts request
const CHANNEL = "messages"; // created by the app (Android notification channel)
const EXPO_BATCH = 100; // messages per Expo request
const PARALLEL = 4; // Expo requests in flight at once (a 200,000-member group is 2,000+ requests)
const TOKEN_PAGE = 2_000; // people (and their tokens) read from the database at a time
const RATE = 500; // notifications per second to Expo, across everything this server sends (Expo allows ~600/s per project)
const RETRIES = 4; // HTTP 429 / 5xx: tries per batch, backing off 1 s, 2 s, 4 s…
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type GroupJob = { senderId: string; push: Push; n: number };
type Ticket = { status: string; id?: string; message?: string; details?: { error?: string } };

/**
 * channelId / sound: optional, for alerts louder than a message (e.g. a new P2P order → "orders" + "new_order.wav").
 * ttl (seconds): drop it if the phone can't be reached in time (an incoming call is worthless once it stopped ringing).
 */
// silent: data only (no title, body or sound): the app's own code reads it and nothing is shown
export type Push = { previewAt?: number; title: string; body: string; data: Record<string, string>; channelId?: string; sound?: string; ttl?: number; silent?: boolean };

/** Short text for a notification: the message (folded to one line) or what was attached. */
export function preview(text: string, attachments: Attachment[] = [], viewOnce = false) {
  const kind = (a?: Attachment) => !a ? "" : a.mime.startsWith("image/") ? "📷 Photo" : a.mime.startsWith("video/") ? "🎥 Video" : a.mime.startsWith("audio/") ? "🎤 Voice message" : "📎 File";
  if (viewOnce) {
    const mime = attachments[0]?.mime;
    if (mime === E2E_MIME) return "View-once media";
    return mime?.startsWith("video/") ? "View-once video" : "View-once photo";
  }
  const t = text.replace(/⁣/g, "").replace(/\s+/g, " ").trim();
  if (t) return t.length > 150 ? `${t.slice(0, 147)}…` : t;
  return kind(attachments[0]) || "New message";
}

/**
 * Push notifications through the Expo Push Service (→ FCM on Android), so a phone rings even when the app is closed.
 * Messages are sent after the database transaction commits, in the background (the sender never waits for it).
 * Tokens of devices that are signed out, or that Expo reports as no longer registered, are deleted.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("Push");
  private sub?: Subscription;
  /** group pushes waiting, one per group (newer messages fold into it), sent one group at a time */
  private readonly groupQueue = new Map<string, GroupJob>();
  private groupWorker?: Promise<void>;
  /** the rate gate: when the next notification may go out */
  private nextSlot = 0;

  constructor(private readonly uow: UnitOfWork, private readonly auth: AuthService, private readonly alerts: AlertBus) {}

  onModuleInit() {
    this.sub = this.auth.revoked$.subscribe((ids) => {
      this.uow.manager.delete(PushTokenEntity, { sessionId: In(ids) }).catch(() => {});
    });
  }
  onModuleDestroy() { this.sub?.unsubscribe(); }

  /** POST /push/register { token, platform } — this phone wants notifications for the signed-in account. */
  async register(user: User, sid: string, token: unknown, platform: unknown, sellerOnly = false) {
    const t = String(token ?? "").trim();
    if (!TOKEN_RE.test(t)) throw badRequest("Not an Expo push token");
    const p = sellerOnly ? "p2p-only" : platform === "ios" ? "ios" : platform === "android-p" ? "android-p" : "android";
    // one token belongs to one account: whoever signs in on this phone now gets its notifications
    await this.uow.manager.upsert(PushTokenEntity, { token: t, userId: user.id, sessionId: sid, platform: p, updatedAt: Date.now() }, ["token"]);
    return { ok: true };
  }

  /** POST /push/unregister { token } */
  async unregister(user: User, sid: string, token: unknown) {
    await this.uow.manager.delete(PushTokenEntity, { token: String(token ?? ""), userId: user.id, sessionId: sid });
    return { ok: true };
  }

  /**
   * Queue a notification to these people (never to the person who caused it), sent after the commit.
   * Their open web apps get it too, live ("notice" over Socket.IO) — the web app decides which kinds it shows.
   * `actor`: who caused it and so isn't told (default: the signed-in user; null = nobody, e.g. something that ran out
   * on its own inside someone else's request).
   */
  private async recipients(ids: string[], push: Push) {
    const {type, id} = push.data;
    if (!["pm","group","conv","support"].includes(type) || push.silent || !ids.length) return ids;
    const quiet: {user_id:string}[] = await this.uow.manager.query(
      'SELECT user_id FROM chat_prefs WHERE user_id = ANY($1::text[]) AND kind = $2 AND chat_id = $3 AND (archived OR muted_until > CURRENT_TIMESTAMP)',
      [ids, type === "support" ? "conv" : type, type === "support" ? "support" : id]);
    const skip = new Set(quiet.map(r=>r.user_id));
    return ids.filter(id=>!skip.has(id));
  }

  notify(tx: Tx, userIds: (string | null | undefined)[], push: Push, actor: string | null = tx.user.id) {
    const ids = [...new Set(userIds.filter((x): x is string => !!x && x !== actor))];
    if (!ids.length) return;
    tx.afterCommit(async () => {
      const recipients = await this.recipients(ids, push);
      if (!push.silent) for (const id of recipients) this.alerts.emit(id, "notice", { title: push.title, body: push.body, data: push.data });
      void this.send(recipients, push).catch((e) => this.log.warn(`push failed: ${e?.message ?? e}`));
    });
  }

  /**
   * Queue a notification to every member of a group but the sender, sent after the commit. Group pushes go one group at a
   * time through the rate gate; while one waits, newer messages of that group fold into it ("5 new messages") instead of
   * starting another fan-out to 200,000 people.
   */
  notifyGroup(tx: Tx, groupId: string, push: Push) {
    const senderId = tx.user.id;
    tx.afterCommit(async () => {
      const waiting = this.groupQueue.get(groupId);
      const n = (waiting?.n ?? 0) + 1;
      this.groupQueue.set(groupId, { senderId, n, push: n > 1 ? { ...push, body: `${n} new messages` } : push });
      this.groupWorker ??= this.runGroups().finally(() => { this.groupWorker = undefined; });
    });
  }

  private async runGroups() {
    for (let next = this.groupQueue.entries().next(); !next.done; next = this.groupQueue.entries().next()) {
      const [groupId, job] = next.value;
      this.groupQueue.delete(groupId);
      await this.sendGroup(groupId, job.senderId, job.push).catch((e) => this.log.warn(`push failed: ${e?.message ?? e}`));
    }
  }

  /** The whole team (admins + agents), or just these people when given. */
  async teamIds(tx: Tx, only?: string | null) {
    if (only) return [only];
    return (await tx.em.find(UserEntity, { where: { role: In(["admin", "agent"]), active: true }, select: { id: true } })).map((u) => u.id);
  }

  /** The business name, for the title of team → customer notifications. */
  async businessName(tx: Tx) {
    const s = await tx.em.findOne(SettingsEntity, { where: { id: 1 } });
    return s?.business?.name || "New message";
  }

  // Expiry does not emit a revocation event. Check the session for every delivery path,
  // including normal Android/iOS devices and paginated group notifications.
  private activeDevices(ids: string[]): Promise<{ token: string; platform: string }[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.uow.manager.query(
      `SELECT p.token, p.platform FROM push_tokens p
       JOIN sessions s ON s.id=p.session_id AND s.user_id=p.user_id
       JOIN users u ON u.id=p.user_id AND u.active
       WHERE p.user_id=ANY($1::text[]) AND s.revoked_at IS NULL AND s.expires_at > now()`, [ids]);
  }

  /** Sends now (used by notify after commit). Exported for tests. */
  async send(userIds: string[], push: Push) {
    for (let i = 0; i < userIds.length; i += TOKEN_PAGE) {
      const rows = await this.activeDevices(userIds.slice(i, i + TOKEN_PAGE));
      await this.deliverByPlatform(rows, push);
    }
  }

  /** Every member of a group but the sender, TOKEN_PAGE members at a time (keyset paging on the (group_id, user_id) index). */
  async sendGroup(groupId: string, senderId: string, push: Push) {
    for (let after = ""; ;) {
      const page: { user_id: string }[] = await this.uow.manager.query(
        `SELECT user_id FROM group_members WHERE group_id = $1 AND user_id > $2 ORDER BY user_id LIMIT ${TOKEN_PAGE}`, [groupId, after]);
      if (!page.length) return;
      const ids = await this.recipients(page.map((r) => r.user_id).filter((id) => id !== senderId), push);
      const rows = await this.activeDevices(ids);
      await this.deliverByPlatform(rows, push);
      if (page.length < TOKEN_PAGE) return;
      after = page[page.length - 1].user_id;
    }
  }

  private async deliverByPlatform(rows: {token:string;platform:string}[], push:Push) {
    // Isolated seller tests opt in only to the generic approval, never to chats, groups or calls.
    if (rows.some(row => row.platform === "p2p-only")) {
      if (push.data.type === "p2p-verification") {
        const tokens = rows.filter(row => row.platform === "p2p-only").map(row => row.token);
        await this.deliver(tokens, { title: push.title, body: push.body, data: { type: "p2p-verification" } });
      }
      rows = rows.filter(row => row.platform !== "p2p-only");
      if (!rows.length) return;
    }
    const preview = rows.filter(r => push.previewAt && r.platform === "android-p");
    if (!preview.length) return this.deliver(rows.map(r=>r.token),push);
    // A single high-priority data packet lets the native service display one
    // notification. Android would auto-display a title/body before decryption.
    await Promise.all([
      this.deliver(rows.filter(r=>r.platform!=="android-p").map(r=>r.token),push),
      this.deliver(preview.map(r=>r.token), {...push,silent:true,
        data:{...push.data,localPreview:"true",heading:push.title,at:String(push.previewAt)}}),
    ]);
  }

  private async ringingDevices(tokens: string[], push: Push) {
    const rows: { token: string; started: string }[] = await this.uow.manager.query(
      `SELECT p.token, extract(epoch FROM coalesce(cp.entered_at, c.created_at)) * 1000 AS started
       FROM push_tokens p JOIN sessions s ON s.id=p.session_id AND s.user_id=p.user_id
       JOIN chat_call_participants cp ON cp.user_id=p.user_id AND cp.call_id=$2
       JOIN chat_calls c ON c.id=cp.call_id
       WHERE p.token=ANY($1::text[]) AND p.platform <> 'p2p-only' AND s.revoked_at IS NULL
         AND s.expires_at > now() AND cp.rung AND cp.state='ringing' AND c.state <> 'ended'`,
      [tokens, push.data.callId]);
    const remaining = new Map<string, number>();
    const window = push.ttl ?? 0;
    const now = Date.now();
    for (const row of rows) {
      const seconds = Math.floor(window - Math.max(0, now - Number(row.started)) / 1000);
      if (seconds >= 3) remaining.set(row.token, seconds);
    }
    return remaining;
  }

  /** Waits for room under RATE notifications / second (shared by every send of this server). */
  private async gate(n: number) {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + (n * 1000) / RATE;
    if (at > now) await sleep(at - now);
  }

  /** Expo Push: EXPO_BATCH messages per request, PARALLEL requests at a time; drops tokens Expo no longer knows. */
  private async deliver(tokens: string[], push: Push) {
    if (!tokens.length) return;
    const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
    if (process.env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    const batches: string[][] = [];
    for (let i = 0; i < tokens.length; i += EXPO_BATCH) batches.push(tokens.slice(i, i + EXPO_BATCH));
    const one = async (batch: string[]) => {
      let res: Response | undefined;
      for (let attempt = 0; attempt < RETRIES; attempt++) {
        await this.gate(batch.length);
        // The queue or a retry may outlive the call. Check each participant again
        // and give the handset only the remaining time on that invitation.
        const rings = push.data.type === "call" ? await this.ringingDevices(batch, push) : undefined;
        if (rings) batch = batch.filter(token => rings.has(token));
        if (!batch.length) return;
        const body = JSON.stringify(batch.map(to => {
          const ttl = rings?.get(to) ?? push.ttl;
          return { to, ...(push.silent ? {} : { title: push.title, body: push.body,
            sound: push.sound ?? "default", channelId: push.channelId ?? CHANNEL }),
            data: rings ? { ...push.data, ring: String(ttl) } : push.data,
            priority: "high", ...(ttl ? { ttl } : {}) };
        }));
        res = await fetch(SEND_URL(), { method: "POST", headers, signal: AbortSignal.timeout(15_000), body });
        if (res.status !== 429 && res.status < 500) break;
        // too many / Expo trouble: back off (Retry-After when given) and slow the whole gate down with it
        const wait = Math.max(Number(res.headers.get("retry-after")) * 1000 || 0, 1000 * 2 ** attempt);
        this.nextSlot = Math.max(this.nextSlot, Date.now() + wait);
      }
      if (!res?.ok) { this.log.warn(`Expo push: HTTP ${res?.status}`); return; }
      const out = (await res.json().catch(() => ({}))) as { data?: Ticket[]; errors?: unknown };
      if (out.errors) this.log.warn("Expo returned push errors");
      const gone: string[] = [];
      const sent = new Map<string, string>(); // ticket id → token, for the receipt check
      (out.data ?? []).forEach((d, j) => {
        if (d.status === "ok" && d.id) sent.set(d.id, batch[j]);
        if (d.status !== "error") return;
        this.log.warn(`Expo push ticket error ${d.details?.error ?? "?"}`);
        if (d.details?.error === "DeviceNotRegistered") gone.push(batch[j]);
      });
      if (gone.length) await this.uow.manager.delete(PushTokenEntity, { token: In(gone) });
      if (sent.size) this.checkReceipts(sent, headers);
    };
    for (let i = 0; i < batches.length; i += PARALLEL) {
      await Promise.all(batches.slice(i, i + PARALLEL).map((b) => one(b).catch((e) => this.log.warn(`Expo push: ${e?.message ?? e}`))));
    }
  }

  /** Later, asks Expo what FCM / APNs did with these messages: logs every failure, drops tokens no longer registered. */
  private checkReceipts(sent: Map<string, string>, headers: Record<string, string>) {
    const url = RECEIPTS_URL();
    if (!url) return;
    const t = setTimeout(() => {
      void (async () => {
        const ids = [...sent.keys()];
        const gone: string[] = [];
        for (let i = 0; i < ids.length; i += RECEIPT_BATCH) {
          const res = await fetch(url, { method: "POST", headers, signal: AbortSignal.timeout(15_000), body: JSON.stringify({ ids: ids.slice(i, i + RECEIPT_BATCH) }) });
          if (!res.ok) { this.log.warn(`Expo receipts: HTTP ${res.status}`); continue; }
          const out = (await res.json().catch(() => ({}))) as { data?: Record<string, Ticket>; errors?: unknown };
          if (out.errors) this.log.warn("Expo returned receipt errors");
          for (const [id, r] of Object.entries(out.data ?? {})) {
            if (r.status !== "error") continue;
            const token = sent.get(id) ?? "";
            const e = r.details?.error ?? "?";
            // InvalidCredentials / MismatchSenderId: the FCM V1 key on Expo doesn't fit this app's Firebase project → nothing is delivered
            this.log.warn(`Expo push receipt error ${e}`);
            if (e === "DeviceNotRegistered" && token) gone.push(token);
          }
        }
        if (gone.length) await this.uow.manager.delete(PushTokenEntity, { token: In(gone) });
      })().catch((e) => this.log.warn(`Expo receipts: ${e?.message ?? e}`));
    }, RECEIPT_DELAY);
    t.unref?.();
  }
}
