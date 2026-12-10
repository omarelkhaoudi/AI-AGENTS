import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { calculateDocumentTotals } from "../src/documents/document-calculations.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC section 7: the purchase order is generated from the accepted quote, the
// deposit invoice and the final invoice from the sale, « sans ressaisie » and
// without invoicing twice. The documents that follow a quote are built from
// the quote's own content (sale-documents.js). Invented clients and figures.

const QUOTE = {
  documentType: "quote", documentNumber: "172", date: "10/12/2026", object: "Chambre enfant", client: { name: "Client Exemple", address: "1 rue Exemple, Marrakech" },
  items: [
    { designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 },
    { designation: "Bureau évolutif", unit: "U", quantity: 2, unitPriceHt: 625, amountHt: 1250 }
  ],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

// A quote whose figures do not fall round: a rebate on one line, thirds.
const AWKWARD = {
  ...QUOTE,
  documentNumber: "173",
  items: [
    { designation: "Étagère murale", unit: "U", quantity: 3, unitPriceHt: 333.33 },
    { designation: "Coffre à jouets", unit: "U", quantity: 1, unitPriceHt: 1111.11 }
  ],
  discount: { percent: 7, appliesToIndexes: [1], label: "Geste commercial" },
  totals: undefined
};

async function service(t) {
  const outputDir = await mkdtemp(join(tmpdir(), "sale-documents-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const issue = async (input) => {
    const preview = await documents.preview(input);
    return documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  };
  return { documents, issue };
}

const lines = (document) => document.items.map((item) => [item.designation, item.quantity, item.unitPriceHt]);

test("the purchase order of a quote carries the quote's lines, client and total, typed by nobody", async (t) => {
  const { documents, issue } = await service(t);
  await issue(QUOTE);
  const order = await documents.fromQuote("172", "purchase_order", { documentNumber: "164", date: "11/12/2026", termsRule: "hkids-po-50-50", specifications: ["Blanc mat"] });
  assert.deepEqual(lines(order), lines(QUOTE));
  assert.deepEqual(order.client, QUOTE.client);
  assert.equal(order.object, "Chambre enfant");
  assert.equal(order.quoteReference, "172");
  assert.deepEqual(order.totals, QUOTE.totals);
  const generated = await issue(order);
  assert.equal(generated.document.totals.totalTtc, 4500);
  // One order per quote, as before.
  await assert.rejects(async () => documents.preview(await documents.fromQuote("172", "purchase_order", { documentNumber: "165", date: "11/12/2026", termsRule: "hkids-po-50-50" })), { code: "QUOTE_ALREADY_ORDERED" });
});

test("a deposit invoice is a share of the quote, and the balance invoice takes every earlier invoice off", async (t) => {
  const { documents, issue } = await service(t);
  await issue(QUOTE);

  const deposit = await documents.fromQuote("172", "deposit_invoice", { documentNumber: "1", date: "11/12/2026", percent: 60 });
  assert.equal(deposit.invoiceKind, "acompte");
  assert.equal(deposit.items.length, 1);
  assert.match(deposit.items[0].designation, /^Acompte de 60 % sur le devis n° 172 — Chambre enfant$/);
  assert.deepEqual(deposit.totals, { totalHt: 2250, tva: 450, totalTtc: 2700 });
  assert.equal(deposit.payment.termsRule, "hkids-60-20-20-2026", "the quote's own schedule");
  await issue(deposit);

  // A second deposit, agreed as a sum this time; the number is the next free.
  const second = await documents.fromQuote("172", "deposit_invoice", { date: "20/12/2026", amountTtc: 900 });
  assert.equal(second.documentNumber, "2");
  assert.equal(second.totals.totalTtc, 900);
  await issue(second);

  const balance = await documents.fromQuote("172", "balance_invoice", { date: "15/01/2027" });
  assert.equal(balance.invoiceKind, "solde");
  assert.equal(balance.documentNumber, "3");
  assert.deepEqual(lines(balance).slice(0, 2), lines(QUOTE), "everything sold is on it");
  assert.deepEqual(balance.items.slice(2).map((item) => [item.designation, item.unitPriceHt, item.deduction]), [
    ["Acompte déjà facturé — facture n° 1 du 11/12/2026", -2250, true],
    ["Acompte déjà facturé — facture n° 2 du 20/12/2026", -750, true]
  ]);
  assert.deepEqual(balance.totals, { totalHt: 750, tva: 150, totalTtc: 900 });
  const generated = await issue(balance);
  assert.equal(generated.document.invoiceKind, "solde");

  const dossier = await documents.dossier("quote", "172");
  assert.equal(dossier.invoiced, 4500, "the three invoices come to the sale, to the cent");
  assert.equal(dossier.remaining, 0);
  assert.deepEqual(dossier.invoices.map((entry) => entry.invoiceKind), ["acompte", "acompte", "solde"]);

  await assert.rejects(() => documents.fromQuote("172", "balance_invoice", { date: "16/01/2027" }), { code: "SALE_FULLY_INVOICED" });
});

test("figures that do not fall round still come to the sale, rebate included", async (t) => {
  const { documents, issue } = await service(t);
  const computed = calculateDocumentTotals(AWKWARD.items, 0.2, { discount: AWKWARD.discount }).totals;
  const issued = await issue({ ...AWKWARD, totals: { totalHt: computed.totalHt, tva: computed.tva, totalTtc: computed.totalTtc } });
  const sale = issued.document.totals.totalTtc;

  await issue(await documents.fromQuote("173", "deposit_invoice", { documentNumber: "1", date: "11/12/2026", percent: 33.33 }));
  await issue(await documents.fromQuote("173", "deposit_invoice", { date: "12/12/2026", percent: 33.33 }));
  const balance = await documents.fromQuote("173", "balance_invoice", { date: "15/01/2027" });
  assert.deepEqual(balance.discount, { percent: 7, appliesToIndexes: [1], label: "Geste commercial" }, "the quote's rebate, on the quote's line");
  await issue(balance);

  const dossier = await documents.dossier("quote", "173");
  assert.ok(Math.abs(dossier.invoiced - sale) <= 0.02, `${dossier.invoiced} for a sale of ${sale}`);
});

test("a credit note on a deposit comes back into the balance", async (t) => {
  const { documents, issue } = await service(t);
  await issue(QUOTE);
  await issue(await documents.fromQuote("172", "deposit_invoice", { documentNumber: "1", date: "11/12/2026", percent: 60 }));
  await issue({
    documentType: "credit_note", documentNumber: "1", date: "12/12/2026", object: "Avoir sur acompte", client: QUOTE.client, invoiceReference: "1", quoteReference: "172",
    items: [{ designation: "Acompte rendu en partie", unit: "Forfait", quantity: 1, unitPriceHt: 250, amountHt: 250 }],
    totals: { totalHt: 250, tva: 50, totalTtc: 300 },
    payment: { method: "remboursement par virement bancaire" }
  });
  const balance = await documents.fromQuote("172", "balance_invoice", { date: "15/01/2027" });
  assert.equal(balance.items.at(-1).unitPriceHt, -2000, "the deposit, less what was given back");
  assert.equal(balance.totals.totalTtc, 2100);
});

test("what cannot be built says why", async (t) => {
  const { documents, issue } = await service(t);
  await assert.rejects(() => documents.fromQuote("999", "purchase_order", { documentNumber: "164", date: "11/12/2026", termsRule: "hkids-po-50-50" }), { code: "QUOTE_NOT_ISSUED" });
  await issue(QUOTE);
  await assert.rejects(() => documents.fromQuote("172", "deposit_invoice", { documentNumber: "1", date: "11/12/2026", percent: 100 }), { code: "DEPOSIT_SHARE_INVALID" });
  await assert.rejects(() => documents.fromQuote("172", "deposit_invoice", { documentNumber: "1", date: "11/12/2026", amountTtc: 4500 }), { code: "DEPOSIT_SHARE_INVALID" });
  // With no invoice before it, the invoice of the whole sale is an invoice.
  const whole = await documents.fromQuote("172", "balance_invoice", { documentNumber: "1", date: "11/12/2026" });
  assert.equal(whole.invoiceKind, undefined);
  assert.equal(whole.totals.totalTtc, 4500);
  // A negative line is a deduction of a balance invoice, and nothing else.
  await assert.rejects(() => documents.preview({ ...QUOTE, documentType: "invoice", documentNumber: "9", quoteReference: "172", items: [...QUOTE.items, { designation: "Geste", unit: "U", quantity: 1, unitPriceHt: -100, deduction: true }], totals: { totalHt: 3650, tva: 730, totalTtc: 4380 } }), /validation|Document/i);
});

// The same through the cockpit's API and through the agents.

test("the cockpit builds what follows a quote in one call, and validates it as any document", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "sale-documents-api-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const api = await buildAuthenticatedApi({ repository, documentService: new HkidsDocumentService({ repository, outputDir }) });
  t.after(() => api.app.close());
  const post = (url, payload) => api.inject({ method: "POST", url, payload });

  const quote = (await post("/api/documents/preview", QUOTE)).json();
  assert.equal((await post("/api/documents/generate", { ...QUOTE, previewToken: quote.previewToken, userConfirmation: true })).statusCode, 201);

  const built = await post("/api/documents/from-quote", { quoteReference: "172", target: "deposit_invoice", documentNumber: "1", date: "11/12/2026", percent: 60 });
  assert.equal(built.statusCode, 200, built.body);
  const { input, preview } = built.json();
  assert.equal(input.totals.totalTtc, 2700);
  assert.match(preview.notices.join(" "), /Première facture du dossier/);
  assert.equal((await post("/api/documents/generate", { ...input, previewToken: preview.previewToken, userConfirmation: true })).statusCode, 201);

  const balance = (await post("/api/documents/from-quote", { quoteReference: "172", target: "balance_invoice", date: "15/01/2027" })).json();
  assert.equal(balance.input.totals.totalTtc, 1800);
  assert.equal(balance.input.documentNumber, "2");

  const unknown = await post("/api/documents/from-quote", { quoteReference: "999", target: "purchase_order", documentNumber: "164", termsRule: "hkids-po-50-50" });
  assert.equal(unknown.statusCode, 409);
  assert.equal(unknown.json().details.code, "QUOTE_NOT_ISSUED");
});

test("an agent asked for the order or the invoices of a quote types no line: the cockpit takes them from the quote", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "sale-documents-agent-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const script = [];
  const api = await buildAuthenticatedApi({
    repository,
    documentService: new HkidsDocumentService({ repository, outputDir }),
    agentClient: { responses: { create: async (payload) => {
      const outputs = payload.input.filter((item) => item.type === "function_call_output");
      const next = script.find((entry) => payload.instructions.includes(entry.who));
      if (next && !outputs.some((item) => item.call_id === next.call.call_id)) {
        return { output: [next.call] };
      }
      if (next) {
        script.splice(script.indexOf(next), 1);
      }
      return { output_text: outputs.at(-1)?.output ?? "Rien à faire.", output: [] };
    } } }
  });
  t.after(() => api.app.close());
  const post = (url, payload) => api.inject({ method: "POST", url, payload });
  const quote = (await post("/api/documents/preview", QUOTE)).json();
  await post("/api/documents/generate", { ...QUOTE, previewToken: quote.previewToken, userConfirmation: true });

  let calls = 0;
  const call = (who, name, args) => {
    calls += 1;
    script.push({ who, call: { type: "function_call", name, call_id: `call-${calls}`, arguments: JSON.stringify(args) } });
  };
  // What the model types is wrong on purpose: a line, a price, a client.
  const typed = {
    client_nom: "Un autre nom", client_adresse: "", objet: "Autre chose", lignes: [{ designation: "Ligne inventée", quantite: 9, prix_unitaire: 1, prix_ttc: true }],
    caracteristiques: [], reference_bl: "", reference_facture: "", mode_paiement: "", photo: 0, date: "11/12/2026", remplace: false
  };
  const ask = async (who, mission, args) => {
    call("Tu es le Director IA", "deleguer_a_un_agent", mission);
    call(who, "preparer_document", { ...typed, ...args });
    const answer = await post("/api/agent/chat", { message: mission.mission });
    assert.equal(answer.statusCode, 200, answer.body);
    return answer.json().documents.at(-1);
  };

  const order = await ask("Tu es l'agent Commercial", { agent: "commercial", mission: "Le client a accepté le devis 172 : fais le bon de commande." },
    { type: "bon_de_commande", conditions_paiement: "50/50", reference_devis: "172", facture_nature: "", acompte_pourcentage: 0, acompte_montant: 0, numero: "164" });
  assert.deepEqual(lines(order.input), lines(QUOTE));
  assert.equal(order.input.client.name, "Client Exemple");
  assert.equal(order.preview.document.totals.totalTtc, 4500);

  const deposit = await ask("Tu es l'agent Administration / Finance.", { agent: "finance", mission: "Facture d'acompte de 60 % sur le devis 172." },
    { type: "facture", conditions_paiement: "60/20/20", reference_devis: "172", facture_nature: "acompte", acompte_pourcentage: 60, acompte_montant: 0, numero: "1" });
  assert.equal(deposit.input.invoiceKind, "acompte");
  assert.equal(deposit.preview.document.totals.totalTtc, 2700);
  assert.equal(deposit.input.client.name, "Client Exemple");
});
