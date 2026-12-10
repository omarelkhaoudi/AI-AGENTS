import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createMemoryStockBook } from "../src/agent/stock-book.js";
import { runStockTool } from "../src/agent/stock-tools.js";
import { createMemoryWorkshopStore } from "../src/agent/workshop-book.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// Achats (CDC section 7): the order placed with a supplier, what it delivers,
// its invoice; and an order of a client that does not start without a
// deposit. Invented suppliers, materials, clients and prices only.

const NOW = new Date("2026-12-10T09:00:00Z");
const clock = () => NOW;

async function stockWithMaterials() {
  const stock = createMemoryStockBook({ clock });
  await stock.addItem({ name: "MDF 18 mm", unit: "panneau", minimum: 10, supplier: "Bois Exemple" });
  await stock.addItem({ name: "Charnières invisibles", unit: "pièce" });
  return stock;
}

test("a supplier order waits for the direction, then is received against, line by line", async () => {
  const stock = await stockWithMaterials();
  await assert.rejects(stock.prepareSupplierOrder({ lines: [] }), { code: "SUPPLIER_ORDER_EMPTY" });
  await assert.rejects(stock.prepareSupplierOrder({ lines: [{ item: "Charnières invisibles", quantity: 40 }] }), { code: "SUPPLIER_ORDER_SUPPLIER_MISSING" }, "no usual supplier, none said");
  await assert.rejects(stock.prepareSupplierOrder({ supplier: "Bois Exemple", lines: [{ item: "MDF 18 mm", quantity: 5 }, { item: "mdf 18 mm", quantity: 2 }] }), { code: "SUPPLIER_ORDER_LINE_TWICE" });
  await assert.rejects(stock.prepareSupplierOrder({ lines: [{ item: "Contreplaqué", quantity: 5 }] }), { code: "STOCK_ITEM_NOT_FOUND" });

  const order = await stock.prepareSupplierOrder({ lines: [{ item: "MDF 18 mm", quantity: "20", unitCost: "300" }, { item: "Charnières invisibles", quantity: 40, unitCost: "12,5" }], orderNumber: "BC n° 164", expectedDate: "15/12/2026", by: "purchasing" });
  assert.deepEqual([order.number, order.supplier, order.status, order.orderNumber, order.expectedDay], [1, "Bois Exemple", "a_valider", "164", "2026-12-15"]);

  // Nothing is received, and no invoice recorded, before the direction's word.
  await assert.rejects(stock.receiveSupplierOrder(1), { code: "SUPPLIER_ORDER_NOT_VALIDATED" });
  await assert.rejects(stock.recordSupplierInvoice(1, { invoiceNumber: "F-1", amountTtc: 100 }), { code: "SUPPLIER_ORDER_NOT_VALIDATED" });
  await assert.rejects(stock.decideSupplierOrder(1, { approve: false }), { code: "SUPPLIER_ORDER_REASON_MISSING" });
  assert.equal((await stock.decideSupplierOrder(1, { approve: true, by: "hiba" })).status, "validee");
  await assert.rejects(stock.decideSupplierOrder(1, { approve: true }), { code: "SUPPLIER_ORDER_DECIDED" });

  // A part comes: it enters the stock at the order's price.
  const first = await stock.receiveSupplierOrder("n° 1", { lines: [{ item: "MDF 18 mm", quantity: 12 }] });
  assert.equal(first.order.status, "recue_partiellement");
  assert.deepEqual(first.movements.map((movement) => [movement.kind, movement.quantity, movement.unitCost, movement.supplier, movement.onHand]), [["entree", 12, 300, "Bois Exemple", 12]]);
  await assert.rejects(stock.receiveSupplierOrder(1, { lines: [{ item: "MDF 18 mm", quantity: 9 }] }), { code: "SUPPLIER_ORDER_OVER_RECEIVED" });
  await assert.rejects(stock.cancelSupplierOrder(1, { reason: "erreur" }), { code: "SUPPLIER_ORDER_NOT_CANCELLABLE" });

  let overview = await stock.supplierOrders();
  assert.deepEqual(overview.orders[0].awaited, [{ name: "MDF 18 mm", unit: "panneau", quantity: 8 }, { name: "Charnières invisibles", unit: "pièce", quantity: 40 }]);
  assert.deepEqual([overview.orders[0].orderedHt, overview.orders[0].receivedHt, overview.orders[0].late], [6500, 3600, false]);

  // A reception noted by mistake is cancelled like any line: awaited again.
  await stock.cancel(first.movements[0].number, { reason: "mauvaise commande" });
  assert.equal((await stock.supplierOrders()).orders[0].status, "validee");

  // The rest, in one word.
  const rest = await stock.receiveSupplierOrder(1);
  assert.equal(rest.order.status, "recue");
  assert.deepEqual(rest.movements.map((movement) => [movement.name, movement.quantity]), [["MDF 18 mm", 20], ["Charnières invisibles", 40]]);
  assert.equal((await stock.overview()).items.find((item) => item.name === "Charnières invisibles").supplier, "Bois Exemple", "the first supplier known to deliver it");
  await assert.rejects(stock.receiveSupplierOrder(1), { code: "SUPPLIER_ORDER_CLOSED" });
  overview = await stock.supplierOrders();
  assert.deepEqual([overview.toValidate.length, overview.orders[0].open], [0, false]);
});

test("a supplier's invoice is recorded once, and what does not match is told", async () => {
  const stock = await stockWithMaterials();
  await stock.prepareSupplierOrder({ lines: [{ item: "MDF 18 mm", quantity: 20, unitCost: 300 }] });
  await stock.decideSupplierOrder(1, { approve: true });

  await assert.rejects(stock.recordSupplierInvoice(1, { invoiceNumber: "", amountTtc: 7200 }), { code: "SUPPLIER_INVOICE_NUMBER_MISSING" });
  await assert.rejects(stock.recordSupplierInvoice(1, { invoiceNumber: "FA-88", amountTtc: "beaucoup" }), { code: "SUPPLIER_INVOICE_AMOUNT_INVALID" });
  const early = await stock.recordSupplierInvoice(1, { invoiceNumber: "FA-88", amountTtc: "3 600", date: "08/12/2026", dueDate: "09/12/2026" });
  assert.deepEqual(early.differences, ["rien n'est encore reçu sur cette commande", "facturé 3600 DH TTC, moins que les 6000 DH HT commandés"]);
  await assert.rejects(stock.recordSupplierInvoice(1, { invoiceNumber: "fa-88", amountTtc: 3600 }), { code: "SUPPLIER_INVOICE_TWICE" });

  await stock.receiveSupplierOrder(1);
  const full = await stock.recordSupplierInvoice(1, { invoiceNumber: "FA-91", amountTtc: 3600 });
  assert.deepEqual([full.orderedHt, full.receivedHt, full.invoicedTtc, full.differences], [6000, 6000, 7200, []]);
  const overview = await stock.supplierOrders();
  assert.deepEqual(overview.invoicesDue.map((invoice) => [invoice.number, invoice.supplier, invoice.dueDay]), [["FA-88", "Bois Exemple", "2026-12-09"]]);

  // An order with a price missing is not totalled, and says so.
  await stock.prepareSupplierOrder({ lines: [{ item: "MDF 18 mm", quantity: 2 }] });
  await stock.decideSupplierOrder(2, { approve: true });
  const unpriced = await stock.recordSupplierInvoice(2, { invoiceNumber: "FA-95", amountTtc: 700 });
  assert.equal(unpriced.orderedHt, null);
  assert.match(unpriced.differences.join(" "), /pas de prix sur toutes ses lignes/);
});

test("the agents prepare, receive and record the invoice; none validates", async () => {
  const stock = await stockWithMaterials();
  const logged = [];
  const books = { stock, team: { log: async (entry) => logged.push(entry) } };
  const line = (matiere, quantite, prix = "") => ({ matiere, quantite, prix_unitaire_ht: prix });
  const call = (args) => ({ action: "preparer", numero: "", fournisseur: "", lignes: [], bon_commande: "", livraison_prevue: "", date: "", raison: "", ...args });

  assert.match((await runStockTool("commandes_fournisseur", {}, { books }, "purchasing")).info, /Aucune commande fournisseur/);
  const prepared = await runStockTool("commande_fournisseur", call({ lignes: [line("MDF 18 mm", "20", "300")], livraison_prevue: "01/12/2026" }), { books }, "purchasing");
  assert.equal(prepared.ok, true);
  assert.match(prepared.preparee, /commande fournisseur n° 1 du 10\/12\/2026, Bois Exemple — 20 panneaux de MDF 18 mm à 300 DH HT — total 6000 DH HT — à valider par la direction/);
  assert.match(prepared.suite, /Rien n'est commandé tant qu'elle n'est pas validée/);
  const tooSoon = await runStockTool("commande_fournisseur", call({ action: "recevoir", numero: "1" }), { books }, "purchasing");
  assert.deepEqual([tooSoon.ok, /attend la validation de la direction/.test(tooSoon.erreur)], [false, true]);

  await stock.decideSupplierOrder(1, { approve: true, by: "hiba" });
  let read = await runStockTool("commandes_fournisseur", {}, { books }, "purchasing");
  assert.match(read.en_cours[0], /attendu : 20 panneaux de MDF 18 mm — EN RETARD$/);
  const received = await runStockTool("commande_fournisseur", call({ action: "recevoir", numero: "1", lignes: [line("MDF 18 mm", "20")] }), { books }, "purchasing");
  assert.deepEqual(received.recu, ["20 panneaux de MDF 18 mm (en stock : 20 panneaux)"]);

  const invoice = await runStockTool("facture_fournisseur", { commande: "1", numero_facture: "FA-88", date: "", montant_ttc: "7200", echeance: "10/01/2027" }, { books }, "finance");
  assert.match(invoice.enregistree, /facture n° FA-88 du 10\/12\/2026, 7200 DH TTC, échéance le 10\/01\/2027/);
  assert.equal(invoice.ecarts, "aucun écart relevé");
  read = await runStockTool("commandes_fournisseur", {}, { books }, "finance");
  assert.equal(read.factures.length, 1);
  assert.deepEqual(logged.map((entry) => entry.agent), ["purchasing", "purchasing", "finance"]);
});

test("in the cockpit the direction alone validates a supplier order", async (t) => {
  const repository = new InMemoryRepository();
  const stockBook = await stockWithMaterials();
  await stockBook.prepareSupplierOrder({ lines: [{ item: "MDF 18 mm", quantity: 20, unitCost: 300 }], by: "purchasing" });
  await stockBook.prepareSupplierOrder({ lines: [{ item: "MDF 18 mm", quantity: 500, unitCost: 300 }], by: "purchasing" });
  const { app, inject } = await buildAuthenticatedApi({ repository, clock, stockBook });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, role: "operator", userId: "operateur", clock, stockBook });
  t.after(() => operator.app.close());

  const seen = JSON.parse((await operator.inject({ method: "GET", url: "/api/stock" })).body);
  assert.deepEqual([seen.purchases.toValidate.length, seen.canDecide], [2, false]);
  assert.equal((await operator.inject({ method: "POST", url: "/api/stock/supplier-orders/1/decision", payload: { decision: "valider" } })).statusCode, 403);

  const validated = await inject({ method: "POST", url: "/api/stock/supplier-orders/1/decision", payload: { decision: "valider" } });
  assert.equal(validated.statusCode, 200, validated.body);
  assert.equal(JSON.parse(validated.body).order.status, "validee");
  assert.equal((await inject({ method: "POST", url: "/api/stock/supplier-orders/2/decision", payload: { decision: "refuser" } })).statusCode, 400, "a refusal says why");
  const refused = await inject({ method: "POST", url: "/api/stock/supplier-orders/2/decision", payload: { decision: "refuser", reason: "Quantité dix fois trop grande." } });
  assert.equal(JSON.parse(refused.body).order.status, "refusee");
  assert.equal((await inject({ method: "POST", url: "/api/stock/supplier-orders/9/decision", payload: { decision: "valider" } })).statusCode, 404);
  assert.equal((await inject({ method: "POST", url: "/api/stock/supplier-orders/1/decision", payload: { decision: "peut-être" } })).statusCode, 400);
  const after = JSON.parse((await inject({ method: "GET", url: "/api/stock" })).body);
  assert.deepEqual([after.purchases.toValidate.length, after.canDecide], [0, true]);
});

// --- An order of a client without a deposit ----------------------------------

const quote = (number) => ({
  documentType: "quote",
  documentNumber: number,
  date: "02/12/2026",
  object: "Lit cabane",
  client: { name: "Client Exemple", address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
});
const order = (number, quoteNumber) => ({ ...quote(quoteNumber), documentType: "purchase_order", documentNumber: number, date: "03/12/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: quoteNumber });

test("when the company says so, an order nothing was received for does not start, unless the direction lets it", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-purchasing-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  for (const input of [quote("161"), quote("162"), quote("163"), order("171", "161"), order("172", "162"), order("173", "163")]) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  const repository = new InMemoryRepository();
  const shared = { repository, clock, documentService: documents, workshopStore: createMemoryWorkshopStore({ clock }) };
  const { app, inject } = await buildAuthenticatedApi(shared);
  t.after(() => app.close());
  const start = (who, number, step = "etude_technique") => who({ method: "PATCH", url: `/api/workshop/${number}/steps/${step}`, payload: { status: "en_cours" } });

  // Nothing set: as before, an order starts.
  assert.equal((await start(inject, "173")).statusCode, 200);

  const saved = await inject({ method: "PUT", url: "/api/company/profile", payload: { depositBeforeProduction: true } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(JSON.parse(saved.body).profile.depositBeforeProduction, true);

  const blocked = await start(inject, "171");
  assert.equal(blocked.statusCode, 400);
  assert.equal(JSON.parse(blocked.body).details.code, "WORKSHOP_DEPOSIT_MISSING");
  assert.match(JSON.parse(blocked.body).error, /Aucun acompte n'est enregistré pour le BC n° 171 \(Client Exemple\) : la commande ne démarre pas/);
  // A date planned, or a step blocked, starts nothing: neither is refused.
  assert.equal((await inject({ method: "PATCH", url: "/api/workshop/171/steps/etude_technique", payload: { plannedDate: "15/12/2026" } })).statusCode, 200);
  // An order already started is left alone.
  assert.equal((await start(inject, "173", "assemblage")).statusCode, 200);

  // The deposit recorded in the cash book against the order: it starts.
  const paid = await inject({ method: "POST", url: "/api/cash", payload: { kind: "entree", amount: 2700, category: "acompte_client", method: "virement", label: "Acompte BC 171", orderNumber: "171" } });
  assert.equal(paid.statusCode, 201, paid.body);
  assert.equal((await start(inject, "171")).statusCode, 200);

  // No deposit on 172: the direction alone lets it start, and says why.
  assert.equal((await start(inject, "172")).statusCode, 400);
  const operator = await buildAuthenticatedApi({ ...shared, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  assert.equal((await operator.inject({ method: "POST", url: "/api/workshop/172/deposit-waiver", payload: { reason: "Client fidèle" } })).statusCode, 403);
  assert.equal((await inject({ method: "POST", url: "/api/workshop/172/deposit-waiver", payload: { reason: "" } })).statusCode, 400);
  const waived = await inject({ method: "POST", url: "/api/workshop/172/deposit-waiver", payload: { reason: "Client fidèle, règlement à la livraison." } });
  assert.equal(waived.statusCode, 200, waived.body);
  assert.equal(JSON.parse(waived.body).order.depositWaiver.reason, "Client fidèle, règlement à la livraison.");
  const started = await start(inject, "172");
  assert.equal(started.statusCode, 200);
  assert.ok(JSON.parse(started.body).order.journal.some((line) => /Lancement sans acompte autorisé par la direction : Client fidèle/.test(line.text)));
});
