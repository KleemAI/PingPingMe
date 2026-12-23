import { emailLayout } from "./email-layout";

const messages = {
  signup: {
    subject: "Confirm your PingPingMe email",
    label: "Email verification",
    title: "Confirm your email",
    instructions: "Enter this code in PingPingMe to verify your email address and finish signing up.",
    detail: "",
  },
  enroll: {
    subject: "Verify your recovery email",
    label: "Account recovery",
    title: "Verify your recovery email",
    instructions: "In the PingPingMe app, open More → Account & privacy → Password recovery. Enter this code and tap Confirm code.",
    detail: "To reset your password, use Forgot password on the sign-in screen to request a separate reset code.",
  },
  reset: {
    subject: "Reset your PingPingMe password",
    label: "Account recovery",
    title: "Reset your sign-in password",
    instructions: "Return to PingPingMe and enter this code to choose a new sign-in password.",
    detail: "Once you reset your password, you’ll be signed out on all devices.",
  },
  todo: {
    subject: "Reset your PingPingMe Notes password",
    label: "Locked notes",
    title: "Reset your Notes password",
    instructions: "Enter this code in Notes to set a new Notes password. Your sign-in password will stay the same.",
    detail: "With a key backup, you keep your locked items. Without one, PingPingMe will ask you to confirm before permanently deleting your locked notes, lists and to-dos.",
  },
};

export function verificationCodeEmail(purpose: keyof typeof messages, code: string, minutes: number) {
  if (!/^\d{6}$/.test(code)) throw new Error("Expected a six-digit email code");
  const { subject, label, title, instructions, detail } = messages[purpose];
  const expiry = `This code expires in ${minutes} minutes.`;
  const footer = "Never share this code with anyone. If you didn’t request it, you can ignore this email.";
  const text = [title, instructions, code, expiry, detail, footer, "The pingpingme team"].filter(Boolean).join("\n\n");
  const html = emailLayout({
    subject,
    label,
    preview: `${instructions} ${expiry}`,
    body: `<tr><td style="padding:28px 6% 22px">
<h1 style="margin:0 0 10px;font-size:27px;line-height:34px;letter-spacing:-0.6px;color:#122440">${title}</h1>
<p style="margin:0;font-size:16px;line-height:25px;color:#425571">${instructions}</p>
</td></tr>
<tr><td style="padding:0 6%">
<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background:#f2f7ff;border:1px solid #dbe6f7;border-radius:14px">
<tr><td align="center" style="padding:20px 8px">
<p style="margin:0;font-size:14px;line-height:20px;font-weight:700;color:#425571">Your verification code</p>
<p dir="ltr" style="margin:6px 0 8px;padding-left:6px;font-family:Consolas,'Courier New',monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:6px;white-space:nowrap;color:#145cb8">${code}</p>
<p style="margin:0;font-size:14px;line-height:20px;color:#425571">${expiry}</p>
</td></tr></table>
${detail ? `<p style="margin:20px 0 0;font-size:15px;line-height:23px;color:#425571">${detail}</p>` : ""}
</td></tr>`,
    footer,
  });
  return { subject, text, html };
}
