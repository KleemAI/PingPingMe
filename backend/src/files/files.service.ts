import { restrictedContacts } from "../contacts/visibility";
import { publicAd } from "../p2p/visibility";
import { Injectable } from "@nestjs/common";
import { In, type EntityManager } from "typeorm";
import type { Attachment, User } from "../common/contract";
import { photoFields, type ProductPhoto } from "../common/product-photos";
import { E2E_MIME } from "../common/e2e";
import { AppError, badRequest, forbidden, notFound } from "../common/errors";
import { VIEW_ONCE_WINDOW } from "../conversations/disappearing";
import { newId } from "../common/util";
import { visibleRequestIds } from "../common/reseller-scope";
import { isTeam } from "../auth/decorators";
import { env } from "../config/env";
import { FileEntity } from "../database/entities";
import { UnitOfWork, type Tx } from "../database/unit-of-work.service";
import { overAllowance, uploadAllowance } from "../security/upload-limit.guard";
import { compressVideo, isVideo } from "./media";

/** Photos that get a blurred preview (gifs and svgs don't). */
const isPhoto = (mime: string) => mime.startsWith("image/") && mime !== "image/gif" && mime !== "image/svg+xml";

/** The preview / size fields of a file row, only the ones that are set. */
const photoInfo = (f: { preview?: string | null; w?: number | null; h?: number | null }) => ({
  ...(f.preview ? { preview: f.preview } : {}),
  ...(f.w && f.h ? { w: Number(f.w), h: Number(f.h) } : {}),
});

/** Checks the preview fields sent with a photo upload; anything wrong is just left out. */
function readPhotoInfo(mime: string, p: { preview?: unknown; w?: unknown; h?: unknown } = {}) {
  if (!isPhoto(mime)) return { preview: null, w: null, h: null };
  const preview = typeof p.preview === "string" && p.preview.length <= 1500 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.preview) ? p.preview : null;
  const side = (v: unknown) => { const n = Number(v); return v !== "" && v != null && Number.isInteger(n) && n >= 1 && n <= 20000 ? n : null; };
  const w = side(p.w), h = side(p.h);
  return { preview, ...(w && h ? { w, h } : { w: null, h: null }) };
}

const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

export const ALLOWED_MIME = [
  "image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain", "text/csv",
  // videos and voice notes (browsers record webm / mp4, phones record m4a / aac / 3gp)
  "video/mp4", "video/webm", "video/quicktime", "video/3gpp",
  "audio/mpeg", "audio/ogg", "audio/webm", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac", "audio/wav", "audio/3gpp", "audio/amr",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // old Office files (97–2003), opened in Office
  "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
  // a file of an end-to-end encrypted chat: "BME2" + ciphertext — only the people in the chat can open it
  E2E_MIME,
];

/** Magic-number check for binary types, so a renamed .exe can't pass as a PDF or image. */
function looksLike(mime: string, b: Buffer) {
  const hex = b.subarray(0, 12).toString("hex");
  switch (mime) {
    case "image/jpeg": return hex.startsWith("ffd8ff");
    case "image/png": return hex.startsWith("89504e47");
    case "image/gif": return hex.startsWith("47494638");
    case "image/webp": return hex.startsWith("52494646") && b.subarray(8, 12).toString() === "WEBP";
    case "application/pdf": return hex.startsWith("25504446");
    case E2E_MIME: return hex.startsWith("424d4532") && b.length > 4 + 16; // "BME2" + at least the auth tag
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation": return hex.startsWith("504b0304");
    case "application/msword":
    case "application/vnd.ms-powerpoint": return hex.startsWith("d0cf11e0a1b11ae1"); // an OLE compound file
    // .xls: a real one (OLE), a renamed .xlsx (zip), or the text / HTML table that banks and portals save as ".xls"
    case "application/vnd.ms-excel": return hex.startsWith("d0cf11e0a1b11ae1") || hex.startsWith("504b0304") || !b.subarray(0, 512).includes(0);
    default: return true;
  }
}

/** Tables whose rows list files in an `attachments` jsonb array. */
export const FILE_USED_IN = ["personal_messages", "group_messages", "messages", "case_evidence", "p2p_messages", "p2p_shop_messages", "scheduled_messages"];

@Injectable()
export class FilesService {
  constructor(private readonly uow: UnitOfWork) {}

  /** `photo`: the blurred preview and real size sent with a photo (never kept for an encrypted file — the server must not see it). */
  async upload(user: User, file?: Express.Multer.File, photo?: { preview?: unknown; w?: unknown; h?: unknown }): Promise<Attachment> {
    if (!file) throw badRequest("No file");
    // encrypted files may be videos the server can't shrink, so they get the video limit
    const big = isVideo(file.mimetype) || file.mimetype === E2E_MIME;
    const limit = big ? env.maxVideoBytes : env.maxUploadBytes;
    if (file.size > limit) throw new AppError(413, `${big ? "Video" : "File"} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
    if (!ALLOWED_MIME.includes(file.mimetype)) throw new AppError(415, `File type not allowed (${file.mimetype || "unknown"})`);
    if (!looksLike(file.mimetype, file.buffer)) throw new AppError(415, "File content does not match its type");
    let data = file.buffer;
    let mime = file.mimetype;
    let name = (file.originalname || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    if (isVideo(mime)) {
      // videos: 720p H.264 (photos are already made small on the phone / in the browser)
      const v = await compressVideo(data, name);
      if (v.compressed) ({ data, mime, name } = v);
    }
    const over = overAllowance(await uploadAllowance(this.uow, user), data.length); // today's MB, now that the size is known
    if (over) throw over;
    const use = await this.usage(user);
    if (use.quota && use.used + data.length > use.quota) {
      throw new AppError(413, `Your storage is full — ${gb(use.used)} of ${gb(use.quota)} used. Delete old files or ask our team for more space.`);
    }
    const info = readPhotoInfo(mime, photo); // E2E_MIME isn't a photo, so an encrypted file never keeps one
    const id = newId("f");
    await this.uow.write(user, async ({ em }) => {
      await em.insert(FileEntity, { id, name, size: data.length, mime, ...info, data, uploadedBy: user.id, at: Date.now() });
    });
    return { id, name, size: data.length, mime, ...photoInfo(info) };
  }

  /** Storage used by everything a user uploaded, and their quota (0 = no limit). */
  async usage(user: User) {
    const [row] = await this.uow.manager.query(`SELECT count(*)::int AS files, coalesce(sum(size), 0)::bigint AS used FROM files WHERE uploaded_by = $1`, [user.id]);
    const quota = isTeam(user) ? env.teamStorageQuotaBytes : env.storageQuotaBytes;
    return { used: Number(row?.used ?? 0), files: Number(row?.files ?? 0), quota };
  }

  private async officeUploads(em: EntityManager, ids: string[]) {
    const rows: { id: string }[] = await em.query(
      `SELECT f.id FROM files f WHERE f.id = ANY($1::text[]) AND EXISTS (
         SELECT 1 FROM office_docs d WHERE d.owner_id = f.uploaded_by AND (
           (d.kind = 'doc' AND position('data-file="' || f.id || '"' in d.content) > 0)
           OR (d.kind IN ('pdf', 'slides') AND position('"' || f.id || '"' in d.content) > 0)
         )
       )`, [ids],
    );
    return new Set(rows.map(({ id }) => id));
  }

  /**
   * Team: business files. Everyone: their own uploads, and the payment proof on a P2P order they are part of.
   * Reseller: also files attached to the reseller thread of a request they can see.
   * P2P automatic-delivery files are the exception: only the uploader, the ad owner / seller, and the buyer of a completed order.
   */
  async canSee(user: User, fileId: string) {
    const em = this.uow.manager;
    // automatic delivery of a P2P sell ad: this decides on its own (no team or other rule grants access)
    const ref = JSON.stringify({ id: fileId });
    const [market] = await em.query(
      `SELECT EXISTS (SELECT 1 FROM p2p_ads WHERE delivery_file @> $1::jsonb
                      UNION ALL SELECT 1 FROM p2p_orders WHERE delivery_file @> $1::jsonb) AS delivery,
              EXISTS (SELECT 1 FROM p2p_cancellation_limits WHERE user_id = $2 AND blocked_until > now()) AS paused`,
      [ref, user.id],
    );
    if (market.paused || user.p2pSuspended) {
      if (market.delivery) return false;
      const linked = await em.query(
        `SELECT 1 FROM p2p_orders WHERE proof @> $1::jsonb
         UNION ALL SELECT 1 FROM p2p_ads WHERE image @> $1::jsonb OR image->'additional' @> $2::jsonb
         UNION ALL SELECT 1 FROM p2p_shop_messages WHERE attachments @> $2::jsonb
         UNION ALL SELECT 1 FROM p2p_messages WHERE attachments @> $2::jsonb LIMIT 1`,
        [ref, JSON.stringify([{ id: fileId }])],
      );
      if (linked.length) return false;
    }
    if (market.delivery) {
      if (await em.count(FileEntity, { where: { id: fileId, uploadedBy: user.id } })) return true;
      const allowed = await em.query(
        `SELECT 1 FROM p2p_ads WHERE delivery_file @> $1::jsonb AND merchant_id = $2
         UNION ALL
         SELECT 1 FROM p2p_orders WHERE delivery_file @> $1::jsonb AND (seller_id = $2 OR (buyer_id = $2 AND status = 'completed'))
         LIMIT 1`,
        [ref, user.id],
      );
      return allowed.length > 0;
    }
    // a file sent by a contact while the team had them blocked: never shown to the team (the sender still sees it)
    if (isTeam(user)) {
      const privateFiles = await em.query(`SELECT 1 FROM messages m JOIN conversations v ON v.id = m.conversation_id
        WHERE v.contact_id IN (${restrictedContacts}) AND m.attachments @> $2::jsonb LIMIT 1`, [user.id, JSON.stringify([{id:fileId}])]);
      if (privateFiles.length) return false;
      const hidden = await em.query(`SELECT 1 FROM messages WHERE hidden_from_team AND attachments @> $1::jsonb LIMIT 1`, [JSON.stringify([{ id: fileId }])]);
      if (hidden.length && !(await em.count(FileEntity, { where: { id: fileId, uploadedBy: user.id } }))) return false;
    }
    // disappearing / view-once chat files: gone after the time runs out; a view-once file opens only for the person
    // who just tapped "Open" (message.open). Admins keep access for the audit trail.
    if (user.role !== "admin") {
      // an inbox message deleted for everyone keeps its files for admins only (unless a live message uses the same file)
      const deleted: { gone: boolean }[] = await em.query(
        `SELECT EXISTS (SELECT 1 FROM messages WHERE deleted_at IS NOT NULL AND attachments @> $1::jsonb)
            AND NOT EXISTS (SELECT 1 FROM messages WHERE deleted_at IS NULL AND attachments @> $1::jsonb) AS gone`,
        [JSON.stringify([{ id: fileId }])],
      );
      if (deleted[0]?.gone) return false;
      const [g]: { view_once: boolean; viewed_at: Date | null; viewed_by: string | null; expires_at: Date | null }[] = await em.query(
        `SELECT view_once, viewed_at, viewed_by, expires_at FROM messages
          WHERE attachments @> $1::jsonb AND (view_once OR expires_at IS NOT NULL) LIMIT 1`,
        [JSON.stringify([{ id: fileId }])],
      );
      const now = Date.now();
      if (g?.expires_at && new Date(g.expires_at).getTime() <= now) return false;
      if (g?.view_once) return g.viewed_by === user.id && !!g.viewed_at && now - new Date(g.viewed_at).getTime() < VIEW_ONCE_WINDOW;
      // the same rules in personal chats
      const [pg]: typeof g[] = await em.query(
        `SELECT view_once, viewed_at, viewed_by, expires_at FROM personal_messages
          WHERE attachments @> $1::jsonb AND (view_once OR expires_at IS NOT NULL) LIMIT 1`,
        [JSON.stringify([{ id: fileId }])],
      );
      if (pg?.expires_at && new Date(pg.expires_at).getTime() <= now) return false;
      if (pg?.view_once) return pg.viewed_by === user.id && !!pg.viewed_at && now - new Date(pg.viewed_at).getTime() < VIEW_ONCE_WINDOW;
      // and in groups (each member opens a view-once file one time)
      // only your own open (group_message_views: one row per member, up to 200,000)
      const [gg]: { view_once: boolean; viewed: Date | null; expires_at: Date | null }[] = await em.query(
        `SELECT m.view_once, v.viewed_at AS viewed, m.expires_at FROM group_messages m
           LEFT JOIN group_message_views v ON v.message_id = m.id AND v.user_id = $2::text
          WHERE m.attachments @> $1::jsonb AND (m.view_once OR m.expires_at IS NOT NULL) LIMIT 1`,
        [JSON.stringify([{ id: fileId }]), user.id],
      );
      if (gg?.expires_at && new Date(gg.expires_at).getTime() <= now) return false;
      if (gg?.view_once) { const at = gg.viewed; return !!at && now - new Date(at).getTime() < VIEW_ONCE_WINDOW; }
    }
    if (isTeam(user)) {
      // the team sees the business files, but a file that is only in personal chats / groups is for the people of that
      // chat (checked below), never for every team member who knows its id
      const [w]: { private: boolean; business: boolean }[] = await em.query(
        `SELECT (EXISTS (SELECT 1 FROM p2p_ads WHERE image @> $2::jsonb OR image->'additional' @> $1::jsonb)
                 OR EXISTS (SELECT 1 FROM p2p_shop_messages WHERE attachments @> $1::jsonb)
                 OR EXISTS (SELECT 1 FROM personal_messages WHERE attachments @> $1::jsonb)
                 OR EXISTS (SELECT 1 FROM group_messages WHERE attachments @> $1::jsonb)) AS private,
                (EXISTS (SELECT 1 FROM messages WHERE attachments @> $1::jsonb)
                 OR EXISTS (SELECT 1 FROM case_evidence WHERE attachments @> $1::jsonb)
                 OR EXISTS (SELECT 1 FROM p2p_messages WHERE attachments @> $1::jsonb)) AS business`,
        [JSON.stringify([{ id: fileId }]), ref],
      );
      if (w?.business || (!w?.private && !(await this.officeUploads(em, [fileId])).has(fileId))) return true;
    }
    const own = await em.count(FileEntity, { where: { id: fileId, uploadedBy: user.id } });
    if (own) return true;
    // personal chats: the two people in the chat
    const pm = await em.query(
      `SELECT 1 FROM personal_messages m JOIN personal_chats c ON c.id = m.chat_id
        WHERE m.attachments @> $1::jsonb AND (c.user_a = $2 OR c.user_b = $2)
          AND NOT (m.hidden_for_recipient AND m.author_id <> $2) LIMIT 1`,
      [JSON.stringify([{ id: fileId }]), user.id],
    );
    if (pm.length) return true;
    // groups: current members who joined before the message
    const gm = await em.query(
      `SELECT 1 FROM group_messages m JOIN group_members g ON g.group_id = m.group_id
        WHERE m.attachments @> $1::jsonb AND g.user_id = $2 AND m.created_at >= g.joined_at LIMIT 1`,
      [JSON.stringify([{ id: fileId }]), user.id],
    );
    if (gm.length) return true;
    // Listing photos follow the same visibility as their ad, even by direct URL.
    const listing = await em.query(
      `SELECT 1 FROM p2p_ads ad WHERE (ad.image->>'id' = $1 OR ad.image->'additional' @> $2::jsonb) AND ${publicAd} LIMIT 1`,
      [fileId, JSON.stringify([{ id: fileId }])],
    );
    if (listing.length) return true;
    // photos in to-do notes: whoever can see the task (its owner, or everyone for a shared task)
    const inNote = await em.query(
      `SELECT 1 FROM tasks WHERE position($1 in note_html) > 0 AND (owner_id = $2 OR audience = 'everyone') LIMIT 1`,
      [`data-file="${fileId}"`, user.id],
    );
    if (inNote.length) return true;
    const att = JSON.stringify([{ id: fileId }]);
    const shared = await em.query(
      `SELECT 1 FROM p2p_orders WHERE proof @> $1::jsonb AND (buyer_id = $2 OR seller_id = $2)
       UNION ALL
       SELECT 1 FROM p2p_shop_messages m
         WHERE m.attachments @> $3::jsonb AND (m.buyer_id = $2 OR m.seller_id = $2)
       UNION ALL
       SELECT 1 FROM p2p_messages m JOIN p2p_orders o ON o.id = m.order_id
         WHERE m.attachments @> $3::jsonb AND (o.buyer_id = $2 OR o.seller_id = $2)
       UNION ALL
       SELECT 1 FROM products WHERE (image @> $1::jsonb OR image->'additional' @> $3::jsonb) AND (status = 'approved' AND active OR reseller_id = $4)
       LIMIT 1`,
      [JSON.stringify({ id: fileId }), user.id, att, user.resellerId ?? "-"],
    );
    if (shared.length) return true;
    if (user.role === "customer") {
      // files in the customer's own chat with our team (never internal notes)
      const mine = await em.query(
        `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.contact_id = c.contact_id
           WHERE u.id = $1 AND m.audience = 'customer' AND m.attachments @> $2::jsonb LIMIT 1`,
        [user.id, att],
      );
      return mine.length > 0;
    }
    if (user.role !== "reseller") return false;
    const reqIds = await visibleRequestIds(em, user.resellerId!);
    if (!reqIds.length) return false;
    const rows = await em.query(
      `SELECT 1 FROM messages WHERE audience = 'reseller' AND request_id = ANY($1) AND attachments @> $2::jsonb LIMIT 1`,
      [reqIds, JSON.stringify([{ id: fileId }])],
    );
    return rows.length > 0;
  }

  async download(user: User, id: string) {
    if (!(await this.canSee(user, id))) throw notFound("File");
    const f = await this.uow.manager
      .createQueryBuilder(FileEntity, "f").addSelect("f.data").where("f.id = :id", { id }).getOne();
    if (!f || !f.data) throw notFound("File (demo attachments have no file)");
    return f;
  }

  /**
   * Forwarding (WhatsApp style): files of a message you can open get their own copy for the new message, so the copy
   * doesn't vanish with a disappearing original and opens for the people of the new chat. Encrypted files stay encrypted.
   */
  async forwardCopies(tx: Tx, ids: unknown): Promise<Attachment[]> {
    if (!Array.isArray(ids) || !ids.length) return [];
    if (ids.length > 10) throw badRequest("At most 10 attachments");
    const out: Attachment[] = [];
    for (const raw of ids) {
      const fid = String(raw).slice(0, 40);
      if (!(await this.canSee(tx.user, fid))) throw notFound("Attachment");
      // like WhatsApp: a view-once photo / video is never copied (for anyone, admins included)
      const once = JSON.stringify([{ id: fid }]);
      const viewOnce: unknown[] = await tx.em.query(
        `SELECT 1 FROM personal_messages WHERE view_once AND attachments @> $1::jsonb
         UNION ALL SELECT 1 FROM group_messages WHERE view_once AND attachments @> $1::jsonb
         UNION ALL SELECT 1 FROM messages WHERE view_once AND attachments @> $1::jsonb LIMIT 1`, [once]);
      if (viewOnce.length) throw badRequest("View-once photos and videos can't be forwarded");
      const id = newId("f");
      const [row]: { name: string; size: number; mime: string; preview: string | null; w: number | null; h: number | null }[] = await tx.em.query(
        `INSERT INTO files (id, name, size, mime, preview, w, h, data, uploaded_by, at)
         SELECT $1, name, size, mime, preview, w, h, data, $2, $3 FROM files WHERE id = $4 AND data IS NOT NULL
         RETURNING name, size, mime, preview, w, h`, [id, tx.user.id, new Date(), fid]);
      if (!row) throw notFound("Attachment (file missing)");
      out.push({ id, name: row.name, size: Number(row.size), mime: row.mime, ...photoInfo(row) });
    }
    return out;
  }

  /**
   * A fresh copy of each of these files for the signed-in user (a repeating scheduled message: one per send, so each
   * message's disappearing / view-once rules apply to its own file). Only files they uploaded; a missing one is kept as is.
   */
  async ownCopies(tx: Tx, files: Attachment[]): Promise<Attachment[]> {
    const out: Attachment[] = [];
    for (const a of files) {
      const id = newId("f");
      const [row]: { preview: string | null; w: number | null; h: number | null }[] = await tx.em.query(
        `INSERT INTO files (id, name, size, mime, preview, w, h, data, uploaded_by, at)
         SELECT $1, name, size, mime, preview, w, h, data, uploaded_by, $2 FROM files WHERE id = $3 AND uploaded_by = $4 AND data IS NOT NULL
         RETURNING preview, w, h`, [id, new Date(), a.id, tx.user.id]);
      out.push(row ? { ...a, id, ...photoInfo(row) } : a);
    }
    return out;
  }

  /**
   * "Delete for everyone": remove these files of `userId` — but only the ones no message anywhere still uses
   * (the same upload can be attached to more than one message).
   */
  async deleteUnused(tx: Tx, ids: string[], userId: string) {
    if (!ids.length) return;
    const unused = FILE_USED_IN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.attachments @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
    const offProducts = ["p2p_ads", "products"].map((t) =>
      `NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.image->>'id' = f.id OR x.image->'additional' @> jsonb_build_array(jsonb_build_object('id', f.id)))`).join(" AND ");
    await tx.em.query(`DELETE FROM files f WHERE f.id = ANY($1::text[]) AND f.uploaded_by = $2 AND ${unused} AND ${offProducts}`, [ids, userId]);
  }

  /** Only accept IDs. Resolve every photo and keep the seller's order, including the cover. */
  async productPhotos(tx: Tx, ids: unknown, current?: ProductPhoto | null): Promise<ProductPhoto | null> {
    if (!Array.isArray(ids) || ids.length > 10 || ids.some((id) => typeof id !== "string" || !id.trim()))
      throw badRequest("Choose up to 10 product photos");
    if (new Set(ids).size !== ids.length) throw badRequest("Choose each photo only once");
    // An editor may retain existing catalog photos uploaded by another team member or reseller.
    const allowed = new Map(photoFields(current ?? null).images?.map((photo) => [photo.id, photo]));
    const added = await this.attachments(tx, ids.filter((id) => !allowed.has(id)), true);
    for (const photo of added) allowed.set(photo.id, photo);
    const photos = ids.map((id) => allowed.get(id)!);
    if (photos.some((p) => !p.mime.startsWith("image/"))) throw badRequest("Only images can be product photos");
    const [cover, ...additional] = photos.map(({ id, name, size, mime }) => ({ id, name, size, mime }));
    return !cover ? null : additional.length ? { ...cover, additional } : cover;
  }

  /** Turn attachment ids from a request body into attachment records. Resellers may only attach their own uploads. */
  async attachments(tx: Tx, ids: unknown, ownOnly = false): Promise<Attachment[]> {
    if (!Array.isArray(ids) || !ids.length) return [];
    if (ids.length > 10) throw badRequest("At most 10 attachments");
    const rows = await tx.em.find(FileEntity, { where: { id: In(ids.map(String)) } });
    const foreign = rows.filter((f) => f.uploadedBy !== tx.user.id).map((f) => f.id);
    if (ownOnly && foreign.length) throw forbidden("Only use your own uploads for product photos");
    const privateOffice = isTeam(tx.user) && foreign.length ? await this.officeUploads(tx.em, foreign) : new Set<string>();
    return ids.map((fid) => {
      const f = rows.find((r) => r.id === fid);
      if (!f) throw notFound("Attachment");
      if (f.uploadedBy !== tx.user.id && (!isTeam(tx.user) || privateOffice.has(f.id))) throw forbidden("Not your attachment");
      return { id: f.id, name: f.name, size: f.size, mime: f.mime, ...photoInfo(f) };
    });
  }
}
