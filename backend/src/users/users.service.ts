import { env } from "../config/env";
import { faceCameraEnabled } from "../p2p/face-simulation";
import { Injectable } from "@nestjs/common";
import { badRequest, conflict, forbidden } from "../common/errors";
import { Payload, need, newId, oneOf, str } from "../common/util";
import { AuditService } from "../audit/audit.service";
import { AuthService } from "../auth/auth.service";
import { SessionEntity } from "../database/entities";
import { checkPassword, hashPassword, newPassword } from "../auth/password";
import { UserEntity } from "../database/entities";
import type { Tx } from "../database/unit-of-work.service";

/** Team members (admins and agents). Reseller logins are created with the reseller. */
@Injectable()
export class UsersService {
  constructor(private readonly audit: AuditService, private readonly auth: AuthService) {}

  private async revokeSessions(tx: Tx, userId: string) {
    const rows = await tx.em.createQueryBuilder().update(SessionEntity).set({ revokedAt: Date.now() })
      .where("user_id = :userId AND revoked_at IS NULL", { userId }).returning("id").execute();
    const ids = rows.raw.map((row: { id: string }) => row.id);
    if (ids.length) tx.afterCommit(async () => this.auth.revoked$.next(ids));
  }

  async create(tx: Tx, p: Payload) {
    if (tx.user.role !== "admin") throw forbidden("Admins only");
    const email = str(p.email, "Email", 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Invalid email");
    if (await tx.em.count(UserEntity, { where: { email } })) throw conflict("Email already in use");
    const pw = newPassword(p.password);
    const u = tx.em.create(UserEntity, {
      id: newId("u"), name: str(p.name, "Name", 200), email, role: oneOf(p.role, ["admin", "agent"] as const, "role"), active: true, passwordHash: await hashPassword(pw),
    });
    await tx.em.save(u);
    await this.audit.log(tx, "user", u.id, `Team member ${u.name} added as ${u.role}`, true);
    return u.id;
  }

  async update(tx: Tx, p: Payload) {
    if (tx.user.role !== "admin") throw forbidden("Admins only");
    const u = need(await tx.em.findOne(UserEntity, { where: { id: String(p.id ?? "") } }), "User");
    if (u.role === "reseller") throw badRequest("Manage reseller logins from the reseller page");
    if (u.role === "customer") throw badRequest("Manage customers from the Customers page");
    if (u.id === tx.user.id && (p.active === false || (p.role && p.role !== "admin"))) throw conflict("You can't demote or disable yourself");
    const previousRole = u.role;
    if (p.role) u.role = oneOf(p.role, ["admin", "agent"] as const, "role");
    if (typeof p.active === "boolean") u.active = p.active;
    if (typeof p.name === "string") u.name = str(p.name, "Name", 200);
    if (p.password !== undefined) u.passwordHash = await hashPassword(newPassword(p.password));
    await tx.em.save(u);
    if (p.password !== undefined || !u.active || previousRole !== u.role) await this.revokeSessions(tx, u.id);
    await this.audit.log(tx, "user", u.id, `Team member ${u.name} updated (${u.role}${u.active ? "" : ", disabled"}${p.password !== undefined ? ", password reset" : ""})`, true);
  }

  /** An admin can replace or remove a customer restriction without changing seller approval. */
  async setCustomerAccess(tx: Tx, p: Payload) {
    if (tx.user.role !== "admin") throw forbidden("Admins only");
    const id = str(p.id, "Customer", 40);
    const states = ["active", "p2p", "account"] as const;
    const access = oneOf(p.access, states, "access");
    const expected = oneOf(p.expected, states, "previous access");
    const u = need(await tx.em.findOne(UserEntity, {
      where: { id, role: "customer" }, lock: { mode: "pessimistic_write" },
    }), "Customer");
    const current = !u.active ? "account" : u.p2pSuspended ? "p2p" : "active";
    if (current !== expected) throw conflict("Access has changed. Refresh Customers and try again.");
    if (access === current) return;
    await tx.em.update(UserEntity, { id: u.id }, { active: access !== "account", p2pSuspended: access === "p2p" });
    if (access === "account") await this.revokeSessions(tx, u.id);
    const status = { active: "active", p2p: "P2P suspended", account: "whole account suspended" };
    await this.audit.log(tx, "user", u.id, `Customer ${u.name} access changed from ${status[current]} to ${status[access]}`, true);
  }

  /** customer.verify (team) — manual verification. Only verified customers may sell on P2P. */
  async verifyCustomer(tx: Tx, p: Payload) {
    const u = need(await tx.em.findOne(UserEntity, { where: { id: String(p.id ?? ""), role: "customer" } }), "Customer");
    const verified = p.verified !== false;
    if (env.isProd || faceCameraEnabled()) {
      if (tx.user.role !== "admin") throw forbidden("Admins only");
      if (verified) throw conflict("Review the seller's documents in Market → Verification");
      if (u.verified && (faceCameraEnabled() || (await tx.em.query("SELECT to_regclass('p2p_seller_reviews') AS reviews"))[0].reviews)) {
        await tx.em.query("DELETE FROM p2p_seller_reviews WHERE seller_id=$1", [u.id]);
        await tx.em.query("DELETE FROM p2p_test_camera_checks WHERE user_id=$1", [u.id]);
      }
    }
    if (u.verified === verified) return;
    u.verified = verified;
    u.verifiedAt = verified ? Date.now() : null;
    await tx.em.save(u);
    await this.audit.log(tx, "user", u.id, `Customer ${u.name} ${verified ? "verified — can sell on P2P" : "verification removed"}`, true);
  }

  /** Any signed-in user can change their own password. */
  async changeOwnPassword(tx: Tx, p: Payload) {
    const u = need(await tx.em.findOne(UserEntity, { where: { id: tx.user.id } }), "User");
    if (!(await checkPassword(String(p.currentPassword ?? ""), u.passwordHash))) throw badRequest("Current password is wrong");
    u.passwordHash = await hashPassword(newPassword(p.newPassword));
    await tx.em.save(u);
    await this.revokeSessions(tx, u.id);
    await this.audit.log(tx, "user", u.id, "Password changed", true);
  }
}
