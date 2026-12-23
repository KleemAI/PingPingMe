import { emailLayout } from "./email-layout";

export function sellerApprovalEmail(role: string) {
  const account = role === "reseller" ? "Reseller" : "Customer";
  const subject = "Your pingpingme seller account is approved";
  const steps = [
    ["Check your products", "Open Market &rarr; My Products to see your listings."],
    ["Add payment details", "If you haven’t added them yet, go to Market &rarr; Profile. Your products stay private until buyers have a way to pay you."],
  ];
  const text = [
    "Your seller account is approved",
    "An admin approved your " + account.toLowerCase() + " account for selling on pingpingme. You only need to complete verification once.",
    "1. Open Market > My Products to check your listings.",
    "2. If you haven’t added payment details, open Market > Profile. Your products stay private until buyers have a way to pay you.",
    "If you didn’t request verification, contact support in the app. Never send passwords or banking details by email.",
    "The pingpingme team",
  ].join("\n\n");
  const html = emailLayout({
    subject,
    preview: "Verification complete. See how to publish your first listing in Market.",
    label: `${account} account`,
    body: `<tr><td style="padding:30px 6% 22px">
<span style="display:inline-block;background:#def7eb;color:#116441;font-size:13px;line-height:20px;font-weight:700;border-radius:20px;padding:5px 12px">&#10003;&nbsp; Verification complete</span>
<h1 style="margin:18px 0 10px;font-size:27px;line-height:34px;letter-spacing:-0.6px;color:#122440">You’re approved to sell</h1>
<p style="margin:0;font-size:16px;line-height:25px;color:#425571">An admin approved your seller account. You can now sell on pingpingme without repeating verification for each product.</p>
</td></tr>
<tr><td style="padding:0 6%">
<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background:#f2f7ff;border-radius:14px">
${steps.map(([title, detail], i) => `<tr>
<td valign="top" width="30" style="padding:18px 12px 16px 16px"><div style="width:28px;line-height:28px;text-align:center;background:#1769d2;color:#fff;border-radius:50%;font-size:14px;font-weight:700">${i+1}</div></td>
<td style="padding:18px 16px 16px 0;${i ? "border-top:1px solid #dbe6f7" : ""}">
<strong style="font-size:16px;line-height:24px;color:#122440">${title}</strong>
<p style="margin:4px 0 0;font-size:14px;line-height:21px;color:#425571">${detail}</p></td></tr>`).join("")}
</table></td></tr>`,
    footer: "If you didn’t request verification, contact support in the app. Never send passwords or banking details by email.",
  });
  return { subject, text, html };
}
