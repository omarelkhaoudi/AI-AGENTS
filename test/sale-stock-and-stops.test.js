import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { cashForecast, orderMargins, owedOn, receivables } from "../src/agent/business-analysis.js";
import { composeDayBrief } from "../src/agent/day-brief.js";
import { createMemoryStockBook } from "../src/agent/stock-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createCommercialFileService } from "../src/documents/commercial-file-service.js";
import { checkCreditNote, dossierOf } from "../src/documents/document-ledger.js";
import { createMemorySocialInbox } from "../src/agent/social-inbox.js";
import { createSocialService } from "../src/social/social-service.js";
import { applyPublicationApprovalDecision, cancelPublication, markPublicationPublishing, schedulePublication } from "../src/social/publication-service.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// What a client owes once credit notes are given, the VAT of a company that is
// not at 20 %, the moving average of the stock, and what a stop of the server
// may not do: send a post twice, or leave half a document. Invented data only.

const issued = (type, number, date, totalTtc, fields = {}) => ({ type, number, stem: `${type}-${number}`, date, client: "Client Exemple", totalTtc, quoteReference: "", deliveryNoteReference: "", invoiceReference: "", ...fields });
const QUOTE = issued("quote", "170", "01/12/2026", 10_000);
const invoice = (number, date, amount) => issued("invoice", number, date, amount, { quoteReference: "170" });
const credit = (number, date, amount, invoiceReference) => issued("credit_note", number, date, amount, { invoiceReference });
const receipt = (number, date, amount) => issued("payment_receipt", number, date, amount, { quoteReference: "170" });
const sale = (...documents) => dossierOf([QUOTE, ...documents], { type: "quote", number: "170" });

test("a credit note on a sale invoiced in full lowers what the client owes, until it is invoiced again", () => {
  const credited = sale(invoice("1", "02/12/2026", 10_000), receipt("1", "03/12/2026", 6_000), credit("1", "04/12/2026", 1_000, "1"));
  assert.deepEqual([credited.creditedOff, credited.payable, credited.remainingToPay], [1_000, 9_000, 3_000]);

  const paid = sale(invoice("1", "02/12/2026", 10_000), credit("1", "04/12/2026", 1_000, "1"), receipt("1", "05/12/2026", 9_000));
  assert.deepEqual([paid.remainingToPay, paid.stage], [0, "payé en totalité"]);

  // The invoice was wrong: credited whole, then made again.
  const redone = sale(invoice("1", "02/12/2026", 10_000), credit("1", "04/12/2026", 10_000, "1"), invoice("2", "04/12/2026", 10_000));
  assert.deepEqual([redone.creditedOff, redone.remainingToPay], [0, 10_000]);
});

test("a deposit credited then redone leaves the price of the sale as it was", () => {
  const waiting = sale(invoice("1", "02/12/2026", 6_000), credit("1", "04/12/2026", 6_000, "1"));
  assert.equal(waiting.remainingToPay, 10_000);
  for (const day of ["04/12/2026", "05/12/2026"]) {
    const redone = sale(invoice("1", "02/12/2026", 6_000), credit("1", "04/12/2026", 6_000, "1"), invoice("2", day, 6_000));
    assert.deepEqual([redone.creditedOff, redone.remainingToPay], [0, 10_000], day);
  }
  assert.equal(checkCreditNote([QUOTE, invoice("1", "02/12/2026", 6_000)], { documentNumber: "1", invoiceReference: "1", totals: { totalTtc: 6_000 } }).ok, true);
});

const bookOrder = (fields = {}) => ({ number: "121", quoteNumber: "170", date: "02/12/2026", client: "Client Exemple", object: "Lit cabane", totalTtc: 10_000, invoiced: 0, received: 0, creditedOff: 0, remaining: 0, remainingToPay: 10_000, finished: true, status: "livrée et installée", steps: [], cnc: [], invoices: [], ...fields });
const cashIn = (amount) => ({ number: 1, day: "2026-12-05", kind: "entree", amount, category: "acompte_client", quoteNumber: "", orderNumber: "121", confidential: false, cancelled: null });

test("the day's brief and the receivables give one figure: cash without a receipt counts, credit notes are taken off", () => {
  const orders = [bookOrder({ creditedOff: 1_000, invoiced: 9_000, remainingToPay: 9_000 }), bookOrder({ number: "122", finished: false, status: "en cours", totalTtc: 5_000, remainingToPay: 5_000 })];
  const entries = [cashIn(6_000)];
  const owed = receivables(orders, entries);
  assert.deepEqual([owed.owed, owed.due, owed.lines[0].credited], [8_000, 3_000, 1_000]);
  const brief = composeDayBrief({ orders, entries }, { today: new Date("2026-12-16T10:00:00Z") });
  const figure = brief.figures.find((entry) => entry.id === "a-encaisser");
  assert.equal(figure.value.replace(/\D/g, ""), "8000");
  assert.match(JSON.stringify(brief).replace(/\s/g, " "), /Encaisser le solde de 1.commande livrée \(3.000/);
  assert.equal(owedOn(orders[0], [cashIn(9_000)]), 0);
  assert.equal(cashForecast(orders, entries, { today: "2026-12-16" }).expected.find((entry) => entry.order === "121").amount, 3_000);
});

test("a margin takes the order's own amount before tax, or the company's rate", (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const period = { from: "2026-12-01", to: "2026-12-31" };
  assert.equal(orderMargins([bookOrder({ totalTtc: 1_200 })], [], period).orders[0].salesHt, 1_000, "H-KIDS: as before");
  applyCompanySettings({ fields: { vatRates: [10] } });
  assert.equal(orderMargins([bookOrder({ totalTtc: 1_100 })], [], period).orders[0].salesHt, 1_000);
  assert.equal(orderMargins([bookOrder({ totalTtc: 1_200, netHt: 1_000 })], [], period).orders[0].salesHt, 1_000, "an order issued at 20 % keeps its own");
});

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "arrets-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("the agents prepare documents at the company's rate, and a correction keeps its document's", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const repository = new InMemoryRepository();
  let next = null;
  const api = await buildAuthenticatedApi({
    repository,
    documentService: new HkidsDocumentService({ repository, outputDir: await folder(t) }),
    agentClient: { responses: { create: async (payload) => {
      const outputs = payload.input.filter((item) => item.type === "function_call_output");
      const call = next;
      next = null;
      return call ? { output: [call] } : { output_text: outputs.at(-1)?.output ?? "ok", output: [] };
    } } }
  });
  t.after(() => api.app.close());
  const ask = async (args) => {
    next = { type: "function_call", name: "preparer_document", call_id: `c-${Math.random()}`, arguments: JSON.stringify({
      type: "devis", client_nom: "Client Exemple", client_adresse: "Fès", objet: "Lit", lignes: [{ designation: "Lit", quantite: 1, prix_unitaire: 1_100, prix_ttc: true }],
      caracteristiques: [], conditions_paiement: "60/20/20", reference_devis: "", reference_bl: "", reference_facture: "", facture_nature: "", acompte_pourcentage: 0, acompte_montant: 0,
      mode_paiement: "", numero: "300", photo: 0, date: "16/12/2026", taux_tva: "", remplace: false, ...args
    }) };
    const answer = await api.inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Prépare le devis.", agent: "commercial" } });
    assert.equal(answer.statusCode, 200, answer.body);
    return answer.json().documents?.at(-1) ?? answer.json();
  };

  const usual = await ask({});
  assert.equal(usual.preview.document.tvaRate, 0.2);
  assert.equal("tvaRate" in usual.input, false, "H-KIDS: the document is written as before");

  applyCompanySettings({ fields: { vatRates: [10, 20] } });
  const prepared = await ask({});
  assert.deepEqual([prepared.preview.document.totals.totalHt, prepared.preview.document.totals.tva], [1_000, 100]);
  const other = await ask({ taux_tva: "20 %", numero: "301", lignes: [{ designation: "Lit", quantite: 1, prix_unitaire: 1_200, prix_ttc: true }] });
  assert.deepEqual([other.preview.document.totals.totalHt, other.preview.document.totals.tva], [1_000, 200]);

  const generated = await api.inject({ method: "POST", url: "/api/documents/generate", payload: { ...prepared.input, previewToken: prepared.preview.previewToken, userConfirmation: true } });
  assert.equal(generated.statusCode < 300, true, generated.body);
  applyCompanySettings({ fields: { vatRates: [20, 10] } });
  const corrected = await ask({ remplace: true, objet: "Lit corrigé" });
  assert.equal(corrected.preview.document.tvaRate, 0.1);
  assert.deepEqual((await api.inject({ method: "GET", url: "/api/company" })).json().vatRates, [20, 10]);
});

test("the stock is valued at the moving average: what was used up no longer weighs", async () => {
  const stock = createMemoryStockBook({ clock: () => new Date("2026-12-16T10:00:00Z") });
  const line = async () => (await stock.overview()).items[0];
  await stock.addItem({ name: "MDF 18 mm", unit: "panneau" });
  await stock.record({ item: "MDF 18 mm", kind: "entree", quantity: 10, unitCost: 100, date: "01/12/2026" });
  await stock.record({ item: "MDF 18 mm", kind: "sortie", quantity: 10, date: "02/12/2026" });
  await stock.record({ item: "MDF 18 mm", kind: "entree", quantity: 10, unitCost: 200, date: "03/12/2026" });
  assert.deepEqual([(await line()).averageCost, (await line()).value], [200, 2_000], "a plain average would say 150");
  await stock.record({ item: "MDF 18 mm", kind: "sortie", quantity: 5, date: "04/12/2026" });
  const late = await stock.record({ item: "MDF 18 mm", kind: "entree", quantity: 5, unitCost: 300, date: "05/12/2026" });
  assert.deepEqual([(await line()).averageCost, (await line()).value], [250, 2_500], "(5 × 200 + 5 × 300) / 10");
  await stock.record({ item: "MDF 18 mm", kind: "inventaire", quantity: 8, date: "06/12/2026" });
  assert.deepEqual([(await line()).averageCost, (await line()).value], [250, 2_000], "a count keeps the average");
  await stock.record({ item: "MDF 18 mm", kind: "entree", quantity: 2, date: "07/12/2026" });
  assert.equal((await line()).averageCost, 250, "nor does an entry without a price move it");
  await stock.cancel(late.number, { reason: "erreur" });
  assert.equal((await line()).averageCost, 200, "a cancelled entry never counted");
});

function social(repository, publish) {
  const clock = () => new Date("2026-12-16T10:00:00Z");
  const sent = [];
  const client = { publish: async (post) => { sent.push(post); return publish ? publish(post) : `post-${sent.length}`; } };
  const teamBook = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  return { sent, teamBook, service: createSocialService({ inbox: createMemorySocialInbox({ clock }), client, config: {}, repository, teamBook, clock }) };
}

async function approvedPost(repository, service) {
  const { publication, approval } = await service.proposePublication({ channel: "facebook", caption: "Portes ouvertes", date: "2026-12-17", time: "10:00" });
  await repository.approveApproval(approval.id, { approverId: "direction" });
  await applyPublicationApprovalDecision(repository, approval.id);
  return publication.id;
}
const LATER = new Date("2026-12-18T00:00:00Z");

test("a post cut by a stop of the server is not sent again: it waits for a person to look", async () => {
  const repository = new InMemoryRepository();
  const id = await approvedPost(repository, social(repository).service);
  await schedulePublication(repository, id);
  await markPublicationPublishing(repository, id);
  await assert.rejects(cancelPublication(repository, id), { code: "PUBLICATION_TRANSITION_REFUSED" });

  // The server starts again.
  const restarted = social(repository);
  const { published, failed } = await restarted.service.publishDue(LATER);
  assert.deepEqual([restarted.sent.length, published.length, failed.length], [0, 0, 1]);
  const kept = await repository.getPublication(id);
  assert.deepEqual([kept.status, kept.error.code], ["failed", "SOCIAL_PUBLISH_INTERRUPTED"]);
  assert.match(kept.error.message, /peut-être déjà en ligne/);
  await restarted.service.publishDue(LATER);
  assert.equal(restarted.sent.length, 0);

  // Checked, it was not out: the direction schedules it again.
  await schedulePublication(repository, id);
  assert.equal((await restarted.service.publishDue(LATER)).published.length, 1);
  assert.equal(restarted.sent.length, 1);
});

test("a post Meta took while the database was away is noted at the next turn, not sent twice", async () => {
  const repository = new InMemoryRepository();
  const { service, sent } = social(repository);
  const id = await approvedPost(repository, service);
  const save = repository.savePublication.bind(repository);
  repository.savePublication = (publication) => {
    if (publication.status === "published") {
      throw new Error("base injoignable");
    }
    return save(publication);
  };
  assert.deepEqual(await service.publishDue(LATER), { published: [], failed: [] });
  assert.equal((await repository.getPublication(id)).status, "publishing");
  repository.savePublication = save;
  const { published } = await service.publishDue(LATER);
  assert.deepEqual([published[0].status, published[0].externalId, sent.length], ["published", "post-1", 1]);
});

const input = (fields = {}) => ({
  documentType: "quote", documentNumber: "170", date: "16/12/2026", object: "Lit cabane", client: { name: "Client Exemple", address: "Fès" },
  items: [{ designation: "Lit", unit: "U", quantity: 1, unitPriceHt: 1_000, amountHt: 1_000 }], totals: { totalHt: 1_000, tva: 200, totalTtc: 1_200 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }, ...fields
});
const issue = async (documents, document, options = {}) => {
  const { previewToken } = await documents.preview(document, options);
  return documents.generate({ ...document, previewToken, userConfirmation: true }, options);
};
const files = async (dir) => (await readdir(dir)).filter((name) => /\.(pdf|docx|json)$/.test(name)).sort();

// A database that refuses the second record of a document (its Word file).
function failingOnce(repository) {
  const create = repository.createDocument.bind(repository);
  let calls = 0;
  repository.createDocument = (record) => {
    calls += 1;
    if (calls === 2) {
      throw new Error("base injoignable");
    }
    return create(record);
  };
  return repository;
}

test("a document the database could not record leaves nothing behind: its number stays free", async (t) => {
  const dir = await folder(t);
  const documents = new HkidsDocumentService({ repository: failingOnce(new InMemoryRepository()), outputDir: dir });
  await assert.rejects(issue(documents, input()), /base injoignable/);
  assert.deepEqual(await files(dir), []);
  assert.deepEqual(await documents.listIssued(), []);
  await issue(documents, input());
  assert.equal((await files(dir)).length, 3);
});

test("a correction that fails leaves the document it corrects as it was", async (t) => {
  const dir = await folder(t);
  await issue(new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir }), input());
  const documents = new HkidsDocumentService({ repository: failingOnce(new InMemoryRepository()), outputDir: dir });
  const corrected = input({ object: "Lit corrigé", date: "17/12/2026" });
  await assert.rejects(issue(documents, corrected, { replaceExisting: true }), /base injoignable/);
  assert.equal((await documents.readIssued("quote", "170")).input.object, "Lit cabane");
  assert.deepEqual(await documents.versionsOf("quote"), {});
  await issue(documents, corrected, { replaceExisting: true });
  assert.equal((await documents.readIssued("quote", "170")).input.object, "Lit corrigé");
  assert.deepEqual(await documents.versionsOf("quote"), { 170: 2 });
  assert.equal((await files(dir)).length, 3);
});

test("an issue cut by a stop is finished at the next start when recorded, dropped when not", async (t) => {
  const dir = await folder(t);
  await issue(new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir }), input());
  const [docx, json, pdf] = await files(dir);
  const stem = pdf.slice(0, -4);

  // Recorded, its PDF already in place, its two other files still waiting.
  const staged = join(dir, "en-cours", stem);
  await mkdir(staged, { recursive: true });
  await rename(join(dir, docx), join(staged, docx));
  await rename(join(dir, json), join(staged, json));
  await writeFile(join(staged, "enregistre.json"), JSON.stringify({ documentType: "quote", documentNumber: "170", stem }));
  // Never recorded.
  const lost = join(dir, "en-cours", stem.replace("170", "171"));
  await mkdir(lost, { recursive: true });
  await writeFile(join(lost, pdf.replace("170", "171")), "début");

  const restarted = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
  assert.deepEqual((await restarted.listIssued()).map((entry) => [entry.number, entry.source]), [["170", "content"]]);
  assert.deepEqual(await files(dir), [docx, json, pdf]);
  assert.equal((await readdir(dir)).includes("en-cours"), false);
  assert.deepEqual(await restarted.versionsOf("quote"), {});
  assert.equal(await restarted.nextDocumentNumber("quote"), "171");
});

test("a commercial file the database could not record leaves no file either", async (t) => {
  const dir = await folder(t);
  const repository = failingOnce(new InMemoryRepository());
  const service = createCommercialFileService({ repository, outputDir: dir });
  const bundle = {
    client: { name: "Client Exemple", address: "Fès" }, items: [{ designation: "Lit", unit: "U", quantity: 1, unitPriceHt: 1_000 }],
    paymentScheduleRuleId: "hkids-60-20-20-2026", paymentMethod: "virement bancaire",
    dates: { quoteDate: "16/12/2026" }
  };
  await assert.rejects(service.render(bundle, { deliverable: "quote" }), /base injoignable/);
  assert.deepEqual((await readdir(dir)).filter((name) => name.includes(".")), []);
});
