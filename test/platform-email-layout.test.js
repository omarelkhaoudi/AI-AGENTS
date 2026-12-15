import assert from "node:assert/strict";
import test from "node:test";
import { brandInitial, portalEmailHtml } from "../src/platform/email-layout.js";
import { createPlatformMailer, createTestInbox } from "../src/platform/mailer.js";

// The portal's e-mails as a page: drawn from the text, the link turned into a
// button for the messages the platform writes itself.

const link = "https://portail.exemple.ma/#/nouveau-mot-de-passe?jeton=abc-DEF_123";
const text = ["Bonjour Salma,", "", "Pour choisir un nouveau mot de passe, ouvrez ce lien :", link, "", "Le lien est valable 1 heure et ne sert qu'une fois.", "Si vous n'avez rien demandé, ignorez ce message."].join("\n");

test("the page carries the mark, the title, the text and a button on the link", () => {
  const html = portalEmailHtml({ text, subject: "Choisir un nouveau mot de passe", kind: "reset_password", brand: "Le Gérant", site: "https://portail.exemple.ma" });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<img src="https:\/\/portail\.exemple\.ma\/logo\.png\?v=2" width="40" height="40" alt=""/, "the logo, from the portal");
  assert.equal(html.match(/<img/g).length, 1, "one picture, the logo");
  assert.match(html, />Le Gérant<\/td>/);
  assert.match(html, /<h1[^>]*>Choisir un nouveau mot de passe<\/h1>/);
  assert.match(html, /Bonjour Salma,/);
  assert.match(html, new RegExp(`<a href="${link.replace(/[?]/g, "\\?")}" style="display:inline-block[^>]*>Choisir un nouveau mot de passe</a>`));
  assert.match(html, /Si le bouton ne s&#39;ouvre pas|Si le bouton ne s'ouvre pas/);
  assert.match(html, /valable 1 heure et ne sert qu&#39;une fois\.<br>Si vous/);
  assert.match(html, />portail\.exemple\.ma<\/a>/);
  assert.doesNotMatch(html, /<script|url\(/i, "nothing to run");
});

test("what a person wrote is escaped, and its links are never dressed as a button", () => {
  const html = portalEmailHtml({
    text: "De : <b>Karim</b> <karim@exemple.ma>\n\n<script>alert(1)</script>\nhttps://ailleurs.exemple/piege\"onmouseover=\"x",
    subject: "Question reçue <ici>",
    kind: "contact_message",
    brand: "Le Gérant"
  });
  assert.doesNotMatch(html, /<script>|<b>Karim|<img/);
  assert.match(html, />G<\/td>/, "without an address to load the logo from, the letter");
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Question reçue &lt;ici&gt;/);
  assert.doesNotMatch(html, /display:inline-block/, "no button for a visitor's link");
  assert.doesNotMatch(html, /"onmouseover="/);
  assert.match(html, /href="https:\/\/ailleurs\.exemple\/piege&quot;onmouseover=&quot;x"/);
});

test("the logo is only loaded from an https address", () => {
  for (const site of ["http://localhost:3100", "", "javascript:alert(1)", "https://portail.exemple.ma\" onerror=\"x"]) {
    assert.doesNotMatch(portalEmailHtml({ text, brand: "Le Gérant", site }), /<img/, site);
  }
  assert.match(portalEmailHtml({ text, brand: "Le Gérant", site: "https://portail.exemple.ma/chemin" }), /src="https:\/\/portail\.exemple\.ma\/logo\.png\?v=2"/);
});

test("the letter of the mark is the name's, past its article", () => {
  assert.equal(brandInitial("Le Gérant"), "G");
  assert.equal(brandInitial("ERP intelligent"), "E");
  assert.equal(brandInitial("L'Atelier"), "A");
  assert.equal(brandInitial("  "), "•");
});

test("the mailer sends the text and its page; the test inbox keeps the text alone", async () => {
  const sent = [];
  const smtp = { send: async (message) => { sent.push(message); return { messageId: "<1@exemple.ma>" }; } };
  const env = { SMTP_HOST: "smtp.exemple.ma", SMTP_FROM: "contact@exemple.ma", SMTP_FROM_NAME: "Le Gérant", PLATFORM_BASE_URL: "https://portail.exemple.ma" };
  const mailer = createPlatformMailer({ env, inbox: createTestInbox(), smtp });
  await mailer.send({ to: "salma@exemple.ma", kind: "reset_password", subject: "Choisir un nouveau mot de passe", text });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, text);
  assert.match(sent[0].html, />Choisir un nouveau mot de passe<\/a>/);
  assert.match(sent[0].html, />Le Gérant<\/td>/);

  const inbox = createTestInbox();
  const quiet = createPlatformMailer({ env: {}, inbox });
  await quiet.send({ to: "salma@exemple.ma", kind: "reset_password", subject: "Choisir un nouveau mot de passe", text });
  assert.equal((await inbox.messages())[0].text, text);
});
