import { randomBytes, createHash } from "node:crypto";
import { env } from "../config/env";
import { Mailer } from "../mail/mailer.service";
import { UserEntity } from "../database/entities";
import { Injectable } from "@nestjs/common";
import { badRequest, conflict } from "../common/errors";
import { Payload, digits, need, newId, oneOf, optStr, str } from "../common/util";
import { AuditService } from "../audit/audit.service";
import { CompanyEntity, ContactEntity, ConversationEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";

function contactPhone(value: unknown) {
  const phone = str(value, "Phone", 30);
  if (!/^\+?[1-9][0-9 ()-]*$/.test(phone) || !/^[1-9]\d{7,14}$/.test(digits(phone))) throw badRequest("Enter 8–15 phone digits including country code");
  return phone;
}

@Injectable()
export class ContactsService {
  constructor(private readonly audit: AuditService, private readonly mail: Mailer) {}

  /** contact.update — edit details or reclassify customer ⇄ business (all history stays on the same contact). */
  async update(tx: Tx, p: Payload) {
    const c = need(await tx.em.findOne(ContactEntity, { where: { id: String(p.id ?? "") } }), "Contact");
    if (c.inviteExpires && typeof p.email === "string" && p.email.trim().toLowerCase() !== c.email) throw badRequest("Email cannot change while a customer invitation is pending");
    for (const k of ["name", "email", "designation", "city"] as const) if (typeof p[k] === "string") (c as unknown as Record<string, string | null>)[k] = k === "name" ? str(p[k], "Name", 200) : optStr(p[k], 200);
    if (typeof p.phone === "string") {
      const phone = contactPhone(p.phone);
      const clash = await tx.em.findOne(ContactEntity, { where: { phoneDigits: digits(phone) } });
      if (clash && clash.id !== c.id) throw conflict("A contact with this phone already exists");
      c.phone = phone;
      c.phoneDigits = digits(phone);
    }
    if (p.type && p.type !== c.type) {
      c.type = oneOf(p.type, ["customer", "business"] as const, "type");
      await this.audit.log(tx, "contact", c.id, `Reclassified as ${c.type} (history kept)`);
    }
    if ("companyId" in p) {
      if (p.companyId) need(await tx.em.findOne(CompanyEntity, { where: { id: String(p.companyId) } }), "Company");
      c.companyId = p.companyId || null;
    }
    await tx.em.save(c);
  }

  private queueInvitation(tx: Tx, contact: ContactEntity, email: string, delivery: {status: string}) {
    const now = Date.now();
    delivery.status = "failed";
    const code = randomBytes(32).toString("hex");
    contact.inviteHash = createHash("sha256").update(code).digest("hex");
    contact.inviteExpires = now + 24 * 3600_000;
    const origin = process.env.WEB_ORIGIN || env.corsOrigins[0];
    if (!origin || (env.isProd && (!this.mail.configured || !origin.startsWith("https://")))) throw badRequest("Set up email and the web address before inviting customers");
    const link = new URL("/login", origin);
    link.hash = new URLSearchParams({invite:code, email}).toString();
    tx.afterCommit(async () => {
      const accepted = await this.mail.send(email, "Set up your pingpingme account", "Choose a password within 24 hours using this single-use link. If you did not expect this invitation, ignore it.\n" + link.toString());
      delivery.status = accepted ? "accepted" : "failed";
    });
  }

  async resendInvitation(tx: Tx, p: Payload) {
    const contact = await tx.em.findOne(ContactEntity, { where: { id: str(p.id, "Contact", 40), privateOwnerId: tx.user.id, type: "customer" } });
    if (!contact?.email || !contact.inviteExpires || contact.blockedAt) throw badRequest("No pending invitation for this contact");
    if (contact.inviteExpires - 24 * 3600_000 > Date.now() - 60_000) throw badRequest("Wait a minute before sending another invitation");
    if (await tx.em.count(UserEntity, {where:{email:contact.email}})) throw conflict("This customer already has an account");
    if (!this.mail.configured) throw badRequest("Email delivery is not configured");
    const delivery = {status:"failed"};
    this.queueInvitation(tx, contact, contact.email, delivery);
    await tx.em.save(contact);
    return delivery;
  }

  /** contact.create — new contact + an empty WhatsApp conversation. Returns the conversation id. */
  async create(tx: Tx, p: Payload) {
    const phone = contactPhone(p.phone);
    if (await tx.em.count(ContactEntity, { where: { phoneDigits: digits(phone) } })) throw conflict("A contact with this phone already exists");
    const now = Date.now();
    const contact = tx.em.create(ContactEntity, {
      id: newId("ct"), name: str(p.name, "Name", 200), phone, phoneDigits: digits(phone), email: optStr(p.email, 200),
      type: p.type === "business" ? "business" : "customer", companyId: p.companyId || null, city: optStr(p.city, 100), createdAt: now,
    });
    const delivery = {status:"none"};
    if (contact.type === "customer") {
      contact.privateOwnerId = tx.user.id;
      if (contact.email) {
        const email = contact.email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Enter a valid email");
        if (await tx.em.count(UserEntity, { where: { email } })) throw conflict("This email already has an account. Search for their username instead.");
        if (await tx.em.createQueryBuilder(ContactEntity,"c").where("lower(c.email) = :email", {email}).getCount()) throw conflict("This customer email is already in use");
        contact.email = email;
        this.queueInvitation(tx, contact, email, delivery);
      }
    }
    await tx.em.save(contact);
    const conv = tx.em.create(ConversationEntity, {
      id: newId("cv"), contactId: contact.id, assigneeId: contact.privateOwnerId ?? null, channel: contact.inviteHash ? "web" : "whatsapp", status: "open", priority: "normal", labels: [], unread: 0, lastMessageAt: now, createdAt: now,
    });
    await tx.em.save(conv);
    await this.audit.log(tx, "contact", contact.id, `Contact ${contact.name} created`);
    return p.reportInvitation === true ? {conversationId: conv.id, delivery} : conv.id;
  }

  /** company.create — optionally links a contact and moves it to the business inbox. */
  async createCompany(tx: Tx, p: Payload) {
    const co = tx.em.create(CompanyEntity, {
      id: newId("co"), name: str(p.name, "Company name", 200), industry: optStr(p.industry, 200) ?? "", address: optStr(p.address, 1000) ?? "",
      gstin: optStr(p.gstin, 30), website: optStr(p.website, 300),
    });
    await tx.em.save(co);
    if (p.contactId) {
      const c = need(await tx.em.findOne(ContactEntity, { where: { id: String(p.contactId) } }), "Contact");
      c.companyId = co.id;
      if (c.type !== "business") {
        c.type = "business";
        await this.audit.log(tx, "contact", c.id, "Reclassified as business (history kept)");
      }
      await tx.em.save(c);
    }
    return co.id;
  }
}
