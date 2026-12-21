import { Injectable, Logger } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { env } from "../config/env";
import { seed } from "../database/seed/demo-data";
import { sellerApprovalEmail } from "./seller-approval";

type Transport = { sendMail(m: { from: string; to: string | { address: string; name: string }; subject: string; text: string; html?: string }): Promise<{accepted: unknown[]}> };

/**
 * Sends email over SMTP (works with Resend, Brevo, Gmail, Zoho… — see backend/.env.example).
 * Without SMTP settings nothing is sent: the message is written to the backend log instead (development).
 */
@Injectable()
export class Mailer {
  private readonly log = new Logger("Mail");
  private transport: Transport | null = null;

  get configured() { return env.mailReady; }

  get codeConfigured() { return env.codeMailReady; }

  async sendCode(to: string, subject: string, text: string, html: string, id: string) {
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) return false;
    if (!env.codeResend) return this.send(to, subject, text, html);
    if (!this.codeConfigured) return false;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
        headers: {
          Authorization: "Bearer " + process.env.P2P_RESEND_API_KEY,
          "Content-Type": "application/json", "Idempotency-Key": "auth/" + id,
        },
        body: JSON.stringify({ from: process.env.AUTH_RESEND_FROM, to: [to], subject, text, html }),
      });
      if (response.ok && (await response.json() as { id?: string }).id) return true;
      this.log.error("Authentication email rejected (" + response.status + ")");
    } catch { this.log.error("Authentication mail delivery failed"); }
    return false;
  }

  private makeTransport(s: typeof env.smtp) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nodemailer = require("nodemailer") as { createTransport(o: unknown): Transport };
    return nodemailer.createTransport({ host: s.host, port: s.port, secure: s.port === 465, auth: s.user ? { user: s.user, pass: s.pass } : undefined });
  }

  // The USB test server keeps regular mail in a local inbox. Only seller approvals
  // may use its explicitly configured Gmail override. Never redirect other emails.
  async sendSellerApproval(to: string, role: string, reviewId: string): Promise<boolean> {
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) return false;
    try {
      let smtp = env.smtp;
      const demo = seed().users.some(user => user.email.toLowerCase() === to.toLowerCase());
      // Dedicated sender so enabling approvals never enables email login codes.
      const key = process.env.P2P_RESEND_API_KEY;
      const from = process.env.P2P_RESEND_FROM;
      if (key || from) {
        if (!key || !from || demo) return false;
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
          headers: {
            Authorization: "Bearer " + key, "Content-Type": "application/json",
            "Idempotency-Key": "seller-approval/" + reviewId,
          },
          body: JSON.stringify({ from, to: [to], ...sellerApprovalEmail(role) }),
        });
        if (!response.ok) {
          this.log.error("Resend rejected seller approval (" + response.status + ")");
          return false;
        }
        const result = await response.json() as { id?: string };
        return !!result.id;
      }
      const gmailEnv = process.env.P2P_APPROVAL_GMAIL_ENV;
      if (gmailEnv && !demo && env.nodeEnv === "development") {
        const config = parse(readFileSync(gmailEnv));
        const user = config.SMTP_USER;
        const port = Number(config.SMTP_PORT);
        if (config.SMTP_HOST !== "smtp.gmail.com" || ![465, 587].includes(port) || !user || !config.SMTP_PASS) {
          throw new Error("Invalid Gmail configuration");
        }
        smtp = { host: "smtp.gmail.com", port, user, pass: config.SMTP_PASS, from: "pingpingme <" + user + ">" };
      }
      if (demo && !["localhost", "127.0.0.1", "::1"].includes(smtp.host)) return false;
      if (!smtp.host || !smtp.user || !smtp.pass) return false;
      const result = await this.makeTransport(smtp).sendMail({
        from: smtp.from, to: { name: "", address: to }, ...sellerApprovalEmail(role),
      });
      return result.accepted.length === 1;
    } catch (error) {
      this.log.error("Seller approval email failed (" + (error?.code ?? "configuration or SMTP error") + ")");
      return false;
    }
  }

  async send(to: string, subject: string, text: string, html?: string) {
    if (!this.configured) {
      if (!env.isProd) this.log.warn(`(not sent — SMTP_HOST / SMTP_USER / SMTP_PASS not all set) to ${to}: ${subject}\n${text}`);
      return false;
    }
    try {
      this.transport ??= this.makeTransport(env.smtp);
      const receipt = await this.transport.sendMail({ from: env.smtp.from, to, subject, text, html });
      return receipt.accepted.length > 0;
    } catch {
      this.log.error("SMTP delivery failed");
      return false;
    }
  }
}
