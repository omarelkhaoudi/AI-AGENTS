import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { draftEmailMessage, emailDocuments } from "../src/agent/email-messages.js";
import { createMemoryEmailOutbox } from "../src/agent/email-outbox.js";
import { createMessageDrafts } from "../src/agent/message-drafts.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The e-mails the agents prepare (cahier des charges WhatsApp, P2 « email »):
// the validation centre of the WhatsApp messages, the company's address, the
// documents of the register joined. Invented people and documents.
const TODAY = new Date("2026-12-21T10:00:00Z");
const ADDRESS = "alami@exemple.ma";

test("an agent's e-mail names its address, its subject, its text and the documents of the register it joins", () => {
  assert.equal(draftEmailMessage({ destinataire: "Mme Alami", objet: "", message: "Bonjour" }).ok, false, "a subject is needed");
  const { draft } = draftEmailMessage({ destinataire: "Mme Alami", email: " Alami@Exemple.MA ", type: "relance_devis", objet: "Devis n° 172", message: "Bonjour Mme Alami,\n\nVoici notre devis.", documents: [{ type: "devis", numero: "n° 172" }, { type: "devis", numero: "172" }, { type: "inconnu", numero: "3" }] }, { agent: "commercial" });
  assert.deepEqual([draft.channel, draft.email, draft.subject, draft.phone, draft.agent], ["email", ADDRESS, "Devis n° 172", null, "commercial"]);
  assert.deepEqual(draft.documents, [{ type: "quote", number: "172" }], "once each, known types only");
  assert.equal(draftEmailMessage({ destinataire: "X", email: "pas une adresse", objet: "O", message: "M" }).draft.email, null, "never invented: to be completed");
  assert.equal(emailDocuments(Array.from({ length: 8 }, (_, index) => ({ type: "facture", numero: String(index + 1) }))).length, 5);
});

test("an e-mail waits beside the WhatsApp message to the same person, and its address and subject are changed with who changed them", async () => {
  const drafts = createMessageDrafts({ clock: () => TODAY });
  const [whatsapp, email] = await drafts.record([
    { agent: "commercial", recipient: "Mme Alami", phone: "0661000007", kind: "relance_devis", message: "Bonjour, des nouvelles du devis ?" },
    { agent: "commercial", recipient: "Mme Alami", channel: "email", email: "", subject: "Devis n° 172", documents: [{ type: "quote", number: "172" }], kind: "relance_devis", message: "Bonjour Mme Alami, voici le devis." }
  ]);
  assert.deepEqual([whatsapp.channel, email.channel, email.number], ["whatsapp", "email", 2], "two channels, two messages");
  await assert.rejects(drafts.edit(2, { email: "illisible" }), { code: "DRAFT_EMAIL_INVALID" });
  const edited = await drafts.edit(2, { email: ADDRESS, subject: "Votre devis n° 172", phone: "0661000009" }, { by: "Hiba" });
  assert.deepEqual([edited.email, edited.subject, edited.phone, edited.history.at(-1).detail], [ADDRESS, "Votre devis n° 172", null, "adresse et objet"]);
  const [again] = await drafts.record([{ agent: "commercial", recipient: "Mme Alami", channel: "email", email: ADDRESS, subject: "Devis n° 172", kind: "relance_devis", message: "Nouveau texte." }]);
  assert.equal(again.number, 2, "the newer e-mail replaces the waiting one");
});

async function setUp(t, { mailer = true, sent = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "email-validations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const documents = new HkidsDocumentService({ repository, outputDir: dir });
  const input = {
    documentType: "quote", documentNumber: "172", date: "02/12/2026", object: "Lit cabane", client: { name: "Mme Alami", address: "Marrakech" },
    items: [{ designation: "Lit cabane", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
    totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
  };
  const preview = await documents.preview(input);
  await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  // A client with an address and no number: her follow-up goes by e-mail.
  const clientBook = createMemoryClientBook({ clock: () => TODAY });
  await clientBook.add({ name: "Mme Alami", email: ADDRESS });
  const emailOutbox = createMemoryEmailOutbox({ clock: () => TODAY });
  const emailMailer = mailer
    ? { configured: true, from: "contact@exemple.ma", async send(message) {
      sent.push(message);
      return { messageId: `<m${sent.length}@exemple.ma>` };
    } }
    : { configured: false, from: null, async send() {
      throw new Error("not configured");
    } };
  const direction = await buildAuthenticatedApi({ repository, documentService: documents, clientBook, emailMailer, emailOutbox, clock: () => TODAY, whatsAppTranscriber: null });
  t.after(() => direction.app.close());
  return { ...direction, repository, sent, emailOutbox };
}

test("a client with an address and no number is followed up by e-mail, the quote joined, and it leaves once a person validates it", async (t) => {
  const { app, inject, repository, sent, emailOutbox } = await setUp(t);
  await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } });
  assert.deepEqual(await app.sweepClientFollowUps(), [{ key: "relance_devis:172", how: "a_valider" }]);
  const list = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json();
  assert.equal(list.emailConfigured, true);
  const [draft] = list.waiting;
  assert.deepEqual([draft.channel, draft.email, draft.documents, draft.phone], ["email", ADDRESS, [{ type: "quote", number: "172" }], null]);
  assert.match(draft.subject, /^Devis n° 172/);
  assert.equal(sent.length, 0, "nothing leaves before the validation");

  const answer = await inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} });
  assert.equal(answer.statusCode, 201);
  assert.equal(answer.json().draft.status, "envoye");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, ADDRESS);
  assert.match(sent[0].text, /devis n° 172/);
  assert.equal(sent[0].attachments.length, 1);
  assert.equal(sent[0].attachments[0].contentType, "application/pdf");
  assert.ok(sent[0].attachments[0].content.length > 1000, "the quote's PDF itself");
  const [recorded] = await emailOutbox.messages();
  assert.deepEqual([recorded.status, recorded.to, recorded.documents.length], ["envoye", ADDRESS, 1]);
  const journal = (await repository.listAuditEvents({})).find((event) => event.type === "message_sent");
  assert.deepEqual([journal.metadata.channel, journal.metadata.email, journal.metadata.documents], ["email", ADDRESS, ["quote 172"]]);
  const quote = (await inject({ method: "GET", url: "/api/commercial" })).json().quotes.find((entry) => String(entry.number) === "172");
  assert.equal(quote.followUps.at(-1).channel, "email", "the quote is counted as sent by e-mail");
  assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} })).statusCode, 409, "not twice");
});

test("an e-mail without the company's address configured, or naming a document the register does not hold, waits with the reason", async (t) => {
  const off = await setUp(t, { mailer: false });
  await off.inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } });
  await off.app.sweepClientFollowUps();
  const [draft] = (await off.inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting;
  const refused = await off.inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} });
  assert.deepEqual([refused.statusCode, refused.json().details.code], [503, "EMAIL_NOT_CONFIGURED"]);
  assert.equal((await off.inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting[0].status, "a_valider", "it still waits");
});

test("at level 3 an e-mail leaves alone only under an authorisation that names e-mail", async (t) => {
  const { app, inject, sent } = await setUp(t);
  await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } });
  await app.sweepClientFollowUps();
  await inject({ method: "PUT", url: "/api/autonomy", payload: { level: 3 } });
  const base = { agent: "commercial", kinds: ["relance_devis"], recipients: "clients", perDay: 2, fromHour: 9, toHour: 18, until: "2027-01-31", maxAmount: 0 };
  await inject({ method: "POST", url: "/api/autonomy/authorisations", payload: base });
  assert.deepEqual(await app.sweepAutonomy(), [], "WhatsApp only: the e-mail waits");
  assert.equal(sent.length, 0);
  await inject({ method: "POST", url: "/api/autonomy/authorisations", payload: { ...base, channels: ["email"] } });
  assert.equal((await app.sweepAutonomy()).length, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, ADDRESS);
});
