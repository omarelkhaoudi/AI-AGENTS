import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { amountsIn, createMemoryAutonomyBook, sensitiveReason } from "../src/agent/autonomy.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { HkidsDocumentService } from "../src/documents/document-service.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The levels of autonomy (cahier des charges WhatsApp, section 6): 1 by
// default, 2 for the team's requests and the follow-ups authorised in advance,
// 3 for what an authorisation of the direction covers. Invented people.
const ALAMI = "212661000007";
const TODAY = new Date("2026-12-21T10:00:00Z");
const AGENTS = ["commercial", "production"];
const AUTH = { agent: "commercial", kinds: ["relance_devis"], recipients: "clients", perDay: 1, fromHour: 9, toHour: 18, until: "2027-01-31", maxAmount: 0 };
const draft = (extra = {}) => ({ agent: "commercial", kind: "relance_devis", phone: ALAMI, message: "Bonjour Mme Alami, avez-vous pu consulter notre devis n° 172 ?", ...extra });

test("level 1 unless the direction chooses; a level is 1, 2 or 3, each choice journaled", async () => {
  const book = createMemoryAutonomyBook({ clock: () => TODAY });
  const first = await book.state();
  assert.deepEqual([first.level, first.chosen, first.team.progress, first.team.proofs], [1, false, true, true]);
  assert.equal((await book.state({ levelIfUnset: 2 })).level, 2, "a follow-up authorised in advance keeps a company at 2");
  await assert.rejects(book.setLevel(4), { code: "AUTONOMY_LEVEL_INVALID" });
  await book.setLevel(2, { by: "Hiba", team: { progress: true, proofs: false } });
  const second = await book.state({ levelIfUnset: 1 });
  assert.deepEqual([second.level, second.chosen, second.team.proofs], [2, true, false]);
  assert.match(second.journal[0].text, /^Niveau d'autonomie 2 \(Semi-autonome\) ; demandes d'avancement oui, demandes de preuves non\.$/);
  assert.equal(second.journal[0].by, "Hiba");
});

test("an authorisation names its service, its kinds, its recipients, a number a day, hours, a date within 90 days and an amount", async () => {
  const book = createMemoryAutonomyBook({ clock: () => TODAY });
  const authorise = (extra) => book.authorise({ ...AUTH, ...extra }, { agents: AGENTS });
  await assert.rejects(authorise({ agent: "inconnu" }), { code: "AUTONOMY_AGENT_UNKNOWN" });
  await assert.rejects(authorise({ kinds: ["commande_fournisseur", "autre"] }), { code: "AUTONOMY_KINDS_EMPTY" }, "a commitment never leaves alone");
  await assert.rejects(authorise({ recipients: "tous" }), { code: "AUTONOMY_RECIPIENTS_INVALID" });
  await assert.rejects(authorise({ recipients: "numeros", numbers: "" }), { code: "AUTONOMY_NUMBERS_EMPTY" });
  await assert.rejects(authorise({ perDay: 51 }), { code: "AUTONOMY_PER_DAY_INVALID" });
  await assert.rejects(authorise({ fromHour: 18, toHour: 9 }), { code: "AUTONOMY_HOURS_INVALID" });
  await assert.rejects(authorise({ until: "2027-04-01" }), { code: "AUTONOMY_UNTIL_INVALID" });
  await assert.rejects(authorise({ until: "2026-12-20" }), { code: "AUTONOMY_UNTIL_INVALID" });
  await assert.rejects(authorise({ maxAmount: -5 }), { code: "AUTONOMY_AMOUNT_INVALID" });
  const entry = await authorise({ recipients: "numeros", numbers: "0661000007; 0661000008", until: "15/01/2027" });
  assert.deepEqual([entry.number, entry.numbers, entry.until], [1, [ALAMI, "212661000008"], "2027-01-15"]);
  assert.match((await book.state()).journal[0].text, /^Autorisation n° 1 : commercial, WhatsApp, Relance d'un devis, des numéros choisis \(212661000007, 212661000008\), 1 par jour, de 9 h à 18 h, jusqu'au 15\/01\/2027, sans montant\.$/);
});

test("level 3 lets a message leave only within an authorisation; a contract, an amount above it, the hours, the day's number or a revocation hold it", async () => {
  let now = TODAY;
  const book = createMemoryAutonomyBook({ clock: () => now });
  const cover = (message, extra = {}) => book.coverOf(message, { level: 3, hour: 11, ...extra });
  assert.equal((await book.coverOf(draft(), { level: 2, hour: 11 })).why, "niveau d'autonomie inférieur à 3");
  assert.equal((await cover(draft())).why, "aucune autorisation ne couvre ce message");
  await book.authorise({ ...AUTH, maxAmount: 2000 }, { agents: AGENTS });

  assert.equal((await cover(draft())).cover.number, 1);
  assert.equal((await cover(draft({ kind: "commande_fournisseur" }))).why, "ce type de message attend toujours une validation");
  assert.equal((await cover(draft({ agent: "production" }))).cover, null, "another service");
  assert.equal((await cover(draft(), { isTeam: () => true })).cover, null, "the team is not the clients");
  assert.match((await cover(draft({ message: "Voici l'avenant au contrat pour signature." }))).why, /« avenant »/);
  assert.equal((await cover(draft({ message: "Il reste 1 800 DH sur le devis 172." }))).cover.number, 1);
  assert.equal((await cover(draft({ message: "Il reste 2 500 DH sur le devis 172." }))).why, "un montant dépasse celui de l'autorisation n° 1");
  assert.equal((await cover(draft(), { hour: 19 })).why, "hors des horaires de l'autorisation n° 1");

  await book.used(1);
  assert.equal((await cover(draft())).why, "l'autorisation n° 1 a atteint son nombre du jour");
  now = new Date("2026-12-22T10:00:00Z");
  assert.equal((await cover(draft())).cover.number, 1, "a new day, a new count");
  await book.revoke(1, { by: "Hiba" });
  assert.equal((await cover(draft())).cover, null, "revoked at once");
  assert.equal((await book.state()).authorisations[0].active, false);
  await assert.rejects(book.revoke(9), { code: "AUTONOMY_UNKNOWN" });
  now = new Date("2027-02-01T10:00:00Z");
  await book.authorise({ ...AUTH, until: "2027-02-01" }, { agents: AGENTS });
  now = new Date("2027-02-02T10:00:00Z");
  assert.equal((await cover(draft())).cover, null, "past its date");
});

test("the amounts and the sensitive words a message carries are read", () => {
  assert.deepEqual(amountsIn("Acompte de 1 200,50 DH puis 3.000 dirhams, et 40 MAD."), [1200.5, 3000, 40]);
  assert.equal(sensitiveReason("Votre devis est prêt."), null);
  assert.match(sensitiveReason("Un rendez-vous avec notre avocat."), /« avocat »/);
  assert.match(sensitiveReason("Votre licenciement"), /« licenci »/);
});

async function setUp(t, { sent = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "autonomie-"));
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

test("only the direction sets the level and the authorisations; the team reads them", async (t) => {
  const { inject, repository } = await setUp(t);
  const operator = await buildAuthenticatedApi({ repository, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  const read = (await operator.inject({ method: "GET", url: "/api/autonomy" })).json();
  assert.deepEqual([read.level, read.chosen, Object.keys(read.levels)], [1, false, ["1", "2", "3"]]);
  assert.equal((await operator.inject({ method: "PUT", url: "/api/autonomy", payload: { level: 3 } })).statusCode, 403);
  assert.equal((await operator.inject({ method: "POST", url: "/api/autonomy/authorisations", payload: AUTH })).statusCode, 403);
  assert.equal((await inject({ method: "PUT", url: "/api/autonomy", payload: { level: 7 } })).statusCode, 400);
  assert.equal((await inject({ method: "PUT", url: "/api/autonomy", payload: { level: 3 } })).json().level, 3);
  const made = await inject({ method: "POST", url: "/api/autonomy/authorisations", payload: AUTH });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().authorisations[0].active, true);
  assert.equal((await inject({ method: "DELETE", url: "/api/autonomy/authorisations/1" })).json().authorisations[0].active, false);
  assert.equal((await inject({ method: "DELETE", url: "/api/autonomy/authorisations/5" })).statusCode, 404);
  const audit = (await repository.listAuditEvents({})).map((event) => event.type);
  assert.ok(["autonomy_level_set", "autonomy_authorised", "autonomy_revoked"].every((type) => audit.includes(type)));
});

test("at level 3 a follow-up an authorisation covers leaves alone, journaled with it, once a day as allowed; never under the stop", async (t) => {
  const { app, inject, repository, sent } = await setUp(t);
  await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true } });
  assert.deepEqual(await app.sweepClientFollowUps(), [{ key: "relance_devis:172", how: "a_valider" }]);
  assert.deepEqual(await app.sweepAutonomy(), [], "level 1: it waits");
  await inject({ method: "PUT", url: "/api/autonomy", payload: { level: 3 } });
  assert.deepEqual(await app.sweepAutonomy(), [], "level 3 without an authorisation: it waits");
  await inject({ method: "POST", url: "/api/autonomy/authorisations", payload: AUTH });

  await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: true } });
  assert.deepEqual(await app.sweepAutonomy(), [], "the general stop holds it");
  await inject({ method: "PUT", url: "/api/agents/stop", payload: { stopped: false } });

  const left = await app.sweepAutonomy();
  assert.equal(left.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, ALAMI);
  assert.match(sent[0].text.body, /devis n° 172/);
  const journal = (await repository.listAuditEvents({})).find((event) => event.type === "message_sent");
  assert.equal(journal.metadata.permission, "Autorisation n° 1 de la direction (niveau 3)");
  assert.equal((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting.length, 0);
  assert.deepEqual(await app.sweepAutonomy(), [], "not twice");
});

test("a follow-up authorised in advance leaves alone at level 2, as before, and waits once the direction chooses level 1", async (t) => {
  const { app, inject, sent } = await setUp(t);
  await inject({ method: "PUT", url: "/api/commercial/follow-up-rules/relance_devis", payload: { active: true, mode: "preautorise", until: "2027-01-15" } });
  assert.equal((await inject({ method: "GET", url: "/api/autonomy" })).json().level, 2, "never chosen: level 2, as it was");
  await inject({ method: "PUT", url: "/api/autonomy", payload: { level: 1 } });
  assert.deepEqual(await app.sweepClientFollowUps(), [{ key: "relance_devis:172", how: "a_valider" }]);
  assert.equal(sent.length, 0, "level 1: a person validates");
});

test("an authorisation names its channels: one given before e-mail covers WhatsApp only, and chosen numbers need WhatsApp", async () => {
  const book = createMemoryAutonomyBook({ clock: () => TODAY });
  await assert.rejects(book.authorise({ ...AUTH, channels: [] }, { agents: AGENTS }), { code: "AUTONOMY_CHANNELS_EMPTY" });
  await assert.rejects(book.authorise({ ...AUTH, channels: ["email"], recipients: "numeros", numbers: "0661000007" }, { agents: AGENTS }), { code: "AUTONOMY_NUMBERS_CHANNEL" });
  await book.authorise(AUTH, { agents: AGENTS });
  const email = draft({ channel: "email", phone: null, email: "alami@example.com" });
  assert.equal((await book.coverOf(email, { level: 3, hour: 11 })).cover, null, "WhatsApp only by default");
  assert.deepEqual((await book.state()).authorisations[0].channels, ["whatsapp"]);
  await book.authorise({ ...AUTH, channels: ["whatsapp", "email"] }, { agents: AGENTS });
  assert.equal((await book.coverOf(email, { level: 3, hour: 11 })).cover.number, 2);
  assert.match((await book.state()).journal[0].text, /^Autorisation n° 2 : commercial, WhatsApp et E-mail, /);
});
