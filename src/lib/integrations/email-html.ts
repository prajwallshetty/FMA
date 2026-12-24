// The one layout every email uses. Mail programs ignore stylesheets, so the
// styling is written on each element and the width shrinks with the screen.

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const BRAND = "#c4232a";
const INK = "#10102f";
const MUTED = "#5b5b73";
const URL_ONLY = /^https?:\/\/\S+$/;

function paragraph(block: string) {
  if (URL_ONLY.test(block)) {
    const href = escape(block);
    return `<p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:600;padding:13px 26px;border-radius:999px">Open secure link</a></p>
<p style="margin:0 0 16px;font-size:13px;color:${MUTED};word-break:break-all">If the button does not work, copy this address into your browser:<br><a href="${href}" style="color:${MUTED}">${href}</a></p>`;
  }
  if (/^\d{6}$/.test(block)) return `<p style="margin:20px 0;font-size:30px;font-weight:700;letter-spacing:6px">${block}</p>`;
  return `<p style="margin:0 0 16px">${escape(block).replace(/\n/g, "<br>")}</p>`;
}

export function emailHtml(input: { subject: string; text: string; organization: string; links: { label: string; href: string }[] }) {
  const body = input.text.split(/\n{2,}/).map((b) => paragraph(b.trim())).join("\n");
  const links = input.links.map((l) => `<a href="${escape(l.href)}" style="color:${MUTED};margin:0 8px">${escape(l.label)}</a>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(input.subject)}</title></head>
<body style="margin:0;padding:0;background:#f7f3f3;font-family:Arial,Helvetica,sans-serif;color:${INK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f3f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px">
<tr><td style="padding:22px 28px;border-bottom:3px solid ${BRAND};font-size:18px;font-weight:700">${escape(input.organization)}</td></tr>
<tr><td style="padding:26px 28px 10px;font-size:15px;line-height:1.55">
<h1 style="margin:0 0 18px;font-size:19px;line-height:1.35">${escape(input.subject)}</h1>
${body}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:${MUTED}">${escape(input.organization)}${links ? `<br>${links}` : ""}</p>
</td></tr></table>
</body></html>`;
}
