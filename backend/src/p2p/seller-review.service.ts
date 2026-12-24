import { Injectable, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuditService } from "../audit/audit.service";
import type { P2PState, User } from "../common/contract";
import { requireMarketAccess } from "./cancellation-limits";
import { badRequest, conflict, forbidden, notFound } from "../common/errors";
import { type Payload, str } from "../common/util";
import { ResellerEntity, UserEntity } from "../database/entities";
import { type Tx, UnitOfWork } from "../database/unit-of-work.service";
import { PushService } from "../push/push.service";
import { Mailer } from "../mail/mailer.service";
import { recentPass } from "./face-camera";
import { eligible, faceCameraEnabled, requirePendingAd } from "./face-simulation";
import { checkReviewKey, openEvidence, sealEvidence, type Evidence } from "./review-files";

function requireReviewMode() {
  if (!faceCameraEnabled()) throw forbidden("Seller review is unavailable on this server");
}

// The local movement exercise is a prerequisite, never an identity or document decision.
async function requireCamera(tx: Tx, id: string, fresh = false) {
  const [passed] = await tx.em.query(`SELECT ${recentPass} AS recent FROM p2p_test_camera_checks WHERE user_id=$1 AND result='passed'`, [id]);
  if (fresh && passed && !passed.recent) throw conflict("Camera check expired. Retake it before submitting documents.");
  if (!passed) throw conflict("Complete the live face check first");
}

// Used for both the admin queue and each individual file, including saved links.
const reviewable = `u.active AND NOT u.verified AND (u.role='customer' OR
  (u.role='reseller' AND EXISTS (SELECT 1 FROM resellers s WHERE s.id=u.reseller_id AND s.status='active')))`;

async function activeSeller(tx: Tx, id: string) {
  const seller = await tx.em.findOneBy(UserEntity, { id, active: true, verified: false });
  if (!seller || !["customer", "reseller"].includes(seller.role)) throw conflict("Seller is no longer eligible");
  if (seller.role === "reseller" && !await tx.em.existsBy(ResellerEntity, { id: seller.resellerId ?? "", status: "active" })) {
    throw conflict("This reseller is inactive");
  }
  return seller;
}

@Injectable()
export class SellerReviewService implements OnModuleInit {
  constructor(private readonly uow: UnitOfWork, private readonly audit: AuditService, private readonly mail: Mailer, private readonly push: PushService) {}

  async onModuleInit() {
    if (!faceCameraEnabled()) return;
    checkReviewKey();
    await this.uow.manager.query(`CREATE TABLE IF NOT EXISTS p2p_seller_reviews (
      seller_id varchar(40) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      id uuid NOT NULL UNIQUE,
      status text NOT NULL CHECK (status IN ('pending','changes','email_pending','approved')),
      submitted_at timestamptz NOT NULL DEFAULT now(), reason text,
      reviewer varchar(40), reviewed_at timestamptz, sent_at timestamptz,
      mail_attempt uuid, mail_started timestamptz
    )`);
    await this.uow.manager.query(`CREATE TABLE IF NOT EXISTS p2p_review_documents (
      review_id uuid NOT NULL REFERENCES p2p_seller_reviews(id) ON DELETE CASCADE,
      slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 3), ext text NOT NULL CHECK (ext IN ('pdf','jpg','png')),
      data bytea NOT NULL, opened_by text[] NOT NULL DEFAULT '{}', PRIMARY KEY(review_id, slot)
    )`);
  }

  async state(user: User): Promise<Pick<P2PState, "sellerReview" | "sellerApplications">> {
    if (!faceCameraEnabled()) return {};
    const em = this.uow.manager;
    if (user.role === "admin") {
      const sellerApplications = await em.query(`SELECT r.id, u.name, u.role, u.email, r.status,
        (extract(epoch FROM r.submitted_at)*1000)::double precision AS "submittedAt",
        ARRAY(SELECT d.ext FROM p2p_review_documents d WHERE d.review_id=r.id ORDER BY slot) AS documents
        FROM p2p_seller_reviews r JOIN users u ON u.id=r.seller_id
        WHERE r.status IN ('pending','email_pending') AND ${reviewable}
        ORDER BY r.submitted_at`);
      return { sellerApplications };
    }
    if (user.role !== "customer" && user.role !== "reseller") return {};
    const [review] = await em.query("SELECT status, reason FROM p2p_seller_reviews WHERE seller_id=$1", [user.id]);
    return review ? { sellerReview: { status: review.status, ...(review.reason && { reason: review.reason }) } } : {};
  }

  async submit(user: User, files: Evidence, consent: boolean) {
    requireReviewMode();
    if (!eligible(user)) throw forbidden("Only unverified sellers can apply");
    if (!consent) throw badRequest("Confirm that an admin may review your files");
    return this.uow.write(user, async tx => {
      await requireMarketAccess(tx.em, user.id);
      const seller = await requirePendingAd(tx);
      await activeSeller(tx, seller);
      await requireCamera(tx, seller, true);
      const [row] = await tx.em.query("SELECT status FROM p2p_seller_reviews WHERE seller_id=$1", [seller]);
      if (row && row.status !== "changes") throw conflict("A review is already in progress");
      const id = randomUUID();
      const documents = sealEvidence(id, files);
      await tx.em.query("DELETE FROM p2p_seller_reviews WHERE seller_id=$1 AND status='changes'", [seller]);
      await tx.em.query("INSERT INTO p2p_seller_reviews (id,seller_id,status) VALUES ($1,$2,'pending')", [id, seller]);
      for (const file of documents) {
        await tx.em.query("INSERT INTO p2p_review_documents (review_id,slot,ext,data) VALUES ($1,$2,$3,$4)",
          [id, file.slot, file.ext, file.data]);
      }
      const admins = await tx.em.find(UserEntity, { where: { role: "admin", active: true }, select: { id: true } });
      tx.onlyUsers(...admins.map(admin => admin.id));
      return { status: "pending" };
    });
  }

  async document(admin: User, id: string, slot: number) {
    requireReviewMode();
    if (admin.role !== "admin") throw forbidden("Admins only");
    if (!Number.isInteger(slot) || slot < 0 || slot > 3) throw notFound("Document");
    return this.uow.manager.transaction(async em => {
      await requireMarketAccess(em, admin.id);
      const [row] = await em.query(`SELECT r.seller_id, d.ext, d.data FROM p2p_review_documents d
        JOIN p2p_seller_reviews r ON r.id=d.review_id JOIN users u ON u.id=r.seller_id
        JOIN users a ON a.id=$3 AND a.active AND a.role='admin'
        WHERE r.id=$1 AND r.status='pending' AND d.slot=$2 AND ${reviewable}
        FOR UPDATE OF r`, [id, slot, admin.id]);
      if (!row) throw notFound("Document");
      const data = openEvidence(id, slot, row.ext, row.data);
      await em.query(`UPDATE p2p_review_documents SET opened_by=array_append(opened_by,$3)
        WHERE review_id=$1 AND slot=$2 AND NOT $3=ANY(opened_by)`, [id, slot, admin.id]);
      await this.audit.log({ em, user: admin }, "user", row.seller_id, `Seller review file ${slot + 1} accessed`, true);
      return { data, ext: row.ext as "png" | "jpg" | "pdf" };
    });
  }

  async decide(admin: User, id: string, body: Payload) {
    requireReviewMode();
    if (admin.role !== "admin") throw forbidden("Admins only");
    const action = body?.action;
    if (!["changes", "approve", "retry"].includes(action)) throw badRequest("Invalid review decision");
    const attempt = randomUUID();
    const recipient = await this.uow.write(admin, async tx => {
      await requireMarketAccess(tx.em, admin.id);
      if (!await tx.em.existsBy(UserEntity, { id: admin.id, active: true, role: "admin" })) throw forbidden("Admins only");
      const [r] = await tx.em.query(`SELECT seller_id,status,
        mail_started > now()-interval '5 minutes' AS busy FROM p2p_seller_reviews WHERE id=$1 FOR UPDATE`, [id]);
      if (!r || r.status !== (action === "retry" ? "email_pending" : "pending")) throw conflict("Review already changed. Refresh and try again.");
      if (r.busy) throw conflict("Confirmation email is already being sent");
      const seller = await activeSeller(tx, r.seller_id);
      if (action === "changes") {
        const reason = str(body.reason, "What the seller needs to correct", 300);
        await tx.em.query(`UPDATE p2p_seller_reviews SET status='changes', reviewer=$2, reviewed_at=now(), reason=$3 WHERE id=$1`, [id, admin.id, reason]);
        await tx.em.query("DELETE FROM p2p_review_documents WHERE review_id=$1", [id]);
        await this.audit.log(tx, "user", seller.id, "P2P seller documents returned for correction", true);
        return null;
      }
      await requireCamera(tx, seller.id);
      if (action === "approve") {
        const [check] = await tx.em.query(`SELECT array_agg(slot ORDER BY slot) AS slots, bool_and($2=ANY(opened_by)) AS opened
          FROM p2p_review_documents WHERE review_id=$1`, [id, admin.id]);
        if (!["0,1", "0,1,2,3"].includes(check.slots?.join(",")) || !check.opened || body.identityChecked !== true || body.statementChecked !== true) {
          throw conflict("Open every file and confirm both the ID and three months of statements");
        }
        await tx.em.query(`UPDATE p2p_seller_reviews SET status='email_pending', reviewer=$2, reviewed_at=now() WHERE id=$1`, [id, admin.id]);
        await tx.em.query("DELETE FROM p2p_review_documents WHERE review_id=$1", [id]);
        await this.audit.log(tx, "user", seller.id, "P2P seller approved, confirmation email pending", true);
      }
      await tx.em.query("UPDATE p2p_seller_reviews SET mail_attempt=$2, mail_started=now() WHERE id=$1", [id, attempt]);
      return { email: seller.email, seller: seller.id, role: seller.role };
    });
    if (!recipient) return { status: "changes" };

    // Send only after the decision commits, without holding the application's global write lock.
    // A failed attempt leaves the listing private. An admin can retry without asking for files again.
    const sent = await this.mail.sendSellerApproval(recipient.email, recipient.role, id);
    return this.uow.write(admin, async tx => {
      const [r] = await tx.em.query("SELECT 1 FROM p2p_seller_reviews WHERE id=$1 AND mail_attempt=$2 AND status='email_pending'", [id, attempt]);
      if (!r) throw conflict("This email attempt is no longer current");
      if (!sent) {
        await tx.em.query("UPDATE p2p_seller_reviews SET mail_started=NULL, mail_attempt=NULL WHERE id=$1", [id]);
        return { status: "email_pending" };
      }
      const seller = await activeSeller(tx, recipient.seller);
      if (seller.email !== recipient.email) throw conflict("Account email changed. Retry the confirmation.");
      await tx.em.query("UPDATE p2p_seller_reviews SET status='approved', sent_at=now(), mail_started=NULL, mail_attempt=NULL WHERE id=$1", [id]);
      const verifiedAt = Date.now();
      await tx.em.update(UserEntity, seller.id, { verified: true, verifiedAt });
      this.push.notify(tx, [seller.id], {
        title: "Seller verification approved",
        body: "You can now sell on pingpingme. Tap to view your verification.",
        data: { type: "p2p-verification", approvedAt: String(verifiedAt) },
      });
      await this.audit.log(tx, "user", seller.id, "Seller confirmation email sent. P2P selling enabled.", true);
      return { status: "approved" };
    });
  }
}
