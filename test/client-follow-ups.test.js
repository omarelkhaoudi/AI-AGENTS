import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { createClientFollowUps, followUpCandidates, followUpText } from "../src/agent/client-follow-ups.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The clients' follow-ups the direction authorises (cahier des charges
// WhatsApp, sections 6 and 9). Invented people and documents.
const ALAMI = "212661000007";
const TODAY = new Date("2026-12-21T10:00:00Z");
const quote = (number, date, client = "Mme Alami") => ({ number, date, client, object: "Lit cabane", totalTtc: 3000, status: "ouvert", lastContact: date });
const sheets = [{ number: 1, name: "Mme Alami", phone: ALAMI }, { number: 2, name: "M. Bennani", phone: "" }];

test("a rule says when a client is followed up, from the last contact — a follow-up, the client's own message — up to its number of times", async () => {
  const book = createClientFollowUps({ clock: () => TODAY });
  const state = async () => book.state();
  const status = async (extra = {}) => followUpCandidates({ state: await state(), pipeline: [quote("172", "2026-12-02")], sheets, today: TODAY, company: "Atelier Test", ...extra })[0];

  assert.equal((await status()).status, "regle_inactive", "nothing until the direction turns the rule on");
  await book.set("relance_devis", { active: true });
  const due = await status();
  assert.deepEqual([due.status, due.silent, due.mode, due.sheet.reference], ["a_relancer", 19, "valider", "C-001"]);
  assert.equal(due.text, "Bonjour Mme Alami, nous revenons vers vous au sujet du devis n° 172 du 02/12/2026 (Lit cabane). Avez-vous pu le consulter ? Nous restons à votre disposition pour en parler ou l'ajuster. Atelier Test");
  assert.equal((await status({ heard: { [ALAMI]: "2026-12-18" } })).status, "plus_tard", "the client wrote three days ago");
  assert.equal(followUpCandidates({ state: await state(), pipeline: [quote("180", "2026-12-01", "M. Bennani")], sheets, today: TODAY })[0].status, "sans_numero");
  assert.equal(followUpCandidates({ state: await state(), pipeline: [quote("181", "2026-12-01", "Inconnu SARL")], sheets, today: TODAY })[0].status, "sans_numero", "no sheet, no number");

  assert.equal(await book.mark(due, { how: "a_valider" }), true);
  assert.equal(await book.mark(due, { how: "a_valider" }), false, "once a day");
  assert.equal((await status()).status, "plus_tard");
  assert.equal(followUpCandidates({ state: await state(), pipeline: [quote("172", "2026-12-02")], sheets, today: new Date("2026-12-28T10:00:00Z") })[0].status, "a_relancer", "again after the interval");
  await book.mark(due, { how: "envoye", at: new Date("2026-12-28T10:00:00Z") });
  assert.equal(followUpCandidates({ state: await state(), pipeline: [quote("172", "2026-12-02")], sheets, today: new Date("2027-01-20T10:00:00Z") })[0].status, "plafond", "two at most by default");
  assert.equal(followUpCandidates({ state: await state(), pipeline: [{ ...quote("172", "2026-12-02"), status: "commande" }], sheets, today: TODAY }).length, 0, "a quote signed is not followed up");
});

test("an invoice not paid is followed up with what remains due, from the invoice's date", async () => {
  const book = createClientFollowUps({ clock: () => TODAY });
  await book.set("relance_paiement", { active: true });
  const [due] = followUpCandidates({
    state: await book.state(),
    receivables: [{ order: 165, client: "MME ALAMI", object: "Chambre", due: 1800, invoices: ["40", "41"] }, { order: 166, client: "Mme Alami", due: 0, invoices: ["42"] }],
    issued: [{ type: "invoice", number: "40", date: "02/11/2026" }, { type: "invoice", number: "41", date: "2026-12-05" }, { type: "invoice", number: "42", date: "illisible" }],
    sheets,
    today: TODAY
  });
  assert.deepEqual([due.kind, due.number, due.status, due.silent], ["relance_paiement", "41", "a_relancer", 16]);
  assert.match(due.text, /^Bonjour Mme Alami, sauf erreur de notre part, la facture n° 41 du 05\/12\/2026 n'est pas encore réglée \(1 800,00 DH restant dû\)\./);
  assert.match(due.text, /justificatif\.$/, "no company name: the text ends clean");
});

test("the direction's words and authorisation are checked: a document named, known fields, an end date at most 90 days ahead", async () => {
  const book = createClientFollowUps({ clock: () => TODAY });
  await assert.rejects(book.set("relance_devis", { text: "Bonjour {client}, des nouvelles de notre devis ?" }), /gardez \{numero\}/);
  await assert.rejects(book.set("relance_devis", { text: "Bonjour {client}, le devis {numero} de {commercial} ?" }), /Champ inconnu dans le texte : \{commercial\}/);
  await assert.rejects(book.set("relance_devis", { mode: "preautorise" }), { code: "FOLLOW_UP_RULE_UNTIL" });
  await assert.rejects(book.set("relance_devis", { mode: "preautorise", until: "2027-04-01" }), { code: "FOLLOW_UP_RULE_UNTIL" });
  await assert.rejects(book.set("relance_devis", { maxCount: 9 }), /Nombre de relances : un nombre entier de 1 à 5/);
  await assert.rejects(book.set("relance_vente", {}), { code: "FOLLOW_UP_RULE_UNKNOWN" });
  const { rule } = await book.set("relance_devis", { mode: "preautorise", until: "2027-01-15" }, { by: "Hiba" });
  assert.deepEqual([rule.mode, rule.preauthorised, rule.setBy], ["preautorise", true, "Hiba"]);
  assert.equal((await book.set("relance_devis", { mode: "valider" })).rule.until, null);
  assert.equal(followUpText({ text: "Devis {numero} ({objet}) {inconnu}" }, { numero: "7", objet: "" }), "Devis 7 {inconnu}");
});

async function setUp(t, { sent = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "relances-"));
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
  const clientBook = createMemoryClientBook({ clock: () => TODAY });
  await clientBook.add({ name: "Mme Alami", phone: "0661000007" });
  const options = {
    repository,
    documentService: documents,
    clientBook,
    clock: () => TODAY,
    whatsAppConfig: loadWhatsAppCloudConfig({ WHATSAPP_ACCESS_TOKEN: "a", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: "s", WHATSAPP_OWNER_NUMBERS: "0661000001" }),
    whatsAppFetch: async (url, init = {}) => {
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out${sent.length}` }] }) };
    },
    whatsAppTranscriber: null
  };
  const direction = await buildAuthenticatedApi(options);
  t.after(() => direction.app.close());
  return { ...direction, repository, sent };
}

test("by default a follow-up waits in « Validations », prepared once; the team sees the rules and only the direction sets them", async (t) => {
  const { app, inject, repository, sent } = await setUp(t);
  assert.deepEqual(await app.sweepClientFollowUps(), [], "rules off by default");
  const operator = await buildAuthenticatedApi({ repository, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  assert.equal((await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } })).statusCode, 200);

  const view = (await inject({ method: "GET", url: "/api/commercial/follow-up-rules" })).json();
  assert.deepEqual([view.canEdit, view.rules.relance_devis.active, view.candidates[0].status], [true, true, "a_relancer"]);

  assert.deepEqual(await app.sweepClientFollowUps(), [{ key: "relance_devis:172", how: "a_valider" }]);
  assert.deepEqual(await app.sweepClientFollowUps(), [], "prepared once");
  const { waiting } = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json();
  assert.deepEqual(waiting.map((draft) => [draft.kind, draft.origin, draft.agent, draft.phone, draft.recipient]), [["relance_devis", "regle", "commercial", ALAMI, "Mme Alami"]]);
  assert.match(waiting[0].message, /devis n° 172 du 02\/12\/2026/);
  assert.match(waiting[0].objective, /^Devis sans réponse : devis n° 172, sans nouvelles depuis 19 jours \(relance 1 sur 2\)\.$/);
  assert.equal(sent.length, 0, "nothing left alone");
  const changed = (await repository.listAuditEvents({})).find((event) => event.type === "follow_up_rule_changed");
  assert.deepEqual([changed.resourceId, changed.metadata.active, changed.metadata.before.active], ["relance_devis", true, false]);
});

test("a rule authorised in advance sends alone within its cap, journaled with its authorisation; never under the general stop", async (t) => {
  const { app, inject, repository, sent } = await setUp(t);
  const operator = await buildAuthenticatedApi({ ...{ repository }, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  assert.equal((await operator.inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } })).statusCode, 403, "a rule speaks for the company");
  assert.equal((await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true, mode: "preautorise", until: "2027-04-01" } })).statusCode, 400);
  assert.equal((await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true, mode: "preautorise", until: "2027-01-15" } })).statusCode, 200);

  assert.equal((await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: true } })).statusCode, 200);
  assert.deepEqual(await app.sweepClientFollowUps(), [], "under the stop nothing leaves, nothing is prepared");
  assert.equal(sent.length, 0);
  await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: false } });

  assert.deepEqual(await app.sweepClientFollowUps(), [{ key: "relance_devis:172", how: "envoye" }]);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, sent[0].type], [ALAMI, "text"]);
  assert.match(sent[0].text.body, /devis n° 172/);
  const journal = (await repository.listAuditEvents({})).find((event) => event.type === "message_sent" && event.metadata.origin === "regle");
  assert.equal(journal.metadata.result, "envoye");
  assert.match(journal.metadata.permission, /^relance préautorisée par .+ le 21\/12\/2026, jusqu'au 15\/01\/2027$/);
  assert.equal(journal.metadata.sent, journal.metadata.prepared);
  assert.equal((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting.length, 0, "nothing to validate");
  assert.deepEqual(await app.sweepClientFollowUps(), [], "not twice");
  const followed = (await inject({ method: "GET", url: "/api/commercial" })).json().quotes.find((entry) => String(entry.number) === "172");
  assert.equal(followed.followUps.at(-1).channel, "whatsapp", "the follow-up is counted with the quote");
});
