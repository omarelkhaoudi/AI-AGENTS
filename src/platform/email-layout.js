// The portal's e-mails as a page: the platform's mark at the head, the text,
// a button where the text gives a link to open, and a foot. It is built from
// the text itself, so that a message is written once: the text is what a
// reader without pictures gets, the page what the others see.
//
// Written for mail readers, not for browsers: tables and inline styles only,
// no script, and every word of the text escaped. One picture, the platform's
// logo, which the portal serves at /logo.png: a reader that blocks pictures
// shows its dark disc and the name beside it. Without a public address to
// load it from, the mark is the name's letter.

import { siteLanguage } from "./languages/index.js";

const INK = "#0b1430";
const MUTED = "#5c6782";
const LINE = "#e3e8f1";
const PAGE = "#f5f7fb";
const BRAND = "#0d7a58";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// What the button says, by what the e-mail is for. A kind that is not here
// keeps its links as plain links: a link a visitor wrote in a question is
// never dressed as the platform's own button.
const BUTTONS = Object.freeze({
  verify_email: { fr: "Confirmer mon adresse", en: "Confirm my address", ar: "تأكيد عنواني" },
  reset_password: { fr: "Choisir un nouveau mot de passe", en: "Choose a new password", ar: "اختيار كلمة مرور جديدة" },
  invitation: { fr: "Rejoindre l'entreprise", en: "Join the company", ar: "الانضمام إلى الشركة" },
  signup_existing: { fr: "Choisir un nouveau mot de passe", en: "Choose a new password", ar: "اختيار كلمة مرور جديدة" }
});
const FALLBACK = Object.freeze({
  fr: "Si le bouton ne s'ouvre pas, copiez ce lien dans votre navigateur :",
  en: "If the button does not open, copy this link into your browser:",
  ar: "إذا لم يُفتح الزر، فانسخ هذا الرابط في متصفحك:"
});

const LINK = /^https:\/\/\S+$/;

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

// The letter of the mark: the first of the name, past its article
// (« Le Gérant » → G).
export function brandInitial(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  const word = words.find((entry) => !/^(le|la|les|l['’]?)$/i.test(entry)) ?? words[0] ?? "";
  return (word.replace(/^l['’]/i, "").match(/\p{L}|\p{N}/u)?.[0] ?? "•").toUpperCase();
}

function button(href, label, language) {
  const url = escapeHtml(href);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 10px"><tr><td bgcolor="${BRAND}" style="border-radius:10px">`
    + `<a href="${url}" style="display:inline-block;padding:13px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:10px">${escapeHtml(label)}</a>`
    + `</td></tr></table>`
    + `<p style="margin:0 0 18px;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED}">${FALLBACK[language]}<br><a href="${url}" style="color:${BRAND};word-break:break-all">${url}</a></p>`;
}

// The text, paragraph by paragraph: an empty line parts two paragraphs, a
// line that is a link alone becomes the button (or a plain link).
function body(text, kind, language) {
  const label = BUTTONS[kind]?.[language] ?? null;
  const paragraph = (lines) => (lines.length === 0 ? "" : `<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:23px;color:${INK}">${lines.map(escapeHtml).join("<br>")}</p>`);
  const out = [];
  let lines = [];
  for (const line of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (LINK.test(trimmed)) {
      out.push(paragraph(lines));
      lines = [];
      out.push(label ? button(trimmed, label, language) : `<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:23px"><a href="${escapeHtml(trimmed)}" style="color:${BRAND};word-break:break-all">${escapeHtml(trimmed)}</a></p>`);
    } else if (trimmed === "") {
      out.push(paragraph(lines));
      lines = [];
    } else {
      lines.push(line);
    }
  }
  out.push(paragraph(lines));
  return out.join("");
}

// brand: the platform's name, as the sender shows it. site: the portal's
// address (« https://legerant.ma »): shown at the foot and where the logo is
// loaded from, or nothing.
export function portalEmailHtml({ text, subject = "", kind = "", brand = "", site = "", language = "fr" }) {
  const { code, dir } = siteLanguage(language);
  const name = String(brand ?? "").trim() || "Portail";
  const origin = String(site ?? "").trim().replace(/^(https?:\/\/[^/]+).*$/, "$1");
  const host = origin.replace(/^https?:\/\//, "");
  const logo = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)
    ? `<img src="${escapeHtml(origin)}/logo.png?v=2" width="40" height="40" alt="" style="display:block;width:40px;height:40px;border:0;border-radius:20px">`
    : escapeHtml(brandInitial(name));
  const mark = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td width="40" height="40" align="center" valign="middle" bgcolor="${BRAND}" style="width:40px;height:40px;border-radius:20px;font-family:${FONT};font-size:20px;font-weight:700;line-height:40px;color:#ffffff">${logo}</td>`
    + `<td style="padding-${dir === "rtl" ? "right" : "left"}:12px;font-family:${FONT};font-size:17px;font-weight:700;line-height:22px;color:${INK}">${escapeHtml(name)}</td>`
    + `</tr></table>`;
  return `<!DOCTYPE html>
<html lang="${code}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE}">
<tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 6px 18px">${mark}</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;padding:28px 28px 14px">
${subject ? `<h1 style="margin:0 0 16px;font-family:${FONT};font-size:20px;font-weight:700;line-height:27px;color:${INK}">${escapeHtml(subject)}</h1>` : ""}
${body(text, kind, code)}
</td></tr>
<tr><td style="padding:16px 6px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED}">${escapeHtml(name)}${host ? ` · <a href="https://${escapeHtml(host)}" style="color:${MUTED}">${escapeHtml(host)}</a>` : ""}<br>Message envoyé automatiquement par la plateforme.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
