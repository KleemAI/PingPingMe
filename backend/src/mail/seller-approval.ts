/** Inline styles and table layout work in mail clients that remove CSS or block images. */
export function sellerApprovalEmail(role: string) {
  const account = role === "reseller" ? "Reseller" : "Customer";
  const subject = "Your pingpingme seller account is approved";
  const steps = [
    ["Check your ads", "Open Market &rarr; My ads to see your listings."],
    ["Add payment details", "If you haven’t added them yet, go to Market &rarr; Profile. Your ads stay private until buyers have a way to pay you."],
  ];
  const text = [
    "Your seller account is approved",
    "An admin approved your " + account.toLowerCase() + " account for selling on pingpingme. You only need to complete verification once.",
    "1. Open Market > My ads to check your listings.",
    "2. If you haven’t added payment details, open Market > Profile. Your ads stay private until buyers have a way to pay you.",
    "If you didn’t request verification, contact support in the app. Never send passwords or banking details by email.",
    "The pingpingme team",
  ].join("\n\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#f2f6fb;color:#14233b;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">Verification complete. See how to publish your first listing in Market.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f6fb"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #dce5f1;border-radius:20px">
<tr><td style="padding:22px 6%;border-bottom:1px solid #e8edf5">
<table role="presentation" cellspacing="0" cellpadding="0" width="100%"><tr>
<td style="color:#1769d2;font-size:22px;font-weight:700;letter-spacing:-1px">pingpingme</td>
<td align="right" style="font-size:13px;color:#52657e">${account} account</td></tr></table>
</td></tr>
<tr><td style="padding:30px 6% 22px">
<span style="display:inline-block;background:#def7eb;color:#116441;font-size:13px;line-height:20px;font-weight:700;border-radius:20px;padding:5px 12px">&#10003;&nbsp; Verification complete</span>
<h1 style="margin:18px 0 10px;font-size:27px;line-height:34px;letter-spacing:-0.6px;color:#122440">You’re approved to sell</h1>
<p style="margin:0;font-size:16px;line-height:25px;color:#425571">An admin approved your seller account. You can now sell on pingpingme without repeating verification for each ad.</p>
</td></tr>
<tr><td style="padding:0 6%">
<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background:#f2f7ff;border-radius:14px">
${steps.map(([title, detail], i) => `<tr>
<td valign="top" width="30" style="padding:18px 12px 16px 16px"><div style="width:28px;line-height:28px;text-align:center;background:#1769d2;color:#fff;border-radius:50%;font-size:14px;font-weight:700">${i+1}</div></td>
<td style="padding:18px 16px 16px 0;${i ? "border-top:1px solid #dbe6f7" : ""}">
<strong style="font-size:16px;line-height:24px;color:#122440">${title}</strong>
<p style="margin:4px 0 0;font-size:14px;line-height:21px;color:#425571">${detail}</p></td></tr>`).join("")}
</table></td></tr>
<tr><td style="padding:22px 6% 28px;font-size:13px;line-height:20px;color:#52657e">
If you didn’t request verification, contact support in the app. Never send passwords or banking details by email.</td></tr>
</table>
<p style="margin:16px 0 0;color:#52657e;font-size:13px">The pingpingme team</p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}
