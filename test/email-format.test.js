import assert from "node:assert/strict";
import test from "node:test";
import { mimeMessage, quotedPrintable } from "../src/integrations/email-smtp.js";
import { parseEmail } from "../src/integrations/mime-parse.js";

// The e-mails sent (the portal's confirmations, the cockpit's messages): a
// text alone goes as one plain part in quoted-printable, which spam filters
// take better than an empty multipart in base64; with attachments, as before.

const base = { from: "envoi@exemple.ma", fromName: "ERP intelligent", to: "client@exemple.ma", messageId: "<1@exemple.ma>", date: new Date("2026-12-09T12:00:00Z") };
const text = "Bonjour,\n\nChoisissez un nouveau mot de passe : https://portail.exemple.ma/#/nouveau-mot-de-passe?jeton=Ihtx5-zupoVIdDcQ5B6_YZs1SkDI3NNw_YUbf1dQou8abcdef\n\nÀ bientôt, l'équipe = ERP.";

test("a text alone is one plain part in quoted-printable, read back exactly", () => {
  const message = mimeMessage({ ...base, subject: "Choisir un nouveau mot de passe", text });
  assert.match(message, /\r\nContent-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n/);
  assert.doesNotMatch(message, /multipart|base64/);
  assert.ok(message.split("\r\n").every((line) => line.length <= 76), "no line over 76 characters");
  const read = parseEmail(message);
  assert.equal(read.text.replace(/\r\n/g, "\n").trim(), text);
  assert.equal(read.subject, "Choisir un nouveau mot de passe");
});

test("quoted-printable keeps plain words plain and encodes the rest", () => {
  assert.equal(quotedPrintable("Bonjour"), "Bonjour");
  assert.equal(quotedPrintable("é = 1"), "=C3=A9 =3D 1");
  assert.equal(quotedPrintable("fin "), "fin=20", "a space ending a line is kept");
  const long = quotedPrintable("x".repeat(200));
  assert.ok(long.split("\r\n").every((line) => line.length <= 76));
  assert.equal(long.replace(/=\r\n/g, ""), "x".repeat(200));
  assert.equal(quotedPrintable("é".repeat(40)).replace(/=\r\n/g, "").match(/=C3=A9/g).length, 40, "a byte is never cut");
});

test("with attachments, the message stays multipart", () => {
  const message = mimeMessage({ ...base, subject: "Devis", text: "Voici le devis.", attachments: [{ name: "devis.pdf", content: Buffer.from("%PDF-1.7") }] });
  assert.match(message, /Content-Type: multipart\/mixed; boundary=/);
  assert.equal(parseEmail(message).attachments.length, 1);
});

test("a text with its page goes as two forms of one message, the text first", () => {
  const html = "<!DOCTYPE html>\n<html><body><p>Bonjour, l'équipe = ERP.</p><a href=\"https://portail.exemple.ma/#/x?jeton=abc\">Ouvrir</a></body></html>";
  const message = mimeMessage({ ...base, subject: "Choisir un nouveau mot de passe", text, html });
  assert.match(message, /Content-Type: multipart\/alternative;\r\n boundary="hkids-/);
  assert.doesNotMatch(message, /base64/);
  assert.ok(message.indexOf("Content-Type: text/plain") < message.indexOf("Content-Type: text/html"), "the page is the last, preferred form");
  assert.ok(message.split("\r\n").every((line) => line.length <= 76), "no line over 76 characters");
  assert.match(message, /"\r\n\r\n--hkids-[0-9a-f-]+\r\n[\s\S]*\r\n--hkids-[0-9a-f-]+--$/, "the last boundary closes the message");
  // Read back: the text is the plain form, exactly.
  assert.equal(parseEmail(message).text.trim(), text);
});
