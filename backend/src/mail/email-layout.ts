/** Inline styles and table layout work in mail clients that remove CSS or block images. */
export function emailLayout({ subject, preview, label, body, footer }: {
  subject: string;
  preview: string;
  label: string;
  body: string;
  footer: string;
}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#f2f6fb;color:#14233b;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${preview}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f6fb"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #dce5f1;border-radius:20px">
<tr><td style="padding:22px 6%;border-bottom:1px solid #e8edf5">
<table role="presentation" cellspacing="0" cellpadding="0" width="100%"><tr>
<td style="color:#1769d2;font-size:22px;font-weight:700;letter-spacing:-1px">pingpingme</td>
<td align="right" style="font-size:13px;color:#52657e">${label}</td></tr></table>
</td></tr>
${body}
<tr><td style="padding:22px 6% 28px;font-size:13px;line-height:20px;color:#52657e">
${footer}</td></tr>
</table>
<p style="margin:16px 0 0;color:#52657e;font-size:13px">The pingpingme team</p>
</td></tr></table></body></html>`;
}
