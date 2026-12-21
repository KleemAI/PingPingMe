import { Injectable } from "@nestjs/common";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Like } from "typeorm";
import { AppError, badRequest } from "../common/errors";
import { newId } from "../common/util";
import { env } from "../config/env";
import { EmailCodeEntity, UserEntity } from "../database/entities";
import { UnitOfWork } from "../database/unit-of-work.service";
import { Mailer } from "../mail/mailer.service";

const TTL = 15 * 60_000;
const COOLDOWN = 60_000;
const MAX_TRIES = 5;
const messages = {
  signup: ["Confirm your PingPingMe email", "confirm this email address"],
  todo: ["Your PingPingMe To-Do code", "change your To-Do password"],
  enroll: ["Verify your recovery email", "enable password recovery"],
  reset: ["Reset your PingPingMe password", "reset your sign-in password and sign out all devices"],
};
type Purpose = keyof typeof messages;
// Prefixes keep independent lifetimes without altering the existing database schema.
const prefix = { signup: "signup", todo: "todo", reset: "reset", enroll: "enroll" };
const digest = (u: UserEntity, purpose: Purpose, id: string, code: string) =>
  createHmac("sha256", env.jwtSecret).update(JSON.stringify([purpose, id, u.id, u.email, u.passwordHash, code])).digest("hex");

@Injectable()
export class EmailVerification {
  constructor(private readonly uow: UnitOfWork, private readonly mail: Mailer) {}

  async send(user: UserEntity, purpose: Purpose = "signup"): Promise<{ sent: boolean; retryIn: number; devCode?: string }> {
    const id = newId(prefix[purpose]);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const wait = await this.uow.manager.transaction(async em => {
      const current = await em.findOne(UserEntity, { where: { id: user.id }, lock: { mode: "pessimistic_write" } });
      if (!current?.active || current.email !== user.email || current.passwordHash !== user.passwordHash)
        throw badRequest("Account changed. Please start again.");
      const now = Date.now();
      const where = { userId: user.id, id: Like(prefix[purpose] + "%") };
      const last = await em.findOne(EmailCodeEntity, { where, order: { createdAt: "DESC" } });
      if (last && now - last.createdAt < COOLDOWN) return COOLDOWN - (now - last.createdAt);
      const [{ n }] = await em.query("SELECT count(*)::int AS n FROM email_codes WHERE user_id=$1 AND created_at>$2", [user.id, new Date(now - 3_600_000)]);
      if (n >= 6) throw new AppError(429, "Too many codes sent. Try again in an hour.");
      await em.query("DELETE FROM email_codes WHERE user_id=$1 AND created_at<$2", [user.id, new Date(now - 86_400_000)]);
      await em.update(EmailCodeEntity, where, { attempts: MAX_TRIES });
      await em.insert(EmailCodeEntity, { id, userId: user.id, codeHash: digest(user, purpose, id, code), attempts: 0, expiresAt: now + TTL, createdAt: now });
      return 0;
    });
    if (wait) return { sent: false, retryIn: wait };
    const [subject, action] = messages[purpose];
    const text = `Use this code to ${action} in PingPingMe.\n\n${code}\n\nIt expires in 15 minutes. Do not share it with anyone. If you did not request this, ignore this email.`;
    const html = `<p>Use this code to ${action} in PingPingMe.</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 15 minutes. Do not share it with anyone. If you did not request this, ignore this email.</p>`;
    const ok = await this.mail.sendCode(user.email, subject, text, html, id);
    if (!ok && (this.mail.codeConfigured || env.isProd || !env.emailDevCodes)) {
      await this.uow.manager.delete(EmailCodeEntity, { id });
      throw new AppError(502, "Could not send the email. Please try again.");
    }
    return { sent: true, retryIn: COOLDOWN, ...(env.emailDevCodes ? { devCode: code } : {}) };
  }

  async check(user: UserEntity, value: unknown, purpose: Purpose) {
    const c = typeof value === "string" ? value.trim() : "";
    if (!/^\d{6}$/.test(c)) throw badRequest("Enter the 6-digit code from the email");
    // Commit failed attempts too. A simultaneous request cannot redeem a consumed code.
    const valid = await this.uow.manager.transaction(async em => {
      const row = await em.findOne(EmailCodeEntity, {
        where: { userId: user.id, id: Like(prefix[purpose] + "%") },
        order: { createdAt: "DESC" }, lock: { mode: "pessimistic_write" },
      });
      if (!row || row.attempts >= MAX_TRIES || row.expiresAt <= Date.now()) return false;
      const ok = timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(digest(user, purpose, row.id, c)));
      await em.update(EmailCodeEntity, { id: row.id }, { attempts: ok ? MAX_TRIES : row.attempts + 1 });
      return ok;
    });
    if (!valid) throw badRequest("Invalid or expired code. Check your email or request another code.");
  }
}
