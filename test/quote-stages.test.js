import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { catalogueFromRows } from "../src/agent/catalogue.js";
import { commercialFacts, plannedMargin } from "../src/agent/commercial-alerts.js";
import { recordFollowUp } from "../src/agent/company-tools.js";
import { QUOTE_STAGES, createMemoryFollowUpBook, quotePipeline } from "../src/agent/sales-book.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC V2 section 10: a quote is approved, sent, accepted, refused or expired,
// with its versions; and section 5: a sale priced under the margin floor is
// told before it is signed. Invented clients, products and figures only.

const TODAY = new Date("2026-11-20T10:00:00.000Z");
const clock = () => TODAY;

function quote(number, overrides = {}) {
  return {
    documentType: "quote", documentNumber: number, date: "02/11/2026", object: "Lit cabane", client: { name: "Client Exemple", address: "Marrakech" },
    items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
    totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" },
    ...overrides
  };
}

async function service(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-quote-stages-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
  const issue = async (input, options = {}) => {
    const preview = await documents.preview(input, options);
    return documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true }, options);
  };
  return { documents, issue };
}

const stages = (pipeline) => Object.fromEntries(pipeline.map((entry) => [entry.number, entry.stage]));

test("a quote is approved, then sent, accepted, refused or expired", async (t) => {
  const { documents, issue } = await service(t);
  for (const number of ["170", "171", "172", "173", "174"]) {
    await issue(quote(number, { date: number === "174" ? "18/11/2026" : "02/11/2026" }));
  }
  await issue({ ...quote("175"), documentType: "purchase_order", quoteReference: "171", specifications: ["Bois clair"], payment: { method: "virement bancaire", termsRule: "hkids-po-50-50" } });
  const book = createMemoryFollowUpBook({ clock });
  await book.markSent("170", { channel: "whatsapp", day: "03/11/2026" });
  await book.record("172", { channel: "telephone", lost: true, reason: "prix" });

  const issued = await documents.listIssued();
  // Without a validity set by the direction, no quote expires.
  assert.deepEqual(stages(quotePipeline(issued, await book.state(), { today: TODAY })), { 170: "envoye", 171: "accepte", 172: "refuse", 173: "emis", 174: "emis" });
  const withValidity = quotePipeline(issued, await book.state(), { today: TODAY, validityDays: 15 });
  assert.deepEqual(stages(withValidity), { 170: "expire", 171: "accepte", 172: "refuse", 173: "expire", 174: "emis" });
  const late = withValidity.find((entry) => entry.number === "173");
  assert.deepEqual([late.stageLabel, late.expiresOn], ["expiré", "2026-11-17"]);
  assert.deepEqual(Object.values(QUOTE_STAGES), ["approuvé", "envoyé", "accepté", "refusé", "expiré"]);
});

test("the first sending is the one kept, and a follow-up means the quote was sent", async () => {
  const book = createMemoryFollowUpBook({ clock });
  assert.deepEqual(await book.markSent("170", { channel: "email", day: "03/11/2026", by: "sara" }), { at: TODAY.toISOString(), day: "2026-11-03", channel: "email", by: "sara" });
  assert.equal((await book.markSent("170", { channel: "whatsapp", day: "10/11/2026" })).day, "2026-11-03");
  await assert.rejects(book.markSent("170", { channel: "pigeon" }), { code: "FOLLOW_UP_CHANNEL_UNKNOWN" });
  await assert.rejects(book.markSent("171", { day: "hier" }), { code: "FOLLOW_UP_DATE_INVALID" });
  await book.record("171", { channel: "telephone", day: "12/11/2026" });
  assert.equal((await book.state()).quotes["171"].sent.day, "2026-11-12");
});

test("a corrected quote counts its versions", async (t) => {
  const { documents, issue } = await service(t);
  await issue(quote("170"));
  await issue(quote("170", { object: "Lit cabane blanc" }), { replaceExisting: true });
  await issue(quote("170", { object: "Lit cabane gris" }), { replaceExisting: true });
  await issue(quote("171"));
  const versions = await documents.versionsOf("quote");
  assert.deepEqual(versions, { 170: 3 });
  const pipeline = quotePipeline(await documents.listIssued(), {}, { today: TODAY, versions });
  assert.deepEqual(pipeline.map((entry) => [entry.number, entry.version]), [["171", 1], ["170", 3]]);
  assert.deepEqual(await documents.versionsOf("credit_note"), {});
});

test("the Commercial notes a quote given to the client, once it is said", async (t) => {
  const { documents, issue } = await service(t);
  await issue(quote("170"));
  const book = createMemoryFollowUpBook({ clock });
  const logged = [];
  const context = { books: { followUps: book, team: { log: async (entry) => logged.push(entry) } }, documentService: documents, clock };
  const result = await recordFollowUp({ devis: "170", canal: "whatsapp", date: "", note: "", perdu: false, motif: "", envoi: true }, context, "commercial");
  assert.equal(result.ok, true);
  assert.match(result.enregistre, /Devis n° 170 \(Client Exemple\) remis au client par WhatsApp le 20\/11\/2026\./);
  assert.equal((await book.state()).quotes["170"].followUps.length, 0, "a sending is not a follow-up");
  assert.equal(stages(quotePipeline(await documents.listIssued(), await book.state(), { today: TODAY }))["170"], "envoye");
  assert.equal(logged.length, 1);
});

// --- the margin planned before signature -------------------------------------

const CATALOGUE = catalogueFromRows([
  { values: { "Référence": "LC-01", Produit: "Lit cabane", "Prix TTC (DH)": "3000", "Coût de revient HT (DH)": "1 800,50" } },
  { values: { "Référence": "LC-02", Produit: "Lit cabane superposé", "Prix TTC (DH)": "5400", "Coût de revient HT (DH)": "4000" } },
  { values: { Produit: "Matelas enfant", "Prix TTC (DH)": "900", "Coût de revient HT (DH)": "" } },
  { values: { Produit: "Livraison", "Prix TTC (DH)": "300", "Coût de revient HT (DH)": "0" } }
]);

test("the catalogue reads the cost of revient, and leaves it unknown when empty", () => {
  assert.deepEqual(CATALOGUE.map((entry) => [entry.name, entry.costHt]), [["Lit cabane", 1800.5], ["Lit cabane superposé", 4000], ["Matelas enfant", null], ["Livraison", 0]]);
});

test("the margin planned on a quote is measured only when every line is priced at cost", () => {
  const sale = (lines, netHt) => ({ lines, netHt });
  // The longest name wins: a « lit cabane superposé » is not a « lit cabane ».
  assert.deepEqual(plannedMargin(sale([{ designation: "Lit cabane superposé 90x190", quantity: 1 }], 4500), CATALOGUE), { netHt: 4500, costHt: 4000, rate: (500 / 4500) * 100 });
  assert.deepEqual(plannedMargin(sale([{ designation: "LC-01", quantity: 2 }, { designation: "livraison", quantity: 1 }], 5000), CATALOGUE).costHt, 3601);
  assert.equal(plannedMargin(sale([{ designation: "Lit cabane", quantity: 1 }, { designation: "Matelas enfant", quantity: 1 }], 3000), CATALOGUE), null, "a cost not given");
  assert.equal(plannedMargin(sale([{ designation: "Armoire", quantity: 1 }], 3000), CATALOGUE), null, "a product not in the catalogue");
  assert.equal(plannedMargin(sale([{ designation: "Lits cabanes", quantity: 1 }], 3000), CATALOGUE), null, "a near name is not the product");
  assert.equal(plannedMargin(sale([{ designation: "Lit cabane", quantity: null }], 3000), CATALOGUE), null);
  assert.equal(plannedMargin(sale([], 3000), CATALOGUE), null);
});

test("an open quote under the margin floor is told before it is signed, and only then", async (t) => {
  const { documents, issue } = await service(t);
  await issue(quote("170", { items: [{ designation: "Lit cabane superposé", unit: "U", quantity: 1, unitPriceHt: 4500, amountHt: 4500 }], totals: { totalHt: 4500, tva: 900, totalTtc: 5400 } }));
  await issue(quote("171"));
  await issue(quote("172", { items: [{ designation: "Lit cabane superposé", unit: "U", quantity: 1, unitPriceHt: 4200, amountHt: 4200 }], totals: { totalHt: 4200, tva: 840, totalTtc: 5040 } }));
  await issue({ ...quote("175"), documentType: "purchase_order", quoteReference: "172", specifications: ["Bois clair"], payment: { method: "virement bancaire", termsRule: "hkids-po-50-50" } });
  const issued = await documents.listIssued();
  const planned = (rules, catalogue = CATALOGUE) => commercialFacts(issued, {}, { today: TODAY, rules, catalogue }).filter((fact) => fact.kind === "marge_prevue_sous_seuil");

  const [alert] = planned({ marginFloorPercent: 25 });
  assert.equal(planned({ marginFloorPercent: 25 }).length, 1, "quote 171 keeps 28 %, and quote 172 is already signed");
  assert.equal(alert.reference, "devis 170");
  assert.equal(alert.severity, "haute");
  assert.match(alert.fact, /^Devis n° 170 \(Client Exemple\) : marge prévue de 11,1 %, sous le seuil de 25 % \(4 500,00 DH HT vendus pour 4 000,00 DH HT de coût de revient au catalogue\)\./);
  assert.deepEqual(planned({}), [], "no rule, no alert");
  assert.deepEqual(planned({ marginFloorPercent: 25 }, []), [], "no catalogue, no alert");
});

test("the cockpit notes a quote given by hand, and its register says where each quote stands", async (t) => {
  const { documents, issue } = await service(t);
  await issue(quote("170"));
  const followUpBook = createMemoryFollowUpBook({ clock });
  await followUpBook.setRules({ validityDays: 30 });
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), documentService: documents, followUpBook, clock });
  t.after(() => app.close());
  const register = async () => JSON.parse((await inject({ method: "GET", url: "/api/documents/register" })).body).documents[0];

  assert.deepEqual([(await register()).status, (await register()).version], ["approuvé", 1]);
  assert.equal((await inject({ method: "POST", url: "/api/commercial/quotes/999/sent", payload: {} })).statusCode, 404);
  assert.equal((await inject({ method: "POST", url: "/api/commercial/quotes/170/sent", payload: { channel: "pigeon" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/api/commercial/quotes/170/sent", payload: {} })).statusCode, 401);
  const sent = await inject({ method: "POST", url: "/api/commercial/quotes/170/sent", payload: { channel: "whatsapp", day: "05/11/2026" } });
  assert.equal(sent.statusCode, 200, sent.body);
  assert.equal((await register()).status, "envoyé");
  const commercial = JSON.parse((await inject({ method: "GET", url: "/api/commercial" })).body);
  assert.deepEqual([commercial.quotes[0].stage, commercial.quotes[0].expiresOn, commercial.quotes[0].sent.channel], ["envoye", "2026-12-02", "whatsapp"]);
});
